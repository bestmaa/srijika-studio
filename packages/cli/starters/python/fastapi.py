from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from hashlib import sha256
import json
from typing import cast

from fastapi import FastAPI
from main import ROOT
from srijika_service import OPENAPI_SHA256, Service
from srijika_service.asgi import Asgi


def application(service: Service) -> FastAPI:
    document = (ROOT.parents[1] / "packages/api-client/openapi.json").read_bytes()
    if sha256(document).hexdigest() != OPENAPI_SHA256:
        raise ValueError("Update the public contract from the same revision as the service.")
    host = Asgi(service)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncGenerator[None, None]:
        async with host:
            yield None

    class App(FastAPI):
        def openapi(self) -> dict[str, object]:
            return cast(dict[str, object], json.loads(document))

    app = App(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False)
    app.mount("/", host)
    return app
