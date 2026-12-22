// Stateless, read-only adapter for hosts without Python. Same wire format as app.py.
const gamma = "https://gamma-api.polymarket.com";
const data = "https://data-api.polymarket.com/v2";
const categories = {
  Sports: ["sports", "esports"],
  Crypto: ["crypto", "bitcoin", "ethereum"],
  Tech: ["tech", "ai", "big tech", "science"],
  Economy: ["economy", "finance", "fed", "business", "stocks"],
  Politics: ["politics", "elections", "geopolitics", "global elections"],
  Culture: ["culture", "pop culture", "movies", "music"],
};
const num = (v) =>
  (typeof v === "number" || (typeof v === "string" && v.trim())) &&
  Number.isFinite(Number(v))
    ? Number(v)
    : null;
function list(v) {
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  return Array.isArray(v) ? v : [];
}

export function summarize(raw, parent = raw?.events?.[0]) {
  if (
    !raw ||
    !/^\d+$/.test(raw.id) ||
    raw.closed ||
    raw.active === false ||
    typeof raw.question !== "string" ||
    !raw.question.trim()
  )
    return;
  const outcomes = list(raw.outcomes),
    probability = num(list(raw.outcomePrices)[0]);
  if (
    outcomes.length !== 2 ||
    outcomes.some((x) => typeof x !== "string" || !x.trim()) ||
    probability === null ||
    probability < 0 ||
    probability > 1
  )
    return;
  const token = String(list(raw.clobTokenIds)[0]);
  const tags = new Set(
    list(raw.tags ?? parent?.tags).map((t) =>
      String(t?.label ?? "").toLowerCase(),
    ),
  );
  const category =
    Object.keys(categories).find((name) =>
      categories[name].some((tag) => tags.has(tag)),
    ) ?? "Other";
  const image = String(raw.icon || raw.image || "");
  const end = Date.parse(raw.endDate);
  return {
    id: String(raw.id),
    question: raw.question.trim(),
    outcomes,
    probability,
    category,
    image: image.startsWith(
      "https://polymarket-upload.s3.us-east-2.amazonaws.com/",
    )
      ? image
      : "",
    event: parent?.slug ?? "",
    condition: raw.conditionId ?? "",
    rules: typeof raw.description === "string" ? raw.description : "",
    token: /^\d+$/.test(token) ? token : null,
    end: Number.isFinite(end) ? Math.floor(end / 1000) : null,
    volume: num(raw.volumeNum ?? raw.volume) ?? 0,
    volume24h: num(raw.volume24hr) ?? 0,
    liquidity: num(raw.liquidityNum ?? raw.liquidity) ?? 0,
    change24h: num(raw.oneDayPriceChange),
    change7d: num(raw.oneWeekPriceChange),
    bid: num(raw.bestBid),
    ask: num(raw.bestAsk),
  };
}

async function remote(path, params, signal) {
  const url = new URL(path);
  url.search = new URLSearchParams(params);
  const timeout = AbortSignal.timeout(12000);
  const res = await fetch(url, {
    signal:
      signal && AbortSignal.any ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw Error(url.pathname + " returned " + res.status);
  return res.json();
}

// Cache resolved values only. Worker request streams cannot cross isolate request contexts.
const memory = new Map();
function put(key, value, ttl) {
  if (memory.size >= 850) memory.delete(memory.keys().next().value);
  memory.set(key, { value, until: Date.now() + 1000 * ttl });
  return value;
}
async function cached(key, ttl, load) {
  const hit = memory.get(key);
  if (hit && Date.now() < hit.until) return hit.value;
  return put(key, await load(), ttl);
}
function ranked(rows) {
  const unique = new Map();
  for (const m of rows) if (m) unique.set(m.id, m);
  return [...unique.values()].sort((a, b) => b.volume24h - a.volume24h);
}
const sampleView = (s) => ({
  source: "sample",
  timestamp: s.timestamp,
  markets: s.markets,
});
async function overview(sample, signal) {
  try {
    return await cached("overview", 120, async () => {
      const results = await Promise.allSettled(
        [
          ["volumeNum", 0],
          ["volume24hr", 0],
          ["volume24hr", 100],
        ].map(([order, offset]) =>
          remote(
            gamma + "/markets",
            {
              active: true,
              closed: false,
              order,
              offset,
              limit: 100,
              ascending: false,
              include_tag: true,
            },
            signal,
          ),
        ),
      );
      signal?.throwIfAborted();
      const markets = ranked(
        results
          .flatMap((r) => (r.status === "fulfilled" ? list(r.value) : []))
          .map((row) => summarize(row)),
      );
      if (!markets.length) throw Error("No live markets");
      for (const market of markets) put("id:" + market.id, market, 120);
      return {
        source: "live",
        timestamp: Math.floor(Date.now() / 1000),
        markets,
        partial: results.some((r) => r.status === "rejected"),
      };
    });
  } catch {
    signal?.throwIfAborted();
    const stale = memory.get("overview")?.value;
    return stale ? { ...stale, source: "cached" } : sampleView(await sample());
  }
}
function lookup(id, signal) {
  return cached("id:" + id, 120, async () => {
    const rows = await remote(
      gamma + "/markets",
      { id, include_tag: true },
      signal,
    );
    return summarize(list(rows).find((m) => String(m.id) === id)) ?? null;
  });
}
async function search(q, signal) {
  const payload = await remote(
    gamma + "/public-search",
    {
      q,
      events_status: "active",
      limit_per_type: 10,
    },
    signal,
  );
  const rows = ranked(
    list(payload.events)
      .filter((e) => !e.closed)
      .flatMap((e) => list(e.markets).map((m) => summarize(m, e))),
  ).slice(0, 100);
  for (const m of rows) put("id:" + m.id, m, 120);
  return rows;
}
export function normalizeHistory(payload) {
  if (!Array.isArray(payload.data)) throw Error("Invalid history");
  const points = new Map();
  for (const row of payload.data) {
    const t = num(row?.timestamp),
      p = num(row?.price);
    if (t > 0 && t < 1e11 && p !== null && p >= 0 && p <= 1)
      points.set(Math.trunc(t), p);
  }
  return [...points].sort((a, b) => a[0] - b[0]);
}
async function detail(m, kind, signal) {
  if (kind === "history" || kind === "intraday") {
    if (!m.token) return [];
    return normalizeHistory(
      await remote(
        data + "/prices-history",
        {
          tokenId: m.token,
          interval: kind === "intraday" ? "1d" : "1m",
          bucketSeconds: kind === "intraday" ? 300 : 3600,
          limit: 1000,
        },
        signal,
      ),
    );
  }
  if (kind === "book") {
    const b = await remote(
      "https://clob.polymarket.com/book",
      {
        token_id: m.token,
      },
      signal,
    );
    const timestamp = num(b.timestamp);
    if (
      !(timestamp > 0 && timestamp < 1e14) ||
      !Array.isArray(b.bids) ||
      !Array.isArray(b.asks)
    )
      throw Error("Invalid order book");
    const levels = (rows, sign) =>
      list(rows)
        .map((r) => [num(r?.price), num(r?.size)])
        .filter(([p, s]) => p > 0 && p <= 1 && s > 0)
        .sort((a, b) => sign * (a[0] - b[0]))
        .slice(0, 10);
    return {
      bids: levels(b.bids, -1),
      asks: levels(b.asks, 1),
      timestamp: Math.floor(timestamp / 1000),
    };
  }
  const payload = await remote(
    data + "/trades",
    {
      conditionId: m.condition,
      limit: 30,
    },
    signal,
  );
  return list(payload.data)
    .filter(
      (r) =>
        r.condition_id === m.condition &&
        num(r.price) !== null &&
        r.price >= 0 &&
        r.price <= 1 &&
        num(r.size) > 0 &&
        num(r.timestamp) > 0,
    )
    .map((r) => ({
      price: Number(r.price),
      timestamp: Number(r.timestamp),
      size: Number(r.size),
      side: r.side,
      outcome: r.outcome,
    }))
    .sort((a, b) => b.timestamp - a.timestamp);
}

export async function api(url, source, signal) {
  const sample = typeof source === "function" ? source : () => source;
  const path = url.pathname.slice("/api/markets".length);
  const demo = url.searchParams.get("sample") === "true";
  const fail = (status) =>
    Response.json({ error: "Market data unavailable" }, { status });
  const json = (value, ttl = 0) =>
    Response.json(value, {
      headers: { "Cache-Control": ttl ? "public, max-age=" + ttl : "no-store" },
    });
  try {
    if (!path)
      return json(
        demo ? sampleView(await sample()) : await overview(sample, signal),
      );
    if (path === "/search") {
      const q = url.searchParams.get("q")?.trim();
      if (!q || q.length < 2 || q.length > 80) return fail(422);
      return json(await cached("q:" + q, 90, () => search(q, signal)));
    }
    const match = path.match(/^\/(\d{1,20})(?:\/(history|book|trades))?$/);
    if (!match) return fail(404);
    const [, id, kind] = match;
    if (demo && kind === "history")
      return json((await sample()).histories[id] ?? []);
    const market = await lookup(id, signal);
    if (!market) return fail(404);
    if (!kind) return json(market);
    if (
      (kind === "book" && !market.token) ||
      (kind === "trades" && !market.condition)
    )
      return fail(404);
    const mode =
      kind === "history" && url.searchParams.get("intraday") === "true"
        ? "intraday"
        : kind;
    return json(
      await cached(
        id + ":" + mode,
        { history: 300, intraday: 60, book: 10, trades: 15 }[mode],
        () => detail(market, mode, signal),
      ),
      mode === "history" ? 60 : 0,
    );
  } catch (err) {
    signal?.throwIfAborted();
    console.error("Feed error", err.message);
    return fail(502);
  }
}
