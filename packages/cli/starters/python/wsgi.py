import os
from wsgiref.simple_server import make_server
from wsgiref.types import StartResponse, WSGIEnvironment

from main import running
from srijika_service.wsgi import wsgi


def unavailable(env: WSGIEnvironment, respond: StartResponse) -> list[bytes]:
    respond("503 Service Unavailable", [])
    return []


def main() -> None:
    port = int(os.getenv("SRIJIKA_PORT", "3000"))
    with make_server("127.0.0.1", port, unavailable) as server:
        origin = "http://127.0.0.1:" + str(server.server_port)
        with running(origin) as service, wsgi(service) as host:
            server.set_app(host)
            print(origin, flush=True)
            server.serve_forever()


if __name__ == "__main__":
    main()
