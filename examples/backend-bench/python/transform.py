import json
from pathlib import Path
import sys


def transform(document: bytes) -> int:
    orders = json.loads(document)
    for row in orders:
        subtotal = row[1] * row[2]
        row[1] = subtotal
        row[2] = (subtotal * 7 + 50) // 100
    digest = 0
    for byte in json.dumps(orders, separators=(",", ":")).encode():
        digest = (digest * 31 + byte) & 0xffffffff
    return digest


if __name__ == "__main__":
    fixture = Path("orders.json").read_bytes()
    print('{"ready":true}', flush=True)
    for line in sys.stdin:
        job = json.loads(line)
        print(json.dumps({"id": job["id"], "output": {"hash": transform(fixture)}}), flush=True)
