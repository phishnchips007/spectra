"""Steady traffic for the demo: RATE requests per second, about 5% invalid payments."""

import json
import os
import random
import time
import urllib.error
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

TARGET = os.environ.get("TARGET", "http://payments-api:8000")
RATE = float(os.environ.get("RATE", "10"))
INVALID_SHARE = 0.05


def send() -> int:
    if random.random() < INVALID_SHARE:
        body = random.choice(
            [{"amount": "-5", "currency": "USD"}, {"amount": "10", "currency": "XXX"}]
        )
    else:
        body = {
            "amount": f"{random.uniform(1, 500):.2f}",
            "currency": random.choice(["USD", "EUR", "GBP"]),
        }
    request = urllib.request.Request(
        f"{TARGET}/payments", json.dumps(body).encode(), {"Content-Type": "application/json"}
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status
    except urllib.error.HTTPError as exc:
        return exc.code
    except OSError:
        return 0


def main() -> None:
    statuses: Counter = Counter()
    with ThreadPoolExecutor(max_workers=64) as executor:
        next_report = time.monotonic() + 30
        while True:
            executor.submit(send).add_done_callback(lambda f: statuses.update([f.result()]))
            time.sleep(1 / RATE)
            if time.monotonic() >= next_report:
                print(f"last 30 s: {dict(statuses)}", flush=True)
                statuses.clear()
                next_report += 30


if __name__ == "__main__":
    main()
