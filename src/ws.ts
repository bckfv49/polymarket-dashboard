import { useEffect, useRef, useState } from "react";

const CLOB_WS = "wss://ws-subscriptions-clob.polymarket.com/ws/market";

export interface LiveQuote {
  connected: boolean;
  bid: number | null;
  ask: number | null;
  lastPrice: number | null;
  bids: [number, number][] | null;
  asks: [number, number][] | null;
  updatedAt: number | null;
  flash: "up" | "down" | null;
}

const emptyState: LiveQuote = {
  connected: false,
  bid: null,
  ask: null,
  lastPrice: null,
  bids: null,
  asks: null,
  updatedAt: null,
  flash: null,
};

function parseLevels(rows: unknown, desc: boolean): [number, number][] | null {
  if (!Array.isArray(rows)) return null;
  const out: [number, number][] = [];
  for (const item of rows) {
    if (!item || typeof item !== "object") continue;
    const raw = item as { price?: unknown; size?: unknown };
    const p = Number(raw.price);
    const s = Number(raw.size);
    if (Number.isFinite(p) && p > 0 && p <= 1 && Number.isFinite(s) && s > 0) {
      out.push([p, s]);
    }
  }
  out.sort((a, b) => (desc ? b[0] - a[0] : a[0] - b[0]));
  return out.slice(0, 20);
}

export function useLiveQuote(
  tokenId: string | null | undefined,
  enabled: boolean,
): LiveQuote {
  const [state, setState] = useState<LiveQuote>(emptyState);
  const lastPriceRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    setState(emptyState);
    lastPriceRef.current = null;
    if (!enabled || !tokenId || typeof WebSocket === "undefined") return;

    let closed = false;
    let attempts = 0;
    let ws: WebSocket | null = null;
    let pingTimer: number | undefined;
    let retryTimer: number | undefined;

    function triggerFlash(nextPrice: number) {
      const prev = lastPriceRef.current;
      lastPriceRef.current = nextPrice;
      if (prev === null || Math.abs(nextPrice - prev) < 1e-6) return null;
      window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = window.setTimeout(() => {
        setState((cur) => (cur.flash ? { ...cur, flash: null } : cur));
      }, 420);
      return nextPrice > prev ? "up" : "down";
    }

    function applyEvent(msg: Record<string, unknown>) {
      const asset = msg.asset_id ?? msg.assetId;
      if (asset && String(asset) !== tokenId) return;

      const eventType = String(msg.event_type ?? "");
      if (
        eventType === "book" ||
        Array.isArray(msg.bids) ||
        Array.isArray(msg.asks)
      ) {
        const bids = parseLevels(msg.bids, true);
        const asks = parseLevels(msg.asks, false);
        const topBid = bids?.[0]?.[0] ?? null;
        const topAsk = asks?.[0]?.[0] ?? null;
        const mid =
          topBid !== null && topAsk !== null
            ? (topBid + topAsk) / 2
            : (topBid ?? topAsk);
        const flash = mid !== null ? triggerFlash(mid) : null;
        setState((cur) => ({
          ...cur,
          connected: true,
          bids: bids ?? cur.bids,
          asks: asks ?? cur.asks,
          bid: topBid ?? cur.bid,
          ask: topAsk ?? cur.ask,
          updatedAt: Math.floor(Date.now() / 1000),
          flash: flash ?? cur.flash,
        }));
        return;
      }

      if (eventType === "price_change" && Array.isArray(msg.price_changes)) {
        for (const ch of msg.price_changes) {
          if (!ch || typeof ch !== "object") continue;
          const item = ch as Record<string, unknown>;
          if (item.asset_id && String(item.asset_id) !== tokenId) continue;
          const bestBid = Number(item.best_bid);
          const bestAsk = Number(item.best_ask);
          const price = Number(item.price);
          const validBid =
            Number.isFinite(bestBid) && bestBid > 0 && bestBid < 1
              ? bestBid
              : null;
          const validAsk =
            Number.isFinite(bestAsk) && bestAsk > 0 && bestAsk < 1
              ? bestAsk
              : null;
          const ref =
            validBid !== null && validAsk !== null
              ? (validBid + validAsk) / 2
              : Number.isFinite(price) && price > 0 && price < 1
                ? price
                : null;
          const flash = ref !== null ? triggerFlash(ref) : null;
          setState((cur) => ({
            ...cur,
            connected: true,
            bid: validBid ?? cur.bid,
            ask: validAsk ?? cur.ask,
            updatedAt: Math.floor(Date.now() / 1000),
            flash: flash ?? cur.flash,
          }));
        }
        return;
      }

      if (eventType === "last_trade_price") {
        const p = Number(msg.price);
        if (Number.isFinite(p) && p >= 0 && p <= 1) {
          const flash = triggerFlash(p);
          setState((cur) => ({
            ...cur,
            connected: true,
            lastPrice: p,
            updatedAt: Math.floor(Date.now() / 1000),
            flash: flash ?? cur.flash,
          }));
        }
      }
    }

    function connect() {
      if (closed) return;
      try {
        ws = new WebSocket(CLOB_WS);
      } catch {
        return;
      }
      ws.addEventListener("open", () => {
        if (closed || !ws) return;
        attempts = 0;
        ws.send(JSON.stringify({ assets_ids: [tokenId], type: "market" }));
        setState((cur) => ({ ...cur, connected: true }));
        pingTimer = window.setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) ws.send("PING");
        }, 10000);
      });
      ws.addEventListener("message", (event) => {
        if (closed || typeof event.data !== "string" || event.data === "PONG")
          return;
        try {
          const parsed = JSON.parse(event.data);
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              if (item && typeof item === "object")
                applyEvent(item as Record<string, unknown>);
            }
          } else if (parsed && typeof parsed === "object") {
            applyEvent(parsed as Record<string, unknown>);
          }
        } catch {
          /* Ignore non-JSON frames */
        }
      });
      ws.addEventListener("close", () => {
        window.clearInterval(pingTimer);
        if (closed) return;
        setState((cur) => ({ ...cur, connected: false }));
        if (attempts < 3) {
          attempts += 1;
          retryTimer = window.setTimeout(connect, 1500 * attempts);
        }
      });
      ws.addEventListener("error", () => {
        ws?.close();
      });
    }

    connect();
    return () => {
      closed = true;
      window.clearInterval(pingTimer);
      window.clearTimeout(retryTimer);
      window.clearTimeout(flashTimerRef.current);
      if (
        ws &&
        (ws.readyState === WebSocket.OPEN ||
          ws.readyState === WebSocket.CONNECTING)
      ) {
        ws.close();
      }
    };
  }, [tokenId, enabled]);

  return state;
}
