from shared.shipping import quote
from srijika_service import Call
from srijika_service.contracts import Action_orders_cancel, Row_orders

from ._finish import finish


def cancel(call: Call, row: Row_orders, values: Action_orders_cancel) -> Row_orders:
    if row["status"] == "cancelled":
        return row
    row["status"] = "cancelling"
    return finish(row, quote(values["grams"]))
