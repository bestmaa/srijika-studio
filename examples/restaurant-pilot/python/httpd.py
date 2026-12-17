"""A loopback WSGI host for the staging rehearsal."""

import signal
from socketserver import ThreadingMixIn
from threading import Event, Thread
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer
from wsgiref.types import WSGIApplication


class Server(ThreadingMixIn, WSGIServer):
    pass


class Quiet(WSGIRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        pass


def serve(handler: WSGIApplication) -> None:
    stop = Event()
    with Server(("127.0.0.1", 0), Quiet) as server:
        server.set_app(handler)
        worker = Thread(target=server.serve_forever, args=(0.05,))
        signal.signal(signal.SIGTERM, lambda _sig, _frame: stop.set())
        worker.start()
        try:
            print(f"http://127.0.0.1:{server.server_port}", flush=True)
            stop.wait()
        finally:
            server.shutdown()
            worker.join()
