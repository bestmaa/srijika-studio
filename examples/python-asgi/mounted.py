from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from starlette.applications import Starlette
from starlette.routing import Mount

from srijika_service import create_service
from srijika_service.asgi import Asgi

orders = Asgi(create_service())


@asynccontextmanager
async def lifespan(_: Starlette) -> AsyncGenerator[None, None]:
    async with orders:
        yield


app = Starlette(routes=[Mount("/shop", app=orders)], lifespan=lifespan)
