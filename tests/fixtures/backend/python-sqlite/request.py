"""Send one fixture request through the project's generated service."""

import json
from pathlib import Path
import sys
from typing import cast

from srijika_service import ROUTES, Failure, Repository, Request, Rows, create_service
from srijika_service.sqlite import open_local


def rollback(database: Repository, key: str) -> None:
    class Abort(Exception):
        pass

    stale: Rows | None = None
    try:
        with database.transaction("orders") as rows:
            stale = rows
            row = rows[key]
            row["note"] = "Rolled back"
            rows[key] = row
            raise Abort()
    except Abort:
        pass
    assert stale is not None
    try:
        stale[key]
    except Failure as error:
        assert error.status == 500
        return
    raise AssertionError("Rows were usable after rollback")


def main() -> None:
    task = cast(dict[str, object], json.load(sys.stdin))
    with open_local(Path.cwd(), ROUTES) as database:
        if "rollback" in task:
            rollback(database, str(task["rollback"]))
            print("true")
            return
        request = Request(
            str(task["method"]), str(task["path"]),
            cast(dict[str, str], task["headers"]), task.get("body"),
        )
        reply = create_service(database).dispatch(request)
        print(json.dumps({"status": reply.status, "body": reply.body}))


main()
