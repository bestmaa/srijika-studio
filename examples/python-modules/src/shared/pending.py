class Pending:
    def __init__(self) -> None:
        self.jobs: dict[str, str] = {}

    def enqueue(self, identifier: str) -> None:
        self.jobs.setdefault(identifier, identifier)


def make_queue() -> Pending:
    return Pending()
