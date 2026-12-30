"""Public Polymarket feeds. All prices and price changes are fractions."""

import json
import math
import re
import ssl
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from threading import Event
from time import monotonic
from time import time as now
from typing import Any
from urllib.parse import urlparse

import httpx

GAMMA_API = "https://gamma-api.polymarket.com/markets"
GAMMA_ROOT = "https://gamma-api.polymarket.com"
DATA_API = "https://data-api.polymarket.com/v2"
HISTORY_API = f"{DATA_API}/prices-history"
POLYGON_RPCS = (
    "https://polygon-bor-rpc.publicnode.com",
    "https://polygon.drpc.org",
)
PUSD_TOKEN = "0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb"
USDCE_TOKEN = "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174"
USDC_TOKEN = "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359"
IMAGE_HOST = "polymarket-upload.s3.us-east-2.amazonaws.com"
WALLET_RE = re.compile(r"^0x[0-9a-fA-F]{40}$")
LEADERBOARD_PERIODS = {"DAY", "WEEK", "MONTH", "ALL"}
LEADERBOARD_CATEGORIES = {
    "OVERALL",
    "POLITICS",
    "SPORTS",
    "CRYPTO",
    "CULTURE",
    "ECONOMICS",
    "TECH",
    "FINANCE",
    "WEATHER",
}
LEADERBOARD_SORTS = {"PNL", "VOLUME"}
PAGE_SIZE = 100
CLOSED_LIMIT = 150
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
    return httpx.Client(
        timeout=12,
        verify=ssl.create_default_context(),
        headers={"Accept": "application/json"},
        limits=httpx.Limits(max_connections=40, max_keepalive_connections=20),
    )


def number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        n = float(value)
        return n if math.isfinite(n) else None
    except (TypeError, ValueError, OverflowError):
        return None


def rounded(value: Any, digits: int) -> float | None:
    """Round half away from zero, keeping a missing metric distinct from zero."""
    n = number(value)
    # Floats this large have no fraction left to round.
    if n is None or abs(n) >= 1e15:
        return n
    # The shortest decimal form is what the feed printed, and what the Worker rounds.
    exact = Decimal(repr(n)).quantize(Decimal(1).scaleb(-digits), ROUND_HALF_UP)
    return float(exact) + 0.0


def count(value: Any) -> int | None:
    n = number(value)
    return None if n is None else int(n)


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
    event = next((e for e in array(market.get("events")) if isinstance(e, dict)), {})
    tags = {
        str(t.get("label")).lower()
        for t in (array(market.get("tags")) or array(event.get("tags")))
        if isinstance(t, dict)
    }
    category = next((name for name, keys in CATEGORIES.items() if tags & keys), "Other")
    icon = safe_icon(market.get("icon") or market.get("image"))
    volume = number(market.get("volumeNum"))
    liquidity = number(market.get("liquidityNum"))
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
        "volume": volume if volume is not None else number(market.get("volume")) or 0,
        "volume24h": number(market.get("volume24hr")) or 0,
        "volume7d": number(market.get("volume1wk")) or 0,
        "liquidity": liquidity if liquidity is not None else number(market.get("liquidity")) or 0,
        "end": timestamp(market.get("endDate")),
        "change1h": number(market.get("oneHourPriceChange")),
        "change24h": number(market.get("oneDayPriceChange")),
        "change7d": number(market.get("oneWeekPriceChange")),
        "negRisk": bool(market.get("negRisk")),
        "token": token if token.isdecimal() else None,
    }


def load_markets(client: httpx.Client) -> list[dict]:
    return load_rankings(client)[0]


def load_rankings(client: httpx.Client) -> tuple[list[dict], bool]:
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
    rows = sorted(markets.values(), key=lambda m: m["volume24h"], reverse=True)
    return rows, last_error is not None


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


def fetch_market(
    client: httpx.Client, value: str, param: str = "id", field: str = "id"
) -> dict | None:
    response = client.get(GAMMA_API, params={param: value, "include_tag": "true"})
    response.raise_for_status()
    rows = response.json()
    if not isinstance(rows, list):
        raise ValueError("Unexpected market response")
    for item in rows:
        if isinstance(item, dict) and str(item.get(field)).lower() == value:
            row = summarize(item)
            return row and {**row, "asOf": int(now())}
    return None


def fetch_market_by_condition(client: httpx.Client, condition: str) -> dict | None:
    return fetch_market(client, condition, "condition_ids", "conditionId")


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
        "timestampMs": int(stamp),
    }


def _trade(row: dict) -> dict | None:
    price, size = number(row.get("price")), number(row.get("size"))
    time = number(row.get("timestamp"))
    side = str(row.get("side") or "").upper()
    if (
        price is None
        or not 0 <= price <= 1
        or not size
        or size <= 0
        or not time
        or not 0 < time < 1e11
        or side not in ("BUY", "SELL")
    ):
        return None
    return {
        "timestamp": int(time),
        "price": price,
        "size": size,
        "side": side,
        "outcome": str(row.get("outcome") or ""),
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
        if trade := _trade(row):
            trades.append(trade)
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
        trade = _trade(row)
        title = str(row.get("title") or "").strip()
        if not trade or not title:
            continue
        # Compare at USDC precision to retain exact-threshold fills with rounded prices.
        notional = rounded(trade["price"] * trade["size"], 6)
        if notional < min_amount:
            continue
        wallet = clean_wallet(row.get("proxy_wallet"))
        rows.append(
            {
                **trade,
                "notional": rounded(notional, 2),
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
    """Top holders split by outcome with cost basis, PnL and open interest."""

    def get_holders():
        res = client.get(
            f"{DATA_API}/holders",
            params={"conditionId": condition, "limit": 10, "include_pnl": "true"},
        )
        res.raise_for_status()
        return res.json()

    def get_oi() -> float | None:
        try:
            res = client.get(f"{DATA_API}/oi", params={"conditionId": condition})
            res.raise_for_status()
            oi_payload = res.json()
            if isinstance(oi_payload, dict) and isinstance(oi_payload.get("data"), list):
                for entry in oi_payload["data"]:
                    if isinstance(entry, dict) and (val := number(entry.get("value"))) is not None:
                        return val
        except (httpx.HTTPError, ValueError):
            pass
        return None

    with ThreadPoolExecutor(max_workers=2) as pool:
        f_holders = pool.submit(get_holders)
        f_oi = pool.submit(get_oi)
        payload = f_holders.result()
        if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
            raise ValueError("Unexpected holders response")
        open_interest = f_oi.result()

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
                "avgPrice": number(item.get("avg_price")),
                "entryCost": number(item.get("entry_cost_usdc")),
                "currentValue": number(item.get("current_value")),
                "unrealizedPnl": number(item.get("unrealized_pnl")),
                "totalPnl": number(item.get("total_pnl")),
            }
            index = number(item.get("outcome_index"))
            if index == 1:
                no.append(entry)
            elif index == 0:
                yes.append(entry)

    yes.sort(key=lambda item: item["amount"], reverse=True)
    no.sort(key=lambda item: item["amount"], reverse=True)
    return {"openInterest": open_interest, "yes": yes[:10], "no": no[:10]}


def fetch_leaderboard(
    client: httpx.Client,
    period: str = "WEEK",
    category: str = "OVERALL",
    sort_by: str = "PNL",
) -> list[dict]:
    if period not in LEADERBOARD_PERIODS:
        raise ValueError("Invalid leaderboard period")
    if category not in LEADERBOARD_CATEGORIES:
        raise ValueError("Invalid leaderboard category")
    if sort_by not in LEADERBOARD_SORTS:
        raise ValueError("Invalid leaderboard sort")
    params: dict[str, Any] = {
        "limit": 50,
        "time_period": period,
        "sort_by": sort_by,
    }
    if category != "OVERALL":
        params["category"] = category
    response = client.get(f"{DATA_API}/leaderboard", params=params)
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
                "roi": rounded(pnl / volume, 4) if volume > 0 else None,
                "verified": bool(item.get("verified")),
                "xUsername": str(item.get("x_username") or "").strip()[:32],
            }
        )
    return rows


def fetch_biggest_winners(
    client: httpx.Client,
    period: str = "WEEK",
    category: str = "OVERALL",
) -> list[dict]:
    if period not in LEADERBOARD_PERIODS:
        raise ValueError("Invalid period")
    if category not in LEADERBOARD_CATEGORIES:
        raise ValueError("Invalid category")
    params: dict[str, Any] = {"limit": 30, "time_period": period}
    if category != "OVERALL":
        params["category"] = category
    response = client.get(f"{DATA_API}/biggest-winners", params=params)
    response.raise_for_status()
    payload = response.json()
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        raise ValueError("Unexpected winners response")
    rows = []
    for idx, item in enumerate(payload["data"], start=1):
        if not isinstance(item, dict):
            continue
        wallet = clean_wallet(item.get("user_id"))
        pnl = number(item.get("pnl"))
        initial = number(item.get("initial_value")) or 0
        final = number(item.get("final_value")) or 0
        if not wallet or pnl is None:
            continue
        rank_num = number(item.get("win_rank"))
        rows.append(
            {
                "rank": int(rank_num) if rank_num else idx,
                "wallet": wallet,
                "name": trader_label(item.get("user_name"), None, wallet),
                "eventTitle": str(item.get("event_title") or "").strip(),
                "eventSlug": str(item.get("event_slug") or "").strip(),
                "pnl": pnl,
                "initialValue": initial,
                "finalValue": final,
                "multiple": rounded(final / initial, 2) if initial > 0 else None,
                "resolvedAt": int(number(item.get("resolved_at")) or 0),
            }
        )
    return rows


def search_profiles(client: httpx.Client, term: str) -> list[dict]:
    response = client.get(
        f"{GAMMA_ROOT}/public-search",
        params={"q": term, "search_profiles": "true", "limit_per_type": 15},
    )
    response.raise_for_status()
    payload = response.json()
    if not isinstance(payload, dict):
        raise ValueError("Unexpected profile search response")
    rows = []
    seen = set()
    for item in array(payload.get("profiles")):
        if not isinstance(item, dict):
            continue
        wallet = clean_wallet(item.get("proxyWallet"))
        if not wallet or wallet in seen:
            continue
        seen.add(wallet)
        rows.append(
            {
                "wallet": wallet,
                "name": trader_label(item.get("name"), item.get("pseudonym"), wallet),
                "pseudonym": str(item.get("pseudonym") or "").strip()[:48],
                "bio": str(item.get("bio") or "").strip()[:140],
                "verified": bool(item.get("verifiedBadge")),
            }
        )
    return rows


def _position_label(item: dict) -> str:
    for key in ("title", "slug", "event_slug"):
        text = str(item.get(key) or "").strip()
        if text:
            return text
    for kind, key in (("Market", "condition_id"), ("Token", "token_id")):
        text = str(item.get(key) or "").strip()
        if text:
            return f"{kind} {text if len(text) <= 12 else text[:6] + '…' + text[-4:]}"
    return ""


def _position_status(item: dict, requested: str) -> str:
    """Prefer what the row reports. The requested page is only a fallback."""
    status = str(item.get("status") or "").strip().upper()
    if status in ("CLOSED", "REDEEMABLE"):
        return status
    redeemable = item.get("redeemable")
    if redeemable is True:
        return "REDEEMABLE"
    if status == "OPEN":
        return status
    if redeemable is False and requested == "REDEEMABLE":
        return "CLOSED"
    return requested


def _normalize_positions(payload: Any, status: str = "OPEN") -> list[dict]:
    closed = status != "OPEN"
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        raise ValueError("Unexpected positions response")
    rows = []
    for item in payload["data"]:
        if not isinstance(item, dict):
            continue
        title = _position_label(item)
        if not title:
            continue
        size = number(item.get("total_size" if closed else "current_size"))
        value = number(item.get("current_value"))
        if not closed and (not size or size <= 0 or value is None):
            continue
        cost = number(item.get("total_cost_usdc"))
        if cost is None:
            cost = number(item.get("entry_cost_usdc")) or 0
        realized = number(item.get("realized_pnl"))
        total = number(item.get("total_pnl"))
        # The amount and its percentage must always describe the same metric.
        if not closed:
            basis, pnl = "unrealized", number(item.get("unrealized_pnl"))
            pnl_pct = number(item.get("percent_pnl"))
        elif total is not None:
            basis, pnl, pnl_pct = "total", total, None
        else:
            # The feed's percentage covers only the realized part of the cost.
            basis, pnl, pnl_pct = "realized", realized, None
        if pnl is None:
            pnl_pct = None
        elif pnl_pct is None and cost > 0 and basis != "realized":
            pnl_pct = rounded((pnl / cost) * 100, 1)
        rows.append(
            {
                "title": title,
                "status": _position_status(item, status),
                "outcome": str(item.get("outcome") or "").strip() or None,
                "eventSlug": str(item.get("event_slug") or ""),
                "conditionId": str(item.get("condition_id") or ""),
                "tokenId": str(item.get("token_id") or ""),
                "icon": safe_icon(item.get("icon")),
                "size": size,
                "avgPrice": number(item.get("avg_price")),
                "currentPrice": number(item.get("current_price")),
                "cost": cost,
                "value": value or 0,
                "pnl": pnl,
                "pnlPct": pnl_pct,
                "pnlBasis": basis,
                "realizedPnl": realized,
                "endDate": str(item.get("end_date") or ""),
                "firstEntryAt": int(number(item.get("first_entry_at")) or 0),
                "lastEventAt": int(number(item.get("last_event_at")) or 0),
            }
        )
    if closed:
        return rows
    return sorted(rows, key=lambda item: item["value"], reverse=True)


def has_more(batch: Any) -> bool:
    page = batch.get("pagination") if isinstance(batch, dict) else None
    return isinstance(page, dict) and bool(page.get("has_more"))


def _loaded_since(payload: dict) -> int | None:
    """Return the time a truncated page reaches back to, or None when a date is missing."""
    times = [
        int(number(item.get("last_event_at")) or 0) if isinstance(item, dict) else 0
        for item in payload["data"]
    ]
    return times[-1] if times and all(t > 0 for t in times) else None


def fetch_wallet_positions(client: httpx.Client, wallet: str) -> list[dict]:
    address = clean_wallet(wallet)
    if not address:
        raise ValueError("Invalid wallet address")
    response = client.get(
        f"{DATA_API}/positions", params={"user": address, "status": "OPEN", "limit": 50}
    )
    response.raise_for_status()
    return _normalize_positions(response.json())


def fetch_polygon_cash(client: httpx.Client, address: str, stopped: Event) -> dict | None:
    """Read live pUSD, USDC.e and native USDC cash balances via public Polygon RPC."""
    call_data = "0x70a08231" + address[2:].rjust(64, "0")
    batch = [
        {
            "jsonrpc": "2.0",
            "id": idx,
            "method": "eth_call",
            "params": [{"to": tok, "data": call_data}, "latest"],
        }
        for idx, tok in enumerate((PUSD_TOKEN, USDCE_TOKEN, USDC_TOKEN), start=1)
    ]
    for rpc in POLYGON_RPCS:
        if stopped.is_set():
            return None
        try:
            res = client.post(rpc, json=batch, timeout=6)
            res.raise_for_status()
            items = res.json()
            if not isinstance(items, list):
                continue
            by_id = {
                entry.get("id"): entry.get("result") for entry in items if isinstance(entry, dict)
            }
            vals = []
            for idx in (1, 2, 3):
                raw = by_id.get(idx)
                if not isinstance(raw, str) or not re.fullmatch(r"0x[0-9a-fA-F]+", raw):
                    raise ValueError("Missing balance in RPC batch")
                vals.append(int(raw, 16))
            return {
                "pusd": rounded(vals[0] / 1_000_000, 2),
                "usdce": rounded(vals[1] / 1_000_000, 2),
                "usdc": rounded(vals[2] / 1_000_000, 2),
                "totalCash": rounded(sum(vals) / 1_000_000, 2),
            }
        except (httpx.HTTPError, ValueError):
            continue
    return None


def _fetch_activity(
    client: httpx.Client, address: str, *, transfers: bool, stopped: Event | None = None
) -> tuple[list[dict], bool, bool, int]:
    kinds = (
        ("DEPOSIT", "WITHDRAWAL")
        if transfers
        else ("REWARD", "MAKER_REBATE", "TAKER_REBATE", "YIELD")
    )
    max_pages = 3 if transfers else 2
    params: dict[str, Any] = {"user": address, "type": ",".join(kinds), "limit": 1000}
    if transfers:
        params["exclude_deposits_withdrawals"] = "false"
    events: list[dict] = []
    cursors: set[str] = set()
    truncated = False
    interrupted = False
    skipped = 0
    deadline = monotonic() + (client.timeout.read or 12)
    for page in range(max_pages):
        try:
            remaining = deadline - monotonic()
            if remaining <= 0 or (stopped and stopped.is_set()):
                raise httpx.ReadTimeout("Activity pagination timed out")
            res = client.get(f"{DATA_API}/activity", params=params, timeout=remaining)
            res.raise_for_status()
            body = res.json()
            if not isinstance(body, dict) or not isinstance(body.get("data"), list):
                raise ValueError("Unexpected activity response")
        except (httpx.HTTPError, ValueError):
            if not events:
                raise
            truncated = interrupted = True
            break
        for row in body["data"]:
            if not isinstance(row, dict) or row.get("type") not in kinds:
                continue
            amount = number(row.get("usdc_size"))
            if amount is None:
                amount = number(row.get("size"))
            ts = number(row.get("timestamp"))
            if amount is None or amount < 0 or ts is None or not 0 < ts < 1e11:
                skipped += 1
                continue
            if amount == 0:
                continue
            events.append(
                {
                    "timestamp": int(ts),
                    "type": row["type"],
                    "amount": amount,
                    "txHash": str(row.get("transaction_hash") or ""),
                }
            )
        pag = body.get("pagination") if isinstance(body.get("pagination"), dict) else {}
        if not pag.get("has_more"):
            break
        cursor = str(pag.get("next_cursor") or "")
        if not cursor or cursor in cursors or page + 1 == max_pages:
            truncated = True
            break
        cursors.add(cursor)
        params["cursor"] = cursor
    # Stable sort: transfers in the same second keep the feed's newest-first order.
    events.sort(key=lambda item: item["timestamp"], reverse=True)
    return events, truncated, interrupted, skipped


def _micro_dollars(events: list[dict]) -> int:
    """USDC has six decimals, so whole micro-dollars add up without drift."""
    return sum(
        int(Decimal(repr(e["amount"])).scaleb(6).to_integral_value(ROUND_HALF_UP)) for e in events
    )


def _fee_metrics(row: dict) -> dict:
    """History and all-time totals share one precision so the audit compares like with like."""
    return {
        name: rounded(row.get(key), 4)
        for name, key in (
            ("feesGross", "fees"),
            ("feesRefunded", "fees_refunded"),
            ("makerRebate", "maker_rebate"),
            ("takerRebate", "taker_rebate"),
            ("rewardIncome", "reward_income"),
            ("yieldIncome", "yield_income"),
            ("referralIncome", "referral_income"),
            ("walletIncome", "wallet_income"),
        )
    }


def fetch_wallet_profile(client: httpx.Client, wallet: str) -> dict:
    """Comprehensive wallet dossier: stats, PnL attribution, equity curve, deposits, payouts, cash."""
    address = clean_wallet(wallet)
    if not address:
        raise ValueError("Invalid wallet address")

    stopped = Event()

    def get_json(url: str, params: dict[str, Any]):
        if stopped.is_set():
            raise httpx.RequestError("Wallet stats unavailable")
        res = client.get(url, params=params)
        res.raise_for_status()
        return res.json()

    def open_portfolio():
        open_raw = None
        open_unavailable = False
        try:
            open_raw = get_json(
                f"{DATA_API}/positions", {"user": address, "status": "OPEN", "limit": 100}
            )
            open_positions = _normalize_positions(open_raw)
        except (httpx.HTTPError, ValueError):
            open_positions = []
            open_unavailable = True
        open_truncated = has_more(open_raw) or (
            not open_unavailable and len(open_positions) != len(open_raw["data"])
        )
        open_value = None
        if open_truncated or open_unavailable:
            try:
                payload = get_json(f"{DATA_API}/value", {"user": address})
                value_data = payload.get("data") if isinstance(payload, dict) else None
                if isinstance(value_data, dict):
                    open_value = number(value_data.get("value"))
            except (httpx.HTTPError, ValueError):
                pass
        return open_positions, open_value, open_unavailable, open_truncated

    def user_stats():
        payload = get_json(f"{DATA_API}/user-stats", {"user": address})
        stats = payload.get("data") if isinstance(payload, dict) else None
        totals = stats.get("all_time_pnl") if isinstance(stats, dict) else None
        # Single metrics may be null. A response without any of them is unusable.
        if not isinstance(totals, dict) or all(number(v) is None for v in totals.values()):
            raise ValueError("Missing all-time wallet stats")
        return stats

    pool = ThreadPoolExecutor(max_workers=9)
    try:
        f_stats = pool.submit(user_stats)
        f_pub = pool.submit(get_json, f"{GAMMA_ROOT}/public-profile", {"address": address})
        f_pnl = pool.submit(
            get_json, f"{DATA_API}/user-pnl", {"user": address, "interval": "all", "fidelity": "1d"}
        )
        f_open = pool.submit(open_portfolio)
        f_closed = pool.submit(
            get_json,
            f"{DATA_API}/positions",
            {
                "user": address,
                "status": "CLOSED",
                "sort_by": "TIMESTAMP",
                "sort_direction": "DESC",
                "limit": 100,
            },
        )
        f_redeem = pool.submit(
            get_json,
            f"{DATA_API}/positions",
            {
                "user": address,
                "status": "REDEEMABLE",
                "sort_by": "TIMESTAMP",
                "sort_direction": "DESC",
                "limit": 100,
            },
        )
        f_cf = pool.submit(_fetch_activity, client, address, transfers=True, stopped=stopped)
        f_pay = pool.submit(_fetch_activity, client, address, transfers=False, stopped=stopped)
        f_cash = pool.submit(fetch_polygon_cash, client, address, stopped)

        def safe(fut):
            try:
                return fut.result()
            except (httpx.HTTPError, ValueError):
                return None

        st = f_stats.result()
        pub = safe(f_pub)
        pnl_raw = safe(f_pnl)
        open_positions, open_value, open_unavailable, open_truncated = f_open.result()
        closed_raw = safe(f_closed)
        redeem_raw = safe(f_redeem)
        cf = safe(f_cf)
        pay = safe(f_pay)
        balances = safe(f_cash)
    finally:
        # Requests already on the wire cannot be aborted, but nothing new starts after a failure.
        stopped.set()
        pool.shutdown(wait=False, cancel_futures=True)

    all_pnl = st["all_time_pnl"]
    cashflows, cf_truncated, cf_interrupted, cf_skipped = cf or ([], False, True, 0)
    payouts, payouts_truncated, payouts_interrupted, payouts_skipped = pay or ([], False, True, 0)
    cf_truncated = cf_truncated or cf_skipped > 0
    pub_dict = pub if isinstance(pub, dict) else {}

    points = []
    history = pnl_raw.get("data") if isinstance(pnl_raw, dict) else None
    raw_points = history.get("points") if isinstance(history, dict) else None
    if isinstance(raw_points, list):
        for pt in raw_points:
            if not isinstance(pt, dict):
                continue
            ts = number(pt.get("timestamp"))
            if ts and 0 < ts < 1e11:
                points.append(
                    {
                        "timestamp": int(ts),
                        "economicPnl": rounded(pt.get("economic_pnl"), 2),
                        "realizedPnl": rounded(pt.get("realized_pnl"), 2),
                        "unrealizedPnl": rounded(pt.get("unrealized_pnl"), 2),
                        "feesPaid": rounded(pt.get("fees_paid"), 4),
                        **_fee_metrics(pt),
                        "volumeUsdc": rounded(pt.get("volume_usdc"), 2),
                        "tradeCount": count(pt.get("trade_count")),
                    }
                )
    history_unavailable = not isinstance(raw_points, list) or len(raw_points) != len(points)
    if history_unavailable:
        points = []
    points.sort(key=lambda p: p["timestamp"])

    deps = [e for e in cashflows if e["type"] == "DEPOSIT"]
    wds = [e for e in cashflows if e["type"] == "WITHDRAWAL"]
    total_dep = _micro_dollars(deps)
    total_wd = _micro_dollars(wds)
    net_dep = rounded((total_dep - total_wd) / 1_000_000, 2)

    closed_unavailable = False
    closed_skipped = 0
    merged_closed: dict[str, dict] = {}
    # Wins and losses arrive on separate pages, so compare them over one shared period.
    # A page can end midway through a second, so statistics start after this edge.
    edges = []
    for status, raw_batch in (("CLOSED", closed_raw), ("REDEEMABLE", redeem_raw)):
        try:
            batch = _normalize_positions(raw_batch, status)
            closed_skipped += len(raw_batch["data"]) - len(batch)
            for item in batch:
                # A row the feed still calls open has no final result yet.
                if item["status"] == "OPEN":
                    continue
                market = item["conditionId"] or item["title"]
                key = item["tokenId"] or f"{market}:{item['outcome']}"
                merged_closed.setdefault(key, item)
            if has_more(raw_batch):
                edges.append(_loaded_since(raw_batch))
        except ValueError:
            closed_unavailable = True
    # A result without a date cannot be placed inside or outside a shorter period.
    closed_cut = bool(edges) or len(merged_closed) > CLOSED_LIMIT
    undated = any(item["lastEventAt"] <= 0 for item in merged_closed.values())
    closed_edge_unknown = None in edges or (closed_cut and undated)
    closed_since = None if closed_edge_unknown else max(edges, default=None)
    closed_positions = sorted(
        (item for item in merged_closed.values() if item["lastEventAt"] >= (closed_since or 0)),
        key=lambda item: (-item["lastEventAt"], item["conditionId"], item["outcome"] or ""),
    )
    if len(closed_positions) > CLOSED_LIMIT:
        if not closed_edge_unknown:
            closed_since = max(closed_since or 0, closed_positions[CLOSED_LIMIT]["lastEventAt"])
        closed_positions = closed_positions[:CLOSED_LIMIT]

    join_ts = int(number(st.get("join_date")) or timestamp(pub_dict.get("createdAt")) or 0)
    raw_tier = number(pub_dict.get("takerTier"))
    return {
        "wallet": address,
        "name": trader_label(pub_dict.get("name"), pub_dict.get("pseudonym"), address),
        "pseudonym": str(pub_dict.get("pseudonym") or "").strip()[:48],
        "bio": str(pub_dict.get("bio") or "").strip()[:220],
        "verified": bool(pub_dict.get("verifiedBadge")),
        "xUsername": str(pub_dict.get("xUsername") or "").strip()[:32],
        "takerTier": int(raw_tier) if raw_tier is not None else None,
        "takerTierName": str(pub_dict.get("takerTierName") or "").strip()[:24],
        "weightedVolume": rounded(pub_dict.get("weightedVolume"), 2),
        "joinDate": join_ts or None,
        "views": count(st.get("views")),
        "marketsTraded": count(st.get("trades")),
        "biggestWin": rounded(st.get("biggest_win"), 2),
        "attribution": {
            "economicPnl": rounded(all_pnl.get("economic_pnl"), 2),
            "realizedPnl": rounded(all_pnl.get("realized_pnl"), 2),
            "realizedLpPnl": rounded(all_pnl.get("realized_lp_pnl"), 2),
            "realizedComboPnl": rounded(all_pnl.get("realized_combo_pnl"), 2),
            "unrealizedPnl": rounded(all_pnl.get("unrealized_pnl"), 2),
            "positionPnl": rounded(all_pnl.get("position_pnl"), 2),
            "settledPnl": rounded(all_pnl.get("settled_pnl"), 2),
            "tradePnl": rounded(all_pnl.get("trade_pnl"), 2),
            "feesPaid": rounded(all_pnl.get("fees_paid"), 4),
            **_fee_metrics(all_pnl),
            "sponsoredIncome": rounded(all_pnl.get("sponsored_income"), 4),
            "volumeUsdc": rounded(all_pnl.get("volume_usdc"), 2),
            "shareVolume": rounded(all_pnl.get("volume"), 2),
            "tradeCount": count(all_pnl.get("trade_count")),
        },
        "balances": balances,
        "cashflowSummary": {
            "totalDeposited": rounded(total_dep / 1_000_000, 2),
            "totalWithdrawn": rounded(total_wd / 1_000_000, 2),
            "netDeposited": net_dep,
            "depositCount": len(deps),
            "withdrawalCount": len(wds),
            "firstDepositAt": deps[-1]["timestamp"] if deps else None,
            "lastDepositAt": deps[0]["timestamp"] if deps else None,
            "largestDeposit": max((e["amount"] for e in deps), default=0.0),
            "largestWithdrawal": max((e["amount"] for e in wds), default=0.0),
            "avgDeposit": rounded(total_dep / (1_000_000 * len(deps)), 2) if deps else 0.0,
            "houseMoney": len(deps) > 0 and net_dep < 0 and not cf_truncated,
            "unavailable": cf is None,
            "truncated": cf_truncated,
            "skipped": cf_skipped,
        },
        "cashflows": cashflows,
        "payouts": payouts,
        "payoutsTruncated": payouts_truncated or payouts_skipped > 0,
        "partial": (
            payouts_interrupted
            or cf_interrupted
            or history_unavailable
            or open_unavailable
            or closed_unavailable
            or balances is None
            or (open_truncated and open_value is None)
        ),
        "payoutsUnavailable": pay is None,
        "historyUnavailable": history_unavailable,
        "openValue": open_value,
        "openTruncated": open_truncated,
        "openUnavailable": open_unavailable,
        "closedTruncated": closed_cut or closed_skipped > 0,
        "closedSkipped": closed_skipped,
        "closedSince": closed_since,
        "closedEdgeUnknown": closed_edge_unknown,
        "closedUnavailable": closed_unavailable,
        "equityCurve": points,
        "openPositions": open_positions,
        "closedPositions": closed_positions,
    }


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
            market = summarize({**raw, "events": [event]})
            if market:
                matches[market["id"]] = {**market, "asOf": int(now())}
    return sorted(matches.values(), key=lambda row: row["volume24h"], reverse=True)[:100]
