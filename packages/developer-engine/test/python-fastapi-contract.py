"""Run the same requests with or without the optional starter in an isolated interpreter."""

import asyncio
from dataclasses import replace
from importlib.util import find_spec
import json
from pathlib import Path
import sys

output, source, schema = sys.argv[1:4]
sys.path[:0] = [output, source]
packages = ("fastapi", "pydantic", "uvicorn", "starlette")
assert all(find_spec(name) is None for name in packages)

from srijika_service import ROUTES, Service, create_service
from srijika_service.asgi import Asgi

assert all(name not in sys.modules for name in packages)
schema = Path(schema)
document = schema.read_bytes()
accepted = [(b"authorization", b"Bearer demo")]
orders = "/api/orders"


async def call(app, method, path, status, body=b"", headers=accepted):
    incoming = asyncio.Queue()
    incoming.put_nowait({"type": "http.request", "body": body})
    sent = []

    async def send(message):
        sent.append(message)

    scope = {
        "type": "http", "http_version": "1.1", "scheme": "http",
        "method": method, "path": path, "raw_path": path.encode(), "query_string": b"",
        "headers": [*headers, (b"content-type", b"application/json")],
    }
    await asyncio.wait_for(app(scope, incoming.get, send), 5)
    start, response = sent
    assert start["status"] == status, (method, path, start)
    assert response["type"] == "http.response.body"
    return response["body"]


async def exercise(app):
    reports = []

    async def check(method, path, status, body=b"", headers=accepted):
        data = await call(app, method, path, status, body, headers)
        result = json.loads(data) if data else None
        if result and "data" in result:
            assert "internal_note" not in result["data"]
            key = result["data"]["id"]
            result["data"]["id"] = "order"
        else:
            key = None
        reports.append({"status": status, "body": result})
        return key

    await check("POST", orders, 403, b'{"note":"Denied"}', [])
    await check("GET", orders, 403, headers=[(b"authorization", b"invalid")])
    await check("GET", orders, 400, headers=accepted + accepted)
    await check("GET", orders + "/", 404)
    for invalid in (b'{}', b'{"note":null}', b'{"note":"One","note":"Two"}',
                    b'{"note":"Lunch","internal_note":"No"}', b'{"note":"Lunch","paid":"false"}'):
        await check("POST", orders, 400, invalid)
    key = await check("POST", orders, 201, b'{"note":"Lunch","amount":1200}')
    assert reports[-1]["body"]["data"]["paid"] is None
    item = orders + "/" + key
    await check("GET", item, 200)
    listing = json.loads(await call(app, "GET", orders, 200))
    assert [row["id"] for row in listing["data"]] == [key]
    assert all("internal_note" not in row for row in listing["data"])
    for method, path, body in (("GET", item, b""), ("PATCH", item, b'{"paid":true}'),
                               ("DELETE", item, b"")):
        await check(method, path, 403, body, [])
    await check("PATCH", item, 200, b'{"paid":true}')
    await check("POST", item + "/cancel", 409, b'{"reason":"Paid"}')
    await check("PATCH", item, 200, b'{"paid":false}')
    assert reports[-1]["body"]["data"]["amount"] == 1200
    await check("PATCH", item, 200, b'{"amount":null}')
    assert reports[-1]["body"]["data"]["paid"] is False
    assert reports[-1]["body"]["data"]["amount"] is None
    await check("POST", item + "/cancel", 403, b'{"reason":"Denied"}', [])
    await check("POST", item + "/cancel", 400, b'{}')
    await check("POST", item + "/cancel", 200, b'{"reason":"Changed plans"}')
    assert reports[-1]["body"]["data"]["note"] == "Cancelled"
    await check("DELETE", item, 204)
    await check("GET", item, 404)
    return reports


def stale(make_app):
    invalid = Path("invalid.json")
    for change in ("route", "field"):
        spec = json.loads(document)
        if change == "route":
            spec["paths"]["/api/moved"] = spec["paths"].pop(orders)
        else:
            post = spec["paths"][orders]["post"]
            fields = post["requestBody"]["content"]["application/json"]["schema"]["properties"]
            fields["internal_note"] = {"type": "string"}
        invalid.write_text(json.dumps(spec), "utf-8")
        try:
            make_app(create_service(), invalid, publish_schema=True)
            raise AssertionError("Stale OpenAPI was accepted.")
        except ValueError:
            pass
    moved = [replace(ROUTES[0], policy="other"), *ROUTES[1:]]
    service = Service(moved, lambda request: "", lambda policy, call: True, lambda call, row: row)
    try:
        make_app(service, schema, publish_schema=True)
        raise AssertionError("Changed routes were accepted.")
    except ValueError:
        pass


async def run():
    if len(sys.argv) == 4:
        async with Asgi(create_service()) as app:
            result = await exercise(app)
        assert all(name not in sys.modules for name in packages)
        return result

    sys.path.extend(sys.argv[4:6])
    from serve_orders import build
    from starter import make_app

    stale(make_app)
    app = build()
    async with app.router.lifespan_context(app):
        for hidden in ("/openapi.json", "/docs", "/redoc"):
            await call(app, "GET", hidden, 404, headers=[])
        result = await exercise(app)
    public = make_app(create_service(), schema, publish_schema=True)
    async with public.router.lifespan_context(public):
        assert public.openapi() == json.loads(document)
        assert await call(public, "GET", "/openapi.json", 200, headers=[]) == document
        await call(public, "GET", orders, 403, headers=[])
    return result


print(json.dumps(asyncio.run(run()), sort_keys=True))
