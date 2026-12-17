import os

from main import running
from srijika_service import Request
from srijika_service.adapter import Application, sync_running


class Host:
    version = 1
    capabilities: frozenset[str] = frozenset()
    app: Application | None = None

    def start(self, application: Application) -> None:
        self.app = application

    def close(self) -> None:
        self.app = None

    def orders(self, token: str) -> int:
        if self.app is None:
            raise RuntimeError("Host is closed.")
        request = Request("GET", "/api/orders", {"authorization": "Bearer " + token})
        return self.app.dispatch_sync(request).status


if __name__ == "__main__":
    host = Host()
    with running("https://localhost") as service, sync_running(service, host):
        print(host.orders(os.environ["ORDERS_READ_TOKEN"]))
