"""Capture a small, reproducible offline example using the same public APIs."""

import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from time import time

from polymarket import fetch_price_history, load_markets, make_client

SNAPSHOT = Path(__file__).with_name("sample.json")


def main():
    with make_client() as client:
        markets = load_markets(client)
        captured = int(time())
        # Keep a mix of categories in the sample even on big match days.
        selected = []
        for market in markets:
            if market["volume"] < 100_000 or not 0.02 <= market["probability"] <= 0.98:
                continue
            if sum(m["category"] == market["category"] for m in selected) < 7:
                selected.append(market)

        def history(market):
            if not market["token"]:
                return []
            return fetch_price_history(client, market["token"])

        with ThreadPoolExecutor(max_workers=4) as pool:
            histories = {
                m["id"]: points
                for m, points in zip(selected, pool.map(history, selected), strict=True)
            }
    sample = {"timestamp": captured, "markets": selected, "histories": histories}
    SNAPSHOT.write_text(
        json.dumps(sample, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8"
    )
    print(f"Captured {len(selected)} markets")


if __name__ == "__main__":
    main()
