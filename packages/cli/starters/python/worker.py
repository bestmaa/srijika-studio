import os

from main import running
from srijika_service import Request


def main() -> None:
    with running("https://localhost") as service:
        token = os.environ["ORDERS_READ_TOKEN"]
        reply = service.dispatch(Request("GET", "/api/orders", {"authorization": "Bearer " + token}))
        print(reply.status, reply.body)


if __name__ == "__main__":
    main()
