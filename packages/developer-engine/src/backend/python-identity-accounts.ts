export const pythonIdentityAccounts = String.raw`"""Browser setup, one-use recovery and owner password resets."""

from dataclasses import asdict
import hmac
from pathlib import Path
from secrets import token_hex

from ._identity_auth import (
    Problem, User, data, digest, record, require_owner, revoke, text, username, verifier,
)
from ._identity_db import Transaction
from ._identity_proof import installation
from .runtime import Reply, Row


def _recovery(tx: Transaction, account: str, secret: str) -> str:
    key = token_hex(32)
    tx.execute(
        "INSERT INTO srijika_data.recoverykeys(account,digest) VALUES(?,?) "
        "ON CONFLICT(account) DO UPDATE SET digest=excluded.digest",
        account, digest(key + ":" + secret),
    )
    return key


def setup(tx: Transaction, root: Path, body: Row | None) -> Reply:
    needed = tx.one("SELECT id FROM srijika_data.accounts LIMIT 1") is None
    if body is None:
        if needed:
            installation(root)
        return data({"setup": needed})
    if not needed:
        raise Problem(409, "Owner already configured.")
    installation(root, text(body, "setup", 512))
    name, secret = username(body), verifier(body)
    row = tx.one(
        "INSERT INTO srijika_data.accounts(username,verifier,active,owner) "
        "SELECT ?,?,1,1 WHERE NOT EXISTS(SELECT 1 FROM srijika_data.accounts) RETURNING id",
        name, secret,
    )
    if row is None:
        raise Problem(409, "Owner already configured.")
    tx.execute("INSERT INTO srijika_data.departments(name) VALUES('global') ON CONFLICT(name) DO NOTHING")
    user = User(str(row[0]), name, True)
    key = _recovery(tx, user.id, secret)
    record(tx, "setup", "auth.bootstrap", user.id)
    return data({**asdict(user), "recovery": key})


def recover(tx: Transaction, body: Row, user: User | None) -> Reply:
    supplied = text(body, "recovery", 128)
    row = tx.one(
        "SELECT a.id,a.verifier,k.digest FROM srijika_data.accounts a "
        "JOIN srijika_data.recoverykeys k ON k.account=a.id "
        "WHERE a.username=? AND a.owner=1 AND a.active=1 FOR UPDATE", username(body),
    )
    if not row or not hmac.compare_digest(str(row[2]), digest(supplied + ":" + str(row[1]))):
        raise Problem(403, "Invalid recovery details.")
    account, secret = str(row[0]), verifier(body)
    tx.execute("UPDATE srijika_data.accounts SET verifier=? WHERE id=?", secret, account)
    revoke(tx, account)
    key = _recovery(tx, account, secret)
    record(tx, user.id if user else "setup", "auth.recover", account)
    return data({"recovery": key})


def reset(tx: Transaction, body: Row, user: User | None) -> Reply:
    owner = require_owner(user)
    row = tx.one(
        "SELECT id,username,owner,active FROM srijika_data.accounts WHERE username=? FOR UPDATE",
        text(body, "username", 128),
    )
    if not row:
        raise Problem(404, "Unknown account.")
    subject = User(str(row[0]), str(row[1]), row[2] == 1)
    tx.execute("UPDATE srijika_data.accounts SET verifier=? WHERE id=?", verifier(body), subject.id)
    revoke(tx, subject.id)
    record(tx, owner.id, "auth.reset", subject.id)
    return data({**asdict(subject), "active": row[3] == 1})
`;
