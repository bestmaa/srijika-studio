export const pythonIdentityDb = String.raw`"""Transaction boundary for managed operations on the shared module tables."""

from collections.abc import Generator
from contextlib import AbstractContextManager, contextmanager
import re
import sqlite3
from threading import get_ident
from typing import Protocol, runtime_checkable
from uuid import UUID

from ._pg_driver import Connection
from .runtime import Failure

Record = tuple[object, ...]


class Transaction:
    """Use trusted SQL with srijika_data.table identifiers and ? parameters for every value."""

    def __init__(self, database: Connection | sqlite3.Connection) -> None:
        self._db: Connection | sqlite3.Connection | None = database
        self._thread = get_ident()

    def finish(self) -> None:
        self._db = None

    def table(self, resource: str) -> str:
        if not re.fullmatch("[a-z][a-z0-9_]*", resource):
            raise Failure(500)
        if isinstance(self._db, sqlite3.Connection):
            return '"srijika_data_' + resource + '"'
        return '"srijika_data"."' + resource + '"'

    def _run(self, sql: str, values: Record, read: bool) -> list[Record]:
        db = self._db
        if db is None or self._thread != get_ident():
            raise Failure(500)
        if isinstance(db, sqlite3.Connection):
            statement = sql.replace("srijika_data.", "srijika_data_").removesuffix(" FOR UPDATE")
            cursor = db.execute(statement, values)
            return cursor.fetchall() if read else []
        query = db.execute(sql.replace("?", "%s"), values)
        if not read:
            return []
        return [tuple(str(v) if isinstance(v, UUID) else v for v in row) for row in query.fetchall()]

    def all(self, sql: str, *values: object) -> list[Record]:
        return self._run(sql, values, True)

    def one(self, sql: str, *values: object) -> Record | None:
        records = self._run(sql, values, True)
        if len(records) > 1:
            raise Failure(500)
        return records[0] if records else None

    def execute(self, sql: str, *values: object) -> None:
        self._run(sql, values, False)


@runtime_checkable
class Store(Protocol):
    def identity_transaction(self) -> AbstractContextManager[Transaction]: ...


@contextmanager
def transaction(db: Connection | sqlite3.Connection) -> Generator[Transaction, None, None]:
    if not isinstance(db, sqlite3.Connection):
        db.execute("SELECT pg_advisory_xact_lock(hashtext('srijika.backend.modules'))")
    tx = Transaction(db)
    try:
        yield tx
    finally:
        tx.finish()
`;
