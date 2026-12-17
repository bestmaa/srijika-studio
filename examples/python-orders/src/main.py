from srijika_service import Request, create_service


def main() -> None:
    service = create_service()
    headers = {"authorization": "Bearer demo"}
    create = Request("POST", "/api/orders", headers, {"note": "Lunch", "amount": 250})
    reply = service.dispatch(create)
    print(reply.status, reply.body)
    print(service.dispatch(Request("GET", "/api/orders", headers)).body)


if __name__ == "__main__":
    main()
