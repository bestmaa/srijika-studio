export const pythonGatewayFiles: Record<string, string> = {
  'gateway.py': String.raw`"""Operation-scoped gateway clients for synchronous and asynchronous callbacks."""

import asyncio
from collections.abc import Callable, Mapping
from contextlib import suppress
from hashlib import sha256
from pathlib import Path
from threading import BoundedSemaphore, Event, Lock
from time import monotonic
from types import TracebackType
from uuid import uuid4

from ._gateway_protocol import Contract, checked, contracts, frame, receive, serve
from ._gateway_transport import Endpoint, Http, Native, Process, platform_key
from ._types import Failure, Row

__all__ = ["Bound", "GatewayClient", "Http", "Native", "platform_key", "serve"]


class _Target:
    def __init__(self, root: Path, rule: Contract, binding: Http | Native) -> None:
        self.rule = rule
        self.slots = BoundedSemaphore(rule.concurrency)
        self.transport: Process | Endpoint
        if rule.mode == "native" and isinstance(binding, Native):
            self.transport = Process(root, binding)
        elif rule.mode == "http" and isinstance(binding, Http):
            self.transport = Endpoint(binding)
        else:
            raise ValueError

    async def exchange(self, body: bytes, stopped: Callable[[], bool]) -> bytes:
        until = monotonic() + self.rule.timeout
        task = asyncio.create_task(self.transport.exchange(body))
        try:
            while not task.done():
                left = until - monotonic()
                if left <= 0 or stopped():
                    raise Failure(504)
                await asyncio.wait({task}, timeout=min(left, 0.02))
            if stopped() or monotonic() >= until:
                raise Failure(504)
            return task.result()
        finally:
            if not task.done():
                task.cancel()
            with suppress(Exception, asyncio.CancelledError):
                await task


class Bound:
    def __init__(self, client: "GatewayClient", operation: str, cancelled: Callable[[], bool]) -> None:
        self._client = client
        self._operation = operation
        self._cancelled = cancelled
        self._done = Event()

    def __enter__(self) -> "Bound":
        return self

    def __exit__(
        self, exc_type: type[BaseException] | None, error: BaseException | None, traceback: TracebackType | None,
    ) -> None:
        self._done.set()

    def _stopped(self) -> bool:
        return self._done.is_set() or self._cancelled()

    def call(self, name: str, payload: Row) -> Row:
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            pass
        else:
            raise RuntimeError("Use await gateway.acall() on an event loop.")
        loop = asyncio.new_event_loop()
        try:
            return loop.run_until_complete(self.acall(name, payload))
        finally:
            loop.close()

    async def acall(self, name: str, payload: Row) -> Row:
        if self._done.is_set():
            raise Failure(403)
        return await self._client.invoke(self._operation, name, payload, self._stopped)


class GatewayClient:
    def __init__(self, root: Path, path: Path, bindings: Mapping[str, Http | Native]) -> None:
        self._closed = Event()
        self._lock = Lock()
        self._active = 0
        try:
            if path.is_symlink():
                raise ValueError
            with path.open("rb") as stream:
                raw = stream.read(1_048_577)
            if len(raw) > 1_048_576:
                raise ValueError
            routes = contracts(raw)
            if routes.keys() != bindings.keys():
                raise ValueError
            self._targets = {name: _Target(root, rule, bindings[name]) for name, rule in routes.items()}
            self._digest = sha256(raw).hexdigest()
        except (OSError, LookupError, TypeError, ValueError, RuntimeError):
            raise ValueError("Check gateway contracts, executable paths and bindings.") from None

    @property
    def digest(self) -> str:
        return self._digest

    def __enter__(self) -> "GatewayClient":
        return self

    def __exit__(
        self, exc_type: type[BaseException] | None, error: BaseException | None, traceback: TracebackType | None,
    ) -> None:
        self.close()

    def close(self) -> None:
        self._closed.set()

    async def aclose(self) -> None:
        self.close()
        while True:
            with self._lock:
                if self._active == 0:
                    return
            await asyncio.sleep(0.01)

    def for_operation(self, action: str, *, cancelled: Callable[[], bool] = lambda: False) -> Bound:
        return Bound(self, action, cancelled)

    async def invoke(self, action: str, name: str, payload: Row, cancelled: Callable[[], bool]) -> Row:
        target = self._targets.get(name)
        if target is None or action not in target.rule.operations:
            raise Failure(403)
        with self._lock:
            if self._closed.is_set() or not target.slots.acquire(blocking=False):
                raise Failure(503)
            self._active += 1
        try:
            if cancelled():
                raise Failure(504)
            token = str(uuid4())
            try:
                values = checked(payload, target.rule.inputs)
                body = frame({"version": 1, "id": token, "gateway": name, "input": values})
            except (ValueError, TypeError):
                raise Failure(400) from None
            try:
                data = await target.exchange(body, lambda: self._closed.is_set() or cancelled())
                return receive(data, token, target.rule)
            except Failure:
                raise
            except Exception:
                raise Failure(502) from None
        finally:
            with self._lock:
                target.slots.release()
                self._active -= 1
`,
  '_gateway_transport.py': String.raw`"""One exchange per request. The caller owns cancellation and the deadline."""

import asyncio
from collections.abc import Mapping
from dataclasses import dataclass, field
from http.client import HTTPResponse
from io import BytesIO
import os
from pathlib import Path
import platform
import re
from socket import socket
import ssl
import sys
from typing import cast
from urllib.parse import urlsplit

from ._gateway_protocol import LIMIT


@dataclass(frozen=True)
class Http:
    url: str = field(repr=False)
    headers: Mapping[str, str] = field(default_factory=dict[str, str], repr=False)


@dataclass(frozen=True)
class Native:
    executables: Mapping[str, str]


def platform_key() -> str:
    arch = platform.machine().lower()
    names = {"amd64": "x64", "x86_64": "x64", "aarch64": "arm64", "i386": "ia32", "i686": "ia32"}
    return sys.platform + "-" + names.get(arch, arch)


def _program(root: Path, path: str) -> Path:
    if not path or "\\" in path or ":" in path or any(p in ("", ".", "..") for p in path.split("/")):
        raise ValueError
    candidate = root / path
    if candidate.resolve(strict=True) != candidate or not candidate.is_file():
        raise ValueError
    if os.name == "nt" and candidate.suffix.lower() != ".exe":
        raise ValueError
    return candidate


class Process:
    def __init__(self, root: Path, binding: Native) -> None:
        self._root = root.resolve(strict=True)
        self._path = binding.executables[platform_key()]
        _program(self._root, self._path)

    async def exchange(self, data: bytes) -> bytes:
        env: dict[str, str] = {"SystemRoot": os.environ["SystemRoot"]} if os.name == "nt" else {}
        process = await asyncio.create_subprocess_exec(
            _program(self._root, self._path), cwd=self._root, env=env,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL, limit=LIMIT,
        )
        source, sink = process.stdout, process.stdin
        try:
            if source is None or sink is None:
                raise ValueError
            sink.write(data + b"\n")
            await sink.drain()
            sink.close()
            line = await source.readuntil(b"\n")
            if len(line) > LIMIT + 1 or await source.read(1) or await process.wait() != 0:
                raise ValueError
            return line[:-1]
        finally:
            if process.returncode is None:
                try:
                    process.kill()
                except ProcessLookupError:
                    pass
                if source is not None:
                    while await source.read(LIMIT):
                        pass
                await process.wait()


class _Packet:
    def __init__(self, data: bytearray) -> None:
        self._stream = BytesIO(data)

    def makefile(self, mode: str) -> BytesIO:
        return self._stream


def _response(buff: bytearray) -> bytes:
    packet = _Packet(buff)
    with HTTPResponse(cast(socket, packet)) as response:
        response.begin()
        lengths = response.headers.get_all("Content-Length", [])
        encodings = response.headers.get_all("Transfer-Encoding", [])
        if not 200 <= response.status < 300 or len(lengths) + len(encodings) > 1:
            raise ValueError
        if encodings and not response.chunked:
            raise ValueError
        result = response.read(LIMIT + 1)
        if lengths and (not lengths[0].isdigit() or int(lengths[0]) != len(result)):
            raise ValueError
        return result


class Endpoint:
    def __init__(self, binding: Http) -> None:
        raw = binding.url
        if not raw.isascii() or re.search(r"[\x00-\x20\x7f\\#]", raw):
            raise ValueError
        url = urlsplit(raw)
        if url.scheme not in ("https", "http") or url.username is not None or not url.hostname or url.port == 0:
            raise ValueError
        self._host = url.hostname
        self._tls = ssl.create_default_context() if url.scheme == "https" else None
        self._port = url.port or (443 if self._tls else 80)
        target = (url.path or "/") + ("?" + url.query if url.query else "")
        lines = [f"POST {target} HTTP/1.1", "Host: " + url.netloc, "Connection: close", "Content-Type: application/json"]
        seen = {"host", "connection", "content-length", "content-type", "transfer-encoding", "upgrade", "expect"}
        for name, value in binding.headers.items():
            if not re.fullmatch("[a-zA-Z0-9_-]+", name) or name.lower() in seen or not re.fullmatch("[ -~]*", value):
                raise ValueError
            seen.add(name.lower())
            lines.append(f"{name}: {value}")
        self._headers = ("\r\n".join(lines) + "\r\nContent-Length: ").encode()
        if len(self._headers) > 16_384:
            raise ValueError

    async def exchange(self, data: bytes) -> bytes:
        source, sink = await asyncio.open_connection(self._host, self._port, ssl=self._tls)
        try:
            sink.write(self._headers + str(len(data)).encode() + b"\r\n\r\n" + data)
            await sink.drain()
            packet = bytearray()
            while part := await source.read(16_384):
                packet.extend(part)
                if len(packet) > LIMIT + 32_768:
                    raise ValueError
            return _response(packet)
        finally:
            sink.close()
`,
  '_gateway_protocol.py': String.raw`"""Version 1 frames. This file also works as a standalone worker library."""

from collections.abc import Callable
from dataclasses import dataclass
from decimal import Decimal
import json
from pathlib import Path
import re
import sys
from typing import cast
from uuid import UUID

LIMIT = 65_536
_NAME = re.compile(r"[a-z][a-z0-9_-]{0,62}")
Row = dict[str, object]


@dataclass(frozen=True)
class Contract:
    mode: str
    inputs: dict[str, str]
    outputs: dict[str, str]
    operations: frozenset[str]
    timeout: float
    concurrency: int


def _row(value: object) -> Row:
    if type(value) is not dict:
        raise ValueError
    return cast(Row, value)


def _pairs(items: list[tuple[str, object]]) -> Row:
    result = dict(items)
    if len(result) != len(items):
        raise ValueError
    return result


def decode(data: bytes) -> Row:
    return _row(json.loads(data.decode("utf-8"), object_pairs_hook=_pairs))


def frame(payload: Row) -> bytes:
    data = json.dumps(payload, allow_nan=False, ensure_ascii=False, separators=(",", ":")).encode()
    if len(data) > LIMIT:
        raise ValueError
    return data


def _name(value: object) -> str:
    if type(value) is not str or not _NAME.fullmatch(value):
        raise ValueError
    return value


def _operation(value: object) -> str:
    if type(value) is not str or value.count(".") != 1:
        raise ValueError
    resource, operation = value.split(".")
    if operation in ("create", "list", "read", "update", "delete"):
        raise ValueError
    return _name(resource) + "." + _name(operation)


def _shape(value: object) -> dict[str, str]:
    result: dict[str, str] = {}
    for key, kind in _row(value).items():
        if key in ("constructor", "prototype") or type(kind) is not str or kind not in ("text", "integer", "boolean"):
            raise ValueError
        result[_name(key)] = kind
    if len(result) > 32:
        raise ValueError
    return result


def _contract(value: object) -> Contract:
    raw = _row(value)
    mode, operations = raw.get("mode"), raw.get("operations")
    timeout, concurrency = raw.get("timeoutMs", 3000), raw.get("concurrency", 1)
    if type(mode) is not str or mode not in ("native", "http") or type(operations) is not list:
        raise ValueError
    if type(timeout) is not int or not 1 <= timeout <= 30000:
        raise ValueError
    if type(concurrency) is not int or not 1 <= concurrency <= 16:
        raise ValueError
    members = cast(list[object], operations)
    if len(members) > 128:
        raise ValueError
    return Contract(
        mode, _shape(raw.get("input")), _shape(raw.get("output")),
        frozenset(_operation(key) for key in members), timeout / 1000, concurrency,
    )


def contracts(data: bytes) -> dict[str, Contract]:
    body = decode(data)
    version = body.get("version")
    entries = _row(body.get("gateways"))
    if type(version) is not int or version != 1 or len(entries) > 64:
        raise ValueError
    return {_name(name): _contract(value) for name, value in entries.items()}


def checked(value: object, fields: dict[str, str]) -> Row:
    row = _row(value)
    if row.keys() != fields.keys():
        raise ValueError
    for name, kind in fields.items():
        item = row[name]
        if kind == "integer" and type(item) is int and abs(item) < 2**53:
            continue
        if kind == "text" and type(item) is str and len(item.encode()) <= 16384:
            continue
        if kind == "boolean" and type(item) is bool:
            continue
        raise ValueError
    return row.copy()


def _integer(raw: str) -> int:
    if len(raw) > 128:
        raise ValueError
    power = raw.lower().partition("e")[2]
    if power and abs(int(power)) > 128:
        raise ValueError
    numerator, denominator = Decimal(raw).as_integer_ratio()
    if denominator != 1 or abs(numerator) >= 2**53:
        raise ValueError
    return numerator


def receive(data: bytes, token: str, contract: Contract) -> Row:
    if len(data) > LIMIT:
        raise ValueError
    result = _row(json.loads(
        data.decode("utf-8"), object_pairs_hook=_pairs, parse_int=_integer, parse_float=_integer,
    ))
    if result.keys() != {"id", "version", "output"} or result["id"] != token:
        raise ValueError
    if type(result["version"]) is not int or result["version"] != 1:
        raise ValueError
    return checked(result["output"], contract.outputs)


def serve(path: Path, name: str, handler: Callable[[Row], Row]) -> None:
    with path.open("rb") as file:
        data = file.read(1_048_577)
    if len(data) > 1_048_576:
        raise ValueError("Gateway contract is too large.")
    contract = contracts(data)[name]
    if contract.mode != "native":
        raise ValueError("Native gateway required.")
    while line := sys.stdin.buffer.readline(LIMIT + 1):
        if not line.endswith(b"\n"):
            raise ValueError("Invalid gateway frame.")
        token = ""
        try:
            request = decode(line)
            uid = request.get("id")
            if type(uid) is not str or str(UUID(uid)) != uid or request.keys() != {"version", "id", "gateway", "input"}:
                raise ValueError
            token = uid
            if request["gateway"] != name or type(request["version"]) is not int or request["version"] != 1:
                raise ValueError
            output = handler(checked(request["input"], contract.inputs))
            reply = frame({"version": 1, "id": token, "output": checked(output, contract.outputs)})
        except Exception:
            reply = frame({"version": 1, "id": token, "error": "Worker rejected frame."})
        sys.stdout.buffer.write(reply + b"\n")
        sys.stdout.buffer.flush()
`,
};
