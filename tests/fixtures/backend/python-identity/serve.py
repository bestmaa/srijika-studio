"""Disposable cross-host fixture. Only the three listening origins and replies go to stdout."""

from contextlib import ExitStack
import json
import os
from pathlib import Path
from socketserver import ThreadingMixIn
import sys
from threading import Thread
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer

from srijika_service import ROUTES, Request, create_service
from srijika_service.identity import with_identity
from srijika_service.postgres import Postgres
from srijika_service.sqlite import open_local
from srijika_service.wsgi import wsgi


class Quiet(WSGIRequestHandler):
    def log_message(self, message, *args):
        pass


class Server(ThreadingMixIn, WSGIServer):
    pass


def listen(stack, service, root, mode):
    server = stack.enter_context(Server(("127.0.0.1", 0), Quiet))
    origin = "http://127.0.0.1:" + str(server.server_port)
    access = None
    if os.getenv("SRIJIKA_TEST_ROLES") == "1":
        from srijika_service.roles import Roles
        access = Roles(service, graph={}, principal=lambda _: "staff")
    active = service if mode == "custom" else with_identity(
        service, root, origin=origin, admin=mode != "disabled", principal=lambda _: "staff", access=access, local_http=access is not None,
    )
    server.set_app(stack.enter_context(wsgi(active)))
    worker = Thread(target=server.serve_forever, args=(0.05,))
    worker.start()
    stack.callback(worker.join)
    stack.callback(server.shutdown)
    return origin, active


def main():
    root = Path.cwd()
    provider = open_local if sys.argv[2] == "sqlite" else Postgres
    with ExitStack() as stack:
        database = stack.enter_context(provider(root, ROUTES))
        service = create_service(database)
        first, direct = listen(stack, service, root, "enabled")
        second, _ = listen(stack, service, root, "disabled")
        third, _ = listen(stack, service, root, "custom")
        print(json.dumps([first, second, third]), flush=True)
        for line in sys.stdin:
            answer = direct.dispatch(Request(**json.loads(line)))
            cookie = getattr(answer, "cookie", None)
            headers = {"set-cookie": cookie} if cookie else {}
            print(json.dumps({"status": answer.status, "body": answer.body, "headers": headers}), flush=True)


if __name__ == "__main__":
    main()
