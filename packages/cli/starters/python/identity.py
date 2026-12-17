from collections.abc import Generator
from contextlib import contextmanager
import os
from pathlib import Path

from srijika_service import ROUTES, Service, create_service
from srijika_service.identity import User, with_identity
from srijika_service.roles import Roles
from srijika_service.sqlite import open_local

ROOT = Path(__file__).resolve().parents[1]


def principal(user: User) -> str:
    return "session"


@contextmanager
def running(origin: str) -> Generator[Service, None, None]:
    with open_local(ROOT, ROUTES) as database:
        service = create_service(database)
        roles = Roles(service, principal=principal, graph={})
        yield with_identity(service, ROOT, origin=os.getenv("SRIJIKA_ORIGIN", origin),
                            principal=principal, access=roles, admin=False,
                            local_http=os.getenv("SRIJIKA_LOCAL_HTTP") == "1")
