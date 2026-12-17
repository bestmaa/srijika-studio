export const pythonValidation = String.raw`"""Validate JSON values and the full stored record before projection."""

from datetime import datetime, timezone
from math import isfinite
import re
from typing import cast

from ._types import Failure, Field, Route, Row, Scope

_UUID = re.compile(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
_INSTANT = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?"
    r"(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])"
)


def identifier(value: str) -> str:
    if not _UUID.fullmatch(value):
        raise Failure(400)
    return value.lower()


def _timestamp(value: str) -> str:
    if not _INSTANT.fullmatch(value):
        raise Failure(400)
    # Parse in an equivalent Gregorian cycle so year 0000 and UTC rollovers work.
    year = int(value[:4])
    sample = 2000 + year % 400
    try:
        utc = datetime.fromisoformat(str(sample) + value[4:]).astimezone(timezone.utc)
    except ValueError:
        raise Failure(400) from None
    adjusted = year + utc.year - sample
    if not 0 <= adjusted <= 9999:
        raise Failure(400)
    return f"{adjusted:04d}" + utc.isoformat(timespec="milliseconds")[4:-6] + "Z"


def _text(value: str) -> str:
    try:
        value.encode("utf-8")
    except UnicodeError:
        raise Failure(400) from None
    return value


def scalar(field: Field, value: object) -> object:
    if value is None and not field.required and not field.primary:
        return None
    if field.kind == "integer" and (type(value) is int or type(value) is float):
        if -(2**31) <= value < 2**31 and int(value) == value:
            return int(value)
    if field.kind == "boolean" and type(value) is bool:
        return value
    if type(value) is str:
        if field.kind == "uuid":
            return identifier(value)
        if field.kind == "timestamp":
            return _timestamp(value)
        if field.kind == "text":
            return _text(value)
    raise Failure(400)


def _json(value: object, depth: int) -> object:
    if depth > 128:
        raise Failure(400)
    if value is None or type(value) is bool or type(value) is int:
        return value
    if type(value) is float and isfinite(value):
        return value
    if type(value) is str:
        return _text(value)
    if type(value) is list:
        return [_json(item, depth + 1) for item in cast(list[object], value)]
    if type(value) is dict:
        return as_row(cast(dict[object, object], value), depth)
    raise Failure(400)


def as_row(value: object, depth: int = 0) -> Row:
    if type(value) is not dict:
        raise Failure(400)
    result: Row = {}
    for key, item in cast(dict[object, object], value).items():
        if type(key) is not str:
            raise Failure(400)
        result[_text(key)] = _json(item, depth + 1)
    return result


def preview(value: object) -> Row | None:
    return as_row(cast(dict[object, object], value)) if type(value) is dict else None


class InvalidInput(Failure):
    """Only use fixed text and declared field identifiers. Never include a request value."""

    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(status)
        self.message = message


def prepare(route: Route, body: object, scope: Scope) -> Row:
    if route.method not in ("POST", "PATCH"):
        if body is not None:
            raise Failure(400)
        return {}
    if route.action and route.inputs is None:
        return {} if body is None else as_row(body)
    values = as_row(body)
    fields = route.inputs if route.action else route.fields
    update = route.operation == "update"
    if fields is None:
        raise Failure(400)
    if update and not values:
        raise InvalidInput("Provide at least one writable field.")
    for name, value in values.items():
        field = fields.get(name)
        if field is None:
            raise InvalidInput("Unknown field.")
        if not route.action and (
            field.primary or field.private or not field.writable
            or (scope.writable is not None and name not in scope.writable)
        ):
            raise InvalidInput(f"Field cannot be written: {name}")
        try:
            values[name] = scalar(field, value)
        except Failure:
            raise InvalidInput(f"Invalid value for {name}.") from None
    if route.operation == "create":
        for name, expected in scope.where.items():
            if name in values and values[name] != expected:
                raise InvalidInput("Record outside policy scope.", 403)
            values[name] = expected
    if not update:
        for name, field in fields.items():
            if field.required and not field.primary and name not in values:
                if field.private or (not route.action and scope.writable is not None and name not in scope.writable):
                    raise Failure(400)
                raise InvalidInput(f"Required field: {name}")
    return values


def checked(route: Route, key: str, value: object) -> Row:
    try:
        row = as_row(value)
        if row.keys() != route.fields.keys() or row.get("id") != key or identifier(key) != key:
            raise Failure(500)
        return {name: scalar(field, row[name]) for name, field in route.fields.items()}
    except Failure:
        raise Failure(500) from None


def project(route: Route, row: Row, scope: Scope) -> Row:
    return {
        key: row[key] for key, field in route.fields.items()
        if not field.private and (scope.readable is None or key in scope.readable)
    }
`;
