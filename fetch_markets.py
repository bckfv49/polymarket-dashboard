"""Print the ten most actively traded markets of the last 24 hours."""

from polymarket import load_markets, make_client


def main():
    with make_client() as client:
        markets = load_markets(client)
    for i, market in enumerate(markets[:10], start=1):
        print(f"{i:>2}. {market['question']}")
        print(
            f"    {market['outcomes'][0]} {market['probability']:.2%}"
            f" | 24h volume ${market['volume24h']:,.0f}"
        )


if __name__ == "__main__":
    main()
