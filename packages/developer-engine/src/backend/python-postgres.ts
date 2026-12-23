import { details, relations } from './postgres-catalog.js';
import { metadata } from './postgres-drift.js';

// Preserve repeated placeholders in the shared catalog queries.
function parameterized(statement: string) {
  return statement.replace(/\$(\d+)/gu, '%(p$1)s');
}

// Tables without routes still need shape and constraint checks. Do not grant access to their data.
const privilege = "pg_catalog.has_column_privilege(c.oid, a.attnum, 'SELECT')";
const catalog = metadata.replace(privilege, '(' + privilege + ' OR c.relname = ANY($4::name[]))');
const sql = Object.entries({ METADATA: catalog, RELATIONS: relations, DETAILS: details })
  .map(([name, statement]) => name + ' = ' + JSON.stringify(parameterized(statement)) + '\n')
  .join('');

export const pythonPostgresFiles: Record<string, string> = {
  '_pg_sql.py': sql,
  '_pg_driver.py': String.raw`"""Private driver boundary. Database credentials never enter operation arguments."""

from collections.abc import Generator
from contextlib import AbstractContextManager, contextmanager
from importlib import import_module
from math import ceil, isfinite
from os import environ
from pathlib import Path
import re
from typing import Protocol, cast
from urllib.parse import parse_qsl, unquote, urlsplit

from ._history import HistoryError
from .runtime import Failure, StorageConflict


class Cursor(Protocol):
    def fetchall(self) -> list[tuple[object, ...]]: ...


class Connection(Protocol):
    def execute(self, sql: str, args: tuple[object, ...] | dict[str, object] = ()) -> Cursor: ...


class Pool(Protocol):
    def open(self) -> None: ...
    def connection(self) -> AbstractContextManager[Connection]: ...
    def close(self) -> None: ...


class _Factory(Protocol):
    def __call__(self, **options: object) -> Pool: ...


def _configuration(url: str | None, timeout: float) -> dict[str, object]:
    raw = environ.get("DATABASE_URL", "") if url is None else url
    if type(raw) is not str or not raw or len(raw) > 8192 or re.search(r"[\x00-\x20\x7f]|%(?![0-9a-fA-F]{2})", raw):
        raise ValueError
    if environ.get("PGHOSTADDR") or environ.get("PGSERVICE"):
        raise ValueError
    uri = urlsplit(raw)
    host = uri.hostname
    if uri.scheme not in {"postgres", "postgresql"} or uri.fragment or not host:
        raise ValueError
    if not re.fullmatch("[a-z0-9.-]+|[a-f0-9:]+", host) or not uri.username or not uri.password:
        raise ValueError
    values = [unquote(v, errors="strict") for v in (uri.username, uri.password, uri.path[1:])]
    if any(not value or "\0" in value for value in values) or "/" in values[2] or "=" in values[2]:
        raise ValueError
    pairs = parse_qsl(uri.query, keep_blank_values=True, strict_parsing=True, errors="strict")
    query = dict(pairs)
    if query.keys() - {"sslmode", "sslrootcert"} or len(pairs) != len(query):
        raise ValueError
    mode = query.get("sslmode", "verify-full")
    parameters: dict[str, object] = {
        "host": host, "port": 5432 if uri.port is None else uri.port, "dbname": values[2],
        "user": values[0], "password": values[1], "connect_timeout": max(2, ceil(timeout)),
        "sslmode": mode, "gssencmode": "disable", "client_encoding": "UTF8",
        "options": f"-c search_path=pg_catalog -c timezone=UTC -c statement_timeout={ceil(1000 * timeout)}",
    }
    if uri.port == 0:
        raise ValueError
    if mode == "verify-full":
        cert = query.get("sslrootcert")
        if cert is not None:
            if not Path(cert).is_absolute() or not Path(cert).is_file():
                raise ValueError
            parameters["sslrootcert"] = cert
    elif mode != "disable" or host not in ("127.0.0.1", "::1") or "sslrootcert" in query:
        raise ValueError
    return parameters


def pool(url: str | None, size: int, timeout: float) -> Pool:
    try:
        if type(size) is not int or not 1 <= size <= 100:
            raise ValueError
        if type(timeout) not in (int, float) or not isfinite(timeout) or not 0 < timeout <= 300:
            raise ValueError
        settings = _configuration(url, timeout)
    except (OSError, ValueError, OverflowError):
        raise ValueError("Check DATABASE_URL, pool_size and timeout.") from None
    try:
        make = cast(_Factory, import_module("psycopg_pool").ConnectionPool)
        result = make(
            kwargs=settings, min_size=0, max_size=size, max_waiting=size * 2,
            timeout=timeout, open=False,
        )
        result.open()
        return result
    except ImportError:
        raise RuntimeError("Install the optional PostgreSQL driver and pool.") from None
    except Exception:
        raise Failure(503) from None


def _status(error: Exception) -> int:
    state = getattr(error, "sqlstate", None)
    if state in ("23505", "23503", "23514", "40001", "40P01"):
        return 409
    if state == "42501":
        return 403
    if state in ("22001", "22003", "22007", "22008", "22P02", "23502"):
        return 400
    if state in ("57014", "55P03", "53300") or type(error).__name__ in (
        "PoolTimeout", "PoolClosed", "TooManyRequests", "OperationalError",
    ):
        return 503
    return 500


@contextmanager
def connection(provider: Pool) -> Generator[Connection, None, None]:
    try:
        with provider.connection() as db:
            yield db
    except (Failure, HistoryError):
        raise
    except Exception as error:
        status = _status(error)
        if status == 409:
            raise StorageConflict(409) from None
        raise Failure(status) from None
`,
  '_pg_mapping.py': String.raw`"""Lookup for explicitly reviewed, read-only external owners."""

from hashlib import sha256
import json
from pathlib import Path
import re
from typing import cast
from uuid import UUID

from ._history import HistoryError, Schema, parse, read_file, record
from ._pg_driver import Connection
from ._pg_rows import decoded, quote
from ._pg_sql import DETAILS, RELATIONS
from ._validation import identifier
from .runtime import Failure, Row


def _text(value: object) -> str:
    if type(value) is not str or not value:
        raise HistoryError()
    return value


def _entries(items: object) -> list[Row]:
    if type(items) is not list:
        raise HistoryError()
    return [record(item) for item in cast(list[object], items)]


def _digest(value: object) -> str:
    text = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return sha256(text.encode()).hexdigest()


def external(root: Path, managed: Schema) -> tuple[str, dict[str, Row]]:
    path = root / "migrations" / "srijika.baseline.json"
    if not path.exists() and not path.is_symlink():
        return "", {}
    data = parse(read_file(path, 4 * 1024 * 1024))
    review = _text(data.pop("reviewId", None))
    if data.get("version") != 1 or data.get("kind") != "srijika.postgres.baseline" or _digest(data) != review:
        raise HistoryError()
    resources = _entries(data.get("resources"))
    if not 1 <= len(resources) <= 512:
        raise HistoryError()
    result: dict[str, Row] = {}
    for entry in resources:
        name = _text(entry.get("resource"))
        schema = _text(entry.get("schema")).lower()
        if not re.fullmatch("[a-z][a-z0-9_]{0,62}", name) or name in managed or name in result:
            raise HistoryError()
        if schema.startswith("pg_") or schema in ("srijika_meta", "srijika_data", "information_schema"):
            raise HistoryError()
        result[name] = entry
    return review, result


def _verify(db: Connection, schema: str, name: str, expected: str) -> None:
    selected = json.dumps([{"ns": schema, "rel": name}])
    args: dict[str, object] = {"p1": [schema], "p2": 2, "p3": selected}
    rows = db.execute(RELATIONS, args).fetchall()
    if len(rows) != 1:
        raise HistoryError()
    ns, oid, table, kind, part, security, inherits, readable, signature = rows[0]
    if (ns, table, kind, part, security, inherits, readable) != (schema, name, "table", False, False, False, True):
        raise HistoryError()
    signatures = [signature]
    sections: dict[str, list[object]] = {s: [] for s in ("columns", "constraints", "indexes", "triggers", "policies")}
    primary: object = []
    items = db.execute(DETAILS, {"p1": [oid], "p2": 10_001}).fetchall()
    if len(items) > 10_000:
        raise HistoryError()
    for _, section, _, item, digest in items:
        if section == "constraints":
            constraint = record(item)
            constraint.pop("references", None)
            if constraint.get("kind") == "primary":
                primary = constraint["columns"]
        sections[_text(section)].append(item)
        signatures.append(digest)
    summary: Row = {
        "schema": schema, "name": name, "kind": kind, "partition": part, "rowSecurity": security,
        "inherits": inherits, "columns": sections["columns"], "primary": primary, **sections, "fingerprint": "",
    }
    if sections["triggers"] or sections["policies"] or _digest([summary, signatures]) != expected:
        raise HistoryError()


def read(db: Connection, mapping: Row, uid: str) -> Row | None:
    schema = _text(mapping.get("schema"))
    name = _text(mapping.get("table"))
    fields = _entries(mapping.get("fields"))
    primary = [f for f in fields if f.get("primary") is True]
    if len(primary) != 1 or primary[0].get("name") != "id" or primary[0].get("type") != "uuid":
        raise HistoryError()
    public = [f for f in fields if f.get("private") is False]
    if any(f.get("type") not in ("uuid", "text", "integer", "boolean", "timestamp") for f in public):
        raise HistoryError()
    key = UUID(identifier(uid))
    table = quote(schema) + "." + quote(name)
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    db.execute("LOCK TABLE ONLY " + table.replace("%%", "%") + " IN ACCESS SHARE MODE")
    _verify(db, schema, name, _text(mapping.get("fingerprint")))
    id_column = quote(_text(primary[0].get("column")))
    columns = ", ".join(quote(_text(f["column"])) for f in public) or "1"
    values = db.execute(f"SELECT {columns} FROM ONLY {table} WHERE {id_column} = %s LIMIT 2", (key,)).fetchall()
    if not values:
        return None
    if len(values) != 1:
        raise Failure(500)
    return {
        _text(f["name"]): decoded(_text(f["type"]), f["required"] is True, values[0][index])
        for index, f in enumerate(public)
    }
`,
  '_pg_rows.py': String.raw`"""A row map for exactly one transaction. Identifiers come from the verified schema."""

from collections.abc import Iterator, MutableMapping
from datetime import datetime, timezone
from threading import get_ident
from uuid import UUID

from ._history import Column
from ._pg_driver import Connection
from ._validation import identifier, scalar
from .runtime import Failure, Field, Row


def quote(name: str) -> str:
    if not name or "\0" in name or len(name.encode("utf-8")) > 63:
        raise Failure(500)
    return '"' + name.replace('"', '""').replace("%", "%%") + '"'


def decoded(kind: str, required: bool, value: object) -> object:
    if kind == "uuid" and type(value) is UUID:
        return str(value)
    if kind == "timestamp" and type(value) is datetime and value.tzinfo is not None:
        return value.astimezone(timezone.utc).isoformat(timespec="milliseconds")[:-6] + "Z"
    try:
        return scalar(Field(kind, required=required), value)
    except Failure:
        raise Failure(500) from None


def _encoded(column: Column, value: object) -> object:
    value = scalar(Field(column.kind, required=column.required), value)
    if type(value) is str:
        if column.kind == "uuid":
            return UUID(value)
        if column.kind == "timestamp":
            try:
                return datetime.fromisoformat(value)
            except ValueError:
                raise Failure(400) from None
        if "\0" in value:
            raise Failure(400)
    return value


class Table(MutableMapping[str, Row]):
    def __init__(self, db: Connection, resource: str, columns: dict[str, Column], write: bool) -> None:
        self._db: Connection | None = db
        self._owner = get_ident()
        self._table = "srijika_data." + quote(resource)
        self._columns = columns
        self._projection = ", ".join(quote(name) for name in columns)
        self._write = write
        self._cache: dict[str, Row] = {}
        self._absent: set[str] = set()
        self._loaded = False

    def finish(self) -> None:
        self._db = None
        self._cache.clear()

    def _current(self) -> Connection:
        if self._db is None or self._owner != get_ident():
            raise Failure(500)
        return self._db

    def _row(self, values: tuple[object, ...]) -> Row:
        return {
            name: decoded(field.kind, field.required, value)
            for (name, field), value in zip(self._columns.items(), values, strict=True)
        }

    def _select(self, where: str, params: tuple[object, ...]) -> None:
        sql = f"SELECT {self._projection} FROM {self._table}{where}"
        if self._write:
            sql += ' ORDER BY "id" FOR UPDATE'
        for values in self._current().execute(sql, params).fetchall():
            row = self._row(values)
            key = row["id"]
            if type(key) is not str:
                raise Failure(500)
            self._cache[key] = row

    def _all(self) -> dict[str, Row]:
        self._current()
        if not self._loaded:
            self._select("", ())
            self._loaded = True
        return self._cache

    def __len__(self) -> int:
        return len(self._all())

    def __iter__(self) -> Iterator[str]:
        return iter(self._all())

    def __getitem__(self, key: str) -> Row:
        self._current()
        if type(key) is not str or identifier(key) != key:
            raise Failure(400)
        if not self._loaded and key not in self._cache and key not in self._absent:
            self._select(' WHERE "id" = %s', (UUID(key),))
            if key not in self._cache:
                self._absent.add(key)
        return self._cache[key].copy()

    def __delitem__(self, key: str) -> None:
        if not self._write:
            raise Failure(403)
        self[key]
        sql = f'DELETE FROM {self._table} WHERE "id" = %s RETURNING "id"'
        if self._current().execute(sql, (UUID(key),)).fetchall() != [(UUID(key),)]:
            raise Failure(409)
        del self._cache[key]
        self._absent.add(key)

    supports_generated_insert = True

    def insert_generated(self, values: Row) -> Row:
        """Use column grants and database defaults. Do not read-lock a nonexistent row."""
        if not self._write:
            raise Failure(403)
        if "id" in values or not values.keys() <= self._columns.keys():
            raise Failure(400)
        params = tuple(_encoded(self._columns[name], value) for name, value in values.items())
        keys = ", ".join(quote(name) for name in values)
        args = ", ".join("%s" for _ in values)
        clause = f"({keys}) VALUES ({args})" if values else "DEFAULT VALUES"
        sql = f"INSERT INTO {self._table} {clause} RETURNING {self._projection}"
        written = self._current().execute(sql, params).fetchall()
        if len(written) != 1:
            raise Failure(409)
        saved = self._row(written[0])
        key = saved.get("id")
        if type(key) is not str:
            raise Failure(500)
        self._cache[key] = saved
        self._absent.discard(key)
        return saved.copy()

    def __setitem__(self, key: str, row: Row) -> None:
        if not self._write:
            raise Failure(403)
        if row.keys() != self._columns.keys() or row.get("id") != key:
            raise Failure(400)
        old = self.get(key)
        values = {name: _encoded(field, row[name]) for name, field in self._columns.items()}
        if old is None:
            names = [name for name, value in values.items() if value is not None]
            keys = ", ".join(quote(name) for name in names)
            args = ", ".join("%s" for _ in names)
            sql = f"INSERT INTO {self._table} ({keys}) VALUES ({args})"
        else:
            names = [name for name in values if row[name] != old[name]]
            if not names:
                return
            assignments = ", ".join(quote(name) + " = %s" for name in names)
            sql = f'UPDATE {self._table} SET {assignments} WHERE "id" = %s'
            names.append("id")
        params = tuple(values[name] for name in names)
        written = self._current().execute(sql + " RETURNING " + self._projection, params).fetchall()
        if len(written) != 1:
            raise Failure(409)
        saved = self._row(written[0])
        if saved["id"] != key:
            raise Failure(500)
        self._cache[key] = saved
        self._absent.discard(key)
`,
  '_pg_verify.py': String.raw`"""Compare the runtime role, applied ledger and managed catalog in one snapshot."""

from hashlib import sha256

from ._history import History, HistoryError, Schema
from ._pg_driver import Connection
from ._pg_sql import METADATA
from .runtime import Failure

_TYPES = {
    "integer": "int4", "boolean": "bool", "uuid": "uuid",
    "text": "text", "timestamp": "timestamptz",
}

_ROLE = """
SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls
    OR EXISTS (SELECT FROM pg_catalog.pg_namespace WHERE nspname IN ('srijika_data', 'srijika_meta')
               AND pg_catalog.has_schema_privilege(oid, 'CREATE'))
    OR EXISTS (SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname = 'srijika_meta' AND c.relname = 'migrations'
               AND (pg_catalog.has_table_privilege(c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
                   OR pg_catalog.has_any_column_privilege(c.oid, 'INSERT,UPDATE')))
FROM pg_catalog.pg_roles WHERE rolname = current_user
"""


def check(db: Connection, history: History, schema: Schema, served: frozenset[str]) -> None:
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    if db.execute(_ROLE).fetchall() != [(False,)]:
        raise Failure(403)
    if not history:
        return
    ledger = db.execute("SELECT id, checksum FROM srijika_meta.migrations ORDER BY id LIMIT 4097")
    if tuple(ledger.fetchall()) != history:
        raise HistoryError()
    fields = {(r, name): field for r, columns in schema.items() for name, field in columns.items()}
    suffix = {k: sha256(".".join(k).encode()).hexdigest()[:24] for k in fields}
    names = [prefix + h for h in suffix.values() for prefix in ("fk_", "uq_")]
    args: dict[str, object] = {
        "p1": list(schema), "p2": names, "p3": 3 * len(fields) + 1,
        "p4": sorted(schema.keys() - served),
    }
    constraints: dict[tuple[str, str], set[str]] = {}
    for resource, name, kind, required, default, tag, key, valid, ref in db.execute(METADATA, args).fetchall():
        if type(resource) is not str or type(name) is not str:
            raise HistoryError()
        owner = resource, name
        column = fields.get(owner)
        if not column or _TYPES[column.kind] != kind or required != column.required:
            raise HistoryError()
        seen = constraints.setdefault(owner, set())
        if tag is None:
            continue
        if valid is not True or type(tag) is not str or tag in seen:
            raise HistoryError()
        if (tag == "p" and column.primary and default is True) or (tag == "u" and key == "uq_" + suffix[owner]):
            seen.add(tag)
        elif tag == "f" and key == "fk_" + suffix[owner] and ref == column.reference:
            seen.add(tag)
        else:
            raise HistoryError()
    for owner, column in fields.items():
        expected = {"p": column.primary, "u": column.unique, "f": column.reference is not None}
        if constraints.get(owner) != {k for k, needed in expected.items() if needed}:
            raise HistoryError()
`,
  '_history.py': String.raw`"""Read the checked-in migration ledger without opening a database."""

from collections.abc import Sequence
from dataclasses import dataclass
from hashlib import sha256
import json
import os
from pathlib import Path
import re
from stat import S_ISREG
from typing import cast

from .runtime import Route

_NAME = re.compile("[a-z][a-z0-9_]{0,62}")
_TYPES = {"uuid", "text", "integer", "boolean", "timestamp"}
History = tuple[tuple[str, str], ...]


class HistoryError(ValueError):
    def __init__(self) -> None:
        super().__init__("Check the reviewed migration files, declarations and applied history.")


@dataclass(frozen=True)
class Column:
    kind: str
    primary: bool
    required: bool
    unique: bool
    reference: str | None


Schema = dict[str, dict[str, Column]]


def _real(path: Path) -> Path:
    if path.absolute() != path.resolve(strict=True):
        raise HistoryError()
    return path


def read_file(path: Path, limit: int) -> bytes:
    try:
        before = _real(path).lstat()
        if not S_ISREG(before.st_mode) or before.st_size > limit:
            raise HistoryError()

        def opener(name: str, flags: int) -> int:
            return os.open(name, flags | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))

        with open(path, "rb", opener=opener) as stream:
            current = os.fstat(stream.fileno())
            if not os.path.samestat(before, current) or not S_ISREG(current.st_mode):
                raise HistoryError()
            data = stream.read(limit + 1)
            after = os.fstat(stream.fileno())
        if len(data) != before.st_size or before.st_mtime_ns != after.st_mtime_ns:
            raise HistoryError()
        if not os.path.samestat(before, _real(path).lstat()):
            raise HistoryError()
        return data.decode("utf-8-sig").encode("utf-8")
    except (OSError, UnicodeError, RuntimeError):
        raise HistoryError() from None


def read_bytes(root: Path, migration: str, filename: str) -> bytes:
    if not re.fullmatch("[0-9]{6}", migration) or filename not in ("schema.json", "up.sql", "sqlite.sql"):
        raise HistoryError()
    return read_file(root / "migrations" / "srijika" / migration / filename, 2 * 1024 * 1024)


def _pairs(items: list[tuple[str, object]]) -> dict[str, object]:
    result = dict(items)
    if len(result) != len(items):
        raise HistoryError()
    return result


def record(value: object) -> dict[str, object]:
    if type(value) is not dict:
        raise HistoryError()
    return cast(dict[str, object], value)


def parse(data: bytes) -> dict[str, object]:
    try:
        return record(json.loads(data.decode("utf-8"), object_pairs_hook=_pairs))
    except (ValueError, RecursionError):
        raise HistoryError() from None


def _column(name: str, value: object) -> Column:
    raw = record(value)
    kind, ref = raw.get("type"), raw.get("references")
    if not _NAME.fullmatch(name) or type(kind) is not str or kind not in _TYPES:
        raise HistoryError()
    if raw.keys() - {"type", "primary", "required", "unique", "references"}:
        raise HistoryError()
    if any(type(raw[k]) is not bool for k in ("primary", "required", "unique") if k in raw):
        raise HistoryError()
    if ref is not None:
        if type(ref) is not str or ref.count(".") != 1 or not all(_NAME.fullmatch(n) for n in ref.split(".")):
            raise HistoryError()
    primary = raw.get("primary") is True
    if primary != (name == "id") or (primary and kind != "uuid"):
        raise HistoryError()
    return Column(kind, primary, primary or raw.get("required") is True, raw.get("unique") is True, ref)


def _schema(data: bytes, routes: Sequence[Route]) -> Schema:
    result: Schema = {}
    for name, value in parse(data).items():
        fields = record(value)
        if not _NAME.fullmatch(name) or "id" not in fields or len(fields) > 1600:
            raise HistoryError()
        result[name] = {key: _column(key, raw) for key, raw in fields.items()}
    for route in routes:
        columns = result.get(route.resource)
        if columns is None or columns.keys() != route.fields.keys():
            raise HistoryError()
        for name, field in route.fields.items():
            column = columns[name]
            required = field.required or field.primary
            if Column(field.kind, field.primary, required, field.unique, field.references) != column:
                raise HistoryError()
    return result


def read_plan(root: Path, routes: Sequence[Route]) -> tuple[History, Schema]:
    try:
        directory = _real(root / "migrations" / "srijika")
        names: list[str] = []
        for item in directory.iterdir():
            if item.name.startswith(".pending-"):
                continue
            if not re.fullmatch("[0-9]{6}", item.name) or len(names) >= 4096:
                raise HistoryError()
            names.append(item.name)
    except (OSError, RuntimeError):
        raise HistoryError() from None
    if not names:
        raise HistoryError()
    entries: list[tuple[str, str]] = []
    data = b""
    for index, name in enumerate(sorted(names), 1):
        if name != f"{index:06d}":
            raise HistoryError()
        data = read_bytes(root, name, "schema.json")
        sql = read_bytes(root, name, "up.sql")
        entries.append((name, sha256(data + b"\0" + sql).hexdigest()))
    return tuple(entries), _schema(data, routes)


def planned(root: Path, routes: Sequence[Route]) -> History:
    return read_plan(root, routes)[0]
`,
  'postgres.py': String.raw`"""Optional PostgreSQL repository. Importing this module does not load a driver."""

from collections.abc import Generator, Sequence
from contextlib import AbstractContextManager, contextmanager
from pathlib import Path
from types import TracebackType

from ._history import History, HistoryError, Schema, read_plan
from ._pg_driver import connection, pool
from ._pg_mapping import external, read
from ._pg_rows import Table
from ._pg_verify import check
from ._identity_db import Transaction, transaction as managed
from .runtime import Failure, Route, Row, Rows

__all__ = ["HistoryError", "Postgres"]


class Postgres:
    constraints = True

    def __init__(
        self, root: Path, routes: Sequence[Route], *, url: str | None = None,
        pool_size: int = 8, timeout: float = 5,
    ) -> None:
        history: History = ()
        self._schema: Schema = {}
        if routes or (root / "migrations" / "srijika").exists():
            history, self._schema = read_plan(root, routes)
        self._served = frozenset(route.resource for route in routes)
        self._review, self._mapped = external(root, self._schema)
        if not history and not self._mapped:
            raise HistoryError()
        self._pool = pool(url, pool_size, timeout)
        try:
            with connection(self._pool) as db:
                check(db, history, self._schema, self._served)
        except BaseException:
            self.close()
            raise

    def __enter__(self) -> "Postgres":
        return self

    def __exit__(
        self, exc_type: type[BaseException] | None, exc_value: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        self.close()

    def close(self) -> None:
        self._pool.close()

    @contextmanager
    def identity_transaction(self) -> Generator[Transaction, None, None]:
        with connection(self._pool) as db, managed(db) as tx:
            yield tx

    def transaction(self, resource: str) -> AbstractContextManager[Rows]:
        return self.transaction_for(resource, write=True)

    @contextmanager
    def transaction_for(self, resource: str, *, write: bool) -> Generator[Rows, None, None]:
        if resource not in self._served:
            raise Failure(403)
        with connection(self._pool) as db:
            if not write:
                db.execute("SET TRANSACTION READ ONLY")
            rows = Table(db, resource, self._schema[resource], write)
            try:
                yield rows
            finally:
                rows.finish()

    def mapped_read(self, resource: str, uid: str, *, review_id: str) -> Row | None:
        if review_id != self._review or resource not in self._mapped:
            raise Failure(403)
        with connection(self._pool) as db:
            return read(db, self._mapped[resource], uid)
`,
};
