"""Drive the generated development entry point over a real loopback connection."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from http.client import HTTPConnection
import json
import os
from pathlib import Path
from secrets import token_hex
import sys
from time import sleep

root = Path.cwd()
profile, dist, extras = sys.argv[1:]
sys.path[:0] = [str(root / "src"), str(root / ".srijika/generated/backend/python")]
if extras:
    sys.path.append(extras)
os.environ.update(SRIJIKA_PORT="0", SRIJIKA_LOCAL_HTTP="0", SRIJIKA_ADMIN_ENABLED="true",
                  SRIJIKA_ADMIN_DIST=dist, SRIJIKA_ORIGIN="https://shop.example")
from main import running
from srijika_service import OPENAPI_SHA256, Request

if profile in ("none", "custom"):
    import runpy
    os.environ["ORDERS_READ_TOKEN"] = token_hex(24)
    runpy.run_module("worker", run_name="__main__")
    with running("https://example.org") as service:
        assert service.dispatch(Request("GET", "/api/orders")).status == 403
        assert service.dispatch(Request("GET", "/api/_modules/auth/status")).status == 404
        assert "uvicorn" not in sys.modules and "fastapi" not in sys.modules and "psycopg" not in sys.modules
    sys.exit(0)

import server

user = {"username": "owner", "password": token_hex(24)}
if dist and os.name != "posix":
    # A private setup proof requires POSIX. Exercise a previously provisioned database.
    from srijika_service import ROUTES
    from srijika_service._identity_auth import verifier
    from srijika_service.sqlite import open_local

    with running("https://shop.example") as service:
        assert service.dispatch(Request("GET", "/api/_modules/auth/status")).status == 403
    with open_local(root, ROUTES) as db, db.identity_transaction() as tx:
        tx.execute("INSERT INTO srijika_data.accounts(username, verifier, active, owner) VALUES(?,?,1,1)",
                   user["username"], verifier(user))


def exercise(port, stop):
    def call(path, expected=200, data=None, headers=None, method=None):
        client = HTTPConnection("127.0.0.1", port, timeout=5)
        for _ in range(100):
            try:
                client.connect()
                break
            except ConnectionRefusedError:
                sleep(.05)
        try:
            body = json.dumps(data) if data is not None else None
            method = method or ("POST" if body else "GET")
            client.request(method, path, body, {"Content-Type": "application/json", **(headers or {})})
            response = client.getresponse()
            payload = response.read()
            assert response.status == expected, (method, path, response.status)
            return response.headers, payload
        finally:
            client.close()

    try:
        if not dist:
            call("/api/orders", 403)
            call("/admin", 404)
            call("/api/_modules/auth/status", 404)
            return
        headers, page = call("/ops/desk/resources/orders")
        assert b'data-mount="/ops/desk"' in page and "no-store" in headers["cache-control"]
        assert "default-src 'none'" in headers["content-security-policy"]
        for name in ("admin.js", "team.js", "graph.js"):
            url = "/ops/desk/" + name
            assert not call(url, method="HEAD")[1]
            headers, script = call(url)
            assert headers["content-type"].startswith("text/javascript") and script
            assert "no-store" in headers["cache-control"]
            call("/ops/desk/nested/" + name, 404)
        assert call("/ops/desk/admin.css")[0]["content-type"].startswith("text/css")
        assert json.loads(call("/ops/desk/admin.json")[1])["brand"] == "Test Kitchen"
        call("/ops/desk/index.html", 404)
        call("/ops/desk/missing.js", 404)
        call("/api/orders", 403)
        auth = "/api/_modules/auth/"
        assert json.loads(call(auth + "status")[1])["data"]["setup"] == (os.name == "posix")
        if os.name == "posix":
            proof = (root / ".srijika/owner-setup.txt").read_text().strip()
            call(auth + "bootstrap", 403, {**user, "setup": proof}, {"Origin": "https://other.example"})
            call(auth + "bootstrap", data={**user, "setup": proof}, headers={"Origin": "https://shop.example"})
        signed, _ = call(auth + "sign-in", data=user)
        session = {"Cookie": signed["Set-Cookie"].split(";")[0]}
        call("/api/_admin/capabilities", headers=session)
        _, body = call("/api/orders", 201, {"note": "Lunch"}, session)
        order = json.loads(body)["data"]
        assert order["note"] == "Lunch" and "internal_note" not in order
        _, body = call("/api/orders/" + order["id"] + "/cancel", 200, {"reason": "Duplicate"}, session)
        assert json.loads(body)["data"]["status"] == "cancelled"
        call("/api/orders", 403, headers={**session, "Authorization": "Bearer invalid"})
    finally:
        stop()


with ThreadPoolExecutor(max_workers=1) as worker:
    if profile == "wsgi":
        factory = server.make_server

        def create(*args):
            http = factory(*args)
            serve = http.serve_forever

            def run():
                task = worker.submit(exercise, http.server_port, http.shutdown)
                serve(poll_interval=.02)
                task.result(timeout=10)

            http.serve_forever = run
            return http

        server.make_server = create
    else:
        class Checked(server.Server):
            def run(self, sockets):
                task = worker.submit(exercise, sockets[0].getsockname()[1], lambda: setattr(self, "should_exit", True))
                super().run(sockets=sockets)
                task.result(timeout=10)

        server.Server = Checked
    server.main()

os.environ["SRIJIKA_ADMIN_ENABLED"] = "false"
with running("https://shop.example") as service:
    if dist:
        from panel import Panel
        assert Panel().match("GET", "/ops/desk") is None
        assert service.dispatch(Request("GET", "/api/_admin/capabilities")).status == 404
    if profile == "fastapi":
        schema = root.parents[1] / "packages/api-client/openapi.json"
        assert sha256(schema.read_bytes()).hexdigest() == OPENAPI_SHA256
        assert server.application(service).openapi() == json.loads(schema.read_bytes())
print("Verified Python entry point and shutdown.")
