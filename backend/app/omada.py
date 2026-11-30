"""TP-Link Omada Open API client (cloud "northbound" controller, client-credentials mode).

Setup in Omada Central: Global View > Settings > Platform Integration > Open API > Add New App,
mode "Client", role Administrator (Viewer is enough for read-only, but SSID on/off and block need admin),
with access to the BLR and HYD sites. Put the shown values in .env:

  OMADA_URL            Interface access address, e.g. https://aps1-omada-northbound.tplinkcloud.com
  OMADA_ID             Omada ID (omadacId)
  OMADA_CLIENT_ID      Client ID
  OMADA_CLIENT_SECRET  Client secret

Paths follow the Open API as used by public cloud integrations; the controller's own reference is at
<OMADA_URL>/doc.html. Every call returns the envelope {errorCode, msg, result}; errorCode 0 = success.
"""
import json
import logging
import threading
import time
import urllib.error
import urllib.request

from .config import get_settings

log = logging.getLogger(__name__)
TIMEOUT = 10
_lock = threading.Lock()
_token: dict = {"value": None, "expires": 0.0}
_cache: dict[str, tuple[float, object]] = {}
TOKEN_ERRORS = {-1200, -44112, -44113, -44116}

# Paths (relative to OMADA_URL). {cid} = omadacId, {site} = siteId.
P_TOKEN = "/openapi/authorize/token?grant_type=client_credentials"
P_SITES = "/openapi/v1/{cid}/sites?page=1&pageSize=1000"
P_DEVICES = "/openapi/v1/{cid}/sites/{site}/devices?page=1&pageSize=1000"
P_CLIENTS = "/openapi/v2/{cid}/sites/{site}/clients"
P_WLANS = "/openapi/v1/{cid}/sites/{site}/wireless-network/wlans"
P_SSIDS = "/openapi/v1/{cid}/sites/{site}/wireless-network/wlans/{wlan}/ssids?page=1&pageSize=100"
P_SSID_ENABLE = "/openapi/v1/{cid}/sites/{site}/wireless-network/ssids/{ssid}/enable"
P_CLIENT_CMD = "/openapi/v1/{cid}/sites/{site}/clients/{mac}/{cmd}"  # cmd = block | unblock | reconnect


class OmadaError(RuntimeError):
    pass


def configured() -> bool:
    s = get_settings()
    return bool(s.omada_url and s.omada_id and s.omada_client_id and s.omada_client_secret)


def _http(method: str, url: str, body: dict | None = None, token: str | None = None) -> dict:
    headers = {"Accept": "application/json"}
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"AccessToken={token}"
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            return json.loads(r.read().decode("utf-8", "replace") or "{}")
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read().decode("utf-8", "replace"))
        except ValueError:
            raise OmadaError(f"HTTP {e.code} from Omada") from None
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise OmadaError(f"cannot reach Omada: {getattr(e, 'reason', e)}") from None
    except ValueError:
        raise OmadaError("Omada returned invalid JSON") from None


def _get_token(force: bool = False) -> str:
    s = get_settings()
    with _lock:
        if not force and _token["value"] and time.time() < _token["expires"]:
            return _token["value"]
        env = _http("POST", s.omada_url.rstrip("/") + P_TOKEN,
                    {"omadacId": s.omada_id, "client_id": s.omada_client_id, "client_secret": s.omada_client_secret})
        if env.get("errorCode") != 0 or not (env.get("result") or {}).get("accessToken"):
            raise OmadaError(f"Omada login failed ({env.get('errorCode')}): {env.get('msg')}")
        res = env["result"]
        _token["value"] = res["accessToken"]
        _token["expires"] = time.time() + max(60, int(res.get("expiresIn") or 7200) - 300)
        return _token["value"]


def call(method: str, path: str, body: dict | None = None, **fmt) -> object:
    """Call an Open API path; returns envelope['result']. Re-authenticates once on token errors."""
    if not configured():
        raise OmadaError("Omada Open API is not configured (OMADA_* in .env)")
    s = get_settings()
    url = s.omada_url.rstrip("/") + path.format(cid=s.omada_id, **fmt)
    for attempt in (1, 2):
        env = _http(method, url, body, _get_token(force=attempt == 2))
        code = env.get("errorCode")
        if code in TOKEN_ERRORS and attempt == 1:
            continue
        if code != 0:
            raise OmadaError(f"Omada error {code}: {env.get('msg')}")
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


def sites() -> list[dict]:
    return [{"id": _first(s, "siteId", "id"), "name": s.get("name")} for s in _rows(call("GET", P_SITES))]


def devices(site: str) -> list[dict]:
    out = []
    for d in _rows(call("GET", P_DEVICES, site=site)):
        out.append({"name": _first(d, "name", "deviceName", default="-"), "mac": norm_mac(d.get("mac")),
                    "ip": _first(d, "ip", "ipAddress"), "model": _first(d, "model", "showModel", "modelName"),
                    "type": _first(d, "type", "deviceType"), "status": _status(d),
                    "clients": _first(d, "clientNum", "clients", default=0),
                    "uptime": _first(d, "uptimeLong", "uptime"), "firmware": _first(d, "firmwareVersion", "version")})
    return out


def clients(site: str) -> list[dict]:
    body = {"filters": {"active": True}, "sorts": {}, "pageSize": 500, "page": 1}
    out = []
    for c in _rows(call("POST", P_CLIENTS, body, site=site)):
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


def ssids(site: str) -> list[dict]:
    out = []
    for w in _rows(call("GET", P_WLANS, site=site)):
        wlan_id = _first(w, "wlanId", "id")
        for s in _rows(call("GET", P_SSIDS, site=site, wlan=wlan_id)):
            en = _first(s, "ssidEnable", "enable", "enabled")
            out.append({"id": _first(s, "ssidId", "id"), "name": s.get("name"), "wlan_id": wlan_id,
                        "wlan": w.get("name"), "enabled": True if en is None else bool(en)})
    return out


def set_ssid(site: str, ssid_id: str, enable: bool) -> None:
    call("PATCH", P_SSID_ENABLE, {"ssidEnable": bool(enable)}, site=site, ssid=ssid_id)
    invalidate(f"ssids:{site}")


def client_cmd(site: str, mac: str, cmd: str) -> None:
    if cmd not in ("block", "unblock", "reconnect"):
        raise OmadaError("Unknown command")
    call("POST", P_CLIENT_CMD, {}, site=site, mac=omada_mac(mac), cmd=cmd)
    invalidate(f"clients:{site}")
