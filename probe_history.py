"""Check the Data API for the busiest market with an outcome token."""

from polymarket import fetch_price_history, load_markets, make_client


def main():
    with make_client() as client:
        market = next((m for m in load_markets(client) if m["token"]), None)
        if not market:
            raise SystemExit("No market exposed a token ID")
        history = fetch_price_history(client, market["token"])
    print(market["question"], market["outcomes"][0])
    print(f"{len(history)} observations")
    if history:
        print("First", history[0], "Last", history[-1])


if __name__ == "__main__":
    main()
