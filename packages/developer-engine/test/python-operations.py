"""Use the public dispatcher and the standalone adapter against independent repositories."""

import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from threading import Barrier
import sys

sys.path[:0] = sys.argv[1:]
from order_adapter import Direct
from srijika_service import ROUTES, Failure, Memory, Reply, Request, Service, create_service
from srijika_service.adapter import bind, running, sync_running
from srijika_service.bindings import apply_action, authenticate
from srijika_service.runtime import Scope


class Store:
    def __init__(self):
        self.memory = Memory()
        self.abort = False

    @contextmanager
    def transaction(self, resource):
        with self.memory.transaction(resource) as rows:
            yield rows
            if self.abort:
                raise Failure(409)


orders = "/api/orders"
items = "/api/items"


def exercise(send, store):
    def call(method, path, status, data=None, actor="editor"):
        reply = send(Request(method, path, {"Authorization": "Bearer " + actor}, data))
        assert reply.status == status, (method, path, reply)
        return reply.body

    call("GET", orders, 403, actor="unknown")
    call("POST", orders, 403, {"note": "Denied"}, "reader")
    for invalid in ({"note": 1}, {"internal_note": "secret"}, {"status": "paid"}):
        call("POST", orders, 400, invalid)
    alpha = call("POST", orders, 201, {"note": "Alpha"})["data"]
    a = orders + "/" + alpha["id"]
    beta = call("POST", orders, 201, {"note": "Beta"})["data"]
    b = orders + "/" + beta["id"]
    call("DELETE", a, 404)
    call("PATCH", b, 200, {"note": "Beta updated"})
    visible = {"id": beta["id"], "note": "Beta updated"}
    assert call("GET", b, 200, actor="scoped") == {"data": visible}
    call("GET", a, 404, actor="scoped")
    call("PATCH", b, 403, {"note": "Denied"}, "scoped")
    call("POST", a + "/cancel", 403, {"grams": 100}, "scoped")
    assert call("GET", orders + "?sort=note&limit=1", 200, actor="scoped") == {
        "page": {"offset": 0, "limit": 1, "hasMore": False}, "data": [visible],
    }
    assert call("GET", orders + "?filter.note=Alpha", 200, actor="scoped")["data"] == []
    for query in ("filter.status=cancelled", "sort=status", "sort=internal_note"):
        assert call("GET", orders + "?" + query, 400, actor="scoped") == {"error": "Unknown query field."}
    for body in ({}, {"grams": True}, {"grams": 2**31}, {"grams": 100, "unexpected": 1}):
        call("POST", a + "/cancel", 400, body)
    call("POST", a + "/cancel", 502, {"grams": -1})
    store.abort = True
    call("POST", a + "/cancel", 409, {"grams": 100})
    store.abort = False
    assert call("GET", a, 200) == {"data": alpha}
    start = Barrier(2, timeout=5)

    def cancel():
        start.wait()
        return call("POST", a + "/cancel", 200, {"grams": 100})

    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = [pool.submit(cancel) for _ in range(2)]
        result = [future.result(timeout=5) for future in pending]
    final = {**alpha, "status": "cancelled", "shipping_cents": 110, "cancel_count": 1}
    assert result == [{"data": final}] * 2
    assert call("POST", a + "/cancel", 200, {"grams": 500}) == {"data": final}
    with store.transaction("orders") as rows:
        assert rows[alpha["id"]] == {**final, "internal_note": "staff only"}
    product = call("POST", items, 201, {"title": "Tea", "stock": 2, "ready": False})["data"]
    path = items + "/" + product["id"]
    call("DELETE", path, 403, actor="reader")
    assert call("PATCH", path, 200, {"stock": None})["data"] == {**product, "stock": None}
    assert call("DELETE", path, 204) is None
    call("GET", path, 404)


def scope_guards():
    storage = Memory()
    permission = Scope(where={"internal_note": "dept"}, readable=("id", "note"), writable=("note",))
    service = Service(ROUTES, authenticate, lambda label, call: permission, apply_action, storage)

    def request(method, path, body=None):
        return service.dispatch(Request(method, path, {}, body))

    first = request("POST", orders, {"note": "Owned"}).body["data"]
    path = orders + "/" + first["id"]
    with storage.transaction("orders") as rows:
        assert rows[first["id"]]["internal_note"] == "dept"
    assert request("POST", path + "/cancel", {"grams": 100}).status == 403
    permission = Scope(where={"internal_note": "other"})
    assert request("GET", path).status == 404
    assert request("PATCH", path, {"note": "Other"}).status == 404
    assert request("POST", path + "/cancel", {"grams": 100}).status == 404
    permission = Scope(where={"note": "Owned"})
    assert request("PATCH", path, {"note": "Different"}).status == 403
    assert request("POST", orders, {"note": "Different"}).status == 403
    permission = Scope(readable=(), writable=())
    assert request("GET", path) == Reply(200, {"data": {}})
    assert request("PATCH", path, {"note": "Changed"}).status == 400
    assert request("POST", path + "/cancel", {"grams": 100}).status == 403
    permission = Scope(where={"ready": False}, readable=("id", "title"), writable=("title",))
    assert request("POST", items, {"title": "Tea", "ready": False}).status == 400
    tea = request("POST", items, {"title": "Tea"}).body["data"]
    assert set(tea) == {"id", "title"}
    product = items + "/" + tea["id"]
    with storage.transaction("items") as rows:
        assert rows[tea["id"]]["ready"] is False
    permission = Scope(where={"ready": True})
    assert request("DELETE", product).status == 404
    permission = True
    assert request("GET", product).status == 200
    original = request("GET", path).body["data"]
    assert original["note"] == "Owned" and original["status"] is None
    for permission in (1, {}, Scope(where={"note": 1}), Scope(readable="note"), Scope(writable=("unknown",))):
        assert request("GET", path) == Reply(500, {"error": "Internal error."})


async def async_policy():
    async def limited(call):
        return Scope(readable=("note",))

    adapter = Direct()
    service = bind(ROUTES, authenticate, {"reader": limited, "editor": limited}, {"orders.cancel": apply_action})
    async with running(service, adapter):
        reply = await adapter.send(Request("POST", orders, {}, {"note": "A"}))
        assert reply == Reply(201, {"data": {"note": "A"}})


store = Store()
exercise(create_service(store).dispatch, store)
custom = Direct()
store = Store()
with sync_running(create_service(store), custom):
    exercise(custom.send_sync, store)
scope_guards()
asyncio.run(async_policy())
print("ok")
