export const pythonMemory = String.raw`"""A process-local provider for direct calls and disposable examples."""

from collections.abc import Generator
from contextlib import contextmanager
from copy import deepcopy
from threading import RLock

from ._types import Failure, Rows


class Memory:
    def __init__(self) -> None:
        self._tables: dict[str, Rows] = {}
        self._lock = RLock()
        self._active = False

    @contextmanager
    def transaction(self, resource: str) -> Generator[Rows, None, None]:
        with self._lock:
            if self._active:
                raise Failure(500)
            self._active = True
            try:
                pending = deepcopy(self._tables.get(resource, {}))
                yield pending
                self._tables[resource] = deepcopy(pending)
            finally:
                self._active = False
`;
