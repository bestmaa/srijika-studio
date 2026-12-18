"""Exercise ASGI lifecycle, framing and cancellation with no server dependency."""

import asyncio
import json
import sys

sys.path[:0] = sys.argv[1:3]

from srijika_service import ROUTES, Call, Request, Row
from srijika_service.adapter import bind
from srijika_service.asgi import Asgi

HEADERS = [(b"Content-Type", b"application/json"), (b"Authorization", b"Bearer demo")]
BASE = "/desk/api/orders"
LIMIT = 1024 * 1024
Event = dict[str, object]


class Session:
    def __init__(self) -> None:
        self.received: asyncio.Queue[Event] = asyncio.Queue()
        self.sent: asyncio.Queue[Event] = asyncio.Queue()

    def emit(self, name: str, **fields: object) -> None:
        self.received.put_nowait({"type": name, **fields})

    async def http(
        self, api: Asgi, method: str = "GET", path: str = BASE, *,
        headers: list[tuple[bytes, bytes]] = HEADERS, **extra: object,
    ) -> None:
        scope = {"type": "http", "method": method, "path": path, "headers": headers, **extra}
        await api(scope, self.received.get, self.sent.put)

    def read(self, status: int) -> bytes:
        start = self.sent.get_nowait()
        assert start["type"] == "http.response.start" and start["status"] == status, start
        assert (b"cache-control", b"private, no-store") in start["headers"]
        reply = self.sent.get_nowait()
        assert reply["type"] == "http.response.body" and self.sent.empty()
        return reply["body"]


async def check() -> None:
    started, release, interrupted = asyncio.Event(), asyncio.Event(), asyncio.Event()

    async def authenticate(req: Request) -> str:
        if req.headers.get("authorization") == "Bearer demo":
            return "staff"
        if req.headers.get("cookie") == "theme=dark; access=yes" and req.headers.get("x-tag") == "a, b":
            return "reader"
        return ""

    def allow(call: Call) -> bool:
        return call.principal == "staff" or (
            call.principal == "reader" and call.method == "GET" and call.path == "/api/orders/:id"
        )

    async def cancel(call: Call, row: Row) -> Row:
        assert call.operation == "cancel" and call.path == "/api/orders/:id/cancel"
        started.set()
        try:
            await release.wait()
        except asyncio.CancelledError:
            interrupted.set()
        row["note"] = "updated"
        return row

    service = bind(ROUTES, authenticate, {"staff": allow}, {"orders.cancel": cancel})
    api = Asgi(service, prefix="/desk", concurrency=2, timeout=0.8)

    async def send(
        status: int, method: str = "GET", path: str = BASE,
        body: bytes = b"", **kwargs: object,
    ) -> bytes:
        session = Session()
        session.emit("http.request", body=body)
        await session.http(api, method, path, **kwargs)
        return session.read(status)

    await send(503)
    invalid = Session()
    invalid.emit("lifespan.shutdown")
    await api({"type": "lifespan"}, invalid.received.get, invalid.sent.put)
    assert invalid.sent.get_nowait() == {"type": "lifespan.startup.failed", "message": "Service unavailable."}
    life = Session()
    live = asyncio.create_task(api({"type": "lifespan"}, life.received.get, life.sent.put))
    life.emit("lifespan.startup")
    assert await life.sent.get() == {"type": "lifespan.startup.complete"}
    await send(404, path="/api/orders")
    await send(404, raw_path=b"/desk/api/%6frders")
    await send(404, path=BASE + "/../orders")
    await send(405, method="PUT")
    assert await send(405, method="HEAD") == b""
    await send(400, headers=HEADERS + [(b"authorization", b"Bearer demo")])
    await send(400, headers=[(b"authorization", b"Bearer demo, Bearer other")])
    await send(403, headers=[])
    await send(415, "POST", body=b"{}", headers=[(b"content-type", b"text/plain")])
    await send(400, "POST", body=b'{"note":"first","n\\u006fte":"other"}')
    await send(400, "POST", body=b'{"note":')
    await send(400, "POST", body=b'{"note":"x","internal_note":"private"}')
    await send(400, "GET", body=b"{}")
    await send(413, "POST", headers=HEADERS + [(b"content-length", b"1048577")])
    upload = Session()
    upload.emit("http.request", body=b" " * LIMIT, more_body=True)
    upload.emit("http.request", body=b"x")
    await upload.http(api, "POST")
    upload.read(413)
    await send(400, query_string=b"limit=2&limit=3")

    incomplete = Session()
    incomplete.emit("http.request", body=b'{"note":"left"}', more_body=True)
    incomplete.emit("http.disconnect")
    await incomplete.http(api, "POST")
    assert incomplete.sent.empty()
    disconnected = Session()
    disconnected.emit("http.request", body=b'{"note":"left"}')
    disconnected.emit("http.disconnect")
    await disconnected.http(api, "POST")
    assert disconnected.sent.empty()
    assert json.loads(await send(200))["data"] == []

    data = b'{"note":"before"}'.ljust(LIMIT)
    create = Session()
    create.emit("http.request", body=data[:10], more_body=True)
    create.emit("http.request", body=data[10:])
    await create.http(api, "POST")
    before = create.read(201)
    item = BASE + "/" + json.loads(before)["data"]["id"]
    assert "internal_note" not in json.loads(before)["data"]
    repeated = [(b"cookie", b"theme=dark"), (b"Cookie", b"access=yes"), (b"x-tag", b"a"), (b"x-tag", b"b")]
    await send(403, headers=repeated)
    await send(403, "DELETE", item, headers=repeated)
    assert await send(200, path=item, headers=repeated) == before
    assert await send(200, path="/outer" + item, root_path="/outer") == before

    action = item + "/cancel"
    cancel_body = b'{"reason":"pause"}'
    for mode in ("disconnect", "timeout"):
        started.clear()
        interrupted.clear()
        work = Session()
        work.emit("http.request", body=cancel_body)
        pending = asyncio.create_task(work.http(api, "POST", action))
        await started.wait()
        assert not pending.done()
        if mode == "disconnect":
            stalled = Session()
            waiting = asyncio.create_task(stalled.http(api, "POST"))
            await asyncio.sleep(0)
            await send(503)
            work.emit("http.disconnect")
            await pending
            assert work.sent.empty()
            await waiting
            stalled.read(504)
        else:
            await pending
            work.read(504)
        assert interrupted.is_set()
        assert await send(200, path=item) == before

    second = json.loads(await send(201, "POST", body=b'{"note":"another"}'))["data"]["id"]
    assert await send(204, "DELETE", BASE + "/" + second) == b""
    started.clear()
    finishing = asyncio.create_task(send(200, "POST", action, cancel_body))
    await started.wait()
    life.emit("lifespan.shutdown")
    await asyncio.sleep(0)
    await send(503)
    assert not live.done()
    release.set()
    assert json.loads(await finishing)["data"]["note"] == "updated"
    await live
    assert await life.sent.get() == {"type": "lifespan.shutdown.complete"}
    await send(503)
    print("ok")


asyncio.run(asyncio.wait_for(check(), timeout=12))
