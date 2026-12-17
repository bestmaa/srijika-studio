import { pythonTeam } from './python-team.js';
import { pythonRoleViews } from './python-role-views.js';

export const pythonRolesFiles: Record<string, string> = {
  '_team.py': pythonTeam,
  '_role_views.py': pythonRoleViews,
  'roles.py': String.raw`"""Live route grants, owner-managed teams and permission-filtered admin views."""

from collections.abc import Callable, Mapping, Sequence
import re
from typing import cast
from urllib.parse import parse_qsl

from ._identity_auth import Problem, User
from ._identity_db import Transaction
from ._role_views import capabilities, graph
from ._team import team
from .adapter import BoundService, Managed
from .model import ROUTES
from .runtime import Reply, Request, Route, Row

__all__ = ["Roles"]

_DEFAULT = (
    "files.read", "files.write", "notifications.send", "notifications.deliver",
    "reports.read", "reports.write", "inventory.read", "inventory.write",
)
_CANONICAL = {(route.resource, route.operation): route for route in ROUTES}
_ADMIN = "/api/_admin/"
_MODULE = "/api/_modules/"
_READ = ("auth/list", "roles/list", "roles/matrix", "audit/list")
_WRITE = ("auth/create", "auth/owner", "auth/active", "roles/assign", "roles/department", "roles/role")


def _query(query: str) -> Row:
    result: Row = {}
    try:
        for name, value in parse_qsl(query, keep_blank_values=True, errors="strict", max_num_fields=16):
            if name in result:
                raise ValueError
            result[name] = value
    except ValueError:
        raise Problem(400, "Invalid query parameters.") from None
    return result


def _code(route: Route) -> str:
    return route.method + " " + route.path


def _managed(module: str, method: str, name: str) -> Route:
    return Route(method, module + name, "management", name, "local", 200, {})


class Roles:
    """Resolve each grant on the current transaction. No login-time permission snapshot."""

    def __init__(
        self, service: Managed, *, graph: Mapping[str, tuple[str, ...]] | None = None,
        permissions: Sequence[str] = _DEFAULT, principal: Callable[[User], str] = lambda user: user.username,
        resolve: Callable[[Transaction, User, str, str], bool] | None = None,
    ) -> None:
        self._service = service.service if isinstance(service, BoundService) else service
        self._operations = self._service.routes
        self._apps = dict(graph) if graph is not None else None
        self._principal = principal
        self._resolve = resolve
        if any(not re.fullmatch(r"[a-z][a-z0-9_-]*\.[a-z][a-z0-9_-]*", p) for p in permissions):
            raise ValueError("Expected named module permissions.")
        if any(not re.fullmatch(r"[A-Za-z0-9_-]+", name) for name in self._apps or {}):
            raise ValueError("Expected public application names.")
        for route in self._operations:
            original = _CANONICAL.get((route.resource, route.operation))
            if original and (original.method != route.method or
                             original.path.split("/").count(":id") != route.path.split("/").count(":id")):
                raise ValueError("An alias must preserve the operation method and identifier.")
            if (not re.fullmatch(r"[A-Z]+", route.method) or not route.path.startswith("/")
                    or route.path.startswith((_ADMIN, _MODULE)) or any(c in route.path for c in "?#%\\ ")
                    or any(piece in ("", ".", "..") for piece in route.path.split("/")[1:])):
                raise ValueError("Expected a canonical route.")
        self._codes = tuple(dict.fromkeys((
            *permissions, "admin.access", "admin.graph", *map(_code, self._operations),
        )))

    def routes(self, admin: bool) -> tuple[Route, ...]:
        paths = [_managed(_MODULE, "GET", name) for name in _READ]
        paths.extend(_managed(_MODULE, "POST", name) for name in _WRITE)
        if admin:
            paths.append(_managed(_ADMIN, "GET", "capabilities"))
            if self._apps is not None:
                paths.append(_managed(_ADMIN, "GET", "graph"))
        return tuple(paths)

    def allows(
        self, tx: Transaction, user: User | None, code: str, department: str = "global",
    ) -> bool:
        if user is None or code not in self._codes:
            return False
        if user.owner:
            return True
        if self._resolve is not None:
            return self._resolve(tx, user, code, department) is True
        return tx.one(
            "SELECT 1 FROM srijika_data.memberships m "
            "JOIN srijika_data.departments d ON d.id=m.department "
            "JOIN srijika_data.permissions p ON p.role=m.role "
            "JOIN srijika_data.accounts a ON a.id=m.account "
            "WHERE a.id=? AND a.active=1 AND d.name=? AND p.code=? LIMIT 1",
            user.id, department, code,
        ) is not None

    def allow(self, tx: Transaction, user: User, route: Route) -> bool:
        original = _CANONICAL.get((route.resource, route.operation))
        if original and route.path != original.path and not self.allows(tx, user, _code(original)):
            return False
        return self.allows(tx, user, _code(route))

    def handle(self, tx: Transaction, request: Request, user: User | None) -> Reply:
        path, _, raw = request.path.partition("?")
        query = _query(raw)
        if path.startswith(_ADMIN):
            return self._admin(tx, user, path, query)
        body = query if request.method == "GET" else cast(Row, request.body)
        return team(
            tx, user, path.removeprefix(_MODULE), body, self._codes,
            [{"method": r.method, "path": r.path, "code": _code(r)} for r in self._operations],
        )

    def _admin(self, tx: Transaction, user: User | None, path: str, query: Row) -> Reply:
        if user is None or not self.allows(tx, user, "admin.access"):
            raise Problem(403, "Administration access required.")
        explore = self._apps is not None and self.allows(tx, user, "admin.graph")
        if path == _ADMIN + "graph" and not explore:
            raise Problem(403, "Access denied.")
        principal = self._principal(user)
        if type(principal) is not str or not principal:
            raise Problem(403, "Access denied.")
        visible = capabilities(
            tx, query if path == _ADMIN + "capabilities" else {}, self._operations,
            lambda route: self.allow(tx, user, route),
            lambda route, key: self._service.policy_scope(route, principal, key),
        )
        if path == _ADMIN + "graph":
            return Reply(200, graph(visible, self._apps or {}))
        resources = {
            name: {"operations": {op: {"fields": fields} for op, fields in operations.items()}}
            for name, operations in visible.items()
        }
        return Reply(200, {"resources": resources, "canManage": user.owner, "canExplore": explore})
`,
};
