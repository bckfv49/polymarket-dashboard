"""Serve the terminal and its read-only JSON endpoints from one origin."""

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated

import httpx
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi import Path as Param
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BeforeValidator, TypeAdapter
from starlette.datastructures import MutableHeaders

import polymarket as api
from data import Feed


@asynccontextmanager
async def lifespan(app):
    with api.make_client() as client:
        app.state.feed = Feed(client)
        yield


class ResponseHeaders:
    """Plain ASGI, because BaseHTTPMiddleware raises when a client leaves early."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers.setdefault("X-Content-Type-Options", "nosniff")
                headers.setdefault("Referrer-Policy", "no-referrer")
                cache = cache_control(Request(scope)) if message["status"] == 200 else None
                if cache:
                    headers.setdefault("Cache-Control", cache)
            await send(message)

        await self.app(scope, receive, send_with_headers)


query_flag = TypeAdapter(bool)


def flag(request: Request, name: str) -> bool:
    """Read a flag exactly as the route parameters do."""
    try:
        return query_flag.validate_python(request.query_params.get(name, "false"))
    except ValueError:
        return False


def cache_control(request: Request) -> str | None:
    path = request.url.path
    if path.startswith("/assets/"):
        return "public, max-age=31536000, immutable"
    if path in ("/", "/index.html"):
        return "no-cache"
    if not path.startswith("/api/markets"):
        return None
    if path in ("/api/markets/leaderboard", "/api/markets/winners") or (
        path.endswith("/history") and not flag(request, "intraday") and not flag(request, "sample")
    ):
        return "public, max-age=60"
    return "no-store"


app = FastAPI(title="bckfv Terminal", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(ResponseHeaders)


MarketID = Annotated[str, Param(pattern=r"^[0-9]{1,20}$")]
WalletAddress = Annotated[str, Param(pattern=r"^0x[0-9a-fA-F]{40}$")]
ConditionID = Annotated[str, Param(pattern=r"^0x[0-9a-fA-F]{64}$")]
Upper = BeforeValidator(str.upper)
Period = Annotated[str, Upper, Query(pattern=r"^(DAY|WEEK|MONTH|ALL)$")]
Category = Annotated[
    str,
    Upper,
    Query(pattern=r"^(OVERALL|POLITICS|SPORTS|CRYPTO|CULTURE|ECONOMICS|TECH|FINANCE|WEATHER)$"),
]
SortBy = Annotated[str, Upper, Query(pattern=r"^(PNL|VOLUME)$")]


@app.get("/api/markets")
def markets(sample: bool = False):
    feed = app.state.feed
    return feed.example() if sample else feed.overview()


def read(name, key, fetch):
    if not key:
        raise HTTPException(404, "Feed unavailable for this market")
    try:
        return app.state.feed.cached(name, key, fetch)
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(502, f"Could not load {name}") from exc


@app.get("/api/markets/search")
def search(q: Annotated[str, Query(min_length=2, max_length=80)]):
    if len(q.strip()) < 2:
        raise HTTPException(422, "Enter at least two characters")
    try:
        return app.state.feed.search(q.strip())
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(502, "Search unavailable") from exc


@app.get("/api/markets/profiles/search")
def profiles_search(q: Annotated[str, Query(min_length=2, max_length=60)]):
    term = q.strip()
    if len(term) < 2:
        raise HTTPException(422, "Enter at least two characters")
    return read("profiles", term.lower(), lambda client, _k: api.search_profiles(client, term))


@app.get("/api/markets/flow")
def flow(min: Annotated[int, Query(ge=100, le=1_000_000)] = 1000):
    return read("flow", min, api.fetch_flow)


@app.get("/api/markets/leaderboard")
def leaderboard(
    period: Period = "WEEK",
    category: Category = "OVERALL",
    sort_by: SortBy = "PNL",
):
    return read(
        "leaderboard",
        (period, category, sort_by),
        lambda client, _k: api.fetch_leaderboard(client, period, category, sort_by),
    )


@app.get("/api/markets/winners")
def winners(
    period: Period = "WEEK",
    category: Category = "OVERALL",
):
    return read(
        "winners",
        (period, category),
        lambda client, _k: api.fetch_biggest_winners(client, period, category),
    )


@app.get("/api/markets/wallet/{address}/profile")
def wallet_profile(address: WalletAddress):
    return read("profile", address.lower(), api.fetch_wallet_profile)


@app.get("/api/markets/wallet/{address}")
def wallet_positions(address: WalletAddress):
    return read("wallet", address.lower(), api.fetch_wallet_positions)


def found(load, key):
    try:
        row = load(key)
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(502, "Could not load market") from exc
    if row is None:
        raise HTTPException(404, "Market closed or unavailable")
    return row


@app.get("/api/markets/condition/{condition}")
def find_condition(condition: ConditionID):
    return found(app.state.feed.condition, condition)


@app.get("/api/markets/{market_id}")
def find(market_id: MarketID):
    return found(app.state.feed.market, market_id)


@app.get("/api/markets/{market_id}/history")
def history(market_id: MarketID, sample: bool = False, intraday: bool = False):
    if sample:
        return app.state.feed.sample["histories"].get(market_id, [])
    name = "intraday" if intraday else "history"
    # History stays fresh longer than its market metadata.
    points = app.state.feed.fresh_history(name, market_id)
    if points is not None:
        return points
    token = find(market_id)["token"]
    if not token:
        return []
    return read(
        name,
        market_id,
        lambda client, _id: api.fetch_price_history(client, token, intraday=intraday),
    )


@app.get("/api/markets/{market_id}/book")
def book(market_id: MarketID):
    return read("book", find(market_id)["token"], api.fetch_book)


@app.get("/api/markets/{market_id}/trades")
def trades(market_id: MarketID):
    return read("trades", find(market_id)["condition"], api.fetch_trades)


@app.get("/api/markets/{market_id}/holders")
def holders(market_id: MarketID):
    return read("holders", find(market_id)["condition"], api.fetch_holders)


dist = Path(__file__).with_name("dist")
if dist.is_dir():
    app.mount("/", StaticFiles(directory=dist, html=True), name="client")
