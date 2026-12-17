from srijika_service import Call, Request


def local(request: Request) -> str:
    return "operator" if request.headers.get("authorization") == "Bearer demo" else ""


def operator(call: Call) -> bool:
    return call.principal == "operator"
