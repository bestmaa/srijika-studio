export const inventory = {
  '__init__.py': String.raw`from srijika_service.identity import Problem
from .._access import Access
from ._stock import insert, label, quantity


def balance(access: Access, sku: str, location: str) -> int:
    access.check("inventory.read", label(location))
    return quantity(access.tx, label(sku), location)


def move(access: Access, ticket: str, sku: str, location: str, delta: int) -> None:
    actor = access.check("inventory.write", label(location))
    if type(delta) is not int or not delta or not -(2**31) <= delta < 2**31:
        raise Problem(400, "Invalid movement.")
    kind = "receipt" if delta > 0 else "consume"
    sql = "SELECT actor,sku,location,kind,amount FROM srijika_data.stock_moves WHERE ticket=?"
    prior = access.tx.one(sql, label(ticket))
    if prior is not None:
        if prior != (actor.id, sku, location, kind, delta):
            raise Problem(409, "Conflicting ticket.")
        return
    if not 0 <= quantity(access.tx, label(sku), location) + delta < 2**31:
        raise Problem(409, "Insufficient or excess stock.")
    insert(access.tx, ticket, actor.id, sku, location, kind, delta)
`,
  '_stock.py': String.raw`from datetime import datetime, timezone
import json

from srijika_service.identity import Problem, Transaction, text


def label(value: str) -> str:
    return text({"label": value}, "label", 128)


def quantity(tx: Transaction, sku: str, location: str) -> int:
    known = "SELECT sku FROM srijika_data.stock_items WHERE sku=? AND "
    if not tx.one(known + "EXISTS (SELECT 1 FROM srijika_data.stock_locations WHERE name=?)", sku, location):
        raise Problem(404, "Unknown stock item or location.")
    sql = "SELECT COALESCE(SUM(CASE WHEN location=? THEN amount ELSE -amount END),0) "
    sql += "FROM srijika_data.stock_moves WHERE sku=? AND (location=? OR other=?)"
    row = tx.one(sql, location, sku, location, location)
    if not row or type(row[0]) is not int:
        raise Problem(500, "Invalid balance.")
    return row[0]


def insert(tx: Transaction, ticket: str, actor: str, sku: str, place: str, kind: str, delta: int) -> None:
    details = json.dumps([kind, actor, sku, place, None, abs(delta), None], separators=(",", ":"), ensure_ascii=False)
    sql = "INSERT INTO srijika_data.stock_moves(ticket,actor,sku,location,kind,amount,details,created) "
    now = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    tx.execute(sql + "VALUES(?,?,?,?,?,?,?,?)", ticket, actor, sku, place, kind, delta, details, now)
`,
};
