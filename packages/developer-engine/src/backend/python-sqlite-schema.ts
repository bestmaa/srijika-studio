export const pythonSqliteSchema = String.raw`"""Validate the reviewed SQLite ledger, physical schema and relationships before dispatch."""

from collections.abc import Sequence
from hashlib import sha256
from pathlib import Path
import sqlite3

from ._history import Column, HistoryError, read_bytes, read_plan
from .runtime import Route


def _check_table(db: sqlite3.Connection, resource: str, fields: dict[str, Column]) -> None:
    name = "srijika_data_" + resource
    metadata = db.execute(
        'SELECT name, type, "notnull", pk, hidden FROM pragma_table_xinfo(?)', (name,),
    )
    actual = {key: (kind, required, primary, hidden)
              for key, kind, required, primary, hidden in metadata}
    expected = {
        key: ("INTEGER" if col.kind in ("integer", "boolean") else "TEXT",
              int(col.required), int(col.primary), 0)
        for key, col in fields.items()
    }
    if actual != expected:
        raise HistoryError()
    unique = db.execute(
        'SELECT c.name FROM pragma_index_list(?) i JOIN pragma_index_info(i.name) c '
        'WHERE i."unique" AND NOT i.partial GROUP BY i.name HAVING COUNT(*) = 1',
        (name,),
    )
    if not {key for key, col in fields.items() if col.unique} <= {item[0] for item in unique}:
        raise HistoryError()
    parents = db.execute(
        'SELECT "from", "table", "to" FROM pragma_foreign_key_list(?)', (name,),
    )
    links = {(key, "srijika_data_" + str(col.reference))
             for key, col in fields.items() if col.reference is not None}
    if {(key, parent + "." + field) for key, parent, field in parents} != links:
        raise HistoryError()


def verify(db: sqlite3.Connection, root: Path, routes: Sequence[Route]) -> None:
    history, schema = read_plan(root, routes)
    expected = [
        (key, sha256(checksum.encode("ascii") + b"\0" + read_bytes(root, key, "sqlite.sql")).hexdigest())
        for key, checksum in history
    ]
    tables = db.execute(
        "SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND strict = 1"
    )
    present = {item[0] for item in tables}
    if "srijika_migrations" not in present:
        raise HistoryError()
    recorded = db.execute("SELECT id, checksum FROM srijika_migrations ORDER BY id")
    if recorded.fetchmany(len(expected) + 1) != expected:
        raise HistoryError()
    for resource, columns in schema.items():
        if "srijika_data_" + resource not in present:
            raise HistoryError()
        _check_table(db, resource, columns)
    if db.execute("PRAGMA foreign_key_check").fetchone() is not None:
        raise HistoryError()
`;
