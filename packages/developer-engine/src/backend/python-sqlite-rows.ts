export const pythonSqliteRows = String.raw`"""Store only records touched by the current SQLite transaction."""

from collections.abc import Iterator, MutableMapping
import sqlite3
from threading import get_ident

from ._validation import checked, identifier
from .runtime import Failure, Route, Row


def _quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _portable(value: object) -> object:
    if isinstance(value, str) and "\0" in value:
        raise Failure(400)
    return value


class Table(MutableMapping[str, Row]):
    def __init__(self, db: sqlite3.Connection, route: Route, write: bool) -> None:
        self._db: sqlite3.Connection | None = db
        self._route = route
        self._thread = get_ident()
        self._table = _quote("srijika_data_" + route.resource)
        self._columns = ", ".join(map(_quote, route.fields))
        self._select = f"SELECT {self._columns} FROM {self._table}"
        self._all: dict[str, Row] | None = None
        self._write = write

    def finish(self) -> None:
        self._db = None
        self._all = None

    def _current(self, *, write: bool = False) -> sqlite3.Connection:
        if self._db is None or self._thread != get_ident():
            raise Failure(500)
        if write and not self._write:
            raise Failure(403)
        return self._db

    def _decode(self, values: tuple[object, ...]) -> Row:
        fields = self._route.fields
        row = dict(zip(fields, values, strict=True))
        for name, field in fields.items():
            value = _portable(row[name])
            if field.kind == "boolean" and value is not None:
                if value not in (0, 1):
                    raise Failure(500)
                row[name] = bool(value)
        return checked(self._route, str(row["id"]), row)

    def __getitem__(self, key: str) -> Row:
        db = self._current()
        if type(key) is not str or identifier(key) != key:
            raise Failure(400)
        if self._all is not None:
            return self._all[key].copy()
        record = db.execute(self._select + ' WHERE "id" = ?', (key,)).fetchone()
        if record is None:
            raise KeyError(key)
        return self._decode(record)

    def __iter__(self) -> Iterator[str]:
        db = self._current()
        if self._all is None:
            self._all = {}
            for record in db.execute(self._select):
                row = self._decode(record)
                self._all[str(row["id"])] = row
        return iter(self._all)

    def __len__(self) -> int:
        db = self._current()
        return int(db.execute("SELECT count(*) FROM " + self._table).fetchone()[0])

    def __setitem__(self, key: str, value: Row) -> None:
        db = self._current(write=True)
        row = checked(self._route, key, value)
        previous = self.get(key)
        self._all = None
        if previous is not None:
            names = [name for name in self._route.fields if row[name] != previous[name]]
            if names:
                assignments = ", ".join(_quote(name) + " = ?" for name in names)
                db.execute(
                    f'UPDATE {self._table} SET {assignments} WHERE "id" = ?',
                    [*(_portable(row[name]) for name in names), key],
                )
            return
        values = [_portable(row[name]) for name in self._route.fields]
        marks = ", ".join("?" for _ in values)
        db.execute(f"INSERT INTO {self._table} ({self._columns}) VALUES ({marks})", values)

    def __delitem__(self, key: str) -> None:
        db = self._current(write=True)
        self._all = None
        if type(key) is not str or identifier(key) != key:
            raise Failure(400)
        if db.execute(f'DELETE FROM {self._table} WHERE "id" = ?', (key,)).rowcount != 1:
            raise KeyError(key)
`;
