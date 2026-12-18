from collections.abc import Iterable
from wsgiref.types import StartResponse, WSGIApplication, WSGIEnvironment
from panel import Panel


class Admin:
    def __init__(self, host: WSGIApplication) -> None:
        self.host = host
        self.panel = Panel()

    def __call__(self, env: WSGIEnvironment, respond: StartResponse) -> Iterable[bytes]:
        match = self.panel.match(env.get("REQUEST_METHOD"), env.get("PATH_INFO"))
        if not match:
            return self.host(env, respond)
        headers, data = match
        respond("200 OK", headers)
        return [data]
