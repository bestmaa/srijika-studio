from srijika_service import Call, Failure
from srijika_service.contracts import Action_orders_summary, Row_orders


def summary(call: Call, row: Row_orders, values: Action_orders_summary) -> Row_orders:
    if not values["confirmed"] or call.gateways is None:
        raise Failure(403)
    if row["gross"] is not None:
        return row
    sales = {"morning": row["morning"], "evening": row["evening"]}
    gross = call.gateways.call("sales", dict(sales))["gross"]
    if type(gross) is not int or not 0 <= gross < 2**31:
        raise Failure(502)
    fee = call.gateways.call("fees", {"gross": gross})["fee"]
    if type(fee) is not int or not 0 <= fee <= gross:
        raise Failure(502)
    row["gross"] = gross
    row["fee"] = fee
    return row
