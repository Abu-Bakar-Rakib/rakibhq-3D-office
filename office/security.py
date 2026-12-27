"""LAN IP detection, salted PIN hashing, and session cookie authentication."""
import hashlib
import hmac
import secrets
import socket

from . import db as store

AUTH_COOKIE = "rakibhq_auth"
_SESSIONS = set()


def get_lan_ip():
    """Best-effort local LAN IPv4 lookup without transmitting packets."""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def hash_pin(pin, salt=None):
    if salt is None:
        salt = secrets.token_hex(8)
    dk = hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), salt.encode("utf-8"), 60000).hex()
    return f"{salt}${dk}"


def verify_pin_value(pin, stored_hash):
    if not isinstance(pin, str) or not stored_hash or "$" not in stored_hash:
        return False
    salt, expected = stored_hash.split("$", 1)
    candidate = hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), salt.encode("utf-8"), 60000).hex()
    return hmac.compare_digest(candidate, expected)


def set_network_settings(bind_mode=None, pin=None, clear_pin=False):
    updates = {}
    if bind_mode is not None:
        if bind_mode not in ("localhost", "lan"):
            raise ValueError("bind_mode must be 'localhost' or 'lan'")
        updates["bind_mode"] = bind_mode
    if clear_pin:
        updates["pin_hash"] = ""
        _SESSIONS.clear()
    elif isinstance(pin, str) and pin.strip():
        p = pin.strip()
        if len(p) < 4:
            raise ValueError("PIN must be at least 4 characters")
        updates["pin_hash"] = hash_pin(p)
        _SESSIONS.clear()
    if updates:
        store.update_config(updates)
        store.log_activity("Boss updated network / PIN settings")
    return get_network_status()


def is_pin_required():
    cfg = store.load_config()
    return bool(cfg.get("pin_hash"))


def get_network_status():
    cfg = store.load_config()
    bind_mode = cfg.get("bind_mode", "localhost")
    lan_ip = get_lan_ip()
    return {
        "bind_mode": bind_mode,
        "bind_host": "0.0.0.0" if bind_mode == "lan" else "127.0.0.1",
        "lan_url": f"http://{lan_ip}:8000",
        "pin_enabled": bool(cfg.get("pin_hash")),
    }


def _extract_cookie(cookie_header, name):
    if not cookie_header:
        return ""
    for part in cookie_header.split(";"):
        if "=" in part:
            k, v = part.strip().split("=", 1)
            if k == name:
                return v
    return ""


def is_authorized(headers):
    """Return True if no PIN is configured OR request carries valid PIN header / session cookie."""
    cfg = store.load_config()
    pin_hash = cfg.get("pin_hash", "")
    if not pin_hash:
        return True
    pin_hdr = headers.get("X-RakibHQ-Pin", "")
    if pin_hdr and verify_pin_value(pin_hdr, pin_hash):
        return True
    tok = _extract_cookie(headers.get("Cookie", ""), AUTH_COOKIE)
    return bool(tok and tok in _SESSIONS)


def create_session_for_pin(pin):
    cfg = store.load_config()
    pin_hash = cfg.get("pin_hash", "")
    if not pin_hash:
        return None
    if not verify_pin_value(pin, pin_hash):
        return None
    tok = secrets.token_hex(24)
    _SESSIONS.add(tok)
    return tok
