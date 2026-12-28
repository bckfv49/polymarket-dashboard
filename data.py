"""Small bounded caches shared by the API worker's request threads."""

import json
import logging
from threading import BoundedSemaphore, Lock
from time import monotonic, time

import httpx
from cachetools import TTLCache

import polymarket as api
from snapshot import SNAPSHOT


class Feed:
    def __init__(self, client: httpx.Client):
        self.client = client
        self.sample = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
        self.latest = None
        self.refresh_at = 0
        self.refresh_lock = Lock()
        self.caches = {
            "search": TTLCache(32, ttl=120),
            "profiles": TTLCache(64, ttl=60),
            "market": TTLCache(256, ttl=120),
            "intraday": TTLCache(128, ttl=60),
            "history": TTLCache(512, ttl=300),
            "book": TTLCache(64, ttl=10),
            "trades": TTLCache(64, ttl=15),
            "holders": TTLCache(64, ttl=60),
            "flow": TTLCache(16, ttl=15),
            "leaderboard": TTLCache(32, ttl=120),
            "winners": TTLCache(32, ttl=120),
            "wallet": TTLCache(64, ttl=30),
            "profile": TTLCache(48, ttl=45),
        }
        self.lock = Lock()
        self.stripes = [Lock() for _ in range(64)]
        self.limit = BoundedSemaphore(8)

    def overview(self):
        with self.refresh_lock:
            if monotonic() >= self.refresh_at:
                try:
                    rows, partial = api.load_rankings(self.client)
                    self.latest = {
                        "source": "live",
                        "timestamp": int(time()),
                        "markets": rows,
                        "partial": partial,
                    }
                    self.refresh_at = monotonic() + 120
                except (httpx.HTTPError, ValueError) as exc:
                    logging.getLogger(__name__).warning("Gamma refresh failed: %s", exc)
                    if self.latest and self.latest["source"] != "sample":
                        self.latest = {**self.latest, "source": "cached"}
                    else:
                        self.latest = self.example()
                    self.refresh_at = monotonic() + 30
            return self.latest

    def example(self):
        return {
            "source": "sample",
            "markets": self.sample["markets"],
            "timestamp": self.sample["timestamp"],
        }

    def cached(self, name, key, fetch):
        # Serialize duplicate in-flight requests without blocking unrelated markets.
        cache = self.caches[name]
        with self.stripes[hash((name, key)) % len(self.stripes)]:
            with self.lock:
                if key in cache:
                    return cache[key]
            with self.limit:
                value = fetch(self.client, key)
            if name == "profile" and value.get("partial"):
                return value
            with self.lock:
                cache[key] = value
            return value

    def search(self, query):
        rows = self.cached("search", query, api.search_markets)
        with self.lock:
            for row in rows:
                self.caches["market"][row["id"]] = row
        return rows

    def market(self, market_id):
        # A saved market may have dropped out of both volume rankings.
        if self.latest and self.latest["source"] != "sample":
            for market in self.latest["markets"]:
                if market["id"] == market_id:
                    return market
        return self.cached("market", market_id, api.fetch_market)
