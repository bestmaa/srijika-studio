import { pythonHttp } from './python-http.js';

export const pythonAsgiFiles: Record<string, string> = {
  '_http.py': pythonHttp,
  '_asgi_request.py': String.raw`"""Receive one HTTP message stream without importing a server package."""

import asyncio
from collections.abc import Awaitable, Callable, Iterable, Mapping
from typing import cast

from ._http import HttpError, LIMIT, request, strip_mount
from .adapter import Application
from .runtime import Reply, Request

Message = Mapping[str, object]
Receive = Callable[[], Awaitable[Message]]
Send = Callable[[dict[str, object]], Awaitable[None]]


class Disconnected(Exception):
    pass


def _text(scope: Message, name: str) -> str:
    value = scope.get(name, "")
    if type(value) is not str:
        raise HttpError(400)
    return value


def _path(scope: Message, prefix: str) -> str:
    path = _text(scope, "path")
    root = _text(scope, "root_path").rstrip("/")
    relative = strip_mount(path, root) if root and path.startswith(root + "/") else path
    raw = scope.get("raw_path")
    # Servers can supply a root-relative or a full raw path. Never decode an alias.
    if raw is not None and raw not in (relative.encode(), (root + relative).encode()):
        raise HttpError(404)
    return strip_mount(relative, prefix)


def _headers(scope: Message) -> list[tuple[bytes, bytes]]:
    result: list[tuple[bytes, bytes]] = []
    total = 0
    try:
        for key, value in cast(Iterable[tuple[bytes, bytes]], scope.get("headers", ())):
            if type(key) is not bytes or type(value) is not bytes:
                raise HttpError(400)
            total += len(key) + len(value)
            if len(result) >= 128 or total > 65536:
                raise HttpError(413)
            if key.lower() == b"content-length" and value.isdigit():
                size = value.lstrip(b"0") or b"0"
                if len(size) > 7 or int(size) > LIMIT:
                    raise HttpError(413)
            result.append((key, value))
    except (TypeError, ValueError):
        raise HttpError(400) from None
    return result


async def _read(receive: Receive) -> bytes:
    data = bytearray()
    while True:
        event = await receive()
        if event.get("type") == "http.disconnect":
            raise Disconnected()
        chunk = event.get("body", b"")
        if event.get("type") != "http.request" or type(chunk) is not bytes:
            raise HttpError(400)
        if len(data) + len(chunk) > LIMIT:
            raise HttpError(413)
        data.extend(chunk)
        if not event.get("more_body", False):
            return bytes(data)


async def _watch(receive: Receive) -> None:
    event = await receive()
    if event.get("type") == "http.disconnect":
        raise Disconnected()
    raise HttpError(400)


async def _dispatch(app: Application, call: Request, receive: Receive) -> Reply:
    watch = asyncio.create_task(_watch(receive))
    work: asyncio.Task[Reply] | None = None
    try:
        # Observe an already queued disconnect before attempting a write.
        await asyncio.sleep(0)
        if watch.done():
            watch.result()
        work = asyncio.create_task(app.dispatch(call))
        await asyncio.wait((watch, work), return_when=asyncio.FIRST_COMPLETED)
        if watch.done():
            watch.result()
        return work.result()
    finally:
        watch.cancel()
        if work is None:
            await asyncio.gather(watch, return_exceptions=True)
        else:
            work.cancel()
            # The dispatcher finishes a cancelled transaction before returning control.
            await asyncio.gather(watch, work, return_exceptions=True)


async def execute(app: Application, scope: Message, receive: Receive, prefix: str) -> Reply:
    method = _text(scope, "method")
    path = _path(scope, prefix)
    query = scope.get("query_string", b"")
    if type(query) is not bytes:
        raise HttpError(400)
    headers = _headers(scope)
    body = await _read(receive)
    call = request(method, path, query, headers, body, app.routes)
    return await _dispatch(app, call, receive)
`,
  'asgi.py': String.raw`"""Optional ASGI 3 host. Use lifespan or open it with async with in a parent app."""

import asyncio
from contextlib import AbstractAsyncContextManager
from math import isfinite
from types import TracebackType
from typing import Self

from ._asgi_request import Disconnected, Message, Receive, Send, execute
from ._http import HttpError, failure, response, validate_mount
from .adapter import Application, Managed, Reply, running

__all__ = ["Asgi"]


class Asgi:
    """Use one instance per server event loop."""

    def __init__(
        self, service: Managed, *, prefix: str = "", concurrency: int = 64, timeout: float = 30,
    ) -> None:
        if type(concurrency) is not int or concurrency < 1:
            raise ValueError("Expected positive concurrency.")
        if isinstance(timeout, bool) or not isfinite(timeout) or timeout <= 0:
            raise ValueError("Expected a positive timeout in seconds.")
        self._prefix = validate_mount(prefix)
        self._limit = concurrency
        self._timeout = timeout
        self._service = service
        self._active = 0
        self._idle = asyncio.Event()
        self._idle.set()
        self._lifecycle: AbstractAsyncContextManager[Application] | None = None
        self._application: Application | None = None

    async def __aenter__(self) -> Self:
        if self._lifecycle is not None:
            raise RuntimeError("ASGI lifecycle already started.")
        self._lifecycle = running(self._service)
        self._application = await self._lifecycle.__aenter__()
        return self

    async def __aexit__(
        self, exc_type: type[BaseException] | None, exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        if self._application is None or self._lifecycle is None:
            return
        self._application = None
        try:
            await self._idle.wait()
        finally:
            await self._lifecycle.__aexit__(exc_type, exc, tb)

    async def _lifespan(self, receive: Receive, send: Send) -> None:
        stage = "startup"
        try:
            if (await receive()).get("type") != "lifespan.startup":
                raise RuntimeError()
            async with self:
                await send({"type": "lifespan.startup.complete"})
                stage = "shutdown"
                if (await receive()).get("type") != "lifespan.shutdown":
                    raise RuntimeError()
        except Exception:
            await send({"type": f"lifespan.{stage}.failed", "message": "Service unavailable."})
            return
        await send({"type": "lifespan.shutdown.complete"})

    async def __call__(self, scope: Message, receive: Receive, send: Send) -> None:
        kind = scope.get("type")
        if kind == "lifespan":
            await self._lifespan(receive, send)
            return
        if kind == "websocket":
            await send({"type": "websocket.close", "code": 1008})
            return
        if kind != "http":
            raise ValueError("Unsupported ASGI scope.")
        app = self._application
        if app is None or self._active >= self._limit:
            await self._send(scope, send, failure(503))
            return
        self._active += 1
        self._idle.clear()
        try:
            try:
                async with asyncio.timeout(self._timeout):
                    reply = await execute(app, scope, receive, self._prefix)
            except Disconnected:
                return
            except HttpError as error:
                reply = failure(error.status)
            except TimeoutError:
                reply = failure(504)
            except Exception:
                reply = failure(500)
            await self._send(scope, send, reply)
        finally:
            self._active -= 1
            if not self._active:
                self._idle.set()

    async def _send(self, scope: Message, send: Send, reply: Reply) -> None:
        status, headers, body = response(reply)
        try:
            async with asyncio.timeout(self._timeout):
                await send({"type": "http.response.start", "status": status, "headers": headers})
                payload = b"" if scope.get("method") == "HEAD" else body
                await send({"type": "http.response.body", "body": payload})
        except OSError:
            return
`,
};
