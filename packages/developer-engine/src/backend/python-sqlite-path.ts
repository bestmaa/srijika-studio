export const pythonSqlitePath = String.raw`"""Keep the CLI and embedded database under one owner lock."""

import os
import stat
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path

from ._history import parse, read_file

_ERROR = "Expected a local SQLite project with regular, unlinked files."


def _regular(path: Path, optional: bool = False) -> None:
    try:
        value = path.lstat()
    except FileNotFoundError:
        if optional:
            return
        raise ValueError(_ERROR) from None
    if not stat.S_ISREG(value.st_mode) or value.st_nlink != 1:
        raise ValueError(_ERROR)


def selection(root: Path) -> str:
    path = root / "srijika.database.json"
    if root.resolve(strict=True) != root:
        raise ValueError(_ERROR)
    _regular(path)
    config = parse(read_file(path, 4096))
    if type(config.get("version")) is int and config["version"] == 1:
        driver = config.get("driver")
        if isinstance(driver, str) and driver in ("sqlite", "postgres"):
            return driver
    raise ValueError("Select sqlite or postgres in srijika.database.json.")


@contextmanager
def exclusive(root: Path) -> Generator[Path, None, None]:
    directory = root / ".srijika" / "local-db"
    if directory.resolve(strict=True) != directory or not directory.is_dir():
        raise ValueError(_ERROR)
    lock = directory / "owner.lock"
    try:
        fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError:
        raise RuntimeError("Local database in use. Stop the other process first.") from None
    original = os.fstat(fd)
    try:
        os.write(fd, (str(os.getpid()) + "\n").encode("ascii"))
        if selection(root) != "sqlite":
            raise ValueError("Database selection changed. Reopen the application.")
        path = directory / "data.sqlite"
        _regular(path)
        for suffix in ("-wal", "-shm", "-journal"):
            _regular(path.with_name(path.name + suffix), optional=True)
        yield path
    finally:
        os.close(fd)
        if os.path.samestat(original, lock.lstat()):
            lock.unlink()
`;
