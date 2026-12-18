export const settings = {
  '__init__.py': String.raw`from srijika_service.identity import Problem
from .._access import Access
from ._cache import Cache as Cache, cache_key, load, store
from ._values import defaults, valid


def read(access: Access, cache: Cache | None = None) -> dict[str, str]:
    owner = access.check()
    rows = access.tx.all("SELECT name,value FROM srijika_data.settings ORDER BY name LIMIT 7")
    key = cache_key(owner.id, rows)
    if (result := load(cache, key)) is not None:
        return result
    values = defaults.copy()
    for name, value in rows:
        if type(name) is not str or type(value) is not str or not valid(name, value):
            raise Problem(500, "Invalid stored setting.")
        values[name] = value
    store(cache, key, values)
    return values


def save(access: Access, name: str, value: str) -> None:
    access.check()
    if not valid(name, value):
        raise Problem(400, "Invalid setting.")
    sql = "INSERT INTO srijika_data.settings(name,value) VALUES(?,?) "
    access.tx.execute(sql + "ON CONFLICT(name) DO UPDATE SET value=excluded.value", name, value)
`,
  '_values.py': String.raw`import re
from urllib.parse import urlsplit

defaults = {"name": "My restaurant", "logo": "", "palette": "#154f43",
            "font": "system-ui", "theme": "light", "navigation": "sidebar"}
choices = {"font": ("system-ui", "serif", "monospace"), "theme": ("light", "dark", "system"),
           "navigation": ("sidebar", "compact", "top")}


def valid(key: str, value: str) -> bool:
    if type(key) is not str or type(value) is not str or re.search(r"[\x00-\x1f\x7f-\x9f]", value):
        return False
    if key == "name":
        return bool(value.strip()) and len(value) <= 80
    if key == "palette":
        return re.fullmatch("#[a-fA-F0-9]{6}", value) is not None
    if key != "logo":
        return value in choices.get(key, ())
    if not value:
        return True
    if len(value) > 1024 or "\\" in value or not re.match(r"(?:https://|/)[a-z0-9]", value, re.I):
        return False
    try:
        url = urlsplit(value)
        return not url.scheme or (bool(url.hostname) and url.username is None and url.password is None)
    except ValueError:
        return False
`,
  '_cache.py': String.raw`from hashlib import sha256
import json
from typing import Protocol
from ._signature import encode, decode


class Cache(Protocol):
    def read(self, key: str) -> str | None: ...
    def write(self, key: str, value: str, ttl_ms: int) -> None: ...


def cache_key(actor: str, rows: list[tuple[object, ...]]) -> str:
    return "settings:" + sha256(json.dumps([actor, rows]).encode()).hexdigest()


def load(cache: Cache | None, key: str) -> dict[str, str] | None:
    if cache is not None:
        try:
            return decode(key, cache.read(key))
        except Exception:
            pass
    return None


def store(cache: Cache | None, key: str, values: dict[str, str]) -> None:
    if cache is not None:
        try:
            cache.write(key, encode(key, values), 5000)
        except Exception:
            pass
`,
  '_signature.py': String.raw`import hmac
import json
from secrets import token_bytes
from time import monotonic
from typing import cast

_secret = token_bytes(32)


def signature(key: str, body: str) -> str:
    return hmac.digest(_secret, (key + "\0" + body).encode(), "sha256").hex()


def encode(key: str, values: dict[str, str]) -> str:
    body = json.dumps([monotonic() + 5, values])
    return signature(key, body) + ":" + body


def decode(key: str, value: str | None) -> dict[str, str] | None:
    if not value or len(value) > 16384:
        return None
    supplied, _, body = value.partition(":")
    if not hmac.compare_digest(signature(key, body), supplied):
        return None
    expiry, saved = cast(tuple[float, dict[str, str]], json.loads(body))
    return saved if monotonic() < expiry else None
`,
};
