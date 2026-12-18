from srijika_service import Service
from srijika_service.asgi import Asgi


def application(service: Service) -> object:
    return Asgi(service)
