from pathlib import Path

from srijika_service import Service
from srijika_service.adapter import Managed
from srijika_service.identity import with_identity
from srijika_service.roles import Roles


def attach(service: Service, root: Path, origin: str) -> Managed:
    roles = Roles(service)
    return with_identity(service, root, origin=origin, admin=False, access=roles)
