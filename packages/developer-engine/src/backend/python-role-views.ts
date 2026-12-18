export const pythonRoleViews = String.raw`"""Project only operations and fields visible to the current account."""

from collections.abc import Callable, Mapping
from datetime import datetime
from hashlib import sha256
from json import dumps
import re
from typing import TypeAlias

from ._identity_auth import Problem, stamp
from ._identity_db import Transaction
from ._validation import identifier
from .runtime import Failure, Route, Row, Scope

Fields: TypeAlias = dict[str, Row]
Visible: TypeAlias = dict[str, dict[str, Fields]]


def _column(name: str) -> str:
    if not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_]*", name):
        raise Failure(500)
    return '"' + name + '"'


def _visible(tx: Transaction, route: Route, key: str, scope: Scope) -> bool:
    columns = list(scope.where)
    projection = ",".join(map(_column, columns)) or "id"
    table = tx.table(route.resource)
    values = tx.one(
        "SELECT " + projection + " FROM " + table + " WHERE id=?", key,
    )
    if values is None:
        return False
    for name, value in zip(columns, values):
        if isinstance(value, datetime):
            value = stamp(value)
        if value != scope.where[name]:
            return False
    return True


def _fields(route: Route, scope: Scope) -> Fields:
    result: Fields = {}
    for key, field in route.fields.items():
        if field.private:
            continue
        read = scope.readable is None or key in scope.readable
        write = (route.operation in ("create", "update") and field.writable and not field.primary
                 and key not in scope.where and (scope.writable is None or key in scope.writable))
        if read or write:
            result[key] = {
                "type": field.kind, "nullable": not (field.primary or field.required),
                "writable": field.writable, "filter": read and field.filter, "sort": read and field.sort,
                "read": read, "write": write,
            }
    return result


def capabilities(
    tx: Transaction, query: Row, routes: tuple[Route, ...], allowed: Callable[[Route], bool],
    scope_for: Callable[[Route, str], Scope],
) -> Visible:
    resource, key = str(query.get("resource", "")), str(query.get("id", ""))
    if (key and not resource) or (resource and not any(r.resource == resource for r in routes)):
        raise Problem(404, "Unknown record or resource.")
    if key:
        try:
            key = identifier(key)
        except Failure:
            raise Problem(404, "Unknown record or resource.") from None
    result: Visible = {}
    for route in routes:
        canonical = "/api/" + route.resource
        if route.operation not in ("list", "create"):
            canonical += "/:id"
        if route.action:
            canonical += "/" + route.operation
        if route.path != canonical or (resource and route.resource != resource) or not allowed(route):
            continue
        record = key if "/:id" in route.path else ""
        try:
            scope = scope_for(route, record)
        except Failure as error:
            if error.status == 403:
                continue
            raise
        if record and not _visible(tx, route, record, scope):
            continue
        result.setdefault(route.resource, {})[route.operation] = _fields(route, scope)
    return result


def graph(visible: Visible, apps: Mapping[str, tuple[str, ...]]) -> Row:
    nodes: dict[str, Row] = {}
    edges: set[tuple[str, str, str]] = set()

    def node(key: str, kind: str, label: str, app: str = "") -> str:
        nodes[key] = {"id": key, "kind": kind, "label": label}
        if app:
            nodes[key]["app"] = app
        return key

    for name, operations in visible.items():
        node(name, "resource", name)
        for op, fields in operations.items():
            label = name + "." + op
            action = node(name + "/operation/" + op, "operation", name + " · " + op)
            client = node(name + "/client/" + op, "client", label)
            grant = node(name + "/grant/" + op, "grant", label + " access")
            contract = node(name + "/contract/" + op, "contract", label + " contract")
            edges.add((action, grant, "Checks route access"))
            edges.add((contract, action, "Describes operation"))
            edges.add((client, contract, "Uses public contract"))
            edges.add((client, action, "Calls operation"))
            edges.add((action, name, "Registered on resource"))
            for app, calls in apps.items():
                if client in calls:
                    screen = node("screen/" + app + "/" + name, "screen", app + " · " + name, app)
                    edges.add((screen, client, "Uses published client"))
            for field, spec in fields.items():
                item = node(name + "/field/" + field, "field", name + "." + field)
                if op != "delete" and spec["read"]:
                    edges.add((action, item, "May return field"))
                if spec["write"]:
                    edges.add((action, item, "Validates writable input"))
                if op == "list" and spec["filter"]:
                    lookup = node(name + "/filter/" + field, "filter", name + "." + field + " filter")
                    edges.add((lookup, item, "Filters field"))
                    edges.add((action, lookup, "Accepts filter"))
    view: Row = {
        "nodes": [nodes[key] for key in sorted(nodes)],
        "edges": [{"from": a, "to": b, "reason": reason} for a, b, reason in sorted(edges)],
    }
    view["revision"] = sha256(dumps(view, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()
    return view
`;
