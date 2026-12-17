from hashlib import sha256
from pathlib import Path

from srijika_service import OPENAPI_SHA256, ROUTES
from srijika_service.adapter import BoundService, Managed


def checked(service: Managed, path: Path) -> bytes:
    active = service.service if isinstance(service, BoundService) else service
    if active.routes != ROUTES:
        raise ValueError("The managed routes differ from the generated service.")
    data = path.read_bytes()
    if sha256(data).hexdigest() != OPENAPI_SHA256:
        raise ValueError("Export openapi.json from the same revision as the service.")
    return data
