from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
import json
from pathlib import Path
from typing import cast

from fastapi import FastAPI, Response
from srijika_service.adapter import Managed
from srijika_service.asgi import Asgi
from reviewed_schema import checked


def make_app(service: Managed, schema: Path, *, publish_schema: bool = False) -> FastAPI:
    document = checked(service, schema)
    host = Asgi(service)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncGenerator[None, None]:
        async with host:
            yield None

    class Application(FastAPI):
        def openapi(self) -> dict[str, object]:
            return cast(dict[str, object], json.loads(document))

    app = Application(lifespan=lifespan, docs_url=None, redoc_url=None,
                      openapi_url=None, redirect_slashes=False)
    if publish_schema is True:
        @app.get("/openapi.json", include_in_schema=False)
        async def public_contract() -> Response:
            return Response(document, media_type="application/json")

    app.mount("/", host)
    return app
