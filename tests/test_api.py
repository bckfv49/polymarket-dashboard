import asyncio
import math
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, Event

import httpx
import pytest
from fastapi.responses import FileResponse
from fastapi.testclient import TestClient
from starlette.routing import Route

import polymarket
from app import app
from data import Feed

ROW = {
    "id": "42",
    "question": "Arsenal vs Chelsea",
    "conditionId": "c1",
    "outcomes": '["Arsenal","Chelsea"]',
    "outcomePrices": '["0.72","0.28"]',
    "clobTokenIds": '["11","22"]',
    "volumeNum": "1000",
    "volume24hr": "99.5",
    "tags": [{"label": "Sports"}],
}

STATS = {"data": {"all_time_pnl": {"economic_pnl": 1, "fees_paid": 0}}}


def test_named_outcome_and_string_fields():
    m = polymarket.summarize(ROW)
    assert (m["outcomes"][0], m["token"], m["probability"]) == ("Arsenal", "11", 0.72)
    assert m["volume24h"] == 99.5
    assert m["category"] == "Sports"
    assert m["change24h"] is None
    assert polymarket.summarize({**ROW, "outcomePrices": [0, 1]})["probability"] == 0


def test_market_uses_event_tags_and_numeric_fallbacks():
    m = polymarket.summarize(
        {
            **ROW,
            "tags": [],
            "events": [{"tags": [{"label": "Fed"}]}],
            "volumeNum": None,
            "volume": "2500",
            "liquidityNum": 0,
            "liquidity": "1000",
        }
    )
    assert (m["category"], m["volume"], m["liquidity"]) == ("Economy", 2500, 0)


@pytest.mark.parametrize("price", [None, "bad json", [], ["nan"], ["Infinity"], [1.01], [-1]])
def test_invalid_prices_are_not_zeroes(price):
    assert polymarket.summarize({**ROW, "outcomePrices": price}) is None


def test_history_window_and_values():
    def handle(request):
        assert request.url.params["tokenId"] == "11"
        assert request.url.params["bucketSeconds"] == "3600"
        return httpx.Response(
            200,
            json={
                "data": [
                    {"timestamp": 2, "price": "0.4"},
                    {"timestamp": 1, "price": 0},
                    {"timestamp": None, "price": 0.1},
                    {"timestamp": 2, "price": 0.6},
                    {"timestamp": 3, "price": 4},
                ]
            },
        )

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        assert polymarket.fetch_price_history(client, "11") == [(1, 0), (2, 0.6)]


def test_overview_cache_and_outage(monkeypatch):
    def offline(*_args):
        raise httpx.ReadTimeout("offline")

    with TestClient(app) as client:
        feed = app.state.feed
        monkeypatch.setattr(polymarket, "load_rankings", offline)
        data = client.get("/api/markets").json()
        assert data["source"] == "sample"
        sample_id = data["markets"][0]["id"]
        assert client.get(f"/api/markets/{sample_id}/history?sample=true").json()
        feed.refresh_at = 0
        monkeypatch.setattr(
            polymarket, "load_rankings", lambda _: ([polymarket.summarize(ROW)], False)
        )
        live = client.get("/api/markets").json()
        assert live["source"] == "live"
        monkeypatch.setattr(polymarket, "load_rankings", offline)
        assert client.get("/api/markets").json() == live
        feed.refresh_at = 0
        assert client.get("/api/markets").json() == {**live, "source": "cached"}
        assert client.get("/api/markets/not-an-id/book").status_code == 422
        assert client.get("/api/markets/search?q=x").status_code == 422


def test_book_trades_and_search(monkeypatch):
    def handle(request):
        if request.url.path == "/public-search":
            return httpx.Response(
                200,
                json={
                    "events": [
                        {"slug": "cup", "markets": [ROW, {**ROW, "closed": True, "id": "2"}]}
                    ]
                },
            )
        if request.url.path == "/book":
            assert request.url.params["token_id"] == "11"
            levels = [{"price": p, "size": "10"} for p in (0.25, 0.4, 0.15)]
            return httpx.Response(200, json={"asks": levels, "bids": levels, "timestamp": 123000})
        assert request.url.params["conditionId"] == "c1"
        return httpx.Response(
            200,
            json={
                "data": [
                    {
                        "price": "0.3",
                        "outcome": "Arsenal",
                        "condition_id": "c1",
                        "size": 10,
                        "timestamp": 100,
                        "side": "BUY",
                        "name": "ignore",
                    },
                    {"condition_id": "c2"},
                ]
            },
        )

    monkeypatch.setattr(
        polymarket, "make_client", lambda: httpx.Client(transport=httpx.MockTransport(handle))
    )
    with TestClient(app) as client:
        rows = client.get("/api/markets/search?q=Arsenal").json()
        assert len(rows) == 1 and rows[0]["event"] == "cup"
        book = client.get("/api/markets/42/book").json()
        assert book["bids"][0] == [0.4, 10] and book["asks"][0] == [0.15, 10]
        assert book["timestamp"] == 123 and book["timestampMs"] == 123000
        trades = client.get("/api/markets/42/trades").json()
        assert len(trades) == 1 and "name" not in trades[0]


def test_invalid_book_does_not_report_epoch_time():
    def handle(request):
        return httpx.Response(200, json={"bids": [], "asks": [], "timestamp": "invalid"})

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        with pytest.raises(ValueError, match="timestamp"):
            polymarket.fetch_book(client, "11")


def test_simultaneous_readers_share_requests():
    calls = []

    def lookup(_, key):
        calls.append(key)
        return []

    with httpx.Client() as client, ThreadPoolExecutor(4) as pool:
        feed = Feed(client)
        list(pool.map(lambda key: feed.cached("history", key, lookup), ["11"] * 8))
        assert calls == ["11"]


def test_intraday_history_requests_five_minute_buckets():
    def handle(request):
        assert request.url.params["bucketSeconds"] == "300"
        assert request.url.params["interval"] == "1d"
        return httpx.Response(200, json={"data": []})

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        assert polymarket.fetch_price_history(client, "11", intraday=True) == []


def test_flow_leaderboard_wallet_and_holders_endpoints(monkeypatch):
    wallet = "0x2222222222222222222222222222222222222222"

    def handle(request):
        path = request.url.path
        if path == "/markets":
            return httpx.Response(200, json=[ROW])
        if path == "/v2/trades":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "timestamp": 1700,
                            "price": 0.6,
                            "size": 5000,
                            "side": "BUY",
                            "outcome": "Yes",
                            "title": "Sample whale",
                            "proxy_wallet": wallet,
                            "name": "AlphaDesk",
                        }
                    ]
                },
            )
        if path == "/v2/leaderboard":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "rank": 1,
                            "user_id": wallet,
                            "user_name": "AlphaDesk",
                            "pnl": 40000,
                            "volume": 100000,
                        }
                    ]
                },
            )
        if path == "/v2/positions":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "title": "Sample whale",
                            "outcome": "Yes",
                            "current_size": 250,
                            "avg_price": 0.4,
                            "current_price": 0.6,
                            "current_value": 150,
                            "total_cost_usdc": 100,
                            "unrealized_pnl": 50,
                            "percent_pnl": 50,
                        }
                    ]
                },
            )
        if path == "/v2/holders":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "holders": [
                                {
                                    "proxy_wallet": wallet,
                                    "name": "AlphaDesk",
                                    "amount": 1200,
                                    "outcome_index": 0,
                                }
                            ]
                        }
                    ]
                },
            )
        if path == "/v2/oi":
            return httpx.Response(200, json={"data": [{"value": 88500}]})
        return httpx.Response(404)

    monkeypatch.setattr(
        polymarket, "make_client", lambda: httpx.Client(transport=httpx.MockTransport(handle))
    )
    with TestClient(app) as client:
        flow = client.get("/api/markets/flow?min=1000").json()
        assert len(flow) == 1 and flow[0]["notional"] == 3000.0
        assert client.get("/api/markets/flow?min=10").status_code == 422

        board = client.get("/api/markets/leaderboard?period=WEEK").json()
        assert len(board) == 1 and board[0]["roi"] == 0.4
        assert client.get("/api/markets/leaderboard?period=YEAR").status_code == 422

        positions = client.get(f"/api/markets/wallet/{wallet}").json()
        assert len(positions) == 1 and positions[0]["value"] == 150
        assert client.get("/api/markets/wallet/not-a-wallet").status_code == 422

        holders = client.get("/api/markets/42/holders").json()
        assert holders["openInterest"] == 88500 and holders["yes"][0]["amount"] == 1200


def test_profile_search_winners_and_wallet_dossier(monkeypatch):
    wallet = "0x5555555555555555555555555555555555555555"

    def handle(request):
        host = request.url.host
        path = request.url.path
        if "publicnode" in host or "drpc" in host:
            return httpx.Response(
                200,
                json=[
                    {"id": 1, "result": "0x" + format(250_000_000, "x")},
                    {"id": 2, "result": "0x0"},
                    {"id": 3, "result": "0x0"},
                ],
            )
        if path == "/public-search":
            return httpx.Response(
                200,
                json={
                    "profiles": [{"proxyWallet": wallet, "name": "DeskAlpha", "pseudonym": "Fox"}]
                },
            )
        if path == "/public-profile":
            return httpx.Response(
                200,
                json={
                    "name": "DeskAlpha",
                    "takerTier": 4,
                    "takerTierName": "Platinum",
                    "weightedVolume": 950000.5,
                },
            )
        if path == "/v2/user-stats":
            return httpx.Response(
                200,
                json={
                    "data": {
                        "trades": 12,
                        "biggest_win": 9000,
                        "views": 120,
                        "join_date": 1767225600,
                        "all_time_pnl": {
                            "economic_pnl": 14000,
                            "realized_pnl": 12000,
                            "realized_lp_pnl": 200,
                            "realized_combo_pnl": 0,
                            "unrealized_pnl": 2000,
                            "position_pnl": 13000,
                            "settled_pnl": 12000,
                            "trade_pnl": 15000,
                            "fees": -2000,
                            "fees_refunded": 500,
                            "fees_paid": -1500,
                            "maker_rebate": 500,
                            "taker_rebate": 250,
                            "reward_income": 200,
                            "yield_income": 50,
                            "referral_income": 0,
                            "sponsored_income": 250,
                            "wallet_income": 1000,
                            "volume": 160000,
                            "volume_usdc": 80000,
                            "trade_count": 64,
                        },
                    }
                },
            )
        if path == "/v2/user-pnl":
            return httpx.Response(
                200,
                json={
                    "data": {
                        "points": [
                            {
                                "timestamp": 1798329600,
                                "economic_pnl": 0,
                                "fees": -400,
                                "fees_refunded": 100,
                                "fees_paid": -300,
                                "maker_rebate": 100,
                                "taker_rebate": 50,
                                "reward_income": 50,
                                "yield_income": 10,
                                "wallet_income": 210,
                                "volume_usdc": 20000,
                                "trade_count": 14,
                            },
                            {
                                "timestamp": 1798416000,
                                "economic_pnl": 14000,
                                "fees": -2000,
                                "fees_refunded": 500,
                                "fees_paid": -1500,
                                "maker_rebate": 500,
                                "taker_rebate": 250,
                                "reward_income": 200,
                                "yield_income": 50,
                                "wallet_income": 1000,
                                "volume_usdc": 80000,
                                "trade_count": 64,
                            },
                        ]
                    }
                },
            )
        if path == "/v2/activity":
            kind = request.url.params.get("type", "")
            if "DEPOSIT" in kind:
                assert request.url.params["exclude_deposits_withdrawals"] == "false"
                return httpx.Response(
                    200,
                    json={
                        "data": [
                            {
                                "type": "DEPOSIT",
                                "usdc_size": 5000,
                                "timestamp": 105,
                                "transaction_hash": "0x1",
                            },
                            {
                                "type": "WITHDRAWAL",
                                "usdc_size": 7000,
                                "timestamp": 180,
                                "transaction_hash": "0x2",
                            },
                        ],
                        "pagination": {"has_more": False, "next_cursor": None},
                    },
                )
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "type": "REWARD",
                            "usdc_size": 200,
                            "timestamp": 1798380000,
                            "transaction_hash": "0xrew1",
                        },
                        {
                            "type": "MAKER_REBATE",
                            "usdc_size": 500,
                            "timestamp": 1798383600,
                            "transaction_hash": "0xreb1",
                        },
                    ],
                    "pagination": {"has_more": False, "next_cursor": None},
                },
            )
        if path == "/v2/positions":
            return httpx.Response(200, json={"data": []})
        if path == "/v2/biggest-winners":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "win_rank": 1,
                            "user_id": wallet,
                            "user_name": "DeskAlpha",
                            "event_title": "Macro Rate Cut",
                            "event_slug": "macro-rate-cut",
                            "pnl": 9000,
                            "initial_value": 3000,
                            "final_value": 12000,
                            "resolved_at": 190,
                        }
                    ]
                },
            )
        return httpx.Response(404)

    monkeypatch.setattr(
        polymarket, "make_client", lambda: httpx.Client(transport=httpx.MockTransport(handle))
    )
    with TestClient(app) as client:
        hits = client.get("/api/markets/profiles/search?q=Desk").json()
        assert len(hits) == 1 and hits[0]["wallet"] == wallet
        assert client.get("/api/markets/profiles/search?q=x").status_code == 422

        wins = client.get("/api/markets/winners?period=WEEK&category=ECONOMICS").json()
        assert len(wins) == 1 and wins[0]["multiple"] == 4.0

        prof = client.get(f"/api/markets/wallet/{wallet}/profile").json()
        assert prof["takerTier"] == 4
        assert prof["takerTierName"] == "Platinum"
        assert prof["weightedVolume"] == 950000.5
        assert prof["cashflowSummary"]["totalDeposited"] == 5000
        assert prof["cashflowSummary"]["totalWithdrawn"] == 7000
        assert prof["cashflowSummary"]["houseMoney"] is True
        assert prof["balances"]["pusd"] == 250.0
        assert prof["attribution"]["feesPaid"] == -1500
        assert prof["attribution"]["feesGross"] == -2000
        assert prof["attribution"]["feesRefunded"] == 500
        assert prof["attribution"]["realizedLpPnl"] == 200
        assert len(prof["payouts"]) == 2
        assert prof["payouts"][0]["type"] == "MAKER_REBATE"
        assert prof["equityCurve"][-1]["makerRebate"] == 500
        assert prof["equityCurve"][-1]["tradeCount"] == 64


def test_wallet_does_not_invent_zero_balances_or_history_on_feed_failure():
    def handle(request):
        if request.url.path == "/v2/user-stats":
            return httpx.Response(
                200, json={"data": {"all_time_pnl": {"economic_pnl": 25, "fees_paid": -5}}}
            )
        if request.url.path == "/v2/positions":
            return httpx.Response(200, json={"data": [], "pagination": {"has_more": True}})
        if request.url.path == "/v2/value":
            return httpx.Response(200, json={"data": {"value": 9000}})
        if request.method == "POST":
            return httpx.Response(200, json=[{"id": 1, "result": "0x0"}, {"id": 2, "error": {}}])
        return httpx.Response(503)

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        profile = polymarket.fetch_wallet_profile(client, "0x" + "6" * 40)
        assert profile["balances"] is None
        assert profile["openValue"] == 9000
        assert profile["openTruncated"]
        assert profile["closedTruncated"]
        assert profile["cashflowSummary"]["unavailable"]
        assert profile["payoutsUnavailable"]
        assert profile["historyUnavailable"]
        assert profile["attribution"]["economicPnl"] == 25


def test_wallet_rejects_missing_all_time_stats(monkeypatch):
    def handle(request):
        return httpx.Response(200, json={"data": None})

    monkeypatch.setattr(
        polymarket, "make_client", lambda: httpx.Client(transport=httpx.MockTransport(handle))
    )
    with TestClient(app) as client:
        assert client.get("/api/markets/wallet/0x" + "7" * 40 + "/profile").status_code == 502


def test_retry_can_replace_incomplete_profile_immediately():
    with httpx.Client() as client:
        feed = Feed(client)
        first = {"partial": True, "equityCurve": []}
        second = {"partial": False, "equityCurve": [{"timestamp": 1}]}
        assert feed.cached("profile", "a", lambda *_: first) == first
        assert feed.cached("profile", "a", lambda *_: second) == second
        assert feed.cached("profile", "a", lambda *_: first) == second


def test_repeated_outages_keep_sample_separate_from_stale_live_quotes(monkeypatch):
    def offline(*_args):
        return httpx.Response(503)

    monkeypatch.setattr(
        polymarket, "make_client", lambda: httpx.Client(transport=httpx.MockTransport(offline))
    )
    with TestClient(app) as client:
        sample = client.get("/api/markets?sample=true").json()
        assert client.get("/api/markets").json() == sample
        app.state.feed.refresh_at = 0
        assert client.get("/api/markets").json() == sample


def test_overview_marks_failed_ranking_and_preserves_valid_prices():
    def handle(request):
        if request.url.params["offset"] == "100":
            return httpx.Response(200, json={"error": "unavailable"})
        return httpx.Response(200, json=[ROW])

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        overview = Feed(client).overview()
        assert overview["source"] == "live"
        assert overview["partial"] is True
        assert [row["id"] for row in overview["markets"]] == ["42"]


def test_trade_tape_validates_side_timestamp_and_threshold():
    trade = {
        "title": "Cup",
        "timestamp": 123,
        "price": "0.5",
        "size": 5000,
        "side": "sell",
        "condition_id": "c1",
    }
    data = [
        trade,
        {**trade, "size": 1999},
        {**trade, "condition_id": "c2", "side": "BUY", "price": 0.6699999997, "size": 1492.537314},
        {**trade, "side": None},
        {**trade, "side": "UNKNOWN"},
        {**trade, "timestamp": -10},
        {**trade, "price": True},
        None,
    ]
    with httpx.Client(
        transport=httpx.MockTransport(lambda _: httpx.Response(200, json={"data": data}))
    ) as client:
        flow = polymarket.fetch_flow(client, 1000)
        assert [(row["side"], row["notional"]) for row in flow] == [("SELL", 2500), ("BUY", 1000)]
        trades = polymarket.fetch_trades(client, "c1")
        assert [(row["side"], row["size"]) for row in trades] == [("SELL", 5000), ("SELL", 1999)]


def test_holders_respect_string_outcome_indexes_and_ignore_unknowns():
    def handle(request):
        if request.url.path == "/v2/oi":
            return httpx.Response(503)
        holders = [
            {"proxy_wallet": "0x" + "1" * 40, "amount": 75, "outcome_index": "1"},
            {"proxy_wallet": "0x" + "2" * 40, "amount": 10, "outcome_index": 3},
        ]
        return httpx.Response(200, json={"data": [{"holders": holders}]})

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        result = polymarket.fetch_holders(client, "c1")
        assert result["yes"] == []
        assert [row["amount"] for row in result["no"]] == [75]
        assert result["openInterest"] is None


def test_profile_aggregates_small_deposits_before_rounding_and_flags_pagination_loops():
    def handle(request):
        if request.url.path == "/v2/user-stats":
            return httpx.Response(
                200, json={"data": {"all_time_pnl": {"economic_pnl": 5, "fees_paid": -2}}}
            )
        if request.url.path == "/v2/activity":
            params = request.url.params
            kind = "DEPOSIT" if "DEPOSIT" in params["type"] else "YIELD"
            row = {"type": kind, "usdc_size": "0.004", "timestamp": 1234}
            if "cursor" in params:
                row["timestamp"] += 1
            return httpx.Response(
                200, json={"data": [row], "pagination": {"has_more": True, "next_cursor": "stuck"}}
            )
        return httpx.Response(503)

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        result = polymarket.fetch_wallet_profile(client, "0x" + "9" * 40)
        assert result["cashflowSummary"]["depositCount"] == 2
        assert result["cashflowSummary"]["totalDeposited"] == 0.01
        assert result["cashflowSummary"]["truncated"]
        assert result["payoutsTruncated"]
        assert len(result["payouts"]) == 2


def test_malformed_open_positions_do_not_reduce_account_equity():
    def handle(request):
        if request.url.path == "/v2/user-stats":
            return httpx.Response(
                200, json={"data": {"all_time_pnl": {"economic_pnl": 1, "fees_paid": 0}}}
            )
        if request.url.path == "/v2/positions":
            if request.url.params["status"] == "OPEN":
                return httpx.Response(
                    200,
                    json={
                        "data": [
                            {"title": "Known", "current_size": 5, "current_value": 2},
                            {"title": "Missing value", "current_size": 8},
                        ]
                    },
                )
            return httpx.Response(200, json={"data": []})
        if request.url.path == "/v2/value":
            return httpx.Response(200, json={"data": {"value": 7}})
        return httpx.Response(503)

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        profile = polymarket.fetch_wallet_profile(client, "0x" + "b" * 40)
        assert len(profile["openPositions"]) == 1
        assert profile["openValue"] == 7
        assert profile["openTruncated"]


def test_market_refresh_and_repeated_search_do_not_restore_an_expired_quote(monkeypatch):
    first = polymarket.summarize(ROW)
    fresh = {**first, "probability": 0.93}
    with httpx.Client() as client:
        feed = Feed(client)
        monkeypatch.setattr(polymarket, "load_rankings", lambda _: ([first], False))
        monkeypatch.setattr(polymarket, "fetch_market", lambda *_: fresh)
        monkeypatch.setattr(polymarket, "search_markets", lambda *_: [first])
        feed.overview()
        feed.refresh_at = 0
        assert feed.market("42") == fresh
        feed.latest = None
        feed.search("cup")
        assert feed.market("42") == fresh


def test_cache_hits_do_not_queue_behind_unrelated_fetches_with_the_same_hash():
    class Key(str):
        def __hash__(self):
            return 0

    busy = Event()
    release = Event()

    def slow(*_):
        busy.set()
        release.wait(5)
        return "slow"

    with httpx.Client() as client, ThreadPoolExecutor(2) as pool:
        feed = Feed(client)
        feed.cached("history", Key("11"), lambda *_: "fast")
        pending = pool.submit(feed.cached, "history", Key("12"), slow)
        try:
            assert busy.wait(2)
            result = pool.submit(feed.cached, "history", Key("11"), slow)
            assert result.result(timeout=2) == "fast"
        finally:
            release.set()
        assert pending.result() == "slow"


def test_slow_profile_feeds_do_not_delay_portfolio_fallback():
    started = Event()
    observed = []

    def handle(request):
        if request.url.path == "/v2/user-stats":
            return httpx.Response(
                200, json={"data": {"all_time_pnl": {"economic_pnl": 1, "fees_paid": -2}}}
            )
        if request.url.path == "/v2/positions":
            return httpx.Response(200, json={"data": [], "pagination": {"has_more": True}})
        if request.url.path == "/v2/value":
            started.set()
            return httpx.Response(200, json={"data": {"value": 580}})
        if request.url.path == "/public-profile":
            observed.append(started.wait(2))
        return httpx.Response(503)

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        profile = polymarket.fetch_wallet_profile(client, "0x" + "c" * 40)
        assert profile["openValue"] == 580
        assert observed == [True]


def test_failed_activity_page_keeps_confirmed_transfers_and_retries():
    attempts = 0

    def handle(request):
        nonlocal attempts
        if request.url.path == "/v2/user-stats":
            return httpx.Response(
                200, json={"data": {"all_time_pnl": {"economic_pnl": 8, "fees_paid": -2}}}
            )
        if request.url.path == "/v2/user-pnl":
            return httpx.Response(200, json={"data": {"points": []}})
        if request.url.path == "/v2/activity" and "DEPOSIT" in request.url.params["type"]:
            first = "cursor" not in request.url.params
            if not first:
                attempts += 1
                if attempts == 1:
                    return httpx.Response(503)
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"type": "DEPOSIT", "usdc_size": 100, "timestamp": 300 if first else 200}
                    ],
                    "pagination": {"has_more": first, "next_cursor": "two"},
                },
            )
        if request.method == "POST":
            return httpx.Response(200, json=[{"id": i, "result": "0x0"} for i in [1, 2, 3]])
        return httpx.Response(200, json={"data": []})

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        feed = Feed(client)
        address = "0x" + "e" * 40
        profile = feed.cached("profile", address, polymarket.fetch_wallet_profile)
        assert profile["cashflowSummary"]["totalDeposited"] == 100
        assert profile["cashflowSummary"]["truncated"]
        assert profile["partial"]
        assert (
            feed.cached("profile", address, polymarket.fetch_wallet_profile)["cashflowSummary"][
                "totalDeposited"
            ]
            == 200
        )


def test_activity_pages_share_one_timeout_budget(monkeypatch):
    now = 0
    timeouts = []
    monkeypatch.setattr(polymarket, "monotonic", lambda: now)

    def handle(request):
        nonlocal now
        timeouts.append(request.extensions["timeout"]["read"])
        now += 9
        return httpx.Response(
            200,
            json={
                "data": [{"type": "DEPOSIT", "usdc_size": 75, "timestamp": 123}],
                "pagination": {"has_more": True, "next_cursor": str(now)},
            },
        )

    with httpx.Client(timeout=12, transport=httpx.MockTransport(handle)) as client:
        polymarket._fetch_activity(client, "0x" + "f" * 40, transfers=True)
    assert timeouts == [12, 3]


def test_response_security_and_cache_headers(monkeypatch):
    def handle(request):
        if request.url.path == "/v2/leaderboard":
            return httpx.Response(200, json={"data": []})
        return httpx.Response(200, json=[ROW])

    monkeypatch.setattr(
        polymarket, "make_client", lambda: httpx.Client(transport=httpx.MockTransport(handle))
    )
    with TestClient(app) as client:
        markets_res = client.get("/api/markets?sample=true")
        assert markets_res.headers["x-content-type-options"] == "nosniff"
        assert markets_res.headers["referrer-policy"] == "no-referrer"
        assert markets_res.headers["cache-control"] == "no-store"

        board_res = client.get("/api/markets/leaderboard?period=WEEK")
        assert board_res.headers["cache-control"] == "public, max-age=60"


def test_search_cache_is_case_insensitive(monkeypatch):
    calls = []

    def handle(request):
        calls.append(request.url.params["q"])
        return httpx.Response(200, json={"events": [{"slug": "cup", "markets": [ROW]}]})

    monkeypatch.setattr(
        polymarket, "make_client", lambda: httpx.Client(transport=httpx.MockTransport(handle))
    )
    with TestClient(app) as client:
        assert len(client.get("/api/markets/search?q=Arsenal").json()) == 1
        assert len(client.get("/api/markets/search?q=arsenal").json()) == 1
        assert calls == ["Arsenal"]


def test_holders_fetches_open_interest_in_parallel():
    holders_started = Event()
    oi_started = Event()

    def handle(request):
        if request.url.path == "/v2/holders":
            holders_started.set()
            assert oi_started.wait(2)
            return httpx.Response(200, json={"data": []})
        oi_started.set()
        assert holders_started.wait(2)
        return httpx.Response(200, json={"data": [{"value": 1234}]})

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        result = polymarket.fetch_holders(client, "c1")
        assert result["openInterest"] == 1234


def test_wallet_profile_fails_fast_when_mandatory_stats_missing():
    release = Event()

    def handle(request):
        if request.url.path == "/v2/user-stats":
            return httpx.Response(200, json={"data": None})
        release.wait(2)
        return httpx.Response(200, json={"data": []})

    try:
        with httpx.Client(transport=httpx.MockTransport(handle)) as client:
            start = polymarket.monotonic()
            with pytest.raises(ValueError, match="Missing all-time wallet stats"):
                polymarket.fetch_wallet_profile(client, "0x" + "d" * 40)
            elapsed = polymarket.monotonic() - start
            assert elapsed < 1.0
    finally:
        release.set()


@pytest.mark.parametrize("status", [200, 502])
def test_unusable_wallet_stats_start_no_follow_up_requests(status):
    paths = []
    failed = Event()

    def handle(request):
        path = request.url.path
        paths.append(path)
        if path == "/v2/user-stats":
            return httpx.Response(status, json={"data": None})
        failed.wait(2)
        # Each of these would normally lead to another request.
        if path == "/v2/activity":
            page = {"has_more": True, "next_cursor": "next"}
            row = {"type": "DEPOSIT", "usdc_size": 1, "timestamp": 1}
            return httpx.Response(200, json={"data": [row], "pagination": page})
        return httpx.Response(503)

    pools = []

    class Pool(ThreadPoolExecutor):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            pools.append(self)

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(polymarket, "ThreadPoolExecutor", Pool)
        with httpx.Client(transport=httpx.MockTransport(handle)) as client:
            with pytest.raises((ValueError, httpx.HTTPStatusError)):
                polymarket.fetch_wallet_profile(client, "0x" + "1" * 40)
            failed.set()
            for pool in pools:
                pool.shutdown(wait=True)
    assert "/v2/value" not in paths
    assert paths.count("/v2/activity") <= 2
    assert paths.count("/") <= 1


def test_wallet_stats_load_alongside_optional_feeds():
    optional = Event()

    def handle(request):
        if request.url.path == "/v2/user-stats":
            assert optional.wait(2)
            return httpx.Response(200, json=STATS)
        optional.set()
        return httpx.Response(503)

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        assert polymarket.fetch_wallet_profile(client, "0x" + "2" * 40)["partial"]


def test_order_book_recovery_does_not_replay_an_earlier_snapshot(monkeypatch):
    asks = iter(("0.55", "0.73"))

    def handle(request):
        if request.url.path == "/book":
            return httpx.Response(
                200,
                json={
                    "bids": [],
                    "asks": [{"price": next(asks), "size": "5"}],
                    "timestamp": "100000",
                },
            )
        return httpx.Response(200, json=[ROW])

    monkeypatch.setattr(
        polymarket, "make_client", lambda: httpx.Client(transport=httpx.MockTransport(handle))
    )
    with TestClient(app) as client:
        assert client.get("/api/markets/42/book").json()["asks"][0][0] == 0.55
        assert client.get("/api/markets/42/book").json()["asks"][0][0] == 0.73


def test_positions_fallback_requests_only_open_positions():
    statuses = []

    def handle(request):
        statuses.append(request.url.params.get("status"))
        return httpx.Response(200, json={"data": []})

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        assert polymarket.fetch_wallet_positions(client, "0x" + "a" * 40) == []
    assert statuses == ["OPEN"]


@pytest.mark.parametrize(
    ("truncated", "expected"),
    [
        ({"CLOSED", "REDEEMABLE"}, ["win-new", "loss-new", "win-old"]),
        ({"REDEEMABLE"}, ["win-new", "loss-new", "win-old", "loss-old"]),
        (set(), ["win-new", "loss-new", "win-old", "loss-old"]),
    ],
)
def test_closed_results_compare_wins_and_losses_over_the_same_period(truncated, expected):
    def row(name, last_event_at, pnl):
        return {
            "title": name,
            "condition_id": name,
            "outcome": "Yes",
            "total_pnl": pnl,
            "last_event_at": last_event_at,
        }

    batches = {
        "CLOSED": [row("win-new", 300, 5), row("win-old", 200, 5)],
        "REDEEMABLE": [
            row("loss-new", 250, -5),
            row("loss-old", 100, -5),
        ],
    }

    def handle(request):
        if request.url.path == "/v2/user-stats":
            return httpx.Response(
                200, json={"data": {"all_time_pnl": {"economic_pnl": 1, "fees_paid": 0}}}
            )
        if request.url.path == "/v2/positions":
            status = request.url.params["status"]
            return httpx.Response(
                200,
                json={
                    "data": batches.get(status, []),
                    "pagination": {"has_more": status in truncated},
                },
            )
        return httpx.Response(503)

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        profile = polymarket.fetch_wallet_profile(client, "0x" + "b" * 40)
    assert [p["title"] for p in profile["closedPositions"]] == expected


def test_client_leaving_during_a_file_response_is_not_an_error(monkeypatch):
    page = Route("/page", lambda _request: FileResponse(__file__))
    monkeypatch.setattr(app.router, "routes", [page])
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": "/page",
        "raw_path": b"/page",
        "query_string": b"",
        "headers": [(b"accept-encoding", b"gzip")],
        "client": ("127.0.0.1", 1),
        "server": ("127.0.0.1", 80),
    }

    async def receive():
        return {"type": "http.disconnect"}

    async def send(_message):
        pass

    asyncio.run(app(scope, receive, send))


def load_profile(stats=(), points=(), closed=None, activity=()):
    def handle(request):
        path = request.url.path
        if path == "/v2/user-stats":
            totals = {"economic_pnl": 1, "fees_paid": 0, **dict(stats)}
            return httpx.Response(200, json={"data": {"all_time_pnl": totals}})
        if path == "/v2/user-pnl":
            return httpx.Response(200, json={"data": {"points": list(points)}})
        if path == "/v2/positions":
            status = request.url.params["status"]
            return httpx.Response(200, json=(closed or {}).get(status, {"data": []}))
        if path == "/v2/activity" and "DEPOSIT" in request.url.params["type"]:
            return httpx.Response(200, json={"data": list(activity)})
        return httpx.Response(503)

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        return polymarket.fetch_wallet_profile(client, "0x" + "c" * 40)


def test_missing_wallet_metrics_stay_null_beside_valid_neighbours():
    profile = load_profile(
        stats={"maker_rebate": 0},
        points=[{"timestamp": 86400, "economic_pnl": 5, "fees_paid": -1, "maker_rebate": 0}],
    )
    assert profile["attribution"]["makerRebate"] == 0
    assert profile["attribution"]["walletIncome"] is None
    assert profile["attribution"]["tradeCount"] is None
    assert profile["biggestWin"] is None
    assert profile["equityCurve"][0]["makerRebate"] == 0
    assert profile["equityCurve"][0]["rewardIncome"] is None
    assert profile["equityCurve"][0]["volumeUsdc"] is None
    assert not profile["historyUnavailable"]


def test_fee_history_and_totals_share_precision_at_the_rounding_edge():
    profile = load_profile(
        stats={"fees_paid": -2.675},
        points=[{"timestamp": 86400, "economic_pnl": 0, "fees_paid": -2.675}],
    )
    assert profile["attribution"]["feesPaid"] == -2.675
    assert profile["equityCurve"][0]["feesPaid"] == -2.675


def test_closed_positions_pair_each_amount_with_its_own_percentage():
    def row(name, **fields):
        return {
            "title": name,
            "condition_id": name,
            "outcome": "Yes",
            "last_event_at": 300,
            **fields,
        }

    total = {
        "total_pnl": -50,
        "realized_pnl": 20,
        "percent_realized_pnl": 40,
        "total_cost_usdc": 200,
    }
    profile = load_profile(
        closed={
            "CLOSED": {
                "data": [
                    row("total", **total),
                    row("realized", realized_pnl=20, percent_realized_pnl=40),
                    row("free", total_pnl=5, total_cost_usdc=0, entry_cost_usdc=10),
                ]
            },
            "REDEEMABLE": {"data": [row("unknown")]},
        }
    )
    fields = ("title", "status", "pnlBasis", "pnl", "pnlPct")
    assert [tuple(p[f] for f in fields) for p in profile["closedPositions"]] == [
        ("free", "CLOSED", "total", 5, None),
        ("realized", "CLOSED", "realized", 20, None),
        ("total", "CLOSED", "total", -50, -25),
        ("unknown", "REDEEMABLE", "realized", None, None),
    ]


@pytest.mark.parametrize(
    ("dates", "since", "unknown"),
    [
        ((None, None), None, True),
        ((300, 200, 0), None, True),
        ((300, None, 200), None, True),
        ((300, 200), 200, False),
    ],
)
def test_truncated_closed_page_with_missing_dates_has_an_unknown_period(dates, since, unknown):
    rows = [
        {
            "title": f"m{i}",
            "condition_id": f"m{i}",
            "outcome": "Yes",
            "total_pnl": i,
            "last_event_at": date,
        }
        for i, date in enumerate(dates)
    ]
    profile = load_profile(closed={"CLOSED": {"data": rows, "pagination": {"has_more": True}}})
    assert profile["closedSince"] == since
    assert profile["closedEdgeUnknown"] is unknown
    assert len(profile["closedPositions"]) == len(dates)


def test_an_undated_result_beside_a_truncated_page_leaves_the_period_unknown():
    def row(name, last_event_at):
        return {"title": name, "outcome": "Yes", "total_pnl": 1, "last_event_at": last_event_at}

    profile = load_profile(
        closed={
            "CLOSED": {"data": [row("a", 300)], "pagination": {"has_more": True}},
            "REDEEMABLE": {"data": [row("b", None)]},
        }
    )
    assert profile["closedEdgeUnknown"]
    assert profile["closedSince"] is None
    assert [p["title"] for p in profile["closedPositions"]] == ["a", "b"]


def test_closed_list_limit_never_prefers_large_results():
    rows = [
        {
            "title": "m",
            "condition_id": f"{i:03}",
            "outcome": "Yes",
            "total_pnl": i,
            "last_event_at": 500 if i < 100 else 400,
        }
        for i in range(160)
    ]
    profile = load_profile(closed={"CLOSED": {"data": rows}})
    assert len(profile["closedPositions"]) == 150
    assert profile["closedPositions"][-1]["conditionId"] == "149"
    assert profile["closedSince"] == 400
    assert profile["closedTruncated"]


def test_unreadable_transfers_mark_the_funding_history_incomplete():
    def deposit(**fields):
        return {"type": "DEPOSIT", "usdc_size": 10, "timestamp": 100, **fields}

    profile = load_profile(
        activity=[
            deposit(transaction_hash="b"),
            deposit(transaction_hash="a", type="WITHDRAWAL", usdc_size=90),
            deposit(usdc_size="n/a", size=None),
            deposit(timestamp=None),
            deposit(usdc_size=0),
            {"type": "TRADE", "usdc_size": "n/a"},
        ]
    )
    summary = profile["cashflowSummary"]
    assert summary["skipped"] == 2
    assert summary["truncated"]
    assert not summary["houseMoney"]
    assert [event["txHash"] for event in profile["cashflows"]] == ["b", "a"]


def test_concurrent_book_readers_never_share_a_request():
    started = Barrier(2, timeout=2)

    def fetch(_client, _key):
        started.wait()
        return object()

    with httpx.Client() as client, ThreadPoolExecutor(2) as pool:
        feed = Feed(client)
        first, second = pool.map(lambda _: feed.cached("book", "11", fetch), range(2))
    assert first is not second


def test_query_flags_and_periods_match_the_worker(monkeypatch):
    def handle(request):
        return httpx.Response(200, json={"data": []})

    monkeypatch.setattr(
        polymarket, "make_client", lambda: httpx.Client(transport=httpx.MockTransport(handle))
    )
    with TestClient(app) as client:
        for flag in ("1", "true"):
            res = client.get(f"/api/markets?sample={flag}")
            assert res.json()["source"] == "sample"
            history = client.get(f"/api/markets/1/history?sample={flag}")
            assert history.headers["cache-control"] == "no-store"
        params = "period=week&category=crypto&sort_by=volume"
        assert client.get("/api/markets/leaderboard?" + params).status_code == 200
        assert client.get("/api/markets/winners?period=day").status_code == 200
        assert client.get("/api/markets/leaderboard?period=year").status_code == 422


def test_invalid_flags_and_identifiers_are_rejected_like_in_the_worker():
    with TestClient(app) as client:
        app.state.feed = Feed(httpx.Client(transport=httpx.MockTransport(lambda _: None)))
        for path in (
            "?sample=maybe",
            "?sample=",
            "/1/history?sample=2",
            "/1/history?intraday=maybe",
            "/condition/0x12",
            "/wallet/0x12",
            "/wallet/0x12/profile",
            "/abc",
            "/abc/book",
        ):
            assert client.get("/api/markets" + path).status_code == 422, path
        assert client.get("/api/markets/1/unknown").status_code == 404


def test_fresh_history_survives_a_metadata_outage():
    calls = []

    def handle(request):
        calls.append(request.url.path)
        if request.url.path == "/markets":
            return httpx.Response(200, json=[ROW]) if len(calls) == 1 else httpx.Response(503)
        return httpx.Response(200, json={"data": [{"timestamp": 100, "price": 0.44}]})

    with TestClient(app) as client:
        app.state.feed = Feed(httpx.Client(transport=httpx.MockTransport(handle)))
        assert client.get("/api/markets/42/history").json() == [[100, 0.44]]
        app.state.feed.caches["market"].clear()
        assert client.get("/api/markets/42/history").json() == [[100, 0.44]]
        assert len(calls) == 2
        assert client.get("/api/markets/42/history?intraday=true").status_code == 502


@pytest.mark.parametrize(
    ("value", "digits", "expected"),
    [
        (-0.03125, 4, -0.0313),
        (0.125, 2, 0.13),
        (-2.675, 2, -2.68),
        (1.005, 2, 1.01),
        (1e-7, 4, 0),
        (-0.00001, 4, 0),
        (123456789.125, 2, 123456789.13),
        (1e40, 4, 1e40),
    ],
)
def test_ties_round_away_from_zero(value, digits, expected):
    result = polymarket.rounded(value, digits)
    assert result == expected
    assert math.copysign(1, result) == (-1 if expected < 0 else 1)


def test_missing_pnl_or_fees_do_not_discard_the_other_metrics():
    profile = load_profile(
        stats={"fees_paid": None, "wallet_income": 9},
        points=[
            {"timestamp": 86400, "economic_pnl": 5, "fees_paid": None, "wallet_income": 2},
            {"timestamp": 172800, "economic_pnl": None, "fees_paid": -3, "wallet_income": 4},
        ],
    )
    assert profile["attribution"]["economicPnl"] == 1
    assert profile["attribution"]["feesPaid"] is None
    assert profile["attribution"]["walletIncome"] == 9
    assert not profile["historyUnavailable"]
    fields = ("economicPnl", "feesPaid", "walletIncome")
    assert [tuple(p[f] for f in fields) for p in profile["equityCurve"]] == [
        (5, None, 2),
        (None, -3, 4),
    ]
    assert load_profile(stats={"economic_pnl": None})["attribution"]["feesPaid"] == 0


def test_positions_without_a_title_keep_their_result():
    condition = "0x" + "ab" * 32

    def row(token, **fields):
        return {"token_id": token, "total_pnl": -5, "last_event_at": 300, **fields}

    profile = load_profile(
        closed={
            "OPEN": {"data": [{"token_id": "7" * 20, "current_size": 5, "current_value": 2}]},
            "CLOSED": {
                "data": [
                    row("11", title="Known"),
                    row("12", slug="fed-cut", condition_id=condition),
                    row("13", condition_id=condition, last_event_at=299),
                    row("123456789012345", last_event_at=298),
                    {"total_pnl": 3, "last_event_at": 297},
                    None,
                ]
            },
            "REDEEMABLE": {"data": [row("13", condition_id=condition)]},
        }
    )
    assert [p["title"] for p in profile["closedPositions"]] == [
        "Known",
        "fed-cut",
        "Market 0xabab…abab",
        "Token 123456…2345",
    ]
    assert [p["tokenId"] for p in profile["closedPositions"]][:3] == ["11", "12", "13"]
    assert profile["closedSkipped"] == 2
    assert profile["closedTruncated"]
    assert profile["openPositions"][0]["title"] == "Token 777777…7777"
    assert not profile["openTruncated"]


def test_position_status_comes_from_the_row():
    def row(name, **fields):
        return {"title": name, "total_pnl": 5, "last_event_at": 300, **fields}

    open_row = {"current_size": 5, "current_value": 2, "unrealized_pnl": 1}
    profile = load_profile(
        closed={
            "OPEN": {"data": [{"title": "resolved", "redeemable": True, **open_row}]},
            "CLOSED": {
                "data": [
                    row("a", redeemable=True),
                    row("b", status="redeemable"),
                    row("c", redeemable=False),
                    row("d", status="OPEN"),
                    row("e"),
                ]
            },
            "REDEEMABLE": {"data": [row("f", status="CLOSED"), row("g")]},
        }
    )
    assert [(p["title"], p["status"]) for p in profile["closedPositions"]] == [
        ("a", "REDEEMABLE"),
        ("b", "REDEEMABLE"),
        ("c", "CLOSED"),
        ("e", "CLOSED"),
        ("f", "CLOSED"),
        ("g", "REDEEMABLE"),
    ]
    assert {p["pnlBasis"] for p in profile["closedPositions"]} == {"total"}
    resolved = profile["openPositions"][0]
    assert (resolved["status"], resolved["pnlBasis"], resolved["pnl"]) == (
        "REDEEMABLE",
        "unrealized",
        1,
    )


def test_transfers_add_up_in_exact_micro_dollars_like_in_the_worker():
    def transfers(kind, *amounts):
        return [{"type": kind, "usdc_size": v, "timestamp": 100} for v in amounts]

    amounts = (10.1, 10.2, 10.025)
    summary = load_profile(activity=transfers("DEPOSIT", *amounts))["cashflowSummary"]
    assert summary["totalDeposited"] == 30.33
    assert summary["netDeposited"] == 30.33
    assert summary["avgDeposit"] == 10.11
    activity = transfers("DEPOSIT", "30.325") + transfers("WITHDRAWAL", *amounts)
    summary = load_profile(activity=activity)["cashflowSummary"]
    assert summary["totalWithdrawn"] == 30.33
    assert summary["netDeposited"] == 0
    assert not summary["houseMoney"]


def test_cash_balances_add_up_in_exact_micro_dollars():
    units = (10_100_000, 10_200_000, 10_025_000)
    batch = [{"id": i, "result": hex(v)} for i, v in enumerate(units, start=1)]
    transport = httpx.MockTransport(lambda _request: httpx.Response(200, json=batch))
    with httpx.Client(transport=transport) as client:
        cash = polymarket.fetch_polygon_cash(client, "0x" + "c" * 40, Event())
    assert cash["totalCash"] == 30.33


def test_a_position_keeps_a_missing_side_size_or_entry_unknown():
    profile = load_profile(
        closed={
            "OPEN": {
                "data": [{"title": "bare", "token_id": "1", "current_size": 3, "current_value": 2}]
            },
            "CLOSED": {
                "data": [
                    {"title": "b", "total_pnl": 5, "last_event_at": 300},
                    {
                        "title": "b",
                        "total_pnl": 1,
                        "last_event_at": 300,
                        "outcome": "No",
                        "total_size": 0,
                        "avg_price": 0,
                        "current_price": 0,
                    },
                ]
            },
        }
    )

    def known(position):
        return [position[key] for key in ("outcome", "size", "avgPrice", "currentPrice")]

    assert known(profile["openPositions"][0]) == [None, 3, None, None]
    assert [known(p) for p in profile["closedPositions"]] == [
        [None, None, None, None],
        ["No", 0, 0, 0],
    ]


def test_condition_lookup_opens_the_matching_contract():
    condition = "0x" + "aB" * 32
    requested = []

    def handle(request):
        requested.append(request.url.params.get("condition_ids"))
        rows = [
            {**ROW, "id": "771", "conditionId": "0x" + "cd" * 32},
            {**ROW, "id": "772", "conditionId": condition.lower()},
        ]
        return httpx.Response(200, json=rows)

    with TestClient(app) as client:
        app.state.feed = Feed(httpx.Client(transport=httpx.MockTransport(handle)))
        found = client.get("/api/markets/condition/" + condition).json()
        assert found["id"] == "772"
        assert found["asOf"] > 0
        assert client.get("/api/markets/772").json()["id"] == "772"
        assert requested == [condition.lower()]
        assert client.get("/api/markets/condition/0x12").status_code == 422
        assert client.get("/api/markets/condition/0x" + "99" * 32).status_code == 404
