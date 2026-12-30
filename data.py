"""Small bounded caches shared by the API worker's request threads."""

import json
import logging
from concurrent.futures import Future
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
        self.latest_by_id: dict[str, dict] = {}
        self.refresh_at = 0
        self.refresh_lock = Lock()
        self.caches = {
            "search": TTLCache(32, ttl=120),
            "profiles": TTLCache(64, ttl=60),
            "market": TTLCache(256, ttl=120),
            "condition": TTLCache(128, ttl=120),
            "intraday": TTLCache(128, ttl=60),
            "history": TTLCache(512, ttl=300),
            "trades": TTLCache(64, ttl=15),
            "holders": TTLCache(64, ttl=60),
            "flow": TTLCache(16, ttl=15),
            "leaderboard": TTLCache(32, ttl=120),
            "winners": TTLCache(32, ttl=120),
            "wallet": TTLCache(64, ttl=30),
            "profile": TTLCache(48, ttl=45),
        }
        self.lock = Lock()
        self.pending: dict[tuple, Future] = {}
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
                    self.latest_by_id = {m["id"]: m for m in rows}
                    self.refresh_at = monotonic() + 120
                except (httpx.HTTPError, ValueError) as exc:
                    logging.getLogger(__name__).warning("Gamma refresh failed: %s", exc)
                    if self.latest and self.latest["source"] != "sample":
                        self.latest = {**self.latest, "source": "cached"}
                    else:
                        self.latest = self.example()
                        self.latest_by_id = {}
                    self.refresh_at = monotonic() + 30
            return self.latest

    def example(self):
        return {
            "source": "sample",
            "markets": self.sample["markets"],
            "timestamp": self.sample["timestamp"],
        }

    def cached(self, name, key, fetch):
        # A request already in flight can predate the reader's disconnect.
        if name == "book":
            with self.limit:
                return fetch(self.client, key)
        cache = self.caches[name]
        request = (name, key)
        with self.lock:
            if key in cache:
                return cache[key]
            future = self.pending.get(request)
            owner = future is None
            if owner:
                self.pending[request] = future = Future()
        if not owner:
            return future.result()
        try:
            with self.limit:
                value = fetch(self.client, key)
            if name != "profile" or not value.get("partial"):
                with self.lock:
                    cache[key] = value
            future.set_result(value)
            return value
        except BaseException as exc:
            future.set_exception(exc)
            raise
        finally:
            with self.lock:
                del self.pending[request]

    def fresh_history(self, name, market_id):
        """Return stored history, unless the market is known to have closed."""
        with self.lock:
            if self.caches["market"].get(market_id, "unknown") is None:
                return None
            return self.caches[name].get(market_id)

    def remember(self, rows):
        with self.lock:
            for row in rows:
                self.caches["market"].setdefault(row["id"], row)

    def search(self, query):
        def fetch(client, _key):
            rows = api.search_markets(client, query)
            self.remember(rows)
            return rows

        return self.cached("search", query.lower(), fetch)

    def condition(self, condition):
        def fetch(client, key):
            row = api.fetch_market_by_condition(client, key)
            if row:
                self.remember([row])
            return row

        return self.cached("condition", condition.lower(), fetch)

    def market(self, market_id):
        # A saved market may have dropped out of both volume rankings.
        latest = self.latest
        if latest and latest["source"] == "live" and monotonic() < self.refresh_at:
            hit = self.latest_by_id.get(market_id)
            if hit is not None:
                return {**hit, "asOf": latest["timestamp"]}
        return self.cached("market", market_id, api.fetch_market)
