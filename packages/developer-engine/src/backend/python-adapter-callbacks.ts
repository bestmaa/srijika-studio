export const pythonAdapterCallbacks = String.raw`"""Run synchronous callbacks on the dispatch thread and await others on the host loop."""

import asyncio
from collections.abc import Awaitable, Callable, Mapping, Sequence
from concurrent.futures import CancelledError
from contextvars import ContextVar
from dataclasses import dataclass
from inspect import isawaitable, iscoroutinefunction, signature
from threading import Event
from typing import TypeAlias, TypeVar, cast

from .gateway import GatewayClient
from .runtime import Call, Failure, Repository, Request, Route, Row, Scope, Service

Authenticator: TypeAlias = Callable[[Request], str | Awaitable[str]]
Policy: TypeAlias = Callable[[Call], bool | Scope | Awaitable[bool | Scope]]
Action: TypeAlias = Callable[[Call, Row], Row | Awaitable[Row]]
_T = TypeVar("_T")


class AdapterError(ValueError):
    """The adapter or operation bindings cannot serve this application."""


class Pending:
    def __init__(self, loop: asyncio.AbstractEventLoop | None) -> None:
        self.loop = loop
        self.stopped = Event()
        self._interrupt: Callable[[], bool] | None = None

    def cancel(self) -> None:
        self.stopped.set()
        if self.loop is not None:
            self.loop.call_soon_threadsafe(self._interrupt_active)

    def _interrupt_active(self) -> None:
        if self._interrupt is not None:
            self._interrupt()

    async def run(self, value: Awaitable[_T]) -> _T:
        task = asyncio.ensure_future(value)
        self._interrupt = task.cancel
        try:
            if self.stopped.is_set():
                task.cancel()
            return await task
        finally:
            self._interrupt = None


current: ContextVar[Pending] = ContextVar("pending_operation")


def resolve(value: _T | Awaitable[_T]) -> _T:
    if not isawaitable(value):
        return cast(_T, value)
    pending = current.get()
    if pending.loop is None:
        if asyncio.iscoroutine(value):
            value.close()
        raise AdapterError("Use running() for asynchronous bindings.")
    try:
        work = pending.run(cast(Awaitable[_T], value))
        return asyncio.run_coroutine_threadsafe(work, pending.loop).result()
    except CancelledError:
        raise Failure(504) from None


def asynchronous(fn: object) -> bool:
    return iscoroutinefunction(fn) or iscoroutinefunction(getattr(fn, "__call__", None))


def require_callback(fn: object, size: int, label: str) -> None:
    if callable(fn):
        try:
            signature(fn).bind(*([None] * size))
            return
        except (TypeError, ValueError):
            pass
    raise AdapterError("Missing or incompatible " + label + ".")


@dataclass(frozen=True)
class BoundService:
    service: Service
    async_only: bool


Managed: TypeAlias = Service | BoundService


def bind(
    routes: Sequence[Route],
    authenticate: Authenticator,
    policies: Mapping[str, Policy],
    actions: Mapping[str, Action],
    repository: Repository | None = None,
    *,
    async_only: bool = False,
    gateways: GatewayClient | None = None,
) -> BoundService:
    """Bind each declared operation before a listener starts. Keep callbacks in owned code."""
    require_callback(authenticate, 1, "authenticator")
    if repository is not None:
        require_callback(getattr(repository, "transaction", None), 1, "repository")
    rules, handlers = dict(policies), dict(actions)
    targets: set[tuple[str, str]] = set()
    asynchronous_hooks = async_only or asynchronous(authenticate)
    for route in routes:
        key = (route.method, route.path)
        if key in targets:
            raise AdapterError("Duplicate managed route.")
        targets.add(key)
        require_callback(rules.get(route.policy), 1, "policy " + route.policy)
        asynchronous_hooks |= asynchronous(rules[route.policy])
        builtin = route.operation in {"list", "read", "create", "update", "delete"}
        expected = "" if builtin else route.resource + "." + route.operation
        if route.action != expected:
            raise AdapterError("Expected the canonical action identifier.")
        if route.action:
            require_callback(handlers.get(route.action), 2, "action " + route.action)
            asynchronous_hooks |= asynchronous(handlers[route.action])

    def identity(request: Request) -> str:
        return resolve(authenticate(request))

    def authorize(name: str, call: Call) -> bool | Scope:
        return resolve(rules[name](call))

    def execute(call: Call, row: Row) -> Row:
        return resolve(handlers[call.resource + "." + call.operation](call, row))

    service = Service(routes, identity, authorize, execute, repository, gateways=gateways)
    return BoundService(service, asynchronous_hooks)
`;
