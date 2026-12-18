export const pythonIdentityAuth = String.raw`"""Shared account checks and audit primitives."""

from dataclasses import dataclass
from datetime import datetime, timezone
from hashlib import scrypt, sha256
import hmac
import re
from secrets import token_hex
from threading import BoundedSemaphore
from uuid import uuid4

from ._identity_db import Transaction
from .runtime import Failure, Reply, Row

_slots = BoundedSemaphore(4)


@dataclass(frozen=True)
class User:
    id: str
    username: str
    owner: bool


class Problem(Failure):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(status)
        self.message = message


def data(value: object) -> Reply:
    return Reply(200, {"data": value})


def signed(user: User | None) -> User:
    if user is None:
        raise Problem(401, "Sign in first.")
    return user


def require_owner(user: User | None) -> User:
    member = signed(user)
    if not member.owner:
        raise Problem(403, "Owner required.")
    return member


def text(body: Row, key: str, limit: int) -> str:
    value = body.get(key)
    if type(value) is not str or not value.strip() or any(ord(c) < 32 for c in value):
        raise Problem(400, "Invalid " + key)
    try:
        if len(value.encode("utf-16-le")) > limit * 2:
            raise Problem(400, "Invalid " + key)
    except UnicodeError:
        raise Problem(400, "Invalid " + key) from None
    return value


def username(body: Row) -> str:
    name = text(body, "username", 64)
    if not re.fullmatch("[A-Za-z][A-Za-z0-9._-]*", name):
        raise Problem(400, "Invalid request.")
    return name.lower()


def digest(value: str) -> str:
    return sha256(value.encode("utf-8")).hexdigest()


def _derive(password: str, salt: str) -> str:
    with _slots:
        return scrypt(password.encode("utf-8"), salt=salt.encode("ascii"), n=16384, r=8, p=1, dklen=64).hex()


def verifier(body: Row) -> str:
    password = text(body, "password", 256)
    if len(password.encode("utf-16-le")) < 24:
        raise Problem(400, "Use 12 to 256 characters.")
    salt = token_hex(24)
    return salt + ":" + _derive(password, salt)


def matches(password: str, stored: str) -> bool:
    valid = re.fullmatch(r"[0-9a-fA-F]{48}:[0-9a-f]{128}", stored) is not None
    salt, _, expected = stored.partition(":")
    actual = _derive(password, salt if valid else "0" * 48)
    return valid and hmac.compare_digest(expected, actual)


def stamp(instant: datetime) -> str:
    return instant.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def record(tx: Transaction, actor: str, event: str, subject: str) -> None:
    tx.execute(
        "INSERT INTO srijika_data.activity(actor,event,subject,created,correlation) VALUES(?,?,?,?,?)",
        actor, event, subject, stamp(datetime.now(timezone.utc)), str(uuid4()),
    )


def revoke(tx: Transaction, account: str) -> None:
    tx.execute("DELETE FROM srijika_data.sessions WHERE account=?", account)
`;
