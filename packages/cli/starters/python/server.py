import os
from socket import socket

from uvicorn import Config, Server

from application import application
from main import running


def main() -> None:
    with socket() as listener:
        listener.bind(("127.0.0.1", int(os.getenv("SRIJIKA_PORT", "3000"))))
        origin = "http://127.0.0.1:" + str(listener.getsockname()[1])
        with running(origin) as service:
            app = application(service)
            print(origin, flush=True)
            engine = Server(Config(app, log_level="warning", access_log=False, lifespan="on"))
            engine.run(sockets=[listener])
            if not engine.started:
                raise RuntimeError("Server did not start.")


if __name__ == "__main__":
    main()
