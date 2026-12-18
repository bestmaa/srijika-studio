export const pythonTeam = String.raw`"""Team changes run inside the identity transaction and its cross-host lock."""

from datetime import datetime
from typing import cast

from ._identity_auth import (
    Problem, User, data, record, require_owner, revoke, signed, stamp, text, username, verifier,
)
from ._identity_db import Transaction
from .runtime import Reply, Row


def _value(field: object) -> object:
    return stamp(field) if isinstance(field, datetime) else field


def _rows(tx: Transaction, names: str, sql: str, *params: object) -> list[Row]:
    return [
        dict(zip(names.split(), map(_value, row), strict=True))
        for row in tx.all(sql, *params)
    ]


def _names(values: object, limit: int) -> list[str]:
    if not isinstance(values, list):
        raise Problem(400, "Invalid request.")
    entries = cast(list[object], values)
    if len(entries) > limit or any(type(v) is not str for v in entries):
        raise Problem(400, "Invalid request.")
    return list(dict.fromkeys(cast(list[str], entries)))


def _accounts(tx: Transaction, action: str, body: Row, user: User) -> Reply:
    if action == "list":
        return data([
            {"id": uid, "username": name, "owner": owner == 1, "active": active == 1}
            for uid, name, owner, active in tx.all(
                "SELECT id,username,owner,active FROM srijika_data.accounts ORDER BY username"
            )
        ])
    name = username(body)
    if action == "create":
        created = tx.one(
            "INSERT INTO srijika_data.accounts(username,verifier,owner,active) VALUES(?,?,0,1) "
            "ON CONFLICT(username) DO NOTHING RETURNING id", name, verifier(body),
        )
        if not created:
            raise Problem(409, "Name already taken.")
        record(tx, user.id, "auth.create", str(created[0]))
        return data({"id": created[0], "username": name, "owner": False})
    value = body.get(action)
    if action not in ("active", "owner") or type(value) is not bool:
        raise Problem(400, "Invalid request.")
    target = tx.one(
        "SELECT id,owner,active FROM srijika_data.accounts WHERE username=? FOR UPDATE", name,
    )
    if not target:
        raise Problem(404, "Unknown account.")
    account = str(target[0])
    flags = {"owner": target[1] == 1, "active": target[2] == 1}
    if not value and all(flags.values()) and not tx.one(
        "SELECT id FROM srijika_data.accounts WHERE owner=1 AND active=1 AND id<>? LIMIT 1 FOR UPDATE",
        account,
    ):
        raise Problem(409, "Keep an active owner.")
    flags[action] = value
    tx.execute(
        "UPDATE srijika_data.accounts SET owner=?,active=? WHERE id=?",
        int(flags["owner"]), int(flags["active"]), account,
    )
    revoke(tx, account)
    record(tx, user.id, "auth." + action, account)
    return data({"id": account, "username": name, **flags})


def _matrix(tx: Transaction, user: User, query: Row) -> Reply:
    account = user.id
    if query.get("username"):
        require_owner(user)
        found = tx.one("SELECT id FROM srijika_data.accounts WHERE username=?", username(query))
        if not found:
            raise Problem(404, "Unknown account.")
        account = str(found[0])
    return data(_rows(
        tx, "department role permission",
        "SELECT d.name,r.name,p.code FROM srijika_data.memberships m "
        "JOIN srijika_data.departments d ON m.department=d.id JOIN srijika_data.roles r ON r.id=m.role "
        "JOIN srijika_data.permissions p ON p.role=r.id JOIN srijika_data.accounts a ON a.id=m.account "
        "WHERE a.id=? AND a.active=1 ORDER BY d.name,r.name,p.code", account,
    ))


def _assign(tx: Transaction, user: User, body: Row) -> Reply:
    target = tx.one(
        "SELECT a.id,d.id FROM srijika_data.accounts a CROSS JOIN srijika_data.departments d "
        "WHERE a.username=? AND a.active=1 AND d.name=?", username(body), text(body, "department", 128),
    )
    if not target:
        raise Problem(400, "Invalid request.")
    names = _names(body.get("roles"), 40)
    tx.execute("DELETE FROM srijika_data.memberships WHERE account=? AND department=?", *target)
    for name in names:
        role = tx.one("SELECT id FROM srijika_data.roles WHERE name=?", name)
        if not role:
            raise Problem(400, "Unknown role.")
        tx.execute(
            "INSERT INTO srijika_data.memberships(account,department,role) VALUES(?,?,?)",
            *target, role[0],
        )
    record(tx, user.id, "roles.assign", str(target[0]))
    return data({"roles": names})


def _save(tx: Transaction, user: User, action: str, body: Row, codes: tuple[str, ...]) -> Reply:
    name = text(body, "name", 128)
    if action == "department":
        created = tx.one(
            "INSERT INTO srijika_data.departments(name) VALUES(?) ON CONFLICT(name) DO NOTHING RETURNING id",
            name,
        )
    else:
        grants = _names(body.get("permissions"), len(codes))
        if not set(grants).issubset(codes):
            raise Problem(400, "Invalid request.")
        created = tx.one(
            "INSERT INTO srijika_data.roles(name) VALUES(?) "
            "ON CONFLICT(name) DO UPDATE SET name=excluded.name RETURNING id", name,
        )
        if created:
            tx.execute("DELETE FROM srijika_data.permissions WHERE role=?", created[0])
            for code in grants:
                tx.execute("INSERT INTO srijika_data.permissions(role,code) VALUES(?,?)", created[0], code)
    if not created:
        raise Problem(409, "Invalid request.")
    record(tx, user.id, "roles." + action, str(created[0]))
    return data({"id": created[0], "name": name})


def _audit(tx: Transaction, query: Row) -> Reply:
    keys = ("actor", "event", "subject", "correlation")
    filters = [key for key in keys if key in query]
    sql = "SELECT actor,event,subject,created,correlation FROM srijika_data.activity"
    if filters:
        sql += " WHERE " + " AND ".join(key + "=?" for key in filters)
    return data(_rows(
        tx, "actor event subject created correlation", sql + " ORDER BY created DESC,id LIMIT 1000",
        *(text(query, key, 128) for key in filters),
    ))


def team(
    tx: Transaction, member: User | None, path: str, body: Row, codes: tuple[str, ...], routes: list[Row],
) -> Reply:
    if path == "roles/matrix":
        return _matrix(tx, signed(member), body)
    user = require_owner(member)
    if path.startswith("auth/"):
        return _accounts(tx, path[5:], body, user)
    if path == "audit/list":
        return _audit(tx, body)
    if path == "roles/assign":
        return _assign(tx, user, body)
    if path in ("roles/department", "roles/role"):
        return _save(tx, user, path[6:], body, codes)
    if path != "roles/list":
        raise Problem(404, "Unknown route.")
    return data({
        "permissions": list(codes), "routes": routes,
        "departments": _rows(tx, "id name", "SELECT id,name FROM srijika_data.departments ORDER BY name"),
        "roles": _rows(tx, "id name", "SELECT id,name FROM srijika_data.roles ORDER BY name"),
        "memberships": _rows(tx, "id account role department",
                             "SELECT id,account,role,department FROM srijika_data.memberships"),
        "grants": _rows(tx, "id role code", "SELECT id,role,code FROM srijika_data.permissions"),
    })
`;
