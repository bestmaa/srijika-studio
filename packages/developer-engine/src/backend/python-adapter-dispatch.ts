export const pythonAdapterDispatch = String.raw`"""Send each managed call through the same transaction and policy path."""

import asyncio
from threading import Condition

from ._adapter_callbacks import AdapterError, BoundService, Managed, Pending, current
from .runtime import Reply, Request, Route


class Application:
    def __init__(self, service: Managed) -> None:
        self._service = service.service if isinstance(service, BoundService) else service
        self._async_only = isinstance(service, BoundService) and service.async_only
        self._lock = Condition()
        self._closed = False
        self._pending: set[Pending] = set()

    @property
    def routes(self) -> tuple[Route, ...]:
        return self._service.routes

    def _admit(self, pending: Pending) -> bool:
        with self._lock:
            if self._closed:
                return False
            self._pending.add(pending)
            return True

    def _invoke(self, pending: Pending, request: Request) -> Reply:
        if not self._admit(pending):
            return Reply(503, {"error": "Service closed."})
        scope = current.set(pending)
        try:
            return self._service.dispatch(request, cancelled=pending.stopped.is_set)
        finally:
            current.reset(scope)
            with self._lock:
                self._pending.remove(pending)
                self._lock.notify_all()

    def dispatch_sync(self, request: Request) -> Reply:
        """Call on a synchronous host thread. Never block the event loop here."""
        if self._async_only:
            raise AdapterError("Asynchronous bindings require dispatch().")
        return self._invoke(Pending(None), request)

    async def dispatch(self, request: Request) -> Reply:
        """Cancel unfinished callbacks and wait for rollback before propagating cancellation."""
        pending = Pending(asyncio.get_running_loop())
        task = asyncio.create_task(asyncio.to_thread(self._invoke, pending, request))
        try:
            return await asyncio.shield(task)
        except asyncio.CancelledError:
            pending.cancel()
            await asyncio.shield(task)
            raise

    def close(self) -> None:
        with self._lock:
            self._closed = True
            for work in self._pending:
                work.cancel()

    def drain(self) -> None:
        with self._lock:
            self._lock.wait_for(lambda: not self._pending)
`;
