class Sender:
    def __init__(self) -> None:
        self.sent: dict[str, tuple[str, str]] = {}

    def send(self, recipient: str, message: str, identifier: str) -> None:
        item = (recipient, message)
        if self.sent.setdefault(identifier, item) != item:
            raise ValueError("Mismatched delivery.")


def make_sender() -> Sender:
    return Sender()
