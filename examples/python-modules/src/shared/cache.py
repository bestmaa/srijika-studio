from time import monotonic


class ShortCache:
    def __init__(self) -> None:
        self.records: dict[str, tuple[float, str]] = {}

    def read(self, key: str) -> str | None:
        record = self.records.get(key)
        return record[1] if record and record[0] > monotonic() else None

    def write(self, key: str, value: str, ttl_ms: int) -> None:
        if len(self.records) >= 128:
            self.records.clear()
        self.records[key] = monotonic() + ttl_ms / 1000, value


def make_cache() -> ShortCache:
    return ShortCache()
