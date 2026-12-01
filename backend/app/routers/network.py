"""Wi-Fi network view backed by the Omada controller (docs/20): APs, guest clients, block/kick, guest SSID on/off."""
import logging

from fastapi import APIRouter, Body, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import omada
from ..db import get_db
from ..models import Guest, Location, OmadaBlock, RadiusSession, Role, User
from ..security import assert_location, audit, location_scope, require_roles
from ..serialize import iso

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/network", tags=["network"])
STAFF = (Role.super_admin, Role.reception)
ANY = (Role.super_admin, Role.reception, Role.auditor)
CACHE_S = 15


class CmdIn(BaseModel):
    reason: str | None = Field(default=None, max_length=255)


class SsidIn(BaseModel):
    enable: bool


def _guests_by_mac(db: Session, loc_id: int, macs: list[str]) -> dict[str, dict]:
    if not macs:
        return {}
    out: dict[str, dict] = {}
    rows = db.execute(select(RadiusSession, Guest).join(Guest, Guest.id == RadiusSession.guest_id)
                      .where(RadiusSession.client_mac.in_(macs)).order_by(RadiusSession.started_at.desc())).all()
    for rs, g in rows:
        if rs.client_mac not in out:
            out[rs.client_mac] = {"guest_id": str(g.id), "guest_name": g.full_name, "mobile": g.mobile,
                                  "status": g.status.value, "permanent": g.pass_kind == "permanent",
                                  "session_live": rs.stopped_at is None and rs.location_id == loc_id}
    return out


def _site_view(db: Session, loc: Location, admin: bool = False) -> dict:
    v = {"id": loc.id, "code": loc.code, "name": loc.name, "ssid": loc.ssid, "site_id": loc.omada_site_id,
         "omada_web_url": loc.omada_web_url, "firewall_web_url": loc.firewall_web_url if admin else None,
         "error": None, "devices": [], "clients": [], "guest_ssid": None,
         "blocked": [{"mac": b.mac, "label": b.label, "reason": b.reason, "by": b.blocked_by, "at": iso(b.blocked_at)}
                     for b in db.scalars(select(OmadaBlock).where(OmadaBlock.location_id == loc.id)
                                         .order_by(OmadaBlock.blocked_at.desc()))]}
    code = loc.code
    if not omada.configured(code):
        v["error"] = f"Omada controller for {code} not set up yet (OMADA_{code}_* in .env, docs 20)"
        return v
    if not loc.omada_site_id:
        v["error"] = "Omada site not selected (Locations & firewalls)"
        return v
    site = loc.omada_site_id
    try:
        v["devices"] = omada.cached(f"devices:{code}:{site}", CACHE_S, lambda: omada.devices(code, site))
        allc = omada.cached(f"clients:{code}:{site}", CACHE_S, lambda: omada.clients(code, site))
        ss = omada.cached(f"ssids:{code}:{site}", 60, lambda: omada.ssids(code, site))
    except omada.OmadaError as e:
        v["error"] = str(e)
        return v
    v["guest_ssid"] = next((s for s in ss if (s["name"] or "").lower() == loc.ssid.lower()), None)
    guests = [c for c in allc if (c.get("ssid") or "").lower() == loc.ssid.lower()]
    who = _guests_by_mac(db, loc.id, [c["mac"] for c in guests if c.get("mac")])
    for c in guests:
        c["guest"] = who.get(c["mac"])
    v["clients"] = guests
    v["other_clients"] = len(allc) - len(guests)
    return v


@router.get("")
def network(user: User = Depends(require_roles(*ANY)), db: Session = Depends(get_db)):
    if not omada.configured():
        return {"configured": False, "locations": []}
    q = select(Location).where(Location.enabled.is_(True)).order_by(Location.id)
    scope = location_scope(user)
    if scope is not None:
        q = q.where(Location.id == scope)
    admin = user.role == Role.super_admin
    return {"configured": True, "locations": [_site_view(db, l, admin) for l in db.scalars(q)]}


@router.get("/sites")
def omada_sites(location_id: int, user: User = Depends(require_roles(Role.super_admin)), db: Session = Depends(get_db)):
    """Test the office's Omada controller connection and list its sites (to map the office to an Omada site)."""
    loc = db.get(Location, location_id)
    if not loc:
        raise HTTPException(404, "Location not found")
    if not omada.configured(loc.code):
        c = loc.code
        return {"ok": False, "message": f"Set OMADA_{c}_URL, OMADA_{c}_CLIENT_ID and OMADA_{c}_CLIENT_SECRET in .env "
                                        "on the server first (docs 20).", "sites": []}
    try:
        s = omada.sites(loc.code)
    except omada.OmadaError as e:
        return {"ok": False, "message": str(e), "sites": []}
    return {"ok": True, "message": f"Connected. {len(s)} Omada site(s).", "sites": s}


def _loc(db: Session, user: User, location_id: int) -> Location:
    loc = db.get(Location, location_id)
    if not loc:
        raise HTTPException(404, "Location not found")
    assert_location(user, loc.id)
    if not omada.configured(loc.code) or not loc.omada_site_id:
        raise HTTPException(400, "Omada controller or site not set up for this office")
    return loc


@router.post("/{location_id}/clients/{mac}/{cmd}")
def client_command(location_id: int, mac: str, cmd: str, request: Request, body: CmdIn | None = Body(default=None),
                   user: User = Depends(require_roles(*STAFF)), db: Session = Depends(get_db)):
    """Kick (reconnect), block or unblock a device on the guest Wi-Fi at the access point."""
    if cmd not in ("reconnect", "block", "unblock"):
        raise HTTPException(404, "Unknown command")
    loc = _loc(db, user, location_id)
    m = omada.norm_mac(mac)
    if not m:
        raise HTTPException(400, "Invalid MAC address")
    try:
        omada.client_cmd(loc.code, loc.omada_site_id, m, cmd)
    except omada.OmadaError as e:
        raise HTTPException(502, f"Omada: {e}")
    reason = (body.reason if body else None) or None
    if cmd == "block":
        b = db.scalar(select(OmadaBlock).where(OmadaBlock.location_id == loc.id, OmadaBlock.mac == m))
        if not b:
            who = _guests_by_mac(db, loc.id, [m]).get(m)
            db.add(OmadaBlock(location_id=loc.id, mac=m, label=(who or {}).get("guest_name"), reason=reason,
                              blocked_by=user.username))
    elif cmd == "unblock":
        for b in db.scalars(select(OmadaBlock).where(OmadaBlock.location_id == loc.id, OmadaBlock.mac == m)):
            db.delete(b)
    audit(db, request, user, f"omada.{cmd}", "device", m, loc.id, reason=reason)
    db.commit()
    return {"ok": True}


@router.post("/{location_id}/guest-ssid")
def guest_ssid(location_id: int, body: SsidIn, request: Request, user: User = Depends(require_roles(Role.super_admin)),
               db: Session = Depends(get_db)):
    """Switch the office's guest SSID on or off in Omada."""
    loc = _loc(db, user, location_id)
    try:
        ss = omada.ssids(loc.code, loc.omada_site_id)
        s = next((x for x in ss if (x["name"] or "").lower() == loc.ssid.lower()), None)
        if not s:
            raise HTTPException(404, f"SSID {loc.ssid} not found in the Omada site")
        omada.set_ssid(loc.code, loc.omada_site_id, s["id"], body.enable)
    except omada.OmadaError as e:
        raise HTTPException(502, f"Omada: {e}")
    audit(db, request, user, "omada.guest_ssid_" + ("on" if body.enable else "off"), "location", str(loc.id), loc.id,
          ssid=loc.ssid)
    db.commit()
    return {"ok": True, "enabled": body.enable}
