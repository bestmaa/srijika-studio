from pathlib import Path
import sys

base = Path(__file__).resolve().parent
sys.path.insert(0, str(base))
from srijika_service.gateway import serve


def summarize(values: dict[str, object]) -> dict[str, object]:
    morning = values["morning"]
    evening = values["evening"]
    if type(morning) is not int or type(evening) is not int or min(morning, evening) < 0:
        raise ValueError("Expected nonnegative sales.")
    return {"gross": morning + evening}


if __name__ == "__main__":
    serve(base / "gateways.json", "sales", summarize)
