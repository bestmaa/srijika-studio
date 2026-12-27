"""Capture elapsed times without logging the underlying data."""

import json
from time import perf_counter_ns

samples = []
for i in range(21):
    start = perf_counter_ns()
    values = [(item * 37 + i) % 1000 for item in range(500)]
    prices = sorted(amount for amount in values if amount >= 250)
    elapsed = (perf_counter_ns() - start) / 1_000_000
    if not prices or prices[0] < 250:
        raise ValueError("Invalid prices")
    samples.append({"operation": "prices.filter", "phase": "warm" if i else "cold", "durationMs": elapsed})
print(json.dumps({"version": 1, "target": "python", "samples": samples}))
