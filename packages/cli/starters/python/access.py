from hmac import compare_digest
import os

from srijika_service import Call, Request


def authenticate(request: Request) -> str:
    supplied = request.headers.get("authorization", "").encode()
    for key, role in (("ORDERS_READ_TOKEN", "reader"), ("ORDERS_EDIT_TOKEN", "editor")):
        token = os.getenv(key)
        if token and compare_digest(supplied, ("Bearer " + token).encode()):
            return role
    return ""


def reader(call: Call) -> bool:
    return call.principal in ("reader", "editor", "session")


def editor(call: Call) -> bool:
    return call.principal in ("editor", "session")
