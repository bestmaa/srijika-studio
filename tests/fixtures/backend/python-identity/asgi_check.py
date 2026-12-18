"""Check identity opt-in, cancellation and the async adapter against an existing project."""

import asyncio
import json
from pathlib import Path
from secrets import token_hex

from srijika_service import ROUTES, Request, create_service
from srijika_service.adapter import bind
from srijika_service.asgi import Asgi
from srijika_service.identity import with_identity
from srijika_service.sqlite import open_local


AUTH = "/api/_modules/auth/"
ORIGIN = "https://shop.invalid"


async def call(app, method, path, status, payload=None, cookie=b""):
    events = asyncio.Queue()
    await events.put({"type": "http.request", "body": json.dumps(payload).encode() if payload is not None else b""})
    messages = []

    async def send(message):
        messages.append(message)

    headers = [(b"origin", ORIGIN.encode()), (b"content-type", b"application/json"), (b"cookie", cookie)]
    scope = {"type": "http", "method": method, "path": path, "headers": headers}
    await app(scope, events.get, send)
    assert [message["type"] for message in messages] == ["http.response.start", "http.response.body"]
    assert messages[0]["status"] == status
    return dict(messages[0]["headers"])


async def policy(call):
    return call.principal == "session:store.owner"


def expect_invalid(service, **options):
    try:
        with_identity(service, Path.cwd(), **options)
    except ValueError:
        return
    raise AssertionError("Invalid origin or provider accepted")


async def main():
    root = Path.cwd()
    expect_invalid(create_service(), origin=ORIGIN)
    with open_local(root, ROUTES) as database:
        raw = bind(
            ROUTES, lambda _: "", {"staff": policy}, {"orders.cancel": lambda _, row: row}, database,
        )
        expect_invalid(raw, origin=ORIGIN, local_http=True)
        for origin in ("http://shop.invalid", "https://shop.invalid/admin", "https://name@shop.invalid"):
            expect_invalid(raw, origin=origin)
        managed = with_identity(raw, root, origin=ORIGIN, principal=lambda user: "session:" + user.username)
        assert managed.async_only
        assert raw.service.dispatch(Request("GET", AUTH + "status")).status == 404
        async with Asgi(managed) as app:
            await call(app, "GET", AUTH + "status", 200)
            setup = root / ".srijika/owner-setup.txt"
            credentials = {"username": "store.owner", "password": token_hex(20)}
            body = {**credentials, "setup": setup.read_text().strip()}
            cancelled = iter((False, False, True))
            headers = {"origin": ORIGIN, "content-type": "application/json"}
            claim = Request("POST", AUTH + "bootstrap", headers, body)
            assert managed.service.dispatch(claim, cancelled=lambda: next(cancelled)).status == 504
            assert setup.exists()
            await call(app, "POST", AUTH + "bootstrap", 200, body)
            assert not setup.exists()
            headers = await call(app, "POST", AUTH + "sign-in", 200, credentials)
            assert b"Secure" in headers[b"set-cookie"]
            cookie = headers[b"set-cookie"].split(b";")[0]
            await call(app, "GET", "/api/orders", 200, cookie=cookie)
            await call(app, "POST", AUTH + "sign-out", 200, {}, cookie)
            await call(app, "GET", "/api/orders", 403, cookie=cookie)


asyncio.run(main())
