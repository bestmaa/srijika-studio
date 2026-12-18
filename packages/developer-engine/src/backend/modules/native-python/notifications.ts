export const notifications = {
  '__init__.py': String.raw`from srijika_service.identity import Problem
from .._access import Access, identifier as canonical
from ._notice import enabled, enqueue as enqueue
from ._outbox import Queue as Queue, Delivery as Delivery, publish as publish


def deliver(access: Access, sender: Delivery, identifier: str) -> str:
    access.check("notifications.deliver")
    identifier = canonical(identifier)
    sql = "SELECT recipient,message,attempts FROM srijika_data.notifications "
    row = access.tx.one(sql + "WHERE id=? AND delivery='queued' FOR UPDATE", identifier)
    if not row:
        return "idle"
    recipient, message, attempts = row
    if type(recipient) is not str or type(message) is not str or type(attempts) is not int:
        raise Problem(500, "Invalid notice.")
    state = "skipped"
    if enabled(access.tx, recipient):
        try:
            sender.send(recipient, message, identifier)
            state = "sent"
        except Exception:
            attempts += 1
            state = "failed" if attempts >= 3 else "queued"
    sql = "UPDATE srijika_data.notifications SET delivery=?,attempts=? WHERE id=?"
    access.tx.execute(sql, state, attempts, identifier)
    return state
`,
  '_notice.py': String.raw`from datetime import datetime, timezone
import json

from srijika_service.identity import Problem, Transaction, text
from .._access import Access, identifier


def enabled(tx: Transaction, recipient: str) -> bool:
    sql = "SELECT id FROM srijika_data.accounts WHERE id=? AND active=1 AND "
    sql += "NOT EXISTS (SELECT 1 FROM srijika_data.subscriptions WHERE account=? AND enabled=0)"
    return tx.one(sql, recipient, recipient) is not None


def enqueue(access: Access, recipient: str, event: str, message: str) -> str | None:
    access.check("notifications.send")
    text({"event": event}, "event", 128)
    text({"message": message}, "message", 512)
    recipient = identifier(recipient)
    key = json.dumps([recipient, event], separators=(",", ":"), ensure_ascii=False)
    row = access.tx.one("SELECT id,message FROM srijika_data.notifications WHERE dedup=?", key)
    if row:
        if row[1] != message:
            raise Problem(409, "Conflicting event.")
        return str(row[0])
    if not enabled(access.tx, recipient):
        return None
    sql = "INSERT INTO srijika_data.notifications(dedup,recipient,message,created,seen,delivery,attempts) "
    now = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    saved = access.tx.one(sql + "VALUES(?,?,?,?,0,'queued',0) RETURNING id", key, recipient, message, now)
    if not saved:
        raise Problem(500, "Invalid notice.")
    return str(saved[0])
`,
  '_outbox.py': String.raw`from typing import Protocol

from srijika_service.identity import Store, User
from srijika_service.roles import Roles
from .._access import Access


class Delivery(Protocol):
    def send(self, recipient: str, message: str, identifier: str) -> None: ...


class Queue(Protocol):
    def enqueue(self, identifier: str) -> None: ...


def publish(db: Store, roles: Roles, user: User | None, queue: Queue, *, limit: int = 100) -> int:
    """Run on a fresh transaction after commit. Publishers must deduplicate by ID."""
    if type(limit) is not int or not 1 <= limit <= 100:
        raise ValueError("Expected a limit from 1 through 100.")
    sql = "SELECT id FROM srijika_data.notifications WHERE delivery='queued' ORDER BY created,id LIMIT ?"
    with db.identity_transaction() as tx:
        Access(tx, roles, user).check("notifications.deliver")
        rows = tx.all(sql, limit)
    for row in rows:
        queue.enqueue(str(row[0]))
    return len(rows)
`,
};
