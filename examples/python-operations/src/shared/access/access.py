from srijika_service import Call, Request
from srijika_service.runtime import Scope


def authenticate(request: Request) -> str:
    demo = {"Bearer reader": "reader", "Bearer editor": "editor", "Bearer scoped": "scoped"}
    return demo.get(request.headers.get("authorization", ""), "")


def reader(call: Call) -> bool | Scope:
    if call.principal == "scoped" and call.resource == "orders":
        return Scope(where={"note": "Beta updated"}, readable=("id", "note"), writable=())
    return call.principal in ("reader", "editor")


def editor(call: Call) -> bool:
    return call.principal == "editor"
