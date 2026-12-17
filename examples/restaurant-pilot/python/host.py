"""Run with the generated service and project sources on the Python import path."""

from os import environ
from pathlib import Path

from httpd import serve
from srijika_service import ROUTES, create_service
from srijika_service.identity import User, with_identity
from srijika_service.postgres import Postgres
from srijika_service.roles import Roles
from srijika_service.wsgi import wsgi


def principal(_: User) -> str:
    return "session"


def main() -> None:
    root = Path.cwd()
    with Postgres(root, ROUTES) as database:
        plain = create_service(database)
        managed = with_identity(
            plain, root, origin=environ["SRIJIKA_ORIGIN"], local_http=True,
            access=Roles(plain, principal=principal), principal=principal,
        )
        with wsgi(managed) as handler:
            serve(handler)


if __name__ == "__main__":
    main()
