"""Exercise only the public host API, including the installed wheel without project sources."""

import asyncio
import sys
from collections.abc import Callable
from dataclasses import replace
from threading import Event
from typing import TYPE_CHECKING, cast
from unittest import TestCase

from order_adapter import Direct
from srijika_service import ROUTES, create_service
from srijika_service.adapter import (
    Action, AdapterError, Application, Call, Field, Memory, Reply, Request, Row, Service, bind, running, sync_running,
)
from srijika_service.adapter_test import run_adapter_conformance


if TYPE_CHECKING:
    from order_adapter.signals import SignalHost


def authorize(request: Request) -> str:
    return "member" if request.headers.get("authorization") == "Bearer demo" else ""


async def policy(call: Call) -> bool:
    return call.principal == "member"


async def cancel(call: Call, row: Row) -> Row:
    assert (call.operation, call.path, call.policy) == ("cancel", "/api/orders/:id/cancel", "staff")
    row.update(note="Cancelled", internal_note=call.input["reason"])
    return row


orders = "/api/orders"
headers = {"Authorization": "Bearer demo"}
create = Request("POST", orders, headers, {"note": "First", "paid": False})
actions = {"orders.cancel": cancel}
rules = {"staff": policy}
reject = TestCase().assertRaises


def startup() -> None:
    with reject(AdapterError):
        bind(ROUTES, authorize, {}, actions)
    with reject(AdapterError):
        bind(ROUTES, authorize, rules, {})
    with reject(AdapterError):
        bind(ROUTES, authorize, rules, {"orders.cancel": cast(Action, policy)})
    with reject(AdapterError):
        bind([*ROUTES, ROUTES[0]], authorize, rules, actions)
    with reject(AdapterError):
        bind([replace(ROUTES[0], action="wrong")], authorize, rules, actions)
    service = bind(ROUTES, authorize, rules, actions)
    with reject(AdapterError), sync_running(service):
        raise AssertionError("Async binding admitted by synchronous host")
    with reject(ValueError):
        Service(ROUTES, cast(Callable[[Request], str], policy), lambda _, c: True, lambda c, r: r)

    class Unsupported(Direct):
        version = 9

    class StartupProbe(Direct):
        started = False

        def start(self, application: Application) -> None:
            self.started = True
            super().start(application)

    host = StartupProbe()
    local = bind(ROUTES, authorize, {"staff": lambda c: True}, {"orders.cancel": lambda c, r: r})
    with reject(AdapterError), sync_running(local, host, required=frozenset({"storage"})):
        raise AssertionError("Missing capability admitted")
    assert not host.started and host.application is None
    with reject(AdapterError), sync_running(local, Unsupported()):
        raise AssertionError("Unsupported adapter admitted")
    with sync_running(local, host) as app:
        assert host.send_sync(create).status == 201
    assert app.dispatch_sync(create).status == host.send_sync(create).status == 503


async def interrupted_transaction() -> None:
    entered, release = asyncio.Event(), Event()
    loop, memory = asyncio.get_running_loop(), Memory()

    def blocking(call: Call, row: Row) -> Row:
        row["note"] = call.input["reason"]
        loop.call_soon_threadsafe(entered.set)
        assert release.wait(3)
        return row

    service = bind(ROUTES, authorize, rules, {"orders.cancel": blocking}, memory)
    async with running(service) as app:
        saved = await app.dispatch(create)
        record = orders + "/" + str(cast(Row, cast(Row, saved.body)["data"])["id"])
        action = Request("POST", record + "/cancel", headers, {"reason": "Discard"})
        task = asyncio.create_task(app.dispatch(action))
        await asyncio.wait_for(entered.wait(), 3)
        task.cancel()
        await asyncio.sleep(0)
        release.set()
        with reject(asyncio.CancelledError):
            await task
        assert await app.dispatch(Request("GET", record, headers)) == Reply(200, saved.body)
    assert (await app.dispatch(create)).status == 503


async def shutdown() -> None:
    entered, finished = asyncio.Event(), asyncio.Event()

    async def delayed(call: Call, row: Row) -> Row:
        row["note"] = call.input["reason"]
        entered.set()
        try:
            await asyncio.Event().wait()
        finally:
            finished.set()
        return row

    service = bind(ROUTES, authorize, rules, {"orders.cancel": delayed})
    async with running(service) as app:
        saved = await app.dispatch(create)
        record = orders + "/" + str(cast(Row, cast(Row, saved.body)["data"])["id"])
        action = Request("POST", record + "/cancel", headers, {"reason": "Discard"})
        pending = asyncio.create_task(app.dispatch(action))
        await asyncio.wait_for(entered.wait(), 3)
    assert finished.is_set() and (await pending).status == 504
    async with running(service) as reopened:
        assert await reopened.dispatch(Request("GET", record, headers)) == Reply(200, saved.body)


async def main() -> None:

    startup()
    await interrupted_transaction()
    await shutdown()

    class Broken(Direct):
        def start(self, application: Application) -> None:
            super().start(application)
            raise RuntimeError("partial startup")

    broken = Broken()
    service = bind(ROUTES, authorize, rules, actions)
    with reject(RuntimeError):
        async with running(service, broken):
            raise AssertionError("Broken adapter started")
    assert broken.application is None
    hosts: list[Direct | SignalHost] = [Direct()]
    signals = None
    installed = sys.argv[-1] == "installed"
    if installed:
        from order_adapter import signals as signal_adapter

        signals = signal_adapter.SignalHost()
        hosts.append(signals)
    else:
        with sync_running(create_service(), Direct()) as app:
            assert app.dispatch_sync(create).status == 201

    previous: tuple[Request, Reply] | None = None
    for host in hosts:
        checks = await run_adapter_conformance(host, host.send)
        assert len(checks) == 11 and host.application is None
        if signals is not None:
            assert not signals.signal.receivers
        async with running(service, host) as app:
            assert app.routes == ROUTES
            if previous is not None:
                assert await host.send(previous[0]) == previous[1]
            with reject(TypeError):
                cast(dict[str, Field], app.routes[0].fields)["internal_note"] = Field("text")
            assert (await host.send(Request("POST", orders))).status == 403
            made = await host.send(create)
            assert made.status == 201
            row = cast(Row, cast(Row, made.body)["data"])
            assert row["paid"] is False and "internal_note" not in row
            url = orders + "/" + str(row["id"]) + "/cancel"
            assert (await host.send(Request("POST", url, headers, {"reason": 2}))).status == 400
            reply = await host.send(Request("POST", url, headers, {"reason": "staff only"}))
            assert reply == Reply(200, {"data": dict(row, note="Cancelled")})
            previous = (Request("GET", orders + "/" + str(row["id"]), headers), reply)
        assert (await host.send(create)).status == 503
    print("Verified", len(hosts), "host(s)")


asyncio.run(main())
