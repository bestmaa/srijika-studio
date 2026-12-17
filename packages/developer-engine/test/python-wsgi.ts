export const server = String.raw`import sys
from contextlib import ExitStack
from pathlib import Path
from socketserver import ThreadingMixIn
from threading import Thread
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server

root, output, example, flask_dir = sys.argv[1:]
sys.path[:0] = [output, str(Path(root, "src"))]
from srijika_service import create_service
from srijika_service.wsgi import wsgi


class Threaded(ThreadingMixIn, WSGIServer):
    request_queue_size = 16


class Quiet(WSGIRequestHandler):
    def log_message(self, *args):
        pass


with ExitStack() as scope:
    service = create_service()
    if flask_dir:
        sys.path.extend([example, flask_dir])
        from flask import Flask
        from flask_mount import mounted

        existing = Flask("shop")
        existing.add_url_rule("/", "home", lambda: "Storefront")
        host = scope.enter_context(mounted(existing, service))
    else:
        host = scope.enter_context(wsgi(service, prefix="/desk"))
    with make_server("127.0.0.1", 0, host, Threaded, Quiet) as http:
        thread = Thread(target=http.serve_forever, args=(0.02,))
        thread.start()
        try:
            print("http://127.0.0.1:" + str(http.server_port), flush=True)
            sys.stdin.readline()
        finally:
            http.shutdown()
            thread.join()
print("closed", flush=True)
`;

export const checkLifecycle = String.raw`import sys
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from threading import Event

root, output = sys.argv[1:]
sys.path[:0] = [output, str(Path(root, "src"))]
from srijika_service.adapter import AdapterError, Field, Route, bind
from srijika_service.wsgi import wsgi

path = "/api/orders"
route = Route("GET", path, "orders", "list", "staff", 200, {"id": Field("uuid", primary=True)})
entered, release = Event(), Event()


def identity(request):
    assert request.path == path + "?limit=2"
    assert request.headers["cookie"] == "theme=light; region=IN"
    if request.headers.get("x-wait"):
        entered.set()
        assert release.wait(5)
    if request.headers.get("x-error"):
        raise RuntimeError("internal details")
    return request.headers.get("authorization", "")


def staff(call):
    assert (call.path, call.method, call.policy) == (path, "GET", "staff")
    return call.principal == "reader"


async def asynchronous(request):
    return "reader"


service = bind([route], identity, {"staff": staff}, {})
async_only = bind([route], asynchronous, {"staff": staff}, {})
for rejected in (wsgi(async_only), wsgi(service, required=frozenset({"sessions"})),
                 wsgi(service, prefix="/../desk"), wsgi(service, concurrency=0)):
    try:
        with rejected:
            raise AssertionError("incompatible host accepted")
    except (AdapterError, ValueError):
        pass


def run(host, fail=False, **extra):
    result = []
    def start(status, headers):
        if fail:
            raise BrokenPipeError()
        result.append(int(status.split()[0]))
        assert "no-store" in dict(headers)["cache-control"]
    env = {"REQUEST_METHOD": "GET", "PATH_INFO": "/desk" + path, "QUERY_STRING": "limit=2",
           "HTTP_COOKIE": "theme=light; region=IN", "HTTP_AUTHORIZATION": "reader"}
    body = b"".join(host({**env, **extra}, start))
    assert b"internal details" not in body
    assert len(result) == 1
    return result[0]


with wsgi(service, prefix="/desk", concurrency=1) as host:
    assert run(host, HTTP_AUTHORIZATION="reader, reader") == 400
    assert run(host, HTTP_AUTHORIZATION="nobody") == 403
    assert run(host, CONTENT_LENGTH="1024", **{"wsgi.input": BytesIO(b"x")}) == 400
    assert run(host, CONTENT_LENGTH="1048577") == 413
    assert run(host, HTTP_TRANSFER_ENCODING="chunked") == 400
    chunked = {"wsgi.input_terminated": True, "wsgi.input": BytesIO(b"x" * 1048577)}
    assert run(host, HTTP_TRANSFER_ENCODING="chunked", **chunked) == 413
    assert run(host, RAW_URI="/desk/api%2forders") == 404
    assert run(host, HTTP_X_ERROR="1") == 500
    try:
        run(host, fail=True)
        raise AssertionError("transport error was swallowed")
    except BrokenPipeError:
        pass
    assert run(host) == 200
    with ThreadPoolExecutor(1) as pool:
        pending = pool.submit(run, host, HTTP_X_WAIT="1")
        try:
            assert entered.wait(5)
            assert run(host) == 503
        finally:
            release.set()
        assert pending.result(5) == 200
assert run(host) == 503
try:
    with wsgi(service, prefix="/desk") as failed:
        raise RuntimeError("application stopped")
except RuntimeError:
    assert run(failed) == 503
print("ok")
`;
