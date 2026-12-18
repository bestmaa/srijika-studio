from typing import Protocol, TypedDict


class Order(TypedDict):
    id: str
    note: str | None


class PriceProvider(Protocol):
    def __call__(self, grams: int, *, zone: str) -> int: ...


class Shipment(Protocol):
    async def __call__(self, order: Order, grams: int) -> str: ...
