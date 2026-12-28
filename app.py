"""Serve the terminal and its read-only JSON endpoints from one origin."""

from contextlib import asynccontextmanager
from functools import partial
from pathlib import Path
from typing import Annotated

import httpx
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi import Path as Param
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles

import polymarket as api
from data import Feed


@asynccontextmanager
async def lifespan(app):
    with api.make_client() as client:
        app.state.feed = Feed(client)
        yield


app = FastAPI(title="bckfv Terminal", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1024)


@app.middleware("http")
async def response_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    path = request.url.path
    if "Cache-Control" not in response.headers and response.status_code == 200:
        if path.startswith("/assets/"):
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        elif path in ("/", "/index.html"):
            response.headers["Cache-Control"] = "no-cache"
        elif path.startswith("/api/markets"):
            if path in ("/api/markets/leaderboard", "/api/markets/winners") or (
                path.endswith("/history")
                and request.query_params.get("intraday") != "true"
                and request.query_params.get("sample") != "true"
            ):
                response.headers["Cache-Control"] = "public, max-age=60"
            else:
                response.headers["Cache-Control"] = "no-store"
    return response


MarketID = Annotated[str, Param(pattern=r"^[0-9]{1,20}$")]
WalletAddress = Annotated[str, Param(pattern=r"^0x[0-9a-fA-F]{40}$")]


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
    period: Annotated[str, Query(pattern=r"^(DAY|WEEK|MONTH|ALL)$")] = "WEEK",
    category: Annotated[
        str,
        Query(pattern=r"^(OVERALL|POLITICS|SPORTS|CRYPTO|CULTURE|ECONOMICS|TECH|FINANCE|WEATHER)$"),
    ] = "OVERALL",
    sort_by: Annotated[str, Query(pattern=r"^(PNL|VOLUME)$")] = "PNL",
):
    return read(
        "leaderboard",
        (period, category, sort_by),
        lambda client, _k: api.fetch_leaderboard(client, period, category, sort_by),
    )


@app.get("/api/markets/winners")
def winners(
    period: Annotated[str, Query(pattern=r"^(DAY|WEEK|MONTH|ALL)$")] = "WEEK",
    category: Annotated[
        str,
        Query(pattern=r"^(OVERALL|POLITICS|SPORTS|CRYPTO|CULTURE|ECONOMICS|TECH|FINANCE|WEATHER)$"),
    ] = "OVERALL",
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


@app.get("/api/markets/{market_id}")
def find(market_id: MarketID):
    try:
        row = app.state.feed.market(market_id)
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(502, "Could not load market") from exc
    if row is None:
        raise HTTPException(404, "Market closed or unavailable")
    return row


@app.get("/api/markets/{market_id}/history")
def history(market_id: MarketID, sample: bool = False, intraday: bool = False):
    if sample:
        return app.state.feed.sample["histories"].get(market_id, [])
    market = find(market_id)
    if intraday and market["token"]:
        return read("intraday", market["token"], partial(api.fetch_price_history, intraday=True))
    return read("history", market["token"], api.fetch_price_history) if market["token"] else []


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
