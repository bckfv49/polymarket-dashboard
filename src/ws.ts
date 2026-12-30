import { useLayoutEffect, useState, useSyncExternalStore } from "react";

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
  updatedAt: number | null;
  /** Time of the last trade, in seconds. */
  tradeAt: number | null;
  /** Latest exchange timestamp in ms. Survives a disconnect to reject older snapshots. */
  eventAt: number | null;
}

const emptyState: LiveQuote = {
  connected: false,
  bid: null,
  ask: null,
  lastPrice: null,
  bids: null,
  asks: null,
  updatedAt: null,
  tradeAt: null,
  eventAt: null,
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

export interface LiveSource {
  get: () => LiveQuote;
  subscribe: (notify: () => void) => () => void;
}

function createSource() {
  let value = emptyState;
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
  const [source] = useState(createSource);

  useLayoutEffect(() => {
    source.set(emptyState);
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
    let trade: Pick<LiveQuote, "lastPrice" | "tradeAt"> | null = null;
    let eventAt: number | null = null;
    // Keep all levels so deleting the best quote promotes the next level into the top 20.
    let book: {
      bids: [number, number][];
      asks: [number, number][];
      epoch: unknown;
      seq: number | null;
    } | null = null;

    function publish() {
      cancelPendingPublish();
      if (closed || (!book && !trade)) return;
      healthySince ??= Date.now();
      publishedAt = performance.now();
      let next: LiveQuote = { ...source.get(), ...trade, connected: true };
      if (book) {
        const bids = book.bids.slice(0, 20);
        const asks = book.asks.slice(0, 20);
        next = {
          ...next,
          bids,
          asks,
          bid: bids[0]?.[0] ?? null,
          ask: asks[0]?.[0] ?? null,
          updatedAt: Math.floor(Date.now() / 1000),
          eventAt,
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

    function noteEventTime(value: unknown) {
      const stamp = quoteNumber(value);
      if (stamp > 0 && stamp < 1e14) eventAt = Math.max(eventAt ?? 0, stamp);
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
        if (
          book?.seq != null &&
          seq !== null &&
          msg.epoch === book.epoch &&
          seq <= book.seq
        )
          return;
        book = { bids, asks, epoch: msg.epoch, seq };
        noteEventTime(msg.timestamp);
        schedulePublish();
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
          const numbered = typeof item.seq === "number";
          if (book.seq !== null) {
            if (numbered && item.epoch === book.epoch && item.seq <= book.seq)
              continue;
            if (
              !numbered ||
              item.epoch !== book.epoch ||
              item.seq !== book.seq + 1
            ) {
              disconnect();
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
          noteEventTime(msg.timestamp);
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
        if (changed) schedulePublish();
        return;
      }

      if (eventType === "last_trade_price") {
        const p = quoteNumber(msg.price);
        const stamp = quoteNumber(msg.timestamp);
        if (Number.isFinite(p) && p >= 0 && p <= 1) {
          trade = {
            lastPrice: p,
            tradeAt: Math.floor(
              (stamp > 0 && stamp < 1e14 ? stamp : Date.now()) / 1000,
            ),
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
      if (
        socket &&
        (socket.readyState === WebSocket.OPEN ||
          socket.readyState === WebSocket.CONNECTING)
      ) {
        socket.close();
      }
    }

    function disconnect() {
      // A handshake alone does not mean the stream has recovered.
      if (healthySince !== null && Date.now() - healthySince >= 30000)
        retryDelay = 1000;
      teardownSocket();
      source.set({ ...emptyState, eventAt });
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
        source.set({ ...emptyState, eventAt });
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
    connect();
    return () => {
      closed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      teardownSocket();
    };
  }, [source, tokenId, enabled]);

  return source;
}
