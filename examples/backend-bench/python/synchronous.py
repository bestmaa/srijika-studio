from signal import signal, SIGTERM
from socketserver import ThreadingMixIn
from threading import Event
from wsgiref.simple_server import WSGIServer, WSGIRequestHandler, make_server

from srijika_service import Service
from srijika_service.wsgi import wsgi


class Threaded(ThreadingMixIn, WSGIServer):
    request_queue_size = 32


class Quiet(WSGIRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        pass


def serve_http(service: Service) -> None:
    stopping = Event()
    signal(SIGTERM, lambda *_: stopping.set())
    with wsgi(service, concurrency=32) as app:
        with make_server("127.0.0.1", 0, app, Threaded, Quiet) as server:
            server.timeout = 0.05
            print("http://127.0.0.1:" + str(server.server_port), flush=True)
            while not stopping.is_set():
                server.handle_request()
