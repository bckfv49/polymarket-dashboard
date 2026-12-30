import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { get, MissingMarketError } from "./api";
import type { Market } from "./market";
import { conditionRe } from "./urlState";

export type OpenMarket = (m: Market) => void;

// Only the last market clicked anywhere may open.
let latestRequest = 0;

/** Opens a contract inside the terminal. Loaded markets open at once, others are looked up. */
export function MarketLink({
  condition,
  event,
  title,
  local,
  open,
  children,
}: {
  condition: string;
  event: string;
  title: string;
  local?: Market;
  open: OpenMarket;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const [state, setState] = useState<"idle" | "loading" | "closed" | "failed">(
    "idle",
  );
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const key = condition.toLowerCase();
  const canOpen = !!local || conditionRe.test(key);

  async function show() {
    const request = ++latestRequest;
    if (local) return open(local);
    setState("loading");
    let next: typeof state = "idle";
    try {
      const market = await client.fetchQuery({
        queryKey: ["condition", key],
        queryFn: ({ signal }) => get<Market>("/condition/" + key, signal),
        staleTime: 120000,
        retry: false,
      });
      client.setQueryData(["market", market.id], market);
      if (mounted.current && request === latestRequest) open(market);
    } catch (error) {
      next = error instanceof MissingMarketError ? "closed" : "failed";
    }
    if (mounted.current) setState(next);
  }

  const href = "https://polymarket.com/event/" + encodeURIComponent(event);
  if (!canOpen)
    return event ? (
      <a className="row-title" href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    ) : (
      <span className="row-title">{children}</span>
    );

  return (
    <span className="market-link">
      <button
        type="button"
        className="row-title"
        title={title}
        aria-busy={state === "loading"}
        onClick={() => void show()}
      >
        {children}
      </button>
      {event && (
        <a
          className="icon external"
          href={href}
          target="_blank"
          rel="noreferrer"
          aria-label={"Open on Polymarket · " + title}
          title="Open on Polymarket"
        >
          <ExternalLink />
        </a>
      )}
      <small role="status">
        {state === "loading"
          ? "Opening…"
          : state === "closed"
            ? "Closed or not listed"
            : state === "failed"
              ? "Could not load. Try again"
              : ""}
      </small>
    </span>
  );
}
