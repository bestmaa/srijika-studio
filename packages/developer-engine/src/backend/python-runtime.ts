import { pythonTypes } from './python-runtime-types.js';
import { pythonMemory } from './python-runtime-memory.js';
import { pythonQuery } from './python-runtime-query.js';
import { pythonValidation } from './python-runtime-validation.js';

export const pythonRuntimeFiles: Record<string, string> = {
  '_types.py': pythonTypes,
  '_memory.py': pythonMemory,
  '_query.py': pythonQuery,
  '_validation.py': pythonValidation,
  'runtime.py': String.raw`"""Framework-independent operation dispatcher. No server is started on import."""

from collections.abc import Callable, Sequence
from uuid import uuid4

from ._memory import Memory
from ._query import InvalidFilter, InvalidPage, InvalidQuery, listing
from ._types import Call, Failure, Field, Reply, Repository, Request, Route, Row, Rows
from ._validation import checked, identifier, prepare, preview, project

__all__ = [
    "Call", "Failure", "Field", "Memory", "Reply", "Repository", "Request", "Route",
    "Row", "Rows", "Service",
]

_MESSAGES = {
    400: "Invalid input.",
    403: "Operation forbidden.",
    404: "Record not found.",
    409: "Conflict.",
    500: "Internal error.",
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


class Service:
    def __init__(
        self,
        routes: Sequence[Route],
        authenticate: Callable[[Request], str],
        allowed: Callable[[str, Call], bool],
        apply_action: Callable[[Call, Row], Row],
        repository: Repository | None = None,
    ) -> None:
        self._routes = tuple(routes)
        self._authenticate = authenticate
        self._allowed = allowed
        self._apply_action = apply_action
        self._repository: Repository = Memory() if repository is None else repository

    def dispatch(self, request: Request) -> Reply:
        try:
            return self._dispatch(request)
        except InvalidPage:
            return Reply(400, {"error": "Invalid pagination."})
        except InvalidFilter:
            return Reply(400, {"error": "Unknown query field."})
        except InvalidQuery:
            return Reply(400, {"error": "Invalid query parameters."})
        except Failure as error:
            if type(error.status) is int and error.status in _MESSAGES:
                return Reply(error.status, {"error": _MESSAGES[error.status]})
        except Exception:
            pass
        return Reply(500, {"error": "Internal error."})

    def _dispatch(self, request: Request) -> Reply:
        path, _, query = request.path.partition("?")
        matched = _match(self._routes, request.method, path)
        if matched is None:
            return Reply(404, {"error": "Unknown operation."})
        route, key = matched
        principal = self._authenticate(_request(request))
        if type(principal) is not str:
            raise Failure(500)
        raw = preview(request.body) or {}
        policy_call = Call(
            route.resource, route.operation, key, principal, raw,
            route.method, route.path, route.policy,
        )
        permitted = self._allowed(route.policy, policy_call)
        if type(permitted) is not bool:
            raise Failure(500)
        if not permitted:
            raise Failure(403)
        if key:
            key = identifier(key)
        if query and route.operation != "list":
            raise InvalidQuery()
        values = prepare(route, request.body)
        call = Call(
            route.resource, route.operation, key, principal, values,
            route.method, route.path, route.policy,
        )
        # A provider that suppresses exceptions must never turn an error into success.
        replies: list[Reply] = []
        with self._repository.transaction(route.resource) as rows:
            if type(rows) is not dict:
                raise Failure(500)
            result = self._execute(route, call, query, rows)
            replies.append(Reply(route.success, result))
        if not replies:
            raise Failure(500)
        return replies[0]

    def _execute(self, route: Route, call: Call, query: str, rows: Rows) -> Row | None:
        if route.operation == "list":
            return listing(route, query, rows)
        key = call.id
        row: Row
        if route.operation == "create":
            key = str(uuid4())
            if key in rows:
                raise Failure(409)
            row = {name: None for name in route.fields}
            row["id"] = key
        else:
            if key not in rows:
                raise Failure(404)
            row = checked(route, key, rows[key])
        if route.operation == "read":
            return {"data": project(route, row)}
        if route.operation == "delete":
            del rows[key]
            return None
        if route.operation in ("create", "update"):
            row.update(call.input)
        else:
            row = self._apply_action(call, row)
        rows[key] = checked(route, key, row)
        return {"data": project(route, rows[key])}
`,
};
