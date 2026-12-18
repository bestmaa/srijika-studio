export const pythonWsgi = String.raw`"""Optional WSGI entry point for synchronous managed operations."""

from collections.abc import Generator, Iterable, Iterator, Mapping
from contextlib import contextmanager
from http import HTTPStatus
from threading import Condition
from typing import Protocol, cast
from wsgiref.types import StartResponse, WSGIApplication

from ._http import LIMIT, HttpError, failure, request, response, strip_mount, validate_mount
from .adapter import Application, Managed, sync_running
from .runtime import Reply


class _Input(Protocol):
    def read(self, length: int, /) -> bytes: ...


def _text(env: Mapping[str, object], key: str) -> str:
    value = env.get(key, "")
    if type(value) is not str:
        raise HttpError(400)
    return value


def _headers(env: Mapping[str, object]) -> Iterator[tuple[bytes, bytes]]:
    for name in env:
        if name in ("CONTENT_TYPE", "CONTENT_LENGTH"):
            if not env[name]:
                continue
            key = name
        elif name.startswith("HTTP_"):
            key = name[5:]
            if key in ("CONTENT_TYPE", "CONTENT_LENGTH"):
                raise HttpError(400)
            if key == "TRANSFER_ENCODING":
                continue
        else:
            continue
        yield key.replace("_", "-").encode("ascii"), _text(env, name).encode("latin-1")


def _body(env: Mapping[str, object]) -> bytes:
    length = _text(env, "CONTENT_LENGTH")
    terminated = env.get("wsgi.input_terminated") is True
    encoding = _text(env, "HTTP_TRANSFER_ENCODING").lower()
    if encoding and (length or not terminated or encoding != "chunked"):
        raise HttpError(400)
    if length:
        if not length.isascii() or not length.isdecimal():
            raise HttpError(400)
        length = length.lstrip("0") or "0"
        if len(length) > 7 or int(length) > LIMIT:
            raise HttpError(413)
        remaining = int(length)
    elif terminated:
        remaining = LIMIT + 1
    else:
        return b""
    data = bytearray()
    stream = cast(_Input, env.get("wsgi.input"))
    if remaining and not hasattr(stream, "read"):
        raise HttpError(400)
    while remaining:
        size = min(65536, remaining)
        chunk = stream.read(size)
        if type(chunk) is not bytes or len(chunk) > size:
            raise HttpError(400)
        if not chunk:
            if length:
                raise HttpError(400)
            break
        data.extend(chunk)
        remaining -= len(chunk)
    if len(data) > LIMIT:
        raise HttpError(413)
    return bytes(data)


def _dispatch(app: Application, env: Mapping[str, object], prefix: str) -> Reply:
    try:
        method = _text(env, "REQUEST_METHOD")
        path = _text(env, "PATH_INFO").encode("latin-1").decode("utf-8")
        query = _text(env, "QUERY_STRING").encode("latin-1")
        for key in ("RAW_URI", "REQUEST_URI"):
            if "%" in _text(env, key).partition("?")[0]:
                raise HttpError(404)
        route = strip_mount(path, prefix)
        req = request(method, route, query, _headers(env), _body(env), app.routes)
        return app.dispatch_sync(req)
    except HttpError as error:
        return failure(error.status)
    except (UnicodeError, OSError):
        return failure(400)
    except Exception:
        return failure(500)


class _Endpoint:
    def __init__(self, app: Application, prefix: str, concurrency: int) -> None:
        self._app = app
        self._prefix = prefix
        self._capacity = concurrency
        self._guard = Condition()
        self._closed = False
        self._active = 0

    def drain(self) -> None:
        with self._guard:
            self._closed = True
            self._guard.wait_for(lambda: not self._active)

    def __call__(self, env: Mapping[str, object], start_response: StartResponse) -> Iterable[bytes]:
        with self._guard:
            accepted = not self._closed and self._active < self._capacity
            if accepted:
                self._active += 1
        try:
            reply = _dispatch(self._app, env, self._prefix) if accepted else failure(503)
            code, headers, body = response(reply)
            status = str(code) + " " + HTTPStatus(code).phrase
            start_response(status, [(k.decode("ascii"), v.decode("latin-1")) for k, v in headers])
            return [body] if body else []
        finally:
            if accepted:
                with self._guard:
                    self._active -= 1
                    self._guard.notify_all()


@contextmanager
def wsgi(
    service: Managed, *, prefix: str = "", concurrency: int = 64,
    required: frozenset[str] = frozenset(),
) -> Generator[WSGIApplication, None, None]:
    """Open once per worker. Stop admission and drain accepted requests on exit."""
    prefix = validate_mount(prefix)
    if type(concurrency) is not int or not 1 <= concurrency <= 1024:
        raise ValueError("Choose WSGI concurrency from 1 to 1024.")
    with sync_running(service, required=required) as app:
        endpoint = _Endpoint(app, prefix, concurrency)
        try:
            yield endpoint
        finally:
            endpoint.drain()
`;
