from threading import Lock


class Blobs:
    def __init__(self) -> None:
        self.content: dict[str, bytes] = {}
        self.lock = Lock()

    def create(self, key: str, data: bytes) -> None:
        with self.lock:
            if key in self.content:
                raise FileExistsError()
            self.content[key] = data

    def delete(self, key: str) -> None:
        with self.lock:
            self.content.pop(key, None)


def make_store() -> Blobs:
    return Blobs()
