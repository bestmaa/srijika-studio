from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path

from srijika_service import ROUTES, Service, create_service
from srijika_service.sqlite import open_local

ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def running(origin: str) -> Generator[Service, None, None]:
    with open_local(ROOT, ROUTES) as database:
        yield create_service(database)
