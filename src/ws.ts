import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";

const CLOB_WS = "wss://ws-subscriptions-clob.polymarket.com/ws/market";
const IDLE_TIMEOUT_MS = 25_000;
// Busy books change dozens of times a second. Nobody reads faster than this.
const PUBLISH_MS = 220;

export interface LiveQuote {
  connected: boolean;
  bid: number | null;
  ask: number | null;
  lastPrice: number | null;
  bids: [number, number][] | null;
  asks: [number, number][] | null;
  /** When this device published the latest book update, in ms. */
  bookUpdatedAtMs: number | null;
  /** Exchange time of the book above, in ms. */
  bookEventAtMs: number | null;
  /** When this device published the current best bid and ask, in ms. */
  topUpdatedAtMs: number | null;
  /** Exchange time of the best bid and ask. Deeper changes do not renew it. */
  topEventAtMs: number | null;
  /** When this device published the last trade, in ms. */
  tradeUpdatedAtMs: number | null;
  /** Exchange time of the last trade, in ms. */
  tradeEventAtMs: number | null;
}

const emptyState: LiveQuote = {
  connected: false,
  bid: null,
  ask: null,
  lastPrice: null,
  bids: null,
  asks: null,
  bookUpdatedAtMs: null,
  bookEventAtMs: null,
  topUpdatedAtMs: null,
  topEventAtMs: null,
  tradeUpdatedAtMs: null,
  tradeEventAtMs: null,
};

function quoteNumber(value: unknown): number {
  if (typeof value === "number") return value;
  return typeof value === "string" && value.trim() ? Number(value) : NaN;
}

function eventTime(value: unknown) {
  const stamp = quoteNumber(value);
  return stamp > 0 && stamp < 1e14 ? stamp : null;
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

export interface LiveSource {
  get: () => LiveQuote;
  subscribe: (notify: () => void) => () => void;
  /** The newest book time accepted from any feed, in ms. Older books are refused. */
  floor: () => number;
  /** Reports a book accepted from another feed. An older streamed one is dropped. */
  advanceFloor: (eventAtMs: number) => void;
}

function createSource(floor: { atMs: number }) {
  let value = emptyState;
  let onOvertaken: (() => void) | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: LiveQuote) {
      if (next === value) return;
      value = next;
      listeners.forEach((notify) => notify());
    },
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    floor: () => floor.atMs,
    advanceFloor(eventAtMs: number) {
      if (eventAtMs <= floor.atMs) return;
      floor.atMs = eventAtMs;
      onOvertaken?.();
    },
    setOnOvertaken(callback: (() => void) | null) {
      onOvertaken = callback;
    },
  };
}

/** Re-renders the calling component on every published tick. */
export const useLive = (source: LiveSource) =>
  useSyncExternalStore(source.subscribe, source.get);

/** Streams one contract. The caller itself does not re-render on ticks. */
export function useLiveSource(
  tokenId: string | null | undefined,
  enabled: boolean,
): LiveSource {
  // A source belongs to one contract. Switching starts from an empty one in the
  // same render, so no price can be read under another market's name.
  // Only the floor outlives a pause.
  const floor = useMemo(() => ({ atMs: 0 }), [tokenId]);
  const source = useMemo(() => createSource(floor), [floor, enabled]);

  useLayoutEffect(() => {
    if (!enabled || !tokenId || typeof WebSocket === "undefined") return;

    let closed = false;
    let retryDelay = 1000;
    let healthySince: number | null = null;
    let ws: WebSocket | null = null;
    let pingTimer: number | undefined;
    let idleTimer: number | undefined;
    let retryTimer: number | undefined;
    let publishTimer: number | undefined;
    let publishedAt = -Infinity;
    let trade: Pick<
      LiveQuote,
      "lastPrice" | "tradeUpdatedAtMs" | "tradeEventAtMs"
    > | null = null;
    let outdatedSnapshot = false;
    // Keep all levels so deleting the best quote promotes the next level into the top 20.
    let book: {
      bids: [number, number][];
      asks: [number, number][];
      epoch: unknown;
      seq: number | null;
      updatedAtMs: number | null;
      eventAtMs: number | null;
      topUpdatedAtMs: number | null;
      topEventAtMs: number | null;
    } | null = null;

    // Another feed has shown a newer book. Changes cannot repair the old one.
    function dropOvertakenBook() {
      if (!book) return;
      book = null;
      outdatedSnapshot = true;
      if (!trade) cancelPendingPublish();
    }

    function publish() {
      cancelPendingPublish();
      if (closed || (!book && !trade)) return;
      healthySince ??= Date.now();
      publishedAt = performance.now();
      if (trade) trade.tradeUpdatedAtMs ??= Date.now();
      let next: LiveQuote = { ...source.get(), ...trade, connected: true };
      if (book) {
        book.updatedAtMs ??= Date.now();
        book.topUpdatedAtMs ??= Date.now();
        const bids = book.bids.slice(0, 20);
        const asks = book.asks.slice(0, 20);
        next = {
          ...next,
          bids,
          asks,
          bid: bids[0]?.[0] ?? null,
          ask: asks[0]?.[0] ?? null,
          bookUpdatedAtMs: book.updatedAtMs,
          bookEventAtMs: book.eventAtMs,
          topUpdatedAtMs: book.topUpdatedAtMs,
          topEventAtMs: book.topEventAtMs,
        };
      }
      source.set(next);
    }

    function schedulePublish() {
      if (publishTimer !== undefined) return;
      const wait = publishedAt + PUBLISH_MS - performance.now();
      if (wait <= 0) publish();
      else publishTimer = window.setTimeout(publish, wait);
    }

    function cancelPendingPublish() {
      window.clearTimeout(publishTimer);
      publishTimer = undefined;
    }

    function applyEvent(msg: Record<string, unknown>) {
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
        const seq = typeof msg.seq === "number" ? msg.seq : null;
        const eventAtMs = eventTime(msg.timestamp);
        if (
          book?.seq != null &&
          seq !== null &&
          msg.epoch === book.epoch &&
          seq <= book.seq
        )
          return;
        if (eventAtMs !== null && eventAtMs < floor.atMs) {
          outdatedSnapshot = true;
          return;
        }
        outdatedSnapshot = false;
        book = {
          bids,
          asks,
          epoch: msg.epoch,
          seq,
          updatedAtMs: null,
          eventAtMs,
          // A full book confirms the best prices even when they are the same.
          topUpdatedAtMs: null,
          topEventAtMs: eventAtMs,
        };
        floor.atMs = Math.max(floor.atMs, eventAtMs ?? 0);
        schedulePublish();
        return;
      }

      if (eventType === "price_change" && Array.isArray(msg.price_changes)) {
        const eventAtMs = eventTime(msg.timestamp);
        if (eventAtMs !== null && eventAtMs < floor.atMs) return;
        if (!book) {
          // The book moved on from a snapshot that was too old to use.
          if (outdatedSnapshot) resubscribe();
          return;
        }
        const bestBid = book.bids[0]?.[0];
        const bestAsk = book.asks[0]?.[0];
        let changed = false;
        for (const item of msg.price_changes) {
          if (!item || (item.asset_id && String(item.asset_id) !== tokenId))
            continue;
          const numbered = typeof item.seq === "number";
          if (book.seq !== null) {
            if (numbered && item.epoch === book.epoch && item.seq <= book.seq)
              continue;
            if (
              !numbered ||
              item.epoch !== book.epoch ||
              item.seq !== book.seq + 1
            ) {
              resubscribe();
              return;
            }
          }
          const price = quoteNumber(item.price);
          const size = quoteNumber(item.size);
          // Leave seq behind on a malformed delta. The next one then forces a resync.
          if (!(price > 0 && price <= 1) || !Number.isFinite(size) || size < 0)
            continue;
          if (item.side !== "BUY" && item.side !== "SELL") continue;
          if (numbered) {
            book.epoch = item.epoch;
            book.seq = item.seq;
          }
          if (eventAtMs !== null) {
            book.eventAtMs = eventAtMs;
            floor.atMs = eventAtMs;
          }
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
        if (book.bids[0]?.[0] !== bestBid || book.asks[0]?.[0] !== bestAsk) {
          book.topUpdatedAtMs = null;
          book.topEventAtMs = eventAtMs;
        }
        if (changed) {
          book.updatedAtMs = null;
          schedulePublish();
        }
        return;
      }

      if (eventType === "last_trade_price") {
        const p = quoteNumber(msg.price);
        if (Number.isFinite(p) && p >= 0 && p <= 1) {
          trade = {
            lastPrice: p,
            tradeUpdatedAtMs: null,
            tradeEventAtMs: eventTime(msg.timestamp) ?? Date.now(),
          };
          schedulePublish();
        }
      }
    }

    function teardownSocket() {
      window.clearInterval(pingTimer);
      window.clearTimeout(idleTimer);
      window.clearTimeout(retryTimer);
      cancelPendingPublish();
      publishedAt = -Infinity;
      healthySince = null;
      const socket = ws;
      ws = null;
      book = null;
      trade = null;
      outdatedSnapshot = false;
      if (
        socket &&
        (socket.readyState === WebSocket.OPEN ||
          socket.readyState === WebSocket.CONNECTING)
      ) {
        socket.close();
      }
    }

    // Only the book is unusable. The last trade is shown now, published or not.
    function resubscribe() {
      if (trade) trade.tradeUpdatedAtMs ??= Date.now();
      disconnect(trade);
    }

    function disconnect(lastTrade: typeof trade = null) {
      // A handshake alone does not mean the stream has recovered.
      if (healthySince !== null && Date.now() - healthySince >= 30000)
        retryDelay = 1000;
      teardownSocket();
      trade = lastTrade;
      source.set(trade ? { ...emptyState, ...trade } : emptyState);
      if (closed || document.hidden) return;
      retryTimer = window.setTimeout(connect, retryDelay);
      retryDelay = Math.min(30000, retryDelay * 2);
    }

    function connect() {
      if (closed || document.hidden || ws) return;
      window.clearTimeout(retryTimer);
      let socket: WebSocket;
      try {
        socket = new WebSocket(CLOB_WS);
      } catch {
        disconnect();
        return;
      }
      ws = socket;
      let lastReceivedAt: number;
      function checkSilence() {
        if (closed || ws !== socket) return;
        const remaining =
          IDLE_TIMEOUT_MS - (performance.now() - lastReceivedAt);
        if (remaining <= 0) {
          disconnect();
          return;
        }
        idleTimer = window.setTimeout(checkSilence, Math.ceil(remaining));
      }

      socket.addEventListener("open", () => {
        if (closed || ws !== socket) return;
        lastReceivedAt = performance.now();
        idleTimer = window.setTimeout(checkSilence, IDLE_TIMEOUT_MS);
        pingTimer = window.setInterval(() => {
          if (ws === socket && socket.readyState === WebSocket.OPEN)
            socket.send("PING");
        }, 10000);
        socket.send(JSON.stringify({ assets_ids: [tokenId], type: "market" }));
      });
      socket.addEventListener("message", (event) => {
        if (closed || ws !== socket) return;
        lastReceivedAt = performance.now();
        if (typeof event.data !== "string" || event.data === "PONG") return;
        try {
          const parsed = JSON.parse(event.data);
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              if (ws !== socket) break;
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
      const onDisconnect = () => {
        if (ws === socket) disconnect();
      };
      socket.addEventListener("close", onDisconnect);
      socket.addEventListener("error", onDisconnect);
    }

    function onVisibility() {
      if (closed) return;
      if (document.hidden) {
        teardownSocket();
        source.set(emptyState);
      } else if (!ws) {
        retryDelay = 1000;
        connect();
      }
    }

    function onOnline() {
      if (closed || document.hidden || ws) return;
      retryDelay = 1000;
      connect();
    }

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    source.setOnOvertaken(dropOvertakenBook);
    connect();
    return () => {
      closed = true;
      source.setOnOvertaken(null);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      teardownSocket();
    };
  }, [source, floor, tokenId, enabled]);

  return source;
}
