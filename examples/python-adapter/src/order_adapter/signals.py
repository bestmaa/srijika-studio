"""Deliver isolated requests over a private Blinker signal."""

from blinker import Signal
from srijika_service.adapter import VERSION, Application, Reply, Request


class SignalHost:
    version = VERSION
    capabilities: frozenset[str] = frozenset()

    def __init__(self) -> None:
        self.signal = Signal()
        self.application: Application | None = None

    async def start(self, application: Application) -> None:
        self.application = application
        self.signal.connect(self.receive, weak=False)

    async def receive(self, request: Request) -> Reply:
        if self.application is None:
            return Reply(503, {"error": "Service closed."})
        return await self.application.dispatch(request)

    async def send(self, request: Request) -> Reply:
        received = await self.signal.send_async(request)
        if len(received) == 1 and isinstance(received[0][1], Reply):
            return received[0][1]
        return Reply(503, {"error": "Service closed."})

    async def close(self) -> None:
        self.signal.disconnect(self.receive)
        self.application = None
