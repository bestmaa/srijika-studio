from srijika_service import Request, create_service


def main() -> None:
    orders = create_service()
    path = "/api/orders"
    editor = {"authorization": "Bearer editor"}
    print(orders.dispatch(Request("POST", path, editor, {"note": "Beta updated"})))
    print(orders.dispatch(Request("GET", path, {"authorization": "Bearer scoped"})))


if __name__ == "__main__":
    main()
