from pathlib import Path
import sys

root = Path.cwd()
sys.path[:0] = [str(root / "src"), str(root / ".srijika/generated/backend/python"),
                str(Path(__file__).resolve().parent)]
from srijika_service import ROUTES, create_service
from srijika_service.postgres import Postgres


def serve(profile: str, lanes: int) -> None:
    with Postgres(root, ROUTES, pool_size=8) as database:
        service = create_service(database)
        if profile == "direct":
            from direct import run
            run(service, lanes)
        elif profile == "asgi":
            from asynchronous import serve_http
            serve_http(service)
        elif profile == "wsgi":
            from synchronous import serve_http
            serve_http(service)
        else:
            raise ValueError("Choose a Python host.")


if __name__ == "__main__":
    serve(sys.argv[1], int(sys.argv[2]))
