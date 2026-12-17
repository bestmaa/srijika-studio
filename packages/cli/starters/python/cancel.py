from srijika_service import Call
from srijika_service.contracts import Action_orders_cancel, Row_orders


def cancel(call: Call, row: Row_orders, values: Action_orders_cancel) -> Row_orders:
    row["status"] = "cancelled"
    row["internal_note"] = values["reason"]
    return row
