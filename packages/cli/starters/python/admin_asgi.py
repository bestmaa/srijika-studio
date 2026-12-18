from collections.abc import Awaitable, Callable, Mapping
from panel import Panel
from srijika_service.asgi import Asgi


class Admin:
    def __init__(self, host: Asgi) -> None:
        self.host = host
        self.panel = Panel()

    async def __call__(
        self, scope: Mapping[str, object], receive: Callable[[], Awaitable[Mapping[str, object]]],
        send: Callable[[dict[str, object]], Awaitable[None]],
    ) -> None:
        match = self.panel.match(scope.get("method"), scope.get("path"))
        if scope.get("type") != "http" or not match:
            await self.host(scope, receive, send)
            return
        headers, data = match
        encoded = [(key.encode(), value.encode()) for key, value in headers]
        await send({"type": "http.response.start", "status": 200, "headers": encoded})
        await send({"type": "http.response.body", "body": data})
