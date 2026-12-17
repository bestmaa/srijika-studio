"""Run the application directly, without an HTTP listener or a router."""

from srijika_service.adapter import VERSION, Application, Reply, Request


class Direct:
    version = VERSION
    capabilities: frozenset[str] = frozenset()

    def __init__(self) -> None:
        self.application: Application | None = None

    def start(self, application: Application) -> None:
        self.application = application

    def close(self) -> None:
        self.application = None

    async def send(self, request: Request) -> Reply:
        if self.application is None:
            return Reply(503, {"error": "Service closed."})
        return await self.application.dispatch(request)

    def send_sync(self, request: Request) -> Reply:
        if self.application is None:
            return Reply(503, {"error": "Service closed."})
        return self.application.dispatch_sync(request)
