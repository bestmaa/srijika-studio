from srijika_service import Call, Request


def authenticate(request: Request) -> str:
    return "staff" if request.headers.get("authorization") == "Bearer demo" else ""


def staff(call: Call) -> bool:
    return call.principal == "staff"
