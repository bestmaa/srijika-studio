from pathlib import Path
import stat
from assets import read

TYPES = {"index.html": "text/html", "admin.js": "text/javascript", "admin.css": "text/css", "admin.json": "application/json"}
PANELS = {"team.js": "text/javascript", "graph.js": "text/javascript"}


def panel_files(root: Path) -> dict[str, bytes]:
    if not root.is_absolute() or not stat.S_ISDIR(root.lstat().st_mode):
        raise ValueError("Choose a trusted absolute admin directory.")
    files = {key: read(root / key, 4096 if key == "admin.json" else 1048576) for key in TYPES}
    if b'data-panels="split"' in files["index.html"]:
        files.update({key: read(root / key, 1048576) for key in PANELS})
    return files
