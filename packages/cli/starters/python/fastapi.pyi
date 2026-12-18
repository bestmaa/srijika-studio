from collections.abc import Callable
from contextlib import AbstractAsyncContextManager

class FastAPI:
    def __init__(self, *, lifespan: Callable[["FastAPI"], AbstractAsyncContextManager[None]],
                 docs_url: None, redoc_url: None, openapi_url: None, redirect_slashes: bool) -> None: ...
    def mount(self, path: str, app: object) -> None: ...
