from concurrent.futures import ThreadPoolExecutor
import json
from os import environ
import sys

from srijika_service import Request, Service
from cycle import ITEM, PATH, invoke
from timed import batch

EMPTY = {"data": [], "page": {"limit": 25, "offset": 0, "hasMore": False}}


def run(service: Service, lanes: int) -> None:
    editor = {"authorization": "Bearer " + environ["ORDERS_EDIT_TOKEN"]}
    reader = {"authorization": "Bearer " + environ["ORDERS_READ_TOKEN"]}
    with ThreadPoolExecutor(max_workers=lanes) as pool:
        print('{"ready":true}', flush=True)
        for line in sys.stdin:
            count = int(line)
            if not -1 <= count <= 256:
                raise ValueError("Invalid cycle count.")
            if count <= 0:
                first = invoke(service, Request("GET", PATH, reader), 200, EMPTY)
                for headers in (({}, {"authorization": "Bearer unknown"}, reader) if count < 0 else ()):
                    invoke(service, Request("POST", PATH, headers, ITEM.copy()), 403,
                           {"error": "Operation forbidden."})
                print(json.dumps({"first": first}), flush=True)
            else:
                result = batch(service, pool, lanes, count, editor, reader)
                print(json.dumps(result), flush=True)
