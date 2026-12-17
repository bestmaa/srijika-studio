export const pythonIdentitySessions = String.raw`"""Short-lived browser sessions with rotating tokens and live account state."""

from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta, timezone
import re
from secrets import token_hex
from time import time_ns

from ._identity_auth import Problem, User, digest, matches, record, signed, stamp, text, username
from ._identity_db import Transaction
from .runtime import Reply, Request, Row

AGE = 8 * 3600


@dataclass(frozen=True)
class SessionReply(Reply):
    cookie: str = field(repr=False)


def session_values(request: Request) -> list[str]:
    parts = (p.lstrip(" \t") for p in request.headers.get("cookie", "").split(";"))
    return [p[11:] for p in parts if p.startswith("sj_session=")]


def _token(request: Request) -> str:
    values = session_values(request)
    if len(values) != 1 or not re.fullmatch("[a-f0-9]{64}", values[0]):
        return ""
    return values[0]


def current(tx: Transaction, request: Request) -> User | None:
    value = _token(request)
    if not value:
        return None
    row = tx.one(
        "SELECT a.id,a.username,a.owner,s.expires FROM srijika_data.sessions s "
        "JOIN srijika_data.accounts a ON a.id=s.account WHERE s.digest=? AND a.active=1",
        digest(value),
    )
    if not row or type(row[3]) is not str or not re.fullmatch("[0-9]{1,19}", row[3]):
        return None
    if int(row[3]) <= time_ns() // 1_000_000:
        return None
    return User(str(row[0]), str(row[1]), row[2] == 1)


def _cookie(token: str, local: bool) -> str:
    age = AGE if token else 0
    flags = f"; HttpOnly; SameSite=Strict; Path=/; Max-Age={age}"
    return "sj_session=" + token + flags + ("" if local else "; Secure")


def _remove(tx: Transaction, request: Request) -> None:
    value = _token(request)
    if value:
        tx.execute("DELETE FROM srijika_data.sessions WHERE digest=?", digest(value))


def login(tx: Transaction, request: Request, body: Row, local: bool) -> Reply:
    row = tx.one(
        "SELECT id,username,owner,active,verifier FROM srijika_data.accounts WHERE username=? FOR UPDATE",
        username(body),
    )
    subject = str(row[0]) if row else "unknown"
    attempts = tx.all(
        "SELECT id FROM srijika_data.activity WHERE event='auth.denied' AND subject=? AND created>? LIMIT 8",
        subject, stamp(datetime.now(timezone.utc) - timedelta(minutes=5)),
    )
    if len(attempts) >= 8:
        raise Problem(429, "Try again in five minutes.")
    if not matches(text(body, "password", 256), str(row[4]) if row else "") or not row or row[3] != 1:
        record(tx, "anonymous", "auth.denied", subject)
        return Reply(401, {"error": "Invalid login."})
    _remove(tx, request)
    token = token_hex(32)
    tx.execute(
        "INSERT INTO srijika_data.sessions(account,digest,expires) VALUES(?,?,?)",
        subject, digest(token), str(time_ns() // 1_000_000 + AGE * 1000),
    )
    record(tx, subject, "auth.sign-in", subject)
    member = User(subject, str(row[1]), row[2] == 1)
    return SessionReply(200, {"data": asdict(member)}, _cookie(token, local))


def logout(tx: Transaction, request: Request, user: User | None, local: bool) -> Reply:
    actor = signed(user).id
    _remove(tx, request)
    record(tx, actor, "auth.sign-out", actor)
    return SessionReply(200, {"data": None}, _cookie("", local))
`;
