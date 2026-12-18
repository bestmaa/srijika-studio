from concurrent.futures import ThreadPoolExecutor
from time import perf_counter_ns
from srijika_service import Request, Service
from cycle import ITEM, PATH, create, invoke


def batch(service: Service, pool: ThreadPoolExecutor, lanes: int, count: int,
          editor: dict[str, str], reader: dict[str, str]) -> dict[str, object]:
    def cycle(lane: int) -> tuple[list[int], int]:
        samples: list[int] = []
        for _ in range(lane, count, lanes):
            try:
                duration, key = create(service, editor)
                samples.append(duration)
                url = PATH + "/" + key
                data = dict(ITEM, id=key, stocked=None)
                samples.append(invoke(service, Request("GET", url, reader), 200, {"data": data}))
                update = Request("PATCH", url, editor, {"stock": 2})
                samples.append(invoke(service, update, 200, {"data": dict(data, stock=2)}))
                samples.append(invoke(service, Request("DELETE", url, editor), 204, None))
            except Exception:
                return samples, 1
        return samples, 0

    start = perf_counter_ns()
    results = list(pool.map(cycle, range(lanes)))
    return {"elapsedNs": perf_counter_ns() - start,
            "errors": sum(n for _, n in results),
            "samplesNs": [t for times, _ in results for t in times]}
