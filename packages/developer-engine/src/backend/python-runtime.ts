import { pythonTypes } from './python-runtime-types.js';
import { pythonMemory } from './python-runtime-memory.js';
import { pythonScope } from './python-runtime-scope.js';
import { pythonQuery } from './python-runtime-query.js';
import { pythonValidation } from './python-runtime-validation.js';

export const pythonRuntimeFiles: Record<string, string> = {
  '_types.py': pythonTypes,
  '_memory.py': pythonMemory,
  '_query.py': pythonQuery,
  '_scope.py': pythonScope,
  '_validation.py': pythonValidation,
  'runtime.py': String.raw`"""Framework-independent operation dispatcher. No server is started on import."""

from collections.abc import Callable, MutableMapping, Sequence
from contextlib import AbstractContextManager
from dataclasses import replace
from inspect import iscoroutinefunction
from types import MappingProxyType
from typing import Protocol, runtime_checkable
from uuid import uuid4

from ._memory import Memory
from ._query import InvalidFilter, InvalidPage, InvalidQuery, listing
from ._scope import authorize, check_change, matches
from ._types import Call, Failure, Field, Gateway, Reply, Repository, Request, Route, Row, Rows, Scope
from ._validation import InvalidInput, checked, identifier, prepare, preview, project

__all__ = [
    "Call", "Failure", "Field", "Memory", "Reply", "Repository", "Request", "Route",
    "Row", "Rows", "Scope", "Service",
]

_MESSAGES = {
    400: "Invalid input.",
    403: "Operation forbidden.",
    404: "Record not found.",
    409: "Conflict.",
    500: "Internal error.",
    502: "Gateway worker stopped.",
    503: "Service busy.",
    504: "Request cancelled.",
}


def _match(routes: Sequence[Route], method: str, path: str) -> tuple[Route, str] | None:
    parts = path.split("/")
    for route in routes:
        pattern = route.path.split("/")
        if route.method != method or len(pattern) != len(parts):
            continue
        key = ""
        for name, value in zip(pattern, parts):
            if name == ":id" and value:
                key = value
            elif name != value:
                break
        else:
            return route, key
    return None


def _request(request: Request) -> Request:
    headers: dict[str, str] = {}
    for name, value in request.headers.items():
        if type(name) is not str or type(value) is not str or name.lower() in headers:
            raise Failure(400)
        headers[name.lower()] = value
    body = preview(request.body)
    return Request(request.method, request.path, headers, body)


def _checkpoint(cancelled: Callable[[], bool]) -> None:
    if cancelled():
        raise Failure(504)


def _valid_rows(rows: object) -> bool:
    return isinstance(rows, MutableMapping)


@runtime_checkable
class _Scoped(Protocol):
    def transaction_for(self, resource: str, *, write: bool) -> AbstractContextManager[Rows]: ...


@runtime_checkable
class _Generated(Protocol):
    @property
    def supports_generated_insert(self) -> bool: ...
    def insert_generated(self, values: Row) -> Row: ...


class StorageConflict(Failure):
    """A database constraint rejected a mutation."""


class IdentityHooks(Protocol):
    @property
    def routes(self) -> tuple[Route, ...]: ...
    def module(self, request: Request, cancelled: Callable[[], bool]) -> Reply | None: ...
    def session(self, request: Request, route: Route) -> str | None: ...


class _Client(Protocol):
    def for_operation(
        self, action: str, *, cancelled: Callable[[], bool],
    ) -> AbstractContextManager[Gateway]: ...


class Service:
    def __init__(
        self,
        routes: Sequence[Route],
        authenticate: Callable[[Request], str],
        allowed: Callable[[str, Call], bool | Scope],
        apply_action: Callable[[Call, Row], Row],
        repository: Repository | None = None,
        *, gateways: _Client | None = None,
    ) -> None:
        self._routes = tuple(
            replace(r, fields=MappingProxyType(dict(r.fields)),
                    inputs=MappingProxyType(dict(r.inputs)) if r.inputs is not None else None)
            for r in routes
        )
        self._identity: IdentityHooks | None = None
        self._authenticate = authenticate
        self._allowed = allowed
        self._apply_action = apply_action
        self._gateways = gateways
        self._repository: Repository = Memory() if repository is None else repository
        constrained = any(
            field.references is not None or (field.unique and not field.primary)
            for route in self._routes for field in route.fields.values()
        )
        if constrained and getattr(self._repository, "constraints", False) is not True:
            raise ValueError("The repository must enforce unique and foreign key constraints.")

        for hook in (authenticate, allowed, apply_action, self._repository.transaction):
            if not callable(hook) or iscoroutinefunction(hook) or iscoroutinefunction(getattr(hook, "__call__", None)):
                raise ValueError("Service expects synchronous callbacks. Use bind() for async bindings.")

    @property
    def routes(self) -> tuple[Route, ...]:
        return self._routes if self._identity is None else self._routes + self._identity.routes

    @property
    def repository(self) -> Repository:
        return self._repository

    def using_identity(self, hooks: IdentityHooks) -> "Service":
        service = Service(
            self._routes, self._authenticate, self._allowed, self._apply_action, self._repository,
            gateways=self._gateways,
        )
        service._identity = hooks
        return service

    def policy_scope(self, route: Route, principal: str, key: str = "") -> Scope:
        """Evaluate the same named policy when describing a managed operation."""
        call = Call(route.resource, route.operation, key, principal, {}, route.method, route.path, route.policy)
        return authorize(route, self._allowed(route.policy, call))

    def dispatch(
        self, request: Request, *, cancelled: Callable[[], bool] = lambda: False,
    ) -> Reply:
        try:
            return self._dispatch(request, cancelled)
        except InvalidInput as error:
            return Reply(error.status, {"error": error.message})
        except InvalidPage:
            return Reply(400, {"error": "Invalid pagination."})
        except InvalidFilter:
            return Reply(400, {"error": "Unknown query field."})
        except InvalidQuery:
            return Reply(400, {"error": "Invalid query parameters."})
        except Failure as error:
            if self._identity is not None and isinstance(error, StorageConflict):
                return Reply(409, {"error": "The operation conflicts with existing data."})
            if type(error.status) is int and error.status in _MESSAGES:
                return Reply(error.status, {"error": _MESSAGES[error.status]})
        except Exception:
            pass
        return Reply(500, {"error": "Internal error."})

    def _dispatch(self, request: Request, cancelled: Callable[[], bool]) -> Reply:
        _checkpoint(cancelled)
        path, _, query = request.path.partition("?")
        if self._identity is not None and path.startswith(("/api/_modules/", "/api/_admin/")):
            response = self._identity.module(_request(request), cancelled)
            if response is not None:
                return response
        matched = _match(self._routes, request.method, path)
        if matched is None:
            return Reply(404, {"error": "Unknown operation."})
        route, key = matched
        _checkpoint(cancelled)
        normalized = _request(request)
        member = self._identity.session(normalized, route) if self._identity is not None else None
        principal = self._authenticate(normalized) if member is None else member
        if type(principal) is not str:
            raise Failure(500)
        raw = preview(request.body) or {}
        policy_call = Call(
            route.resource, route.operation, key, principal, raw,
            route.method, route.path, route.policy,
        )
        _checkpoint(cancelled)
        permitted = self._allowed(route.policy, policy_call)
        _checkpoint(cancelled)
        scope = authorize(route, permitted)
        if key:
            try:
                key = identifier(key)
            except Failure:
                raise InvalidInput("Invalid value for id.") from None
        if query and route.operation != "list":
            raise InvalidQuery()
        values = prepare(route, request.body, scope)
        call = Call(
            route.resource, route.operation, key, principal, values,
            route.method, route.path, route.policy,
        )
        # A provider that suppresses exceptions must never turn an error into success.
        replies: list[Reply] = []
        _checkpoint(cancelled)
        repository = self._repository
        transaction = (
            repository.transaction_for(route.resource, write=route.operation not in ("list", "read"))
            if isinstance(repository, _Scoped) else repository.transaction(route.resource)
        )
        with transaction as rows:
            _checkpoint(cancelled)
            if not _valid_rows(rows):
                raise Failure(500)
            result = self._execute(route, call, query, rows, scope, cancelled)
            _checkpoint(cancelled)
            replies.append(Reply(route.success, result))
        if not replies:
            raise Failure(500)
        return replies[0]

    def _execute(
        self, route: Route, call: Call, query: str, rows: Rows, scope: Scope,
        cancelled: Callable[[], bool],
    ) -> Row | None:
        if route.operation == "list":
            return listing(route, query, rows, scope)
        key = call.id
        row: Row
        if route.operation == "create":
            if ("id" not in scope.where and isinstance(rows, _Generated)
                    and rows.supports_generated_insert is True):
                _checkpoint(cancelled)
                inserted = rows.insert_generated(call.input)
                created = inserted.get("id")
                if type(created) is not str:
                    raise Failure(500)
                result = checked(route, created, inserted)
                check_change(route, scope, {}, result)
                return {"data": project(route, result, scope)}
            key = str(scope.where["id"]) if "id" in scope.where else str(uuid4())
            if key in rows:
                raise Failure(409)
            row = {name: None for name in route.fields}
            row["id"] = key
        else:
            if key not in rows:
                raise Failure(404)
            row = checked(route, key, rows[key])
            if not matches(scope, row):
                raise Failure(404)
        if route.operation == "read":
            return {"data": project(route, row, scope)}
        if route.operation == "delete":
            del rows[key]
            return None
        before = row.copy()
        if route.operation in ("create", "update"):
            row.update(call.input)
        else:
            _checkpoint(cancelled)
            if self._gateways is None:
                row = self._apply_action(call, row)
            else:
                with self._gateways.for_operation(route.action, cancelled=cancelled) as bound:
                    row = self._apply_action(replace(call, gateways=bound), row)
        result = checked(route, key, row)
        check_change(route, scope, before, result)
        if route.operation == "create" or result != before:
            _checkpoint(cancelled)
            rows[key] = result
            result = checked(route, key, rows[key])
            check_change(route, scope, before, result)
        return {"data": project(route, result, scope)}
`,
};
