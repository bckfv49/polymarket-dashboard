import { useLayoutEffect, useRef, useState } from "react";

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

function quoteNumber(value: unknown): number {
  if (typeof value === "number") return value;
  return typeof value === "string" && value.trim() ? Number(value) : NaN;
}

function parseLevels(rows: unknown, desc: boolean): [number, number][] | null {
  if (!Array.isArray(rows)) return null;
  const out: [number, number][] = [];
  for (const item of rows) {
    if (!item || typeof item !== "object") continue;
    const raw = item as { price?: unknown; size?: unknown };
    const p = quoteNumber(raw.price);
    const s = quoteNumber(raw.size);
    if (Number.isFinite(p) && p > 0 && p <= 1 && Number.isFinite(s) && s > 0) {
      out.push([p, s]);
    }
  }
  out.sort((a, b) => (desc ? b[0] - a[0] : a[0] - b[0]));
  return out;
}

export function useLiveQuote(
  tokenId: string | null | undefined,
  enabled: boolean,
): LiveQuote {
  const [state, setState] = useState<LiveQuote>(emptyState);
  const lastPriceRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | undefined>(undefined);

  useLayoutEffect(() => {
    setState(emptyState);
    lastPriceRef.current = null;
    if (!enabled || !tokenId || typeof WebSocket === "undefined") return;

    let closed = false;
    let attempts = 0;
    let resyncing = false;
    let ws: WebSocket | null = null;
    let pingTimer: number | undefined;
    let retryTimer: number | undefined;
    let flushFrame: number | undefined;
    // Keep all levels so deleting the best quote promotes the next level into the top 20.
    let book: {
      bids: [number, number][];
      asks: [number, number][];
      epoch: unknown;
      seq: number | null;
    } | null = null;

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

    function publishBook() {
      flushFrame = undefined;
      if (closed || !book) return;
      const bids = book.bids.slice(0, 20);
      const asks = book.asks.slice(0, 20);
      const bid = bids[0]?.[0] ?? null;
      const ask = asks[0]?.[0] ?? null;
      const flash =
        bid !== null && ask !== null ? triggerFlash((bid + ask) / 2) : null;
      setState((cur) => ({
        ...cur,
        connected: true,
        bids,
        asks,
        bid,
        ask,
        updatedAt: Math.floor(Date.now() / 1000),
        flash: flash ?? cur.flash,
      }));
    }

    function schedulePublishBook() {
      if (flushFrame !== undefined) return;
      if (typeof window.requestAnimationFrame === "function") {
        flushFrame = window.requestAnimationFrame(publishBook);
      } else {
        publishBook();
      }
    }

    function cancelPendingPublish() {
      if (flushFrame !== undefined) {
        window.cancelAnimationFrame(flushFrame);
        flushFrame = undefined;
      }
    }

    function applyEvent(msg: Record<string, unknown>, socket: WebSocket) {
      const asset = msg.asset_id ?? msg.assetId;
      if (asset && String(asset) !== tokenId) return;

      const eventType = msg.event_type;
      if (
        eventType === "book" ||
        (Array.isArray(msg.bids) && Array.isArray(msg.asks))
      ) {
        const bids = parseLevels(msg.bids, true);
        const asks = parseLevels(msg.asks, false);
        if (!bids || !asks) return;
        book = {
          bids,
          asks,
          epoch: msg.epoch,
          seq: typeof msg.seq === "number" ? msg.seq : null,
        };
        cancelPendingPublish();
        publishBook();
        return;
      }

      if (
        eventType === "price_change" &&
        Array.isArray(msg.price_changes) &&
        book
      ) {
        let changed = false;
        for (const item of msg.price_changes) {
          if (!item || (item.asset_id && String(item.asset_id) !== tokenId))
            continue;
          if (typeof item.seq === "number") {
            if (book.seq !== null) {
              if (item.epoch === book.epoch && item.seq <= book.seq) continue;
              if (item.epoch !== book.epoch || item.seq !== book.seq + 1) {
                book = null;
                cancelPendingPublish();
                resyncing = true;
                setState(emptyState);
                socket.close();
                return;
              }
            }
            book.epoch = item.epoch;
            book.seq = item.seq;
          }
          const price = quoteNumber(item.price);
          const size = quoteNumber(item.size);
          if (!(price > 0 && price <= 1) || !Number.isFinite(size) || size < 0)
            continue;
          if (item.side !== "BUY" && item.side !== "SELL") continue;
          const bid = item.side === "BUY";
          const levels: [number, number][] = bid ? book.bids : book.asks;
          const at = levels.findIndex(([p]) => (bid ? p <= price : p >= price));
          const index = at < 0 ? levels.length : at;
          const exists = levels[index]?.[0] === price;
          if (size === 0) {
            if (!exists) continue;
            levels.splice(index, 1);
          } else {
            levels.splice(index, exists ? 1 : 0, [price, size]);
          }
          if (index < 20) changed = true;
        }
        if (changed) schedulePublishBook();
        return;
      }

      if (eventType === "last_trade_price") {
        const p = quoteNumber(msg.price);
        if (Number.isFinite(p) && p >= 0 && p <= 1) {
          const flash = triggerFlash(p);
          setState((cur) => ({
            ...cur,
            connected: true,
            lastPrice: p,
            flash: flash ?? cur.flash,
          }));
        }
      }
    }

    function teardownSocket() {
      window.clearInterval(pingTimer);
      window.clearTimeout(retryTimer);
      cancelPendingPublish();
      const socket = ws;
      ws = null;
      book = null;
      lastPriceRef.current = null;
      if (
        socket &&
        (socket.readyState === WebSocket.OPEN ||
          socket.readyState === WebSocket.CONNECTING)
      ) {
        socket.close();
      }
    }

    function connect() {
      if (closed || document.hidden) return;
      window.clearTimeout(retryTimer);
      let socket: WebSocket;
      try {
        socket = new WebSocket(CLOB_WS);
      } catch {
        return;
      }
      ws = socket;
      socket.addEventListener("open", () => {
        if (closed || ws !== socket) return;
        attempts = 0;
        resyncing = false;
        socket.send(JSON.stringify({ assets_ids: [tokenId], type: "market" }));
        pingTimer = window.setInterval(() => {
          if (ws === socket && socket.readyState === WebSocket.OPEN)
            socket.send("PING");
        }, 10000);
      });
      socket.addEventListener("message", (event) => {
        if (
          closed ||
          ws !== socket ||
          typeof event.data !== "string" ||
          event.data === "PONG"
        )
          return;
        try {
          const parsed = JSON.parse(event.data);
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              if (ws !== socket) break;
              if (item && typeof item === "object")
                applyEvent(item as Record<string, unknown>, socket);
            }
          } else if (parsed && typeof parsed === "object") {
            applyEvent(parsed as Record<string, unknown>, socket);
          }
        } catch {
          /* Ignore non-JSON frames */
        }
      });
      socket.addEventListener("close", () => {
        if (ws !== socket) return;
        ws = null;
        window.clearInterval(pingTimer);
        cancelPendingPublish();
        if (closed) return;
        book = null;
        lastPriceRef.current = null;
        setState(emptyState);
        if (document.hidden) return;
        if (resyncing) {
          resyncing = false;
          retryTimer = window.setTimeout(connect, 150);
          return;
        }
        if (attempts < 8) {
          const delay = Math.min(30000, 1000 * 2 ** Math.min(attempts, 5));
          attempts += 1;
          retryTimer = window.setTimeout(connect, delay);
        }
      });
      socket.addEventListener("error", () => {
        if (ws === socket) socket.close();
      });
    }

    function onVisibility() {
      if (closed) return;
      if (document.hidden) {
        teardownSocket();
        setState(emptyState);
      } else if (!ws) {
        attempts = 0;
        connect();
      }
    }

    function onOnline() {
      if (closed || document.hidden || ws) return;
      attempts = 0;
      connect();
    }

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    connect();
    return () => {
      closed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.clearTimeout(flashTimerRef.current);
      teardownSocket();
    };
  }, [tokenId, enabled]);

  return state;
}
