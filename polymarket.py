"""Public Polymarket feeds. All prices and price changes are fractions."""

import json
import math
import ssl
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Any
from urllib.parse import urlparse

import httpx

GAMMA_API = "https://gamma-api.polymarket.com/markets"
HISTORY_API = "https://data-api.polymarket.com/v2/prices-history"
IMAGE_HOST = "polymarket-upload.s3.us-east-2.amazonaws.com"
PAGE_SIZE = 100
# The most heavily traded markets of all time often have almost no activity today.
# Merge both rankings to keep the overview useful on busy sports days, too.
RANKINGS = (("volumeNum", 0), ("volume24hr", 0), ("volume24hr", PAGE_SIZE))
CATEGORIES = {
    "Sports": {"sports", "esports"},
    "Crypto": {"crypto", "bitcoin", "ethereum"},
    "Tech": {"tech", "ai", "big tech", "science"},
    "Economy": {"economy", "finance", "fed", "business", "stocks"},
    "Politics": {"politics", "elections", "geopolitics", "global elections"},
    "Culture": {"culture", "pop culture", "movies", "music"},
}


def make_client() -> httpx.Client:
    return httpx.Client(timeout=12, verify=ssl.create_default_context())


def number(value: Any) -> float | None:
    try:
        n = float(value)
        return n if math.isfinite(n) else None
    except (TypeError, ValueError, OverflowError):
        return None


def array(value: Any) -> list:
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except json.JSONDecodeError:
            return []
    return value if isinstance(value, list) else []


def timestamp(value: Any) -> int | None:
    try:
        return int(datetime.fromisoformat(str(value)).timestamp())
    except (ValueError, OverflowError, OSError):
        return None


def summarize(market: dict) -> dict | None:
    """Keep the first outcome, price and token aligned, even for team markets."""
    prices = array(market.get("outcomePrices"))
    outcomes = array(market.get("outcomes"))
    tokens = array(market.get("clobTokenIds"))
    price = number(prices[0]) if prices else None
    question = market.get("question")
    market_id = str(market.get("id", ""))
    if (
        not market_id.isdecimal()
        or not isinstance(question, str)
        or not question.strip()
        or len(outcomes) != 2
        or not all(isinstance(s, str) and s.strip() for s in outcomes)
        or price is None
        or not 0 <= price <= 1
        or market.get("closed")
        or market.get("active") is False
    ):
        return None

    token = str(tokens[0]) if tokens else ""
    tags = {str(t.get("label")).lower() for t in array(market.get("tags")) if isinstance(t, dict)}
    category = next((name for name, keys in CATEGORIES.items() if tags & keys), "Other")
    event = next((e for e in array(market.get("events")) if isinstance(e, dict)), {})
    icon = str(market.get("icon") or market.get("image") or "")
    if not icon.startswith(f"https://{IMAGE_HOST}/") or urlparse(icon).netloc != IMAGE_HOST:
        icon = ""
    return {
        "id": market_id,
        "question": question.strip(),
        "category": category,
        "image": icon,
        "condition": str(market.get("conditionId") or ""),
        "rules": str(market.get("description") or ""),
        "event": str(event.get("slug") or ""),
        "outcomes": outcomes,
        "probability": price,
        "bid": number(market.get("bestBid")),
        "ask": number(market.get("bestAsk")),
        "volume": number(market.get("volumeNum", market.get("volume"))) or 0,
        "volume24h": number(market.get("volume24hr")) or 0,
        "liquidity": number(market.get("liquidityNum", market.get("liquidity"))) or 0,
        "end": timestamp(market.get("endDate")),
        "change24h": number(market.get("oneDayPriceChange")),
        "change7d": number(market.get("oneWeekPriceChange")),
        "token": token if token.isdecimal() else None,
    }


def load_markets(client: httpx.Client) -> list[dict]:
    def page(ranking: tuple[str, int]) -> list:
        order, offset = ranking
        response = client.get(
            GAMMA_API,
            params={
                "active": "true",
                "closed": "false",
                "limit": PAGE_SIZE,
                "order": order,
                "ascending": "false",
                "include_tag": "true",
                "offset": offset,
            },
        )
        response.raise_for_status()
        result = response.json()
        if not isinstance(result, list):
            raise ValueError("Unexpected Gamma response")
        return result

    markets = {}
    with ThreadPoolExecutor(max_workers=len(RANKINGS)) as pool:
        for batch in pool.map(page, RANKINGS):
            for raw in batch:
                if isinstance(raw, dict) and (market := summarize(raw)):
                    markets[market["id"]] = market
    if not markets:
        raise ValueError("No priced binary markets returned")
    return sorted(markets.values(), key=lambda m: m["volume24h"], reverse=True)


def fetch_price_history(
    client: httpx.Client, token_id: str, intraday: bool = False
) -> list[tuple[int, float]]:
    """One month fits on a single page at hourly resolution."""
    response = client.get(
        HISTORY_API,
        params={
            "tokenId": token_id,
            "interval": "1d" if intraday else "1m",
            "bucketSeconds": 300 if intraday else 3600,
            "limit": 1000,
        },
    )
    response.raise_for_status()
    payload = response.json()
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        raise ValueError("Unexpected history response")
    points = {}
    for item in payload["data"]:
        if not isinstance(item, dict):
            continue
        time = number(item.get("timestamp"))
        price = number(item.get("price"))
        if time and 0 < time < 10**11 and price is not None and 0 <= price <= 1:
            points[int(time)] = price
    return sorted(points.items())


def fetch_market(client: httpx.Client, market_id: str) -> dict | None:
    response = client.get(GAMMA_API, params={"id": market_id, "include_tag": "true"})
    response.raise_for_status()
    for item in array(response.json()):
        if isinstance(item, dict) and str(item.get("id")) == market_id:
            return summarize(item)
    return None


def fetch_book(client: httpx.Client, token_id: str) -> dict:
    response = client.get("https://clob.polymarket.com/book", params={"token_id": token_id})
    response.raise_for_status()
    data = response.json()
    if not isinstance(data, dict):
        raise ValueError("Unexpected book response")
    stamp = number(data.get("timestamp"))
    if (
        stamp is None
        or not 0 < stamp < 1e14
        or not all(isinstance(data.get(side), list) for side in ("bids", "asks"))
    ):
        raise ValueError("Invalid book levels or timestamp")

    def levels(side):
        rows = []
        for raw in array(data.get(side)):
            if not isinstance(raw, dict):
                continue
            price, size = number(raw.get("price")), number(raw.get("size"))
            if price and 0 < price <= 1 and size and size > 0:
                rows.append((price, size))
        return sorted(rows, reverse=side == "bids")[:10]

    return {
        "bids": levels("bids"),
        "asks": levels("asks"),
        "timestamp": int(stamp / 1000),
    }


def fetch_trades(client: httpx.Client, condition: str) -> list:
    response = client.get(
        "https://data-api.polymarket.com/v2/trades", params={"conditionId": condition, "limit": 30}
    )
    response.raise_for_status()
    payload = response.json()
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        raise ValueError("Unexpected trades response")
    trades = []
    for row in payload["data"]:
        if not isinstance(row, dict) or row.get("condition_id") != condition:
            continue
        price, size = number(row.get("price")), number(row.get("size"))
        time = number(row.get("timestamp"))
        if price is not None and 0 <= price <= 1 and size and size > 0 and time:
            trades.append(
                {
                    "timestamp": int(time),
                    "price": price,
                    "size": size,
                    "side": str(row.get("side")),
                    "outcome": str(row.get("outcome")),
                }
            )
    return sorted(trades, key=lambda row: row["timestamp"], reverse=True)


def search_markets(client: httpx.Client, term: str) -> list[dict]:
    """Expand a few relevant events into individually tradable binary contracts."""
    response = client.get(
        "https://gamma-api.polymarket.com/public-search",
        params={"q": term, "events_status": "active", "limit_per_type": 10},
    )
    response.raise_for_status()
    payload = response.json()
    if not isinstance(payload, dict):
        raise ValueError("Unexpected search response")
    matches = {}
    for event in array(payload.get("events")):
        if not isinstance(event, dict) or event.get("closed"):
            continue
        for raw in array(event.get("markets")):
            if not isinstance(raw, dict):
                continue
            market = summarize({**raw, "events": [event], "tags": event.get("tags")})
            if market:
                matches[market["id"]] = market
    return sorted(matches.values(), key=lambda row: row["volume24h"], reverse=True)[:100]
