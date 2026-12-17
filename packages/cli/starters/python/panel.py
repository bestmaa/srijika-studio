import os
from pathlib import Path
import re
import stat
from assets import mount, read

TYPES = {"index.html": "text/html", "admin.js": "text/javascript", "admin.css": "text/css", "admin.json": "application/json"}
POLICY = "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; form-action 'self'"


class Panel:
    def __init__(self) -> None:
        self.files: dict[str, bytes] = {}
        if os.getenv("SRIJIKA_ADMIN_ENABLED") != "false" and (raw := os.getenv("SRIJIKA_ADMIN_DIST")):
            root = Path(raw)
            if not root.is_absolute() or not stat.S_ISDIR(root.lstat().st_mode):
                raise ValueError("Choose a trusted absolute admin directory.")
            self.files = {key: read(root / key, 4096 if key == "admin.json" else 1048576) for key in TYPES}
            self.prefix = mount(self.files["admin.json"])

    def match(self, method: object, path: object) -> tuple[list[tuple[str, str]], bytes] | None:
        if not self.files or method not in ("GET", "HEAD") or type(path) is not str:
            return None
        if path != self.prefix and not path.startswith(self.prefix + "/"):
            return None
        suffix = path[len(self.prefix) + 1:]
        name = "index.html" if not suffix or re.fullmatch(r"[\w-]+(?:/[\w-]+)*", suffix, re.ASCII) else suffix
        if name not in TYPES or suffix == "index.html":
            return None
        headers = [("content-type", TYPES[name] + "; charset=utf-8"), ("cache-control", "private, no-store"), ("x-content-type-options", "nosniff"),
                   ("referrer-policy", "no-referrer"), ("content-security-policy", POLICY)]
        return headers, self.files[name] if method == "GET" else b""
