export const pythonIdentityProof = String.raw`"""Create and check the private proof shared by the local installation."""

import hmac
import os
from pathlib import Path
import re
from secrets import token_hex
import stat

from ._identity_auth import Problem

_NAME = "owner-setup.txt"


def _create(directory: int) -> None:
    try:
        fd = os.open(_NAME, os.O_CREAT | os.O_WRONLY | os.O_EXCL, 0o600, dir_fd=directory)
    except FileExistsError:
        return
    with os.fdopen(fd, "wb") as stream:
        stream.write((token_hex(24) + "\n").encode("ascii"))
        stream.flush()
        os.fsync(stream.fileno())


def _check(directory: int, proof: str | None, remove: bool) -> None:
    if os.name != "posix":
        raise ValueError()
    if proof is None:
        _create(directory)
    before = os.stat(_NAME, dir_fd=directory, follow_symlinks=False)
    if (not stat.S_ISREG(before.st_mode) or before.st_nlink != 1 or before.st_uid != os.geteuid()
            or stat.S_IMODE(before.st_mode) != 0o600 or before.st_size != 49):
        raise ValueError()
    fd = os.open(_NAME, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    with os.fdopen(fd, "rb") as stream:
        if not os.path.samestat(before, os.fstat(fd)):
            raise ValueError()
        contents = stream.read(50)
    if not re.fullmatch(rb"[0-9a-f]{48}\n", contents):
        raise ValueError()
    if proof is not None and not hmac.compare_digest(contents[:48], proof.strip().encode("utf-8")):
        raise ValueError()
    if remove and os.path.samestat(before, os.stat(_NAME, dir_fd=directory, follow_symlinks=False)):
        os.unlink(_NAME, dir_fd=directory)


def installation(root: Path, proof: str | None = None, *, remove: bool = False) -> None:
    try:
        if os.name != "posix" or root.resolve(strict=True) != root:
            raise ValueError()
        path = root / ".srijika"
        path.mkdir(mode=0o700, exist_ok=True)
        fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            directory = os.fstat(fd)
            if directory.st_uid != os.geteuid() or directory.st_mode & 0o022:
                raise ValueError()
            _check(fd, proof, remove)
        finally:
            os.close(fd)
    except (ValueError, OSError, RuntimeError):
        if not remove:
            raise Problem(403, "Check the installation code.") from None
`;
