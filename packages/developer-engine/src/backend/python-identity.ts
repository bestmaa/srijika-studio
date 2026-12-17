import { pythonIdentityDb } from './python-identity-db.js';
import { pythonIdentityAuth } from './python-identity-auth.js';
import { pythonIdentityProof } from './python-identity-proof.js';
import { pythonIdentityAccounts } from './python-identity-accounts.js';
import { pythonIdentitySessions } from './python-identity-sessions.js';

export const pythonIdentityFiles: Record<string, string> = {
  '_identity_db.py': pythonIdentityDb,
  '_identity_auth.py': pythonIdentityAuth,
  '_identity_proof.py': pythonIdentityProof,
  '_identity_accounts.py': pythonIdentityAccounts,
  '_identity_sessions.py': pythonIdentitySessions,
  'identity.py': String.raw`"""Optional local identity shared by direct, ASGI and WSGI requests."""

from collections.abc import Callable
from dataclasses import asdict
from pathlib import Path
from typing import Protocol, overload
from urllib.parse import urlsplit

from ._identity_accounts import recover, reset, setup
from ._identity_auth import Problem, User, data, record, signed, text
from ._identity_db import Store, Transaction
from ._identity_proof import installation
from ._identity_sessions import current, login, logout
from ._validation import preview
from .adapter import BoundService, Managed
from .runtime import Failure, Reply, Request, Route, Row, Service

__all__ = [
    "Access", "Problem", "Store", "Transaction", "User", "record", "text", "with_identity",
]

_AUTH = "/api/_modules/auth/"
_CAPABILITIES = "/api/_admin/capabilities"
_MODULES = ("/api/_modules/", "/api/_admin/")


class Access(Protocol):
    """Additional routes share the authenticated identity and transaction."""

    def routes(self, admin: bool) -> tuple[Route, ...]: ...
    def handle(self, tx: Transaction, request: Request, user: User | None) -> Reply: ...
    def allow(self, tx: Transaction, user: User, route: Route) -> bool: ...


def _routes(admin: bool, access: Access | None) -> tuple[Route, ...]:
    operations = ["me", "sign-in", "sign-out", "recover", "reset"]
    if admin:
        operations.extend(("status", "bootstrap"))
    routes = [
        Route("GET" if name in ("status", "me") else "POST", _AUTH + name, "auth", name, "local", 200, {})
        for name in operations
    ]
    if access is not None:
        for route in access.routes(admin):
            if (not route.path.startswith(_MODULES) or route.method not in ("GET", "POST")
                    or (route.path.startswith("/api/_admin/") and not admin)
                    or route.path in (_AUTH + "status", _AUTH + "bootstrap")
                    or any(route.path == other.path for other in routes)):
                raise ValueError("Conflicting managed identity route.")
            routes.append(route)
    elif admin:
        routes.append(Route("GET", _CAPABILITIES, "admin", "capabilities", "local", 200, {}))
    return tuple(routes)


class _Local:
    def __init__(
        self, database: Store, root: Path, origin: str, admin: bool, local_http: bool,
        principal: Callable[[User], str], access: Access | None,
    ) -> None:
        self.routes = _routes(admin, access)
        self._paths = {(r.method, r.path) for r in self.routes}
        self._store = database
        self._root = root.absolute()
        self._origin = origin
        self._local = local_http
        self._principal = principal
        self._access = access

    def _guard(self, request: Request) -> None:
        if request.method != "GET" and request.headers.get("origin", self._origin) != self._origin:
            raise Failure(403)

    def session(self, request: Request, route: Route) -> str | None:
        if "authorization" in request.headers or not any(
            item.lstrip(" \\t").startswith("sj_session=")
            for item in request.headers.get("cookie", "").split(";")
        ):
            return None
        self._guard(request)
        with self._store.identity_transaction() as tx:
            user = current(tx, request)
            if user is None:
                raise Failure(403)
            allowed = self._access.allow(tx, user, route) if self._access is not None else user.owner
            if allowed is not True:
                raise Failure(403)
            value = self._principal(user)
            if not value or type(value) is not str:
                raise Failure(403)
            return value

    def module(self, request: Request, cancelled: Callable[[], bool]) -> Reply | None:
        path = request.path.partition("?")[0]
        if not path.startswith(_MODULES):
            return None
        if (request.method, path) not in self._paths:
            return Reply(404, {"error": "Unknown operation."})
        self._guard(request)
        if "authorization" in request.headers:
            raise Failure(403)
        body: Row = {}
        if request.method == "POST":
            media = request.headers.get("content-type", "").partition(";")[0].strip().lower()
            if media != "application/json":
                return Reply(415, {"error": "Expected application/json."})
            payload = preview(request.body)
            if payload is None:
                raise Failure(400)
            body = payload
        try:
            with self._store.identity_transaction() as tx:
                if cancelled():
                    raise Failure(504)
                response = self._handle(tx, request, path, body)
                if cancelled():
                    raise Failure(504)
        except Problem as error:
            return Reply(error.status, {"error": error.message})
        if path == _AUTH + "bootstrap":
            installation(self._root, text(body, "setup", 512), remove=True)
        return response

    def _handle(self, tx: Transaction, request: Request, path: str, body: Row) -> Reply:
        if path == _AUTH + "status":
            return setup(tx, self._root, None)
        if path == _AUTH + "bootstrap":
            return setup(tx, self._root, body)
        if path == _AUTH + "sign-in":
            return login(tx, request, body, self._local)
        user = current(tx, request)
        if path == _AUTH + "me":
            return data(asdict(signed(user)))
        if path == _AUTH + "sign-out":
            return logout(tx, request, user, self._local)
        if path == _AUTH + "recover":
            return recover(tx, body, user)
        if path == _AUTH + "reset":
            return reset(tx, body, user)
        if self._access is not None:
            return self._access.handle(tx, request, user)
        if user is None or not user.owner:
            raise Failure(403)
        return Reply(200, {"canManage": False, "canExplore": False, "resources": {}})


def _name(user: User) -> str:
    return user.username


@overload
def with_identity(
    service: Service, root: Path, *, origin: str, admin: bool = True, local_http: bool = False,
    principal: Callable[[User], str] = _name, access: Access | None = None,
) -> Service: ...


@overload
def with_identity(
    service: BoundService, root: Path, *, origin: str, admin: bool = True, local_http: bool = False,
    principal: Callable[[User], str] = _name, access: Access | None = None,
) -> BoundService: ...


def with_identity(
    service: Managed, root: Path, *, origin: str, admin: bool = True, local_http: bool = False,
    principal: Callable[[User], str] = _name, access: Access | None = None,
) -> Managed:
    """Attach local routes and permissions to a copy, keeping the original service independent."""
    if type(admin) is not bool or type(local_http) is not bool or not callable(principal):
        raise ValueError("Use explicit identity options.")
    parts = urlsplit(origin)
    loopback = parts.hostname in ("localhost", "127.0.0.1", "::1")
    if (not parts.hostname or parts.scheme not in ("http", "https") or parts.username is not None
            or not origin.isascii() or any(ord(c) <= 32 or ord(c) >= 127 for c in origin)
            or origin != parts.scheme + "://" + parts.netloc or "\\" in origin
            or parts.port == 0 or (parts.scheme == "http" and not loopback)
            or (local_http and (parts.scheme != "http" or not loopback))):
        raise ValueError("Use an exact HTTPS origin or a loopback HTTP origin.")
    plain = service.service if isinstance(service, BoundService) else service
    if not isinstance(plain.repository, Store):
        raise ValueError("Managed identity requires a database with the identity tables.")
    if any(route.path.startswith(_MODULES) for route in plain.routes):
        raise ValueError("Conflicting managed identity route.")
    hooks = _Local(plain.repository, root, origin, admin, local_http, principal, access)
    attached = plain.using_identity(hooks)
    return BoundService(attached, service.async_only) if isinstance(service, BoundService) else attached
`,
};
