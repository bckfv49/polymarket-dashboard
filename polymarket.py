"""Public Polymarket feeds. All prices and price changes are fractions."""

import json
import math
import re
import ssl
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Any
from urllib.parse import urlparse

import httpx

GAMMA_API = "https://gamma-api.polymarket.com/markets"
DATA_API = "https://data-api.polymarket.com/v2"
HISTORY_API = f"{DATA_API}/prices-history"
IMAGE_HOST = "polymarket-upload.s3.us-east-2.amazonaws.com"
WALLET_RE = re.compile(r"^0x[0-9a-fA-F]{40}$")
LEADERBOARD_PERIODS = {"DAY", "WEEK", "MONTH", "ALL"}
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


def safe_icon(value: Any) -> str:
    icon = str(value or "")
    if icon.startswith(f"https://{IMAGE_HOST}/") and urlparse(icon).netloc == IMAGE_HOST:
        return icon
    return ""


def clean_wallet(value: Any) -> str:
    text = str(value or "").strip()
    return text.lower() if WALLET_RE.match(text) else ""


def trader_label(name: Any, pseudonym: Any, wallet: str) -> str:
    for candidate in (name, pseudonym):
        text = str(candidate or "").strip()
        if text and not text.lower().startswith("0x"):
            return text[:40]
    if wallet:
        return f"{wallet[:6]}…{wallet[-4:]}"
    return "Anonymous"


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
    icon = safe_icon(market.get("icon") or market.get("image"))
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
        "volume7d": number(market.get("volume1wk")) or 0,
        "liquidity": number(market.get("liquidityNum", market.get("liquidity"))) or 0,
        "end": timestamp(market.get("endDate")),
        "change1h": number(market.get("oneHourPriceChange")),
        "change24h": number(market.get("oneDayPriceChange")),
        "change7d": number(market.get("oneWeekPriceChange")),
        "negRisk": bool(market.get("negRisk")),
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
    last_error: Exception | None = None
    with ThreadPoolExecutor(max_workers=len(RANKINGS)) as pool:
        futures = [pool.submit(page, ranking) for ranking in RANKINGS]
        for fut in futures:
            try:
                batch = fut.result()
            except (httpx.HTTPError, ValueError) as exc:
                last_error = exc
                continue
            for raw in batch:
                if isinstance(raw, dict) and (market := summarize(raw)):
                    markets[market["id"]] = market
    if not markets:
        if last_error:
            raise last_error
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
        return sorted(rows, reverse=side == "bids")[:20]

    return {
        "bids": levels("bids"),
        "asks": levels("asks"),
        "timestamp": int(stamp / 1000),
    }


def fetch_trades(client: httpx.Client, condition: str) -> list:
    response = client.get(f"{DATA_API}/trades", params={"conditionId": condition, "limit": 40})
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


def fetch_flow(client: httpx.Client, min_amount: int = 1000) -> list[dict]:
    """Recent high-notional executions across active Polymarket contracts."""
    response = client.get(
        f"{DATA_API}/trades",
        params={"limit": 60, "filterType": "CASH", "filterAmount": min_amount},
    )
    response.raise_for_status()
    payload = response.json()
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        raise ValueError("Unexpected flow response")
    rows = []
    for row in payload["data"]:
        if not isinstance(row, dict):
            continue
        price, size = number(row.get("price")), number(row.get("size"))
        time = number(row.get("timestamp"))
        title = str(row.get("title") or "").strip()
        if price is None or not 0 <= price <= 1 or not size or size <= 0 or not time or not title:
            continue
        wallet = clean_wallet(row.get("proxy_wallet"))
        rows.append(
            {
                "timestamp": int(time),
                "price": price,
                "size": size,
                "notional": round(price * size, 2),
                "side": str(row.get("side") or "BUY"),
                "outcome": str(row.get("outcome") or ""),
                "title": title,
                "slug": str(row.get("slug") or ""),
                "eventSlug": str(row.get("event_slug") or ""),
                "conditionId": str(row.get("condition_id") or ""),
                "icon": safe_icon(row.get("icon")),
                "wallet": wallet,
                "trader": trader_label(row.get("name"), row.get("pseudonym"), wallet),
            }
        )
    return sorted(rows, key=lambda item: item["timestamp"], reverse=True)


def fetch_holders(client: httpx.Client, condition: str) -> dict:
    """Top holders split by outcome alongside open interest for a condition."""
    holders_res = client.get(f"{DATA_API}/holders", params={"conditionId": condition, "limit": 10})
    holders_res.raise_for_status()
    payload = holders_res.json()
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        raise ValueError("Unexpected holders response")

    yes: list[dict] = []
    no: list[dict] = []
    for group in payload["data"]:
        if not isinstance(group, dict):
            continue
        for item in array(group.get("holders")):
            if not isinstance(item, dict):
                continue
            amount = number(item.get("amount"))
            wallet = clean_wallet(item.get("proxy_wallet"))
            if not amount or amount <= 0 or not wallet:
                continue
            entry = {
                "wallet": wallet,
                "name": trader_label(item.get("name"), item.get("pseudonym"), wallet),
                "amount": amount,
                "verified": bool(item.get("verified")),
            }
            if item.get("outcome_index") == 1:
                no.append(entry)
            else:
                yes.append(entry)

    open_interest: float | None = None
    try:
        oi_res = client.get(f"{DATA_API}/oi", params={"conditionId": condition})
        oi_res.raise_for_status()
        oi_payload = oi_res.json()
        if isinstance(oi_payload, dict) and isinstance(oi_payload.get("data"), list):
            for entry in oi_payload["data"]:
                if isinstance(entry, dict) and (val := number(entry.get("value"))) is not None:
                    open_interest = val
                    break
    except (httpx.HTTPError, ValueError):
        open_interest = None

    yes.sort(key=lambda item: item["amount"], reverse=True)
    no.sort(key=lambda item: item["amount"], reverse=True)
    return {"openInterest": open_interest, "yes": yes[:10], "no": no[:10]}


def fetch_leaderboard(client: httpx.Client, period: str = "WEEK") -> list[dict]:
    if period not in LEADERBOARD_PERIODS:
        raise ValueError("Invalid leaderboard period")
    response = client.get(
        f"{DATA_API}/leaderboard",
        params={"limit": 50, "timePeriod": period},
    )
    response.raise_for_status()
    payload = response.json()
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        raise ValueError("Unexpected leaderboard response")
    rows = []
    for idx, item in enumerate(payload["data"], start=1):
        if not isinstance(item, dict):
            continue
        wallet = clean_wallet(item.get("user_id"))
        pnl = number(item.get("pnl"))
        volume = number(item.get("volume"))
        if not wallet or pnl is None or volume is None:
            continue
        rank_num = number(item.get("rank"))
        rows.append(
            {
                "rank": int(rank_num) if rank_num else idx,
                "wallet": wallet,
                "name": trader_label(item.get("user_name"), None, wallet),
                "pnl": pnl,
                "volume": volume,
                "roi": round(pnl / volume, 4) if volume > 0 else None,
                "verified": bool(item.get("verified")),
                "xUsername": str(item.get("x_username") or "").strip()[:32],
            }
        )
    return rows


def fetch_wallet_positions(client: httpx.Client, wallet: str) -> list[dict]:
    address = clean_wallet(wallet)
    if not address:
        raise ValueError("Invalid wallet address")
    response = client.get(f"{DATA_API}/positions", params={"user": address, "limit": 50})
    response.raise_for_status()
    payload = response.json()
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        raise ValueError("Unexpected positions response")
    rows = []
    for item in payload["data"]:
        if not isinstance(item, dict):
            continue
        size = number(item.get("current_size"))
        avg_price = number(item.get("avg_price"))
        cur_price = number(item.get("current_price"))
        value = number(item.get("current_value"))
        cost = number(item.get("total_cost_usdc")) or number(item.get("entry_cost_usdc"))
        pnl = number(item.get("unrealized_pnl"))
        pnl_pct = number(item.get("percent_pnl"))
        title = str(item.get("title") or "").strip()
        if not size or size <= 0 or not title or value is None:
            continue
        rows.append(
            {
                "title": title,
                "outcome": str(item.get("outcome") or ""),
                "eventSlug": str(item.get("event_slug") or ""),
                "conditionId": str(item.get("condition_id") or ""),
                "icon": safe_icon(item.get("icon")),
                "size": size,
                "avgPrice": avg_price if avg_price is not None else 0,
                "currentPrice": cur_price if cur_price is not None else 0,
                "cost": cost if cost is not None else 0,
                "value": value,
                "pnl": pnl if pnl is not None else 0,
                "pnlPct": pnl_pct if pnl_pct is not None else 0,
                "realizedPnl": number(item.get("realized_pnl")) or 0,
                "endDate": str(item.get("end_date") or ""),
            }
        )
    return sorted(rows, key=lambda item: item["value"], reverse=True)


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
