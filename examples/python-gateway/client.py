from pathlib import Path
import sys
from typing import cast
from srijika_service import Request, create_service
from srijika_service.gateway import GatewayClient, Http, Native, platform_key


def run(api: Path, fees: str) -> None:
    contract = api / ".srijika/generated/backend/python/gateways.json"
    auth = {"authorization": "Bearer demo"}
    bindings = {"sales": Native({platform_key(): "bin/sales"}), "fees": Http(fees)}
    with GatewayClient(api, contract, bindings) as client:
        service = create_service(gateways=client)
        values = {"morning": 3500, "evening": 6100}
        created = service.dispatch(Request("POST", "/api/orders", auth, values))
        if created.status != 201:
            raise RuntimeError("Order creation failed.")
        order = cast(dict[str, dict[str, str]], created.body)["data"]["id"]
        path = "/api/orders/" + order + "/summary"
        reply = service.dispatch(Request("POST", path, auth, {"confirmed": True}))
        print(reply.status, reply.body)


if __name__ == "__main__":
    run(Path(sys.argv[1]), sys.argv[2])
