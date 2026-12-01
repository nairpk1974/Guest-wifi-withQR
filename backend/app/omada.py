"""TP-Link Omada Open API client, one controller per office (docs/20).

Each office has its own controller (BLR: RFMW_Controller OC200, HYD: Omada_Hyd OC200). On each controller:
Settings > Platform Integration > Open API > Add New App, mode "Client", role Administrator, site access to its site.
Put the shown values in .env (CODE = location code, e.g. BLR / HYD):

  OMADA_<CODE>_URL            Interface access address, e.g. https://192.168.2.83
  OMADA_<CODE>_CLIENT_ID      Client ID
  OMADA_<CODE>_CLIENT_SECRET  Client secret
  OMADA_<CODE>_ID             Omada ID (optional: read from <URL>/api/info when empty)
  OMADA_<CODE>_CERT_SHA256    SHA-256 fingerprint of the controller's self-signed certificate (pins it)

The un-prefixed OMADA_URL / OMADA_ID / OMADA_CLIENT_ID / OMADA_CLIENT_SECRET are used for an office without its own
values (one controller or Omada Central for all offices). Every call returns {errorCode, msg, result}; 0 = success.
The controller's own API reference is at <URL>/doc.html (local controllers: Open API page > API document).
"""
import hashlib
import http.client
import json
import logging
import os
import socket
import ssl
import threading
import time
import urllib.parse
from dataclasses import dataclass

log = logging.getLogger(__name__)
TIMEOUT = 10
_lock = threading.Lock()
_tokens: dict[tuple, tuple[str, float]] = {}
_ids: dict[str, str] = {}
_cache: dict[str, tuple[float, object]] = {}
TOKEN_ERRORS = {-1200, -44112, -44113, -44116}

# Paths (relative to the URL). {cid} = omadacId, {site} = siteId.
P_INFO = "/api/info"
P_TOKEN = "/openapi/authorize/token?grant_type=client_credentials"
P_SITES = "/openapi/v1/{cid}/sites?page=1&pageSize=1000"
P_DEVICES = "/openapi/v1/{cid}/sites/{site}/devices?page=1&pageSize=1000"
P_CLIENTS = "/openapi/v2/{cid}/sites/{site}/clients"
P_CLIENTS_V1 = "/openapi/v1/{cid}/sites/{site}/clients?page=1&pageSize=1000"
P_WLANS = "/openapi/v1/{cid}/sites/{site}/wireless-network/wlans"
P_SSIDS = "/openapi/v1/{cid}/sites/{site}/wireless-network/wlans/{wlan}/ssids?page=1&pageSize=100"
P_SSID_ENABLE = "/openapi/v1/{cid}/sites/{site}/wireless-network/ssids/{ssid}/enable"
P_CLIENT_CMD = "/openapi/v1/{cid}/sites/{site}/clients/{mac}/{cmd}"  # cmd = block | unblock | reconnect


class OmadaError(RuntimeError):
    pass


@dataclass(frozen=True)
class Conn:
    code: str
    url: str
    cid: str
    client_id: str
    secret: str
    pin: str


def _env(code: str, key: str) -> str:
    v = os.environ.get(f"OMADA_{code.upper()}_{key}", "").strip() if code else ""
    return v or os.environ.get(f"OMADA_{key}", "").strip()


def conn(code: str = "") -> Conn | None:
    url, cid_, sec = _env(code, "URL"), _env(code, "CLIENT_ID"), _env(code, "CLIENT_SECRET")
    if not (url and cid_ and sec):
        return None
    pin = _env(code, "CERT_SHA256").replace(":", "").replace(" ", "").lower()
    return Conn(code.upper(), url.rstrip("/"), _env(code, "ID"), cid_, sec, pin)


def configured(code: str | None = None) -> bool:
    """Configured for this office, or (code None) for any office / globally."""
    if code is not None:
        return conn(code) is not None
    return any(k.startswith("OMADA_") and k.endswith("CLIENT_SECRET") and v.strip() for k, v in os.environ.items())


def _fingerprint(host: str, port: int) -> str:
    ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE
    with socket.create_connection((host, port), timeout=TIMEOUT) as raw, ctx.wrap_socket(raw, server_hostname=host) as s:
        return hashlib.sha256(s.getpeercert(binary_form=True)).hexdigest()


def _http(c: Conn, method: str, path: str, body: dict | None = None, token: str | None = None) -> dict:
    u = urllib.parse.urlsplit(c.url)
    host, https = u.hostname, u.scheme == "https"
    port = u.port or (443 if https else 80)
    headers = {"Accept": "application/json"}
    data = None
    if body is not None:
        data = json.dumps(body).encode(); headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"AccessToken={token}"
    try:
        if https:
            ctx = ssl.create_default_context()
            if c.pin:
                ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE
            h = http.client.HTTPSConnection(host, port, timeout=TIMEOUT, context=ctx)
            h.connect()
            if c.pin:
                fp = hashlib.sha256(h.sock.getpeercert(binary_form=True)).hexdigest()
                if fp != c.pin:
                    h.close()
                    raise OmadaError(f"controller certificate changed (fingerprint {fp}); check it and update "
                                     f"OMADA_{c.code or ''}{'_' if c.code else ''}CERT_SHA256")
        else:
            h = http.client.HTTPConnection(host, port, timeout=TIMEOUT)
        h.request(method, (u.path.rstrip("/") + path), body=data, headers=headers)
        r = h.getresponse(); raw = r.read().decode("utf-8", "replace"); h.close()
    except ssl.SSLCertVerificationError:
        try:
            fp = _fingerprint(host, port)
        except OSError:
            fp = "<unknown>"
        name = f"OMADA_{c.code}_CERT_SHA256" if c.code else "OMADA_CERT_SHA256"
        raise OmadaError(f"controller certificate is self-signed. If this is your controller, set {name}={fp} "
                         f"in .env (docs 20)") from None
    except (OSError, http.client.HTTPException) as e:
        raise OmadaError(f"cannot reach Omada controller {c.url}: {e}") from None
    try:
        env = json.loads(raw or "{}")
    except ValueError:
        raise OmadaError(f"HTTP {r.status} from Omada (not JSON)") from None
    return env if isinstance(env, dict) else {}


def _cid(c: Conn) -> str:
    if c.cid:
        return c.cid
    if c.url not in _ids:
        env = _http(c, "GET", P_INFO)
        cid = (env.get("result") or {}).get("omadacId")
        if not cid:
            raise OmadaError(f"could not read the Omada ID from {c.url}{P_INFO}; set OMADA_{c.code}_ID")
        _ids[c.url] = cid
    return _ids[c.url]


def _get_token(c: Conn, force: bool = False) -> str:
    key = (c.url, c.client_id)
    with _lock:
        hit = _tokens.get(key)
        if not force and hit and time.time() < hit[1]:
            return hit[0]
        env = _http(c, "POST", P_TOKEN, {"omadacId": _cid(c), "client_id": c.client_id, "client_secret": c.secret})
        if env.get("errorCode") != 0 or not (env.get("result") or {}).get("accessToken"):
            raise OmadaError(f"Omada login failed ({env.get('errorCode')}): {env.get('msg')}")
        res = env["result"]
        _tokens[key] = (res["accessToken"], time.time() + max(60, int(res.get("expiresIn") or 7200) - 300))
        return res["accessToken"]


def call(code: str, method: str, path: str, body: dict | None = None, **fmt) -> object:
    """Call an Open API path on the office's controller; returns envelope['result']. Re-authenticates once."""
    c = conn(code)
    if not c:
        raise OmadaError(f"Omada controller for {code} is not configured (OMADA_{code}_* in .env)")
    p = path.format(cid=_cid(c), **fmt)
    for attempt in (1, 2):
        env = _http(c, method, p, body, _get_token(c, force=attempt == 2))
        code_ = env.get("errorCode")
        if code_ in TOKEN_ERRORS and attempt == 1:
            continue
        if code_ != 0:
            raise OmadaError(f"Omada error {code_}: {env.get('msg')}")
        return env.get("result")
    raise OmadaError("Omada authentication failed")


def _rows(result) -> list:
    if isinstance(result, list):
        return result
    if isinstance(result, dict):
        for k in ("data", "list", "items"):
            if isinstance(result.get(k), list):
                return result[k]
    return []


def cached(key: str, seconds: int, fn):
    now = time.monotonic()
    hit = _cache.get(key)
    if hit and now - hit[0] < seconds:
        return hit[1]
    val = fn()
    _cache[key] = (now, val)
    return val


def invalidate(prefix: str = "") -> None:
    for k in list(_cache):
        if k.startswith(prefix):
            _cache.pop(k, None)
    if not prefix:
        _tokens.clear(); _ids.clear()


# ---------- normalisers (field names differ between Omada versions; take the first present) ----------
def _first(d: dict, *keys, default=None):
    for k in keys:
        if d.get(k) not in (None, ""):
            return d[k]
    return default


def norm_mac(v: str | None) -> str | None:
    if not v:
        return None
    h = "".join(c for c in str(v).lower() if c in "0123456789abcdef")
    return ":".join(h[i:i + 2] for i in range(0, 12, 2)) if len(h) == 12 else None


def omada_mac(mac: str) -> str:
    h = "".join(c for c in mac.upper() if c in "0123456789ABCDEF")
    if len(h) != 12:
        raise OmadaError("Invalid MAC address")
    return "-".join(h[i:i + 2] for i in range(0, 12, 2))


def _status(d: dict) -> str:
    st = _first(d, "statusCategory", "status", "detailStatus")
    if isinstance(st, str):
        return "online" if st.lower() in ("connected", "online", "1") else st.lower()
    # Omada: status 0 = disconnected, 1 = connected (statusCategory 1 = connected)
    return "online" if st in (1, 14) else "offline" if st in (0,) else str(st)


def sites(code: str) -> list[dict]:
    return [{"id": _first(s, "siteId", "id"), "name": s.get("name")} for s in _rows(call(code, "GET", P_SITES))]


def devices(code: str, site: str) -> list[dict]:
    out = []
    for d in _rows(call(code, "GET", P_DEVICES, site=site)):
        out.append({"name": _first(d, "name", "deviceName", default="-"), "mac": norm_mac(d.get("mac")),
                    "ip": _first(d, "ip", "ipAddress"), "model": _first(d, "model", "showModel", "modelName"),
                    "type": _first(d, "type", "deviceType"), "status": _status(d),
                    "clients": _first(d, "clientNum", "clients", default=0),
                    "uptime": _first(d, "uptimeLong", "uptime"), "firmware": _first(d, "firmwareVersion", "version")})
    return out


def clients(code: str, site: str) -> list[dict]:
    body = {"filters": {"active": True}, "sorts": {}, "pageSize": 500, "page": 1}
    try:
        rows = _rows(call(code, "POST", P_CLIENTS, body, site=site))
    except OmadaError:  # older controllers: v1 GET list
        rows = _rows(call(code, "GET", P_CLIENTS_V1, site=site))
    out = []
    for c in rows:
        if c.get("active") is False:
            continue
        out.append({"mac": norm_mac(c.get("mac")), "name": _first(c, "name", "hostName", "hostname"),
                    "host": _first(c, "hostName", "hostname"), "ip": _first(c, "ip", "ipAddress"),
                    "ssid": _first(c, "ssid", "ssidName"), "ap": _first(c, "apName", "deviceName"),
                    "ap_mac": norm_mac(_first(c, "apMac", "deviceMac")),
                    "signal": _first(c, "signalLevel", "rssi", "signal"), "rssi": c.get("rssi"),
                    "down": _first(c, "trafficDown", "downPacket", "downloadTraffic", default=0),
                    "up": _first(c, "trafficUp", "upPacket", "uploadTraffic", default=0),
                    "uptime": _first(c, "uptime", "connectedTime", "activity"),
                    "wireless": c.get("wireless", True), "blocked": bool(c.get("block") or c.get("blocked"))})
    return out


def ssids(code: str, site: str) -> list[dict]:
    out = []
    for w in _rows(call(code, "GET", P_WLANS, site=site)):
        wlan_id = _first(w, "wlanId", "id")
        for s in _rows(call(code, "GET", P_SSIDS, site=site, wlan=wlan_id)):
            en = _first(s, "ssidEnable", "enable", "enabled")
            out.append({"id": _first(s, "ssidId", "id"), "name": s.get("name"), "wlan_id": wlan_id,
                        "wlan": w.get("name"), "enabled": True if en is None else bool(en)})
    return out


def set_ssid(code: str, site: str, ssid_id: str, enable: bool) -> None:
    call(code, "PATCH", P_SSID_ENABLE, {"ssidEnable": bool(enable)}, site=site, ssid=ssid_id)
    invalidate(f"ssids:{code}:{site}")


def client_cmd(code: str, site: str, mac: str, cmd: str) -> None:
    if cmd not in ("block", "unblock", "reconnect"):
        raise OmadaError("Unknown command")
    call(code, "POST", P_CLIENT_CMD, {}, site=site, mac=omada_mac(mac), cmd=cmd)
    invalidate(f"clients:{code}:{site}")
