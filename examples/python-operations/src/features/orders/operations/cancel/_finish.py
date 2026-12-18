from srijika_service.contracts import Row_orders


def finish(row: Row_orders, cents: int) -> Row_orders:
    row["status"] = "cancelled"
    row["cancel_count"] = (row["cancel_count"] or 0) + 1
    row["shipping_cents"] = cents
    row["internal_note"] = "staff only"
    return row
