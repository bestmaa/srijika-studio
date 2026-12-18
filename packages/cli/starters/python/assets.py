import json
import os
from pathlib import Path
import re
import stat
from typing import cast


def read(path: Path, limit: int) -> bytes:
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= limit:
        raise ValueError("Invalid admin asset.")
    with path.open("rb") as f:
        checked = os.fstat(f.fileno())
        data = f.read(limit + 1)
    if not os.path.samestat(info, checked) or len(data) != info.st_size:
        raise ValueError("Admin asset changed during startup.")
    data.decode()
    return data


def mount(data: bytes) -> str:
    spec = cast(dict[str, object], json.loads(data))
    if type(spec) is not dict or set(spec) != {"mount", "brand", "version"} or type(spec["version"]) is not int or spec["version"] != 1:
        raise ValueError("Invalid admin configuration.")
    path, brand = spec["mount"], spec["brand"]
    if not isinstance(path, str) or len(path) > 160 or not re.fullmatch(r"(?:/[a-z0-9-]+)+", path) or path.split("/")[1] in ("api", "readyz"):
        raise ValueError("Invalid admin mount.")
    if not isinstance(brand, str) or not brand.strip() or len(brand) > 120 or re.search(r"[\x00-\x1f\x7f-\x9f]", brand):
        raise ValueError("Invalid admin brand.")
    return path
