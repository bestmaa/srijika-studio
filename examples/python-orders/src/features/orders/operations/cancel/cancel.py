from srijika_service import Call, Failure
from srijika_service.contracts import Action_orders_cancel, Row_orders


def cancel(call: Call, row: Row_orders, values: Action_orders_cancel) -> Row_orders:
    if row["paid"]:
        raise Failure(409)
    row["internal_note"] = values["reason"]
    row["note"] = "Cancelled"
    return row
