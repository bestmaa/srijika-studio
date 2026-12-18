from pathlib import Path
import sys

root = Path.cwd()
sys.path[:0] = [str(root), str(root / ".srijika/generated/backend/python")]
from srijika_service.gateway import serve
from worker import summarize


if __name__ == "__main__":
    print('{"ready":true}', flush=True)
    serve(root / ".srijika/generated/backend/python/gateways.json", "sales", summarize)
