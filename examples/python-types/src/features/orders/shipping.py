from shared.contracts import Order, PriceProvider, Shipment


def domestic(grams: int, *, zone: str) -> int:
    return (100 if zone == "local" else 200) + grams // 10


price: PriceProvider = domestic


async def ship(order: Order, grams: int) -> str:
    note = order["note"]
    zone = "local" if note is None else note.strip()
    cents = price(grams, zone=zone)
    return f"{order['id']} costs {cents} cents"


shipment: Shipment = ship
