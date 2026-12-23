"""Exercise the generated service without importing a driver into application code."""

from collections.abc import Generator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from time import sleep
from typing import cast
from uuid import UUID, uuid4
import sys

from srijika_service import Call, Failure, Memory, Repository, Request, ROUTES, Row, Service, create_service
from srijika_service.bindings import allowed, authenticate
from srijika_service.postgres import HistoryError, Postgres
from srijika_service.runtime import Rows, Scope

ROOT = Path.cwd()
AUTH = {"authorization": "Bearer demo"}
ORDERS = "/api/orders"
EXISTING = "f924439b-a09e-4f44-a7a0-aa8770c5c34f"


def value(service: Service, method: str, path: str, status: int, body: object = None) -> Row:
    reply = service.dispatch(Request(method, path, AUTH, body))
    assert reply.status == status, (method, status, reply.status)
    return cast(Row, reply.body)


def contract(database: Repository) -> None:
    service = create_service(database)
    assert service.dispatch(Request("GET", ORDERS)).status == 403
    payload = {"note": "ready's %s; --", "amount": 0, "placed": "2026-01-02T00:15:30.456987+05:30"}
    data = cast(Row, value(service, "POST", ORDERS, 201, payload)["data"])
    assert data["paid"] is None and "internal_note" not in data
    assert data["placed"] == "2026-01-01T18:45:30.456Z"
    uid = str(UUID(str(data["id"])))
    path = ORDERS + "/" + uid
    assert value(service, "GET", path, 200) == {"data": data}
    assert data in cast(list[Row], value(service, "GET", ORDERS + "?sort=note", 200)["data"])
    value(service, "PATCH", path, 200, {"paid": True, "placed": None})
    value(service, "POST", path + "/cancel", 409, {"reason": "declined"})
    assert cast(Row, value(service, "GET", path, 200)["data"])["note"] == payload["note"]
    value(service, "PATCH", path, 200, {"paid": False})
    public = cast(Row, value(service, "POST", path + "/cancel", 200, {"reason": "private"})["data"])
    assert public["note"] == "Cancelled" and "internal_note" not in public
    try:
        with database.transaction("orders") as rows:
            assert rows[uid]["internal_note"] == "private"
            rows[uid] = {**rows[uid], "note": "changed"}
            raise Failure(409)
    except Failure as error:
        assert error.status == 409
    assert value(service, "GET", path, 200) == {"data": public}
    value(service, "DELETE", path, 204)
    value(service, "GET", path, 404)


def generated_ids(database: Postgres) -> None:
    class CustomRows(dict[str, Row]):
        def insert_generated(self) -> None:
            raise AssertionError("A method name alone must not opt in a custom mapping")

    class CustomStore:
        @contextmanager
        def transaction(self, resource: str) -> Generator[Rows, None, None]:
            yield CustomRows()

    value(create_service(CustomStore()), "POST", ORDERS, 201, {"note": "mapping"})
    fixed = str(uuid4())
    scoped = Service(
        ROUTES, authenticate,
        lambda *_: Scope(where={"id": fixed}, readable=("id",)),
        lambda _, row: row, database,
    )
    assert value(scoped, "POST", ORDERS, 201, {"note": "fixed"}) == {"data": {"id": fixed}}
    value(scoped, "POST", ORDERS, 409, {"note": "duplicate"})
    value(scoped, "DELETE", ORDERS + "/" + fixed, 204)

    class Probe:
        rows: Rows | None = None

        @contextmanager
        def transaction(self, resource: str) -> Generator[Rows, None, None]:
            with database.transaction(resource) as rows:
                self.rows = rows
                yield rows

        def cancelled(self) -> bool:
            return self.rows is not None and any(row["note"] == "pending" for row in self.rows.values())

    probe = Probe()
    request = Request("POST", ORDERS, AUTH, {"note": "pending"})
    assert create_service(probe).dispatch(request, cancelled=probe.cancelled).status == 504
    assert value(create_service(database), "GET", ORDERS + "?filter.note=pending", 200)["data"] == []


def overlap(database: Postgres) -> None:
    def increment(call: Call, row: Row) -> Row:
        sleep(0.03)
        row["amount"] = cast(int, row["amount"]) + 1
        return row

    service = Service(ROUTES, authenticate, allowed, increment, database)
    created = cast(Row, value(service, "POST", ORDERS, 201, {"note": "counter", "amount": 0})["data"])
    path = ORDERS + "/" + str(created["id"])

    def run(_: int) -> None:
        value(service, "POST", path + "/cancel", 200, {"reason": "increment"})

    with ThreadPoolExecutor(max_workers=4) as executor:
        list(executor.map(run, range(8)))
    assert cast(Row, value(service, "GET", path, 200)["data"])["amount"] == 8
    value(service, "DELETE", path, 204)


def live(review: str) -> None:
    for unsafe_url in (
        "postgresql://u:secret@example.invalid/db?sslmode=disable",
        "postgresql://u:secret@127.0.0.1/db?options=anything",
        "postgresql://u:secret@127.0.0.1/db?sslmode=disable&sslmode=verify-full",
    ):
        try:
            with Postgres(ROOT, ROUTES, url=unsafe_url):
                raise AssertionError("unsafe connection settings")
        except ValueError as error:
            assert "secret" not in str(error)
    contract(Memory())
    with Postgres(ROOT, ROUTES, pool_size=4) as db:
        contract(db)
        try:
            with db.transaction("accounts"):
                raise AssertionError("hidden resource")
        except Failure as error:
            assert error.status == 403
        generated_ids(db)
        overlap(db)
        assert db.mapped_read("old_orders", EXISTING, review_id=review) == {"note": "mapped"}
        for unsupported in ("lines", "attachments"):
            try:
                db.mapped_read(unsupported, EXISTING, review_id=review)
            except HistoryError:
                pass
            else:
                raise AssertionError("partial key or unsupported field in UUID lookup")
        try:
            db.mapped_read("old_orders", EXISTING, review_id="0" * 64)
        except Failure as error:
            assert error.status == 403
        else:
            raise AssertionError("unreviewed lookup")
        service = create_service(db)
        assert cast(Row, value(service, "GET", ORDERS + "/" + EXISTING, 200)["data"])["note"] == "first"
        assert value(service, "POST", ORDERS, 409, {"note": "first"}) == {"error": "Conflict."}
        value(service, "GET", ORDERS + "/invalid", 400)
    value(service, "GET", ORDERS, 503)
    with Postgres(ROOT, ROUTES, pool_size=1, timeout=0.5) as limited:
        service = create_service(limited)
        with limited.transaction("orders") as retained:
            assert value(service, "GET", ORDERS, 503) == {"error": "Service busy."}
        value(service, "GET", ORDERS, 200)
        try:
            retained[EXISTING]
        except Failure as error:
            assert error.status == 500
        else:
            raise AssertionError("expired transaction")


def verify(mode: str, review: str) -> None:
    if mode == "live":
        live(review)
    elif mode == "readonly":
        with Postgres(ROOT, ROUTES) as db:
            service = create_service(db)
            value(service, "GET", ORDERS + "/" + EXISTING, 200)
            value(service, "POST", ORDERS, 403, {"note": "denied"})
            value(service, "PATCH", ORDERS + "/" + EXISTING, 403, {"note": "denied"})
    else:
        try:
            with Postgres(ROOT, ROUTES) as db:
                if mode == "mapping":
                    db.mapped_read("old_orders", EXISTING, review_id=review)
        except HistoryError:
            assert mode in ("mapping", "history", "schema")
        except Failure as error:
            assert mode == "unsafe" and error.status == 403
        else:
            raise AssertionError("unverified database")


verify(sys.argv[1], sys.argv[2])
print("verified")
