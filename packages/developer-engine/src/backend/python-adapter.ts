import { pythonAdapterCallbacks } from './python-adapter-callbacks.js';
import { pythonAdapterDispatch } from './python-adapter-dispatch.js';
import { pythonAdapterConformance } from './python-adapter-conformance.js';

export const pythonAdapterFiles: Record<string, string> = {
  '_adapter_callbacks.py': pythonAdapterCallbacks,
  '_adapter_dispatch.py': pythonAdapterDispatch,
  'adapter_test.py': pythonAdapterConformance,
  'adapter.py': String.raw`"""Public adapter contract for synchronous and asynchronous hosts."""

import asyncio
from collections.abc import AsyncGenerator, Awaitable, Generator
from contextlib import asynccontextmanager, contextmanager
from inspect import isawaitable
from typing import Protocol

from ._adapter_callbacks import (
    Action, AdapterError, Authenticator, BoundService, Managed, Policy,
    asynchronous, bind, require_callback,
)
from ._adapter_dispatch import Application
from .runtime import Call, Failure, Field, Memory, Reply, Repository, Request, Route, Row, Rows, Service

__all__ = [
    "VERSION", "Action", "Adapter", "AdapterError", "Application", "Authenticator",
    "BoundService", "Call", "Failure", "Field", "Managed", "Memory", "Policy",
    "Reply", "Repository", "Request", "Route", "Row", "Rows", "Service", "SyncAdapter",
    "bind", "running", "sync_running",
]

VERSION = 1
_KNOWN = frozenset({"sessions", "storage", "queues", "cache", "gateways"})


class Adapter(Protocol):
    @property
    def version(self) -> int: ...
    @property
    def capabilities(self) -> frozenset[str]: ...
    def start(self, application: Application) -> None | Awaitable[None]: ...
    def close(self) -> None | Awaitable[None]: ...


class SyncAdapter(Adapter, Protocol):
    def start(self, application: Application) -> None: ...
    def close(self) -> None: ...


def _prepare(
    service: Managed, adapter: Adapter | None, required: frozenset[str], sync: bool,
) -> Application:
    if sync and isinstance(service, BoundService) and service.async_only:
        raise AdapterError("Synchronous hosts cannot run asynchronous bindings.")
    declared: frozenset[str] = frozenset()
    if adapter is not None:
        if type(getattr(adapter, "version", None)) is not int or adapter.version != VERSION:
            raise AdapterError("Unsupported adapter version.")
        if not hasattr(adapter, "capabilities"):
            raise AdapterError("Missing adapter capabilities.")
        declared = adapter.capabilities
        if type(declared) is not frozenset or not declared <= _KNOWN:
            raise AdapterError("Invalid adapter capabilities.")
        require_callback(getattr(adapter, "start", None), 1, "start callback")
        require_callback(getattr(adapter, "close", None), 0, "close callback")
        if sync and (asynchronous(adapter.start) or asynchronous(adapter.close)):
            raise AdapterError("Use running() with asynchronous adapters.")
    if not required <= declared:
        raise AdapterError("Missing required adapter capabilities.")
    return Application(service)


async def _finish(value: None | Awaitable[None]) -> None:
    if isawaitable(value):
        await value


@asynccontextmanager
async def running(
    service: Managed,
    adapter: Adapter | None = None,
    *,
    required: frozenset[str] = frozenset(),
) -> AsyncGenerator[Application, None]:
    """Start once. Stop admission, drain pending work and release the host on every exit."""
    app = _prepare(service, adapter, required, False)
    try:
        if adapter is not None:
            await _finish(adapter.start(app))
        yield app
    finally:
        app.close()
        try:
            await asyncio.to_thread(app.drain)
        finally:
            if adapter is not None:
                await _finish(adapter.close())


@contextmanager
def sync_running(
    service: Managed,
    adapter: SyncAdapter | None = None,
    *,
    required: frozenset[str] = frozenset(),
) -> Generator[Application, None, None]:
    """Use on synchronous threads with synchronous bindings."""
    app = _prepare(service, adapter, required, True)
    try:
        if adapter is not None:
            adapter.start(app)
        yield app
    finally:
        app.close()
        try:
            app.drain()
        finally:
            if adapter is not None:
                adapter.close()
`,
};
