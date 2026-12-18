from time import perf_counter_ns
from uuid import UUID

from srijika_service import Request, Service

ITEM = {"title": "Widget", "stock": 10, "ready": True}
PATH = "/api/items"


def invoke(service: Service, request: Request, status: int, body: object) -> int:
    start = perf_counter_ns()
    result = service.dispatch(request)
    elapsed = perf_counter_ns() - start
    if result.status != status or result.body != body:
        raise ValueError("Unexpected direct response.")
    return elapsed


def create(service: Service, headers: dict[str, str]) -> tuple[int, str]:
    request = Request("POST", PATH, headers, ITEM.copy())
    start = perf_counter_ns()
    result = service.dispatch(request)
    elapsed = perf_counter_ns() - start
    key = result.body["data"]["id"]
    expected = {"data": dict(ITEM, id=key, stocked=None)}
    if result.status != 201 or result.body != expected or str(UUID(key)) != key:
        raise ValueError("Unexpected create response.")
    return elapsed, key
