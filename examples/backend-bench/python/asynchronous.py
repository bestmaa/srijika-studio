from signal import signal, SIGTERM
from socket import socket

from uvicorn import Config, Server
from srijika_service import Service
from srijika_service.asgi import Asgi


class Ready(Server):
    async def startup(self, sockets: list[socket] | None = None) -> None:
        await super().startup(sockets)
        if self.started:
            port = self.servers[0].sockets[0].getsockname()[1]
            print("http://127.0.0.1:" + str(port), flush=True)


def serve_http(service: Service) -> None:
    # Uvicorn replays SIGTERM after draining its lifespan.
    signal(SIGTERM, lambda *_: None)
    config = Config(Asgi(service, concurrency=32), lifespan="on", host="127.0.0.1", port=0,
                    http="h11", loop="asyncio", ws="none", access_log=False, log_level="warning")
    Ready(config).run()
