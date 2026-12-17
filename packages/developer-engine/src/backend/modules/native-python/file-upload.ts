export const files = {
  '__init__.py': String.raw`from uuid import uuid4

from srijika_service.identity import Problem
from .._access import Access, identifier as canonical
from ._storage import File as File, Pending as Pending, Storage as Storage, check


def upload(access: Access, store: Storage, pending: Pending, mime: str, data: bytes) -> File:
    access.check("files.write")
    check(mime, data)
    key = str(uuid4())
    try:
        store.create(key, data)
    except Exception:
        raise Problem(503, "File storage unavailable.") from None
    pending.keys.append(key)
    sql = "INSERT INTO srijika_data.uploads(object_key,mime,size,published) VALUES(?,?,?,0) RETURNING id"
    row = access.tx.one(sql, key, mime, len(data))
    if not row or type(row[0]) is not str:
        raise Problem(500, "Invalid upload.")
    return File(row[0], mime, len(data))


def metadata(access: Access, identifier: str) -> File:
    access.check("files.read")
    row = access.tx.one("SELECT id,mime,size FROM srijika_data.uploads WHERE id=?", canonical(identifier))
    if not row or type(row[0]) is not str or type(row[1]) is not str or type(row[2]) is not int:
        raise Problem(404, "File unavailable.")
    return File(row[0], row[1], row[2])
`,
  '_storage.py': String.raw`from typing import NamedTuple, Protocol

from srijika_service.identity import Problem


class Storage(Protocol):
    def create(self, key: str, data: bytes) -> None: ...
    def delete(self, key: str) -> None: ...


class File(NamedTuple):
    id: str
    mime: str
    size: int


class Pending:
    def __init__(self) -> None:
        self.keys: list[str] = []

    def discard(self, store: Storage) -> None:
        while self.keys:
            store.delete(self.keys[-1])
            self.keys.pop()


def check(mime: str, data: bytes) -> None:
    if type(data) is bytes and 0 < len(data) <= 524288:
        if mime == "image/png" and len(data) > 32 and data.startswith(b"\x89PNG\r\n\x1a\n"):
            return
        if mime == "text/plain" and b"\0" not in data and data.decode("utf-8", "replace").encode() == data:
            return
    raise Problem(400, "Invalid file.")
`,
};
