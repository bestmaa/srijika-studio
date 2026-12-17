export const pythonAdapterConformance = String.raw`"""Exercise a disposable host through its public request boundary."""

import asyncio
from collections.abc import Awaitable, Callable
from typing import cast

from .adapter import Adapter, AdapterError, Call, Field, Reply, Request, Route, Row, bind, running

Send = Callable[[Request], Awaitable[Reply]]


def _check(ok: bool, case: str) -> None:
    if not ok:
        raise AssertionError("Adapter conformance failed: " + case)


def _routes() -> tuple[Route, ...]:
    fields = {
        "id": Field("uuid", primary=True),
        "note": Field("text", required=True, writable=True),
        "private_note": Field("text", private=True),
    }
    return (
        Route("POST", "/api/orders", "orders", "create", "staff", 201, fields),
        Route("GET", "/api/orders/:id", "orders", "read", "staff", 200, fields),
        Route("POST", "/api/orders/:id/cancel", "orders", "cancel", "staff", 200, fields,
              "orders.cancel", {"reason": Field("text", required=True)}),
    )


async def run_adapter_conformance(adapter: Adapter, send: Send) -> tuple[str, ...]:
    """Use a fresh async host. Forward send through the actual adapter, including shutdown."""
    started, cleaned = asyncio.Event(), asyncio.Event()
    headers = {"authorization": "Bearer example"}

    def authenticate(request: Request) -> str:
        return "staff" if request.headers.get("authorization") == headers["authorization"] else ""

    async def cancel(call: Call, row: Row) -> Row:
        row["note"] = call.input["reason"]
        row["private_note"] = "internal"
        if row["note"] == "pause":
            started.set()
            try:
                await asyncio.Event().wait()
            finally:
                cleaned.set()
        return row

    try:
        bind(_routes(), authenticate, {}, {"orders.cancel": cancel})
    except AdapterError:
        pass
    else:
        raise AssertionError("A missing policy was accepted.")
    service = bind(_routes(), authenticate, {"staff": lambda c: c.principal == "staff"},
                   {"orders.cancel": cancel})
    async with asyncio.timeout(10), running(service, adapter) as app:
        _check(app.routes == _routes(), "routes")
        path = "/api/orders"
        denied = Request("POST", path, body={"note": "First"})
        _check((await send(denied)).status == 403, "denial")
        _check((await send(Request("POST", path, headers, {}))).status == 400, "input")
        created = await send(Request("POST", path, headers, {"note": "First"}))
        _check(created.status == 201, "create")
        row = cast(Row, cast(Row, created.body)["data"])
        _check(set(row) == {"id", "note"} and type(row["id"]) is str, "projection")
        record = path + "/" + str(row["id"])
        action = record + "/cancel"
        changed = await send(Request("POST", action, headers, {"reason": "Done"}))
        _check(changed == Reply(200, {"data": {"id": row["id"], "note": "Done"}}), "action")
        task = asyncio.create_task(_send(send, Request("POST", action, headers, {"reason": "pause"})))
        try:
            await asyncio.wait_for(started.wait(), 3)
        finally:
            task.cancel()
            result = await asyncio.gather(task, return_exceptions=True)
        _check(isinstance(result[0], asyncio.CancelledError) or result[0] == Reply(
            504, {"error": "Request cancelled."}), "cancellation")
        _check(cleaned.is_set(), "cleanup")
        _check(await send(Request("GET", record, headers)) == changed, "rollback")
    _check((await send(denied)).status == 503, "shutdown")
    return ("missing policy", "routes", "denial", "input", "create", "projection", "action",
            "cancellation", "cleanup", "rollback", "shutdown")


async def _send(send: Send, request: Request) -> Reply:
    return await send(request)
`;
