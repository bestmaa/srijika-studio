import { pythonSqliteRows } from './python-sqlite-rows.js';
import { pythonSqliteSchema } from './python-sqlite-schema.js';
import { pythonSqlitePath } from './python-sqlite-path.js';

export const pythonSqliteFiles: Record<string, string> = {
  '_sqlite_rows.py': pythonSqliteRows,
  '_sqlite_schema.py': pythonSqliteSchema,
  '_sqlite_path.py': pythonSqlitePath,
  'sqlite.py': String.raw`"""Use the selected SQLite file or the PostgreSQL provider after a reviewed transfer."""

from collections.abc import Generator, Sequence
from contextlib import AbstractContextManager, closing, contextmanager
from dataclasses import replace
from pathlib import Path
import sqlite3
from threading import RLock
from types import MappingProxyType

from ._sqlite_path import exclusive, selection
from ._sqlite_rows import Table
from ._sqlite_schema import verify
from ._identity_db import Transaction, transaction as managed
from .runtime import Failure, Repository, Route, Rows


class _Local:
    constraints = True

    def __init__(self, connection: sqlite3.Connection, routes: Sequence[Route]) -> None:
        self._connection = connection
        self._routes = {route.resource: route for route in routes}
        self._lock = RLock()
        self._closed = False

    def close(self) -> None:
        with self._lock:
            self._closed = True

    def transaction(self, resource: str) -> AbstractContextManager[Rows]:
        return self.transaction_for(resource, write=True)

    @contextmanager
    def transaction_for(self, resource: str, *, write: bool) -> Generator[Rows, None, None]:
        if resource not in self._routes:
            raise Failure(500)
        with self._atomic(write) as db:
            rows = Table(db, self._routes[resource], write)
            try:
                yield rows
            finally:
                rows.finish()

    @contextmanager
    def identity_transaction(self) -> Generator[Transaction, None, None]:
        with self._atomic(True) as db, managed(db) as tx:
            yield tx

    @contextmanager
    def _atomic(self, write: bool) -> Generator[sqlite3.Connection, None, None]:
        with self._lock:
            db = self._connection
            if self._closed or db.in_transaction:
                raise Failure(500)
            try:
                db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
                yield db
                db.commit()
            except sqlite3.IntegrityError:
                raise Failure(409) from None
            except sqlite3.Error as error:
                code = getattr(error, "sqlite_errorcode", None)
                if code in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
                    raise Failure(503) from None
                raise Failure(500) from None
            finally:
                if db.in_transaction:
                    db.rollback()


def _connect(path: Path, root: Path, routes: Sequence[Route]) -> sqlite3.Connection:
    if sqlite3.sqlite_version_info < (3, 37, 0):
        raise RuntimeError("Use SQLite 3.37 or newer for strict tables.")
    db = sqlite3.connect(
        path.as_uri() + "?mode=rw", uri=True, isolation_level=None, check_same_thread=False,
    )
    try:
        db.execute("PRAGMA trusted_schema = OFF")
        db.execute("PRAGMA foreign_keys = ON")
        if db.execute("PRAGMA foreign_keys").fetchone() != (1,):
            raise RuntimeError("Enable SQLite foreign keys.")
        verify(db, root, routes)
        return db
    except BaseException:
        db.close()
        raise


@contextmanager
def open_local(
    root: Path, routes: Sequence[Route], *, url: str | None = None,
) -> Generator[Repository, None, None]:
    """Open an existing, migrated project. The URL is used only after explicit promotion."""
    root = root.absolute()
    active = tuple(replace(route, fields=MappingProxyType(dict(route.fields))) for route in routes)
    if selection(root) == "postgres":
        from .postgres import Postgres

        with Postgres(root, active, url=url) as remote:
            yield remote
        return
    with exclusive(root) as path:
        try:
            db = _connect(path, root, active)
        except sqlite3.Error:
            raise ValueError("Check the local SQLite file and applied schema.") from None
        with closing(db), closing(_Local(db, active)) as repository:
            yield repository
`,
};
