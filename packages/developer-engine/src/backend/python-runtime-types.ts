export const pythonTypes = String.raw`"""Protocol shared by the direct service, bindings and optional providers."""

from collections.abc import Mapping, MutableMapping
from contextlib import AbstractContextManager
from dataclasses import dataclass, field
from typing import Protocol

Row = dict[str, object]
Rows = MutableMapping[str, Row]


@dataclass(frozen=True)
class Field:
    kind: str
    primary: bool = False
    required: bool = False
    private: bool = False
    writable: bool = False
    filter: bool = False
    sort: bool = False
    unique: bool = False
    references: str | None = None


@dataclass(frozen=True)
class Route:
    method: str
    path: str
    resource: str
    operation: str
    policy: str
    success: int
    fields: Mapping[str, Field]
    action: str = ""
    inputs: Mapping[str, Field] | None = None


@dataclass(frozen=True)
class Request:
    method: str
    path: str
    headers: Mapping[str, str] = field(default_factory=dict[str, str])
    body: object = None


class Gateway(Protocol):
    def call(self, name: str, payload: Row) -> Row: ...
    async def acall(self, name: str, payload: Row) -> Row: ...


@dataclass(frozen=True)
class Call:
    resource: str
    operation: str
    id: str
    principal: str
    input: Row
    method: str
    path: str
    policy: str
    gateways: Gateway | None = field(default=None, repr=False, compare=False)


@dataclass(frozen=True)
class Scope:
    """Allow rows matching every predicate. None permits declared fields, () permits none."""
    where: Mapping[str, object] = field(default_factory=dict[str, object])
    readable: tuple[str, ...] | None = None
    writable: tuple[str, ...] | None = None


@dataclass(frozen=True)
class Reply:
    status: int
    body: object


class Failure(Exception):
    """A binding can request a documented failure without exposing its message."""

    def __init__(self, status: int) -> None:
        super().__init__()
        self.status = status


class Repository(Protocol):
    """Yield transaction-scoped rows. Commit only on normal exit."""

    def transaction(self, resource: str) -> AbstractContextManager[Rows]: ...
`;
