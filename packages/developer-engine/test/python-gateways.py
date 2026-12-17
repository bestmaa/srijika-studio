"""Run against actual generated files and disposable subprocesses on Linux."""

import asyncio
from collections.abc import Generator
from contextlib import contextmanager
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import json
import os
import sys

from srijika_service import Failure, Request, create_service
from srijika_service.gateway import GatewayClient, Http, Native, platform_key
from fees import Fees
from client import run

root = Path.cwd()
contract = root / ".srijika/generated/backend/python/gateways.json"
program = root / "bin/fault"
values = {"morning": 1000, "evening": 5400}


@contextmanager
def rejected(status: int) -> Generator[None, None, None]:
    try:
        yield
    except Failure as failure:
        assert failure.status == status, (status, failure.status)
    else:
        raise AssertionError("expected failure")


def bindings(url: str, filename: str = "bin/sales") -> dict[str, Http | Native]:
    return {"sales": Native({platform_key(): filename}), "fees": Http(url)}


def worker(code: str) -> None:
    text = f"#!{sys.executable} -IBS\nimport json, os, sys, time\nframe=json.loads(input())\n"
    text += 'result={"version":1,"id":frame["id"],"output":{"gross":6400}}\n'
    program.write_text(text + code + "\n")
    program.chmod(0o700)


def failures(url: str) -> None:
    worker("sys.exit(1)")
    with GatewayClient(root, contract, bindings(url, "bin/fault")) as client:
        with client.for_operation("orders.summary") as api:
            good = "print(json.dumps(result),flush=True)"
            for bad in [
                "sys.exit(1)", "print('not-json')", "print('!'*131072)",
                good + ";sys.exit(1)", good + ";print('extra')",
                "result['id']='other';" + good,
                "result['version']=True;" + good,
                "result['output']['gross']=True;" + good,
                "result['output']['unexpected']='secret';" + good,
                "result['output']['gross']=2**53;" + good,
                "print(json.dumps(result)[:-1]+',\"version\":1}')",
            ]:
                worker(bad)
                with rejected(502):
                    api.call("sales", values)
            worker("assert 'DATABASE_URL' not in os.environ\n" + good)
            assert api.call("sales", values) == {"gross": 6400}
            with rejected(400):
                api.call("sales", {**values, "morning": True})
            with rejected(400):
                api.call("sales", {**values, "morning": 2**53})
            with rejected(400):
                api.call("sales", {**values, "other": 0})
            with rejected(403):
                client.for_operation("orders.read").call("sales", values)
        with rejected(403):
            api.call("sales", values)
    with rejected(503):
        client.for_operation("orders.summary").call("sales", values)


async def lifecycle(url: str) -> None:
    marker = root / "started"
    worker('open("started", "w").close();time.sleep(30)')
    client = GatewayClient(root, contract, bindings(url, "bin/fault"))
    with client.for_operation("orders.summary") as api:
        task = asyncio.create_task(api.acall("sales", values))
        async with asyncio.timeout(2):
            while not marker.exists():
                await asyncio.sleep(0.01)
        with rejected(503):
            await api.acall("sales", values)
        await client.aclose()
        with rejected(504):
            await task
    short = json.loads(contract.read_text())
    short["gateways"]["sales"]["timeoutMs"] = 100
    path = root / "short.json"
    path.write_text(json.dumps(short))
    with GatewayClient(root, path, bindings(url, "bin/fault")) as limited:
        try:
            create_service(gateways=limited)
        except ValueError:
            pass
        else:
            raise AssertionError("mismatched generated contract")
        with limited.for_operation("orders.summary") as api:
            with rejected(504):
                await api.acall("sales", values)
            worker("print(json.dumps(result))")
    with GatewayClient(root, contract, bindings(url)) as fresh:
        api = fresh.for_operation("orders.summary")
        assert await api.acall("sales", values) == {"gross": 6400}
        assert await api.acall("fees", {"gross": 6400}) == {"fee": 64}


class TestFees(Fees):
    redirects = 0

    def log_message(self, format: str, *args: object) -> None:
        pass

    def do_POST(self) -> None:
        if self.path == "/redirect":
            TestFees.redirects += 1
            self.send_response(307)
            self.send_header("Location", "/fees")
            self.end_headers()
        elif self.path == "/oversized":
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"x" * 70_000)
        else:
            super().do_POST()


def managed(url: str) -> None:
    try:
        create_service()
    except ValueError:
        pass
    else:
        raise AssertionError("missing gateway client")
    for path in ("../outside", "/bin/sales", "bin/alias"):
        try:
            with GatewayClient(root, contract, bindings(url, path)):
                raise AssertionError("unsafe path")
        except ValueError:
            pass
    with GatewayClient(root, contract, bindings(url + "/redirect")) as client:
        api = create_service(gateways=client)
        if hasattr(api, "using_identity"):
            class Sessions:
                routes = ()

                def session(self, request: Request, route: object) -> None:
                    return None

            api = api.using_identity(Sessions())
        auth = {"authorization": "Bearer demo"}
        order = api.dispatch(Request("POST", "/api/orders", auth, values))
        assert order.status == 201
        path = "/api/orders/" + order.body["data"]["id"]
        report = path + "/summary"
        assert api.dispatch(Request("POST", report, {}, {"confirmed": True})).status == 403
        assert api.dispatch(Request("POST", report, auth, {"confirmed": False})).status == 403
        assert TestFees.redirects == 0
        reply = api.dispatch(Request("POST", report, auth, {"confirmed": True}))
        assert reply.status == 502 and set(reply.body) == {"error"}
        assert TestFees.redirects == 1
        assert api.dispatch(Request("GET", path, auth)).body == order.body
    with GatewayClient(root, contract, bindings(url + "/oversized")) as client:
        with rejected(502):
            client.for_operation("orders.summary").call("fees", {"gross": 1})


assert os.environ["DATABASE_URL"] == "private-test-value"
(root / "bin/alias").symlink_to(root / "bin/sales")
with ThreadingHTTPServer(("127.0.0.1", 0), TestFees) as server:
    thread = Thread(target=server.serve_forever)
    thread.start()
    try:
        endpoint = f"http://127.0.0.1:{server.server_port}"
        run(root, endpoint + "/fees")
        failures(endpoint + "/fees")
        asyncio.run(lifecycle(endpoint + "/fees"))
        managed(endpoint)
    finally:
        server.shutdown()
        thread.join()
