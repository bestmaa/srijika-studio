export const pythonQuery = String.raw`"""Decode the shared filter, sort and pagination contract."""

from dataclasses import dataclass, field
import re
from urllib.parse import unquote_plus

from ._types import Failure, Field, Route, Row, Rows, Scope
from ._scope import matches
from ._validation import InvalidInput, checked, project, scalar


class InvalidQuery(Exception):
    pass


class InvalidPage(InvalidQuery):
    pass


class InvalidFilter(InvalidQuery):
    pass


@dataclass
class _Selection:
    limit: int = 25
    offset: int = 0
    order: str = "id"
    descending: bool = False
    filters: Row = field(default_factory=Row)

    def key(self, row: Row) -> tuple[bool, int | str]:
        value = row[self.order]
        if value is None:
            return True, 0
        if isinstance(value, (int, str)):
            return False, value
        raise Failure(500)


def _decode(text: str) -> str:
    if re.search(r"%(?![0-9a-fA-F]{2})", text):
        raise InvalidQuery()
    try:
        text.encode("utf-8")
        return unquote_plus(text, errors="strict")
    except UnicodeError:
        raise InvalidQuery() from None


def _page(raw: str, maximum: int) -> int:
    digits = raw.lstrip("0")
    if not re.fullmatch("[0-9]+", raw) or len(digits) > 16:
        raise InvalidPage()
    result = int(digits or "0")
    if result > maximum:
        raise InvalidPage()
    return result


def _expected(item: Field, value: str) -> object:
    if item.kind == "boolean":
        if value not in ("true", "false"):
            raise Failure(400)
        return value == "true"
    if item.kind == "integer":
        digits = value.removeprefix("-").lstrip("0")
        if len(digits) > 10 or not re.fullmatch("-?[0-9]+", value):
            raise Failure(400)
        magnitude = int(digits or "0")
        return scalar(item, -magnitude if value.startswith("-") else magnitude)
    return scalar(item, value)


def _selection(route: Route, query: str, scope: Scope) -> _Selection:
    result = _Selection()
    seen: set[str] = set()
    for part in query.split("&"):
        if not part:
            continue
        raw, _, data = part.partition("=")
        key, value = _decode(raw), _decode(data)
        if key in seen:
            raise InvalidQuery()
        seen.add(key)
        if key == "limit":
            result.limit = _page(value, 100)
            if result.limit == 0:
                raise InvalidPage()
        elif key == "offset":
            result.offset = _page(value, 2**53 - 1)
        elif key == "sort" or key.startswith("filter."):
            name = value.removeprefix("-") if key == "sort" else key.removeprefix("filter.")
            item = route.fields.get(name)
            if item is None or item.private or (scope.readable is not None and name not in scope.readable):
                raise InvalidFilter()
            if key == "sort" and item.sort:
                result.order = name
                result.descending = value.startswith("-")
            elif key != "sort" and item.filter:
                try:
                    result.filters[name] = _expected(item, value)
                except Failure:
                    raise InvalidInput(f"Invalid value for {name}.") from None
            else:
                raise InvalidInput("Unsupported query field.")
        else:
            raise InvalidFilter()
    return result


def listing(route: Route, query: str, rows: Rows, scope: Scope) -> Row:
    selected = _selection(route, query, scope)
    results: list[Row] = []
    for key in sorted(rows):
        row = checked(route, key, rows[key])
        if matches(scope, row) and all(row[name] == value for name, value in selected.filters.items()):
            results.append(row)
    # The sort is stable. Equal values keep ascending UUID order in both directions.
    results.sort(key=selected.key, reverse=selected.descending)
    end = selected.offset + selected.limit
    page = {"limit": selected.limit, "offset": selected.offset, "hasMore": end < len(results)}
    data = [project(route, row, scope) for row in results[selected.offset:end]]
    return {"data": data, "page": page}
`;
