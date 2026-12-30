// Stateless, read-only adapter for hosts without Python. Same wire format as app.py.
const gamma = "https://gamma-api.polymarket.com";
const data = "https://data-api.polymarket.com/v2";
const polygonRpcs = [
  "https://polygon-bor-rpc.publicnode.com",
  "https://polygon.drpc.org",
];
const cashTokens = [
  "0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb",
  "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174",
  "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
];
const imageOrigin = "https://polymarket-upload.s3.us-east-2.amazonaws.com";
const imageHost = imageOrigin + "/";
const walletRe = /^0x[0-9a-fA-F]{40}$/;
const leaderboardPeriods = new Set(["DAY", "WEEK", "MONTH", "ALL"]);
const leaderboardCategories = new Set([
  "OVERALL",
  "POLITICS",
  "SPORTS",
  "CRYPTO",
  "CULTURE",
  "ECONOMICS",
  "TECH",
  "FINANCE",
  "WEATHER",
]);
const closedLimit = 150;
const leaderboardSorts = new Set(["PNL", "VOLUME"]);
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
// Shift the decimal point in the printed number, so 2.675 stays an exact tie.
function shift(n, digits) {
  const [mantissa, exponent = 0] = String(n).split("e");
  return Number(mantissa + "e" + (Number(exponent) + digits));
}
// Round half away from zero, keeping a missing metric distinct from zero.
export function rounded(v, digits) {
  const n = num(v);
  // Numbers this large have no fraction left to round.
  if (n === null || Math.abs(n) >= 1e15) return n;
  const size = shift(Math.round(shift(Math.abs(n), digits)), -digits);
  return n < 0 && size ? -size : size;
}
function count(v) {
  const n = num(v);
  return n === null ? null : Math.trunc(n);
}
// Same spellings as FastAPI's boolean query parameters. Undefined means invalid.
function flag(url, name) {
  const v = url.searchParams.get(name) ?? "false";
  if (/^(1|true|t|yes|y|on)$/i.test(v)) return true;
  if (/^(0|false|f|no|n|off)$/i.test(v)) return false;
}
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

function safeIcon(v) {
  const s = String(v || "");
  if (!s.startsWith(imageHost)) return "";
  try {
    return new URL(s).origin === imageOrigin ? s : "";
  } catch {
    return "";
  }
}
function cleanWallet(v) {
  const s = String(v || "").trim();
  return walletRe.test(s) ? s.toLowerCase() : "";
}
function traderLabel(name, pseudonym, wallet) {
  for (const candidate of [name, pseudonym]) {
    const text = String(candidate || "").trim();
    if (text && !text.toLowerCase().startsWith("0x")) return text.slice(0, 40);
  }
  return wallet ? wallet.slice(0, 6) + "…" + wallet.slice(-4) : "Anonymous";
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
  const rawTags = list(raw.tags);
  const tags = new Set(
    (rawTags.length ? rawTags : list(parent?.tags)).map((t) =>
      String(t?.label ?? "").toLowerCase(),
    ),
  );
  const category =
    Object.keys(categories).find((name) =>
      categories[name].some((tag) => tags.has(tag)),
    ) ?? "Other";
  const end = Date.parse(raw.endDate);
  return {
    id: String(raw.id),
    question: raw.question.trim(),
    outcomes,
    probability,
    category,
    image: safeIcon(raw.icon || raw.image),
    event: String(parent?.slug || ""),
    condition: String(raw.conditionId || ""),
    rules: String(raw.description || ""),
    token: /^\d+$/.test(token) ? token : null,
    end: Number.isFinite(end) ? Math.floor(end / 1000) : null,
    volume: num(raw.volumeNum) ?? num(raw.volume) ?? 0,
    volume24h: num(raw.volume24hr) ?? 0,
    volume7d: num(raw.volume1wk) ?? 0,
    liquidity: num(raw.liquidityNum) ?? num(raw.liquidity) ?? 0,
    change1h: num(raw.oneHourPriceChange),
    change24h: num(raw.oneDayPriceChange),
    change7d: num(raw.oneWeekPriceChange),
    negRisk: Boolean(raw.negRisk),
    bid: num(raw.bestBid),
    ask: num(raw.bestAsk),
  };
}

const requestTimeout = 12_000;
async function remote(path, params, signal, timeoutMs = requestTimeout) {
  signal?.throwIfAborted();
  if (timeoutMs <= 0) throw Error("Feed request timed out");
  const url = new URL(path);
  url.search = new URLSearchParams(params);
  const timeout = AbortSignal.timeout(timeoutMs);
  const res = await fetch(url, {
    signal:
      signal && AbortSignal.any ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { Accept: "application/json" },
    cache: url.pathname === "/book" ? "no-store" : undefined,
  });
  if (!res.ok) throw Error(url.pathname + " returned " + res.status);
  return res.json();
}

const memory = new Map();
const pending = new Map();
let lastOverview = null;
let overviewUpdates = 0;
let overviewRetryAt = 0;

function put(key, value, ttl) {
  memory.delete(key);
  if (memory.size >= 850) {
    const now = Date.now();
    for (const [k, entry] of memory) {
      if (now >= entry.until) memory.delete(k);
    }
    if (memory.size >= 850) memory.delete(memory.keys().next().value);
  }
  memory.set(key, { value, until: Date.now() + 1000 * ttl });
  return value;
}

function fresh(key) {
  const hit = memory.get(key);
  if (!hit) return undefined;
  if (Date.now() < hit.until) {
    memory.delete(key);
    memory.set(key, hit);
    return hit.value;
  }
  memory.delete(key);
  return undefined;
}

async function cached(key, ttl, signal, load) {
  signal?.throwIfAborted();
  const hit = fresh(key);
  if (hit !== undefined) return hit;

  async function read(sharedSignal) {
    const value = await load(sharedSignal);
    sharedSignal?.throwIfAborted();
    if (!ttl || (key.startsWith("profile:") && value.partial)) return value;
    return put(key, value, ttl);
  }

  // Only Pages supplies subscriber signals. Worker requests must never share live I/O.
  // An uncached feed isn't shared either: a request in flight can predate the reader's disconnect.
  if (!signal || !ttl) return read(signal);
  let job = pending.get(key);
  if (!job) {
    const controller = new AbortController();
    const promise = read(controller.signal)
      .catch((error) => {
        controller.abort();
        throw error;
      })
      .finally(() => {
        if (pending.get(key) === job) pending.delete(key);
      });
    job = { controller, promise, readers: 0 };
    pending.set(key, job);
  }
  job.readers++;
  return new Promise((resolve, reject) => {
    const abort = () => {
      if (--job.readers === 0 && pending.get(key) === job) {
        pending.delete(key);
        job.controller.abort();
      }
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    job.promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

function ranked(rows) {
  const unique = new Map();
  for (const m of rows) if (m) unique.set(m.id, m);
  return [...unique.values()].sort((a, b) => b.volume24h - a.volume24h);
}
const seconds = () => Math.floor(Date.now() / 1000);
const sampleView = (s) => ({
  source: "sample",
  timestamp: s.timestamp,
  markets: s.markets,
});
async function overview(sample, signal) {
  const fallback = async () =>
    lastOverview
      ? { ...lastOverview, source: "cached" }
      : sampleView(await sample());
  const current = fresh("overview");
  if (current !== undefined) return current;
  if (Date.now() < overviewRetryAt) return fallback();
  const updates = overviewUpdates;
  try {
    return await cached("overview", 120, signal, async (signal) => {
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
      const timestamp = seconds();
      for (const market of markets)
        put("id:" + market.id, { ...market, asOf: timestamp }, 120);
      const result = {
        source: "live",
        timestamp,
        markets,
        partial: results.some(
          (r) => r.status === "rejected" || !Array.isArray(r.value),
        ),
      };
      lastOverview = result;
      overviewUpdates++;
      return result;
    });
  } catch {
    signal?.throwIfAborted();
    // Another request may have succeeded while this one was failing.
    if (updates !== overviewUpdates) return fresh("overview") ?? fallback();
    overviewRetryAt = Date.now() + 30_000;
    return fallback();
  }
}
function lookup(id, signal) {
  return cached("id:" + id, 120, signal, async (signal) => {
    const rows = await remote(
      gamma + "/markets",
      { id, include_tag: true },
      signal,
    );
    if (!Array.isArray(rows)) throw Error("Invalid market response");
    const row = summarize(rows.find((m) => String(m?.id) === id));
    return row ? { ...row, asOf: seconds() } : null;
  });
}
function lookupCondition(condition, signal) {
  return cached("cond:" + condition, 120, signal, async (signal) => {
    const rows = await remote(
      gamma + "/markets",
      { condition_ids: condition, include_tag: true },
      signal,
    );
    if (!Array.isArray(rows)) throw Error("Invalid market response");
    const row = summarize(
      rows.find((m) => String(m?.conditionId).toLowerCase() === condition),
    );
    return row ? remember([{ ...row, asOf: seconds() }])[0] : null;
  });
}
function remember(rows) {
  for (const m of rows) {
    if (fresh("id:" + m.id) === undefined) put("id:" + m.id, m, 120);
  }
  return rows;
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
      .filter((e) => e && !e.closed)
      .flatMap((e) => list(e.markets).map((m) => summarize(m, e))),
  )
    .slice(0, 100)
    .map((m) => ({ ...m, asOf: seconds() }));
  return remember(rows);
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
        .slice(0, 20);
    return {
      bids: levels(b.bids, -1),
      asks: levels(b.asks, 1),
      timestamp: Math.floor(timestamp / 1000),
      timestampMs: Math.trunc(timestamp),
    };
  }
  if (kind === "holders") {
    const [holdersPayload, oiResult] = await Promise.all([
      remote(
        data + "/holders",
        { conditionId: m.condition, limit: 10, include_pnl: "true" },
        signal,
      ),
      remote(data + "/oi", { conditionId: m.condition }, signal).catch(
        () => null,
      ),
    ]);
    if (!Array.isArray(holdersPayload?.data))
      throw Error("Invalid holders response");
    const yes = [];
    const no = [];
    for (const group of holdersPayload.data) {
      for (const item of list(group?.holders)) {
        const amount = num(item?.amount);
        const wallet = cleanWallet(item?.proxy_wallet);
        if (!(amount > 0) || !wallet) continue;
        const entry = {
          wallet,
          name: traderLabel(item?.name, item?.pseudonym, wallet),
          amount,
          verified: Boolean(item?.verified),
          avgPrice: num(item?.avg_price),
          entryCost: num(item?.entry_cost_usdc),
          currentValue: num(item?.current_value),
          unrealizedPnl: num(item?.unrealized_pnl),
          totalPnl: num(item?.total_pnl),
        };
        const index = num(item.outcome_index);
        if (index === 1) no.push(entry);
        else if (index === 0) yes.push(entry);
      }
    }
    let openInterest = null;
    for (const entry of list(oiResult?.data)) {
      const val = num(entry?.value);
      if (val !== null) {
        openInterest = val;
        break;
      }
    }
    yes.sort((a, b) => b.amount - a.amount);
    no.sort((a, b) => b.amount - a.amount);
    return { openInterest, yes: yes.slice(0, 10), no: no.slice(0, 10) };
  }
  const payload = await remote(
    data + "/trades",
    {
      conditionId: m.condition,
      limit: 40,
    },
    signal,
  );
  if (!Array.isArray(payload?.data)) throw Error("Invalid trades response");
  return payload.data
    .filter((r) => String(r?.condition_id) === m.condition)
    .map(normalizeTrade)
    .filter(Boolean)
    .sort((a, b) => b.timestamp - a.timestamp);
}

function normalizeTrade(row) {
  const price = num(row?.price);
  const size = num(row?.size);
  const timestamp = num(row?.timestamp);
  const side = String(row?.side ?? "").toUpperCase();
  if (
    price === null ||
    price < 0 ||
    price > 1 ||
    !(size > 0) ||
    !(timestamp > 0 && timestamp < 1e11) ||
    (side !== "BUY" && side !== "SELL")
  )
    return null;
  return {
    price,
    size,
    timestamp: Math.trunc(timestamp),
    side,
    outcome: String(row.outcome ?? ""),
  };
}

async function fetchFlow(minAmount, signal) {
  const payload = await remote(
    data + "/trades",
    { limit: 60, filterType: "CASH", filterAmount: minAmount },
    signal,
  );
  if (!Array.isArray(payload?.data)) throw Error("Invalid flow response");
  return payload.data
    .map((r) => {
      const trade = normalizeTrade(r);
      const title = String(r?.title || "").trim();
      if (!trade || !title) return null;
      // Reconstruct USDC precision before comparing a rounded execution price.
      const notional = rounded(trade.price * trade.size, 6);
      if (notional < minAmount) return null;
      const wallet = cleanWallet(r?.proxy_wallet);
      return {
        ...trade,
        notional: rounded(notional, 2),
        title,
        slug: String(r?.slug || ""),
        eventSlug: String(r?.event_slug || ""),
        conditionId: String(r?.condition_id || ""),
        icon: safeIcon(r?.icon),
        wallet,
        trader: traderLabel(r?.name, r?.pseudonym, wallet),
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.timestamp - a.timestamp);
}

async function fetchLeaderboard(period, category, sortBy, signal) {
  const params = { limit: 50, time_period: period, sort_by: sortBy };
  if (category && category !== "OVERALL") params.category = category;
  const payload = await remote(data + "/leaderboard", params, signal);
  if (!Array.isArray(payload?.data))
    throw Error("Invalid leaderboard response");
  return payload.data
    .map((item, idx) => {
      const wallet = cleanWallet(item?.user_id);
      const pnl = num(item?.pnl);
      const volume = num(item?.volume);
      if (!wallet || pnl === null || volume === null) return null;
      const rankNum = num(item?.rank);
      return {
        rank: rankNum ? Math.trunc(rankNum) : idx + 1,
        wallet,
        name: traderLabel(item?.user_name, null, wallet),
        pnl,
        volume,
        roi: volume > 0 ? rounded(pnl / volume, 4) : null,
        verified: Boolean(item?.verified),
        xUsername: String(item?.x_username || "")
          .trim()
          .slice(0, 32),
      };
    })
    .filter(Boolean);
}

async function fetchBiggestWinners(period, category, signal) {
  const params = { limit: 30, time_period: period };
  if (category && category !== "OVERALL") params.category = category;
  const payload = await remote(data + "/biggest-winners", params, signal);
  if (!Array.isArray(payload?.data)) throw Error("Invalid winners response");
  return payload.data
    .map((item, idx) => {
      const wallet = cleanWallet(item?.user_id);
      const pnl = num(item?.pnl);
      const initialValue = num(item?.initial_value) ?? 0;
      const finalValue = num(item?.final_value) ?? 0;
      if (!wallet || pnl === null) return null;
      const rankNum = num(item?.win_rank);
      return {
        rank: rankNum ? Math.trunc(rankNum) : idx + 1,
        wallet,
        name: traderLabel(item?.user_name, null, wallet),
        eventTitle: String(item?.event_title || "").trim(),
        eventSlug: String(item?.event_slug || "").trim(),
        pnl,
        initialValue,
        finalValue,
        multiple:
          initialValue > 0 ? rounded(finalValue / initialValue, 2) : null,
        resolvedAt: Math.trunc(num(item?.resolved_at) ?? 0),
      };
    })
    .filter(Boolean);
}

async function searchProfiles(q, signal) {
  const payload = await remote(
    gamma + "/public-search",
    { q, search_profiles: "true", limit_per_type: 15 },
    signal,
  );
  const rows = [];
  const seen = new Set();
  for (const item of list(payload?.profiles)) {
    const wallet = cleanWallet(item?.proxyWallet);
    if (!wallet || seen.has(wallet)) continue;
    seen.add(wallet);
    rows.push({
      wallet,
      name: traderLabel(item?.name, item?.pseudonym, wallet),
      pseudonym: String(item?.pseudonym || "")
        .trim()
        .slice(0, 48),
      bio: String(item?.bio || "")
        .trim()
        .slice(0, 140),
      verified: Boolean(item?.verifiedBadge),
    });
  }
  return rows;
}

function positionLabel(item) {
  for (const key of ["title", "slug", "event_slug"]) {
    const text = String(item?.[key] || "").trim();
    if (text) return text;
  }
  for (const [kind, key] of [
    ["Market", "condition_id"],
    ["Token", "token_id"],
  ]) {
    const text = String(item?.[key] || "").trim();
    if (text)
      return `${kind} ${text.length <= 12 ? text : text.slice(0, 6) + "…" + text.slice(-4)}`;
  }
  return "";
}

// Prefer what the row reports. The requested page is only a fallback.
function positionStatus(item, requested) {
  const status = String(item.status || "")
    .trim()
    .toUpperCase();
  if (status === "CLOSED" || status === "REDEEMABLE") return status;
  if (item.redeemable === true) return "REDEEMABLE";
  if (status === "OPEN") return status;
  if (item.redeemable === false && requested === "REDEEMABLE") return "CLOSED";
  return requested;
}

function normalizePositions(payload, status = "OPEN") {
  const closed = status !== "OPEN";
  if (!Array.isArray(payload?.data)) throw Error("Invalid positions response");
  const rows = payload.data
    .map((item) => {
      const title = positionLabel(item);
      if (!title) return null;
      const size = num(closed ? item?.total_size : item?.current_size);
      const value = num(item?.current_value);
      if (!closed && (!(size > 0) || value === null)) return null;
      const realized = num(item?.realized_pnl);
      const total = num(item?.total_pnl);
      const cost =
        num(item?.total_cost_usdc) ?? num(item?.entry_cost_usdc) ?? 0;
      // The amount and its percentage must always describe the same metric.
      const [pnlBasis, pnl, reportedPct] = !closed
        ? ["unrealized", num(item?.unrealized_pnl), num(item?.percent_pnl)]
        : total !== null
          ? ["total", total, null]
          : // The feed's percentage covers only the realized part of the cost.
            ["realized", realized, null];
      const pnlPct =
        pnl === null || pnlBasis === "realized"
          ? null
          : (reportedPct ?? (cost > 0 ? rounded((pnl / cost) * 100, 1) : null));
      return {
        title,
        status: positionStatus(item, status),
        outcome: String(item?.outcome || "").trim() || null,
        eventSlug: String(item?.event_slug || ""),
        conditionId: String(item?.condition_id || ""),
        tokenId: String(item?.token_id || ""),
        icon: safeIcon(item?.icon),
        size,
        avgPrice: num(item?.avg_price),
        currentPrice: num(item?.current_price),
        cost,
        value: value ?? 0,
        pnl,
        pnlPct,
        pnlBasis,
        realizedPnl: realized,
        endDate: String(item?.end_date || ""),
        firstEntryAt: Math.trunc(num(item?.first_entry_at) ?? 0),
        lastEventAt: Math.trunc(num(item?.last_event_at) ?? 0),
      };
    })
    .filter(Boolean);
  return closed ? rows : rows.sort((a, b) => b.value - a.value);
}

// The time a truncated page reaches back to, or null when a date is missing.
function loadedSince(payload) {
  const times = payload.data.map((item) =>
    Math.trunc(num(item?.last_event_at) ?? 0),
  );
  return times.length && times.every((t) => t > 0) ? times.at(-1) : null;
}

async function fetchWalletPositions(address, signal) {
  const payload = await remote(
    data + "/positions",
    { user: address, status: "OPEN", limit: 50 },
    signal,
  );
  return normalizePositions(payload);
}

async function fetchPolygonCash(address, signal) {
  const callData = "0x70a08231" + address.slice(2).padStart(64, "0");
  const batch = cashTokens.map((to, i) => ({
    jsonrpc: "2.0",
    id: i + 1,
    method: "eth_call",
    params: [{ to, data: callData }, "latest"],
  }));
  for (const rpc of polygonRpcs) {
    signal?.throwIfAborted();
    try {
      const timeout = AbortSignal.timeout(6000);
      const res = await fetch(rpc, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(batch),
        signal:
          signal && AbortSignal.any
            ? AbortSignal.any([signal, timeout])
            : timeout,
      });
      if (!res.ok) continue;
      const items = await res.json();
      if (!Array.isArray(items)) continue;
      const byId = new Map(items.map((x) => [x?.id, x?.result]));
      const vals = [1, 2, 3].map((id) => {
        const raw = byId.get(id);
        if (typeof raw !== "string" || !/^0x[0-9a-f]+$/i.test(raw))
          throw Error("Missing balance in RPC batch");
        return BigInt(raw);
      });
      const usd = (units) => rounded(Number(units) / 1e6, 2);
      return {
        pusd: usd(vals[0]),
        usdce: usd(vals[1]),
        usdc: usd(vals[2]),
        totalCash: usd(vals[0] + vals[1] + vals[2]),
      };
    } catch {
      signal?.throwIfAborted();
      continue;
    }
  }
  return null;
}

async function fetchActivity(address, signal, transfers) {
  const kinds = transfers
    ? ["DEPOSIT", "WITHDRAWAL"]
    : ["REWARD", "MAKER_REBATE", "TAKER_REBATE", "YIELD"];
  const maxPages = transfers ? 3 : 2;
  const params = { user: address, type: kinds.join(","), limit: 1000 };
  if (transfers) params.exclude_deposits_withdrawals = "false";
  const events = [];
  const cursors = new Set();
  let truncated = false;
  let interrupted = false;
  let skipped = 0;
  const deadline = Date.now() + requestTimeout;
  for (let page = 0; page < maxPages; page++) {
    let body;
    try {
      body = await remote(
        data + "/activity",
        params,
        signal,
        deadline - Date.now(),
      );
      if (!Array.isArray(body?.data)) throw Error("Invalid activity response");
    } catch (error) {
      signal?.throwIfAborted();
      if (!events.length) throw error;
      interrupted = true;
      truncated = true;
      break;
    }
    for (const row of body.data) {
      if (!kinds.includes(row?.type)) continue;
      const amount = num(row.usdc_size) ?? num(row.size);
      const timestamp = num(row.timestamp);
      if (
        amount === null ||
        amount < 0 ||
        !(timestamp > 0 && timestamp < 1e11)
      ) {
        skipped++;
        continue;
      }
      if (amount === 0) continue;
      events.push({
        timestamp: Math.trunc(timestamp),
        type: row.type,
        amount,
        txHash: String(row.transaction_hash || ""),
      });
    }
    const pag = body.pagination;
    if (!pag?.has_more) break;
    const cursor = String(pag.next_cursor || "");
    if (!cursor || cursors.has(cursor) || page + 1 === maxPages) {
      truncated = true;
      break;
    }
    cursors.add(cursor);
    params.cursor = cursor;
  }
  // Stable sort: transfers in the same second keep the feed's newest-first order.
  events.sort((a, b) => b.timestamp - a.timestamp);
  return { events, truncated, interrupted, skipped };
}

async function fetchStats(address, signal) {
  const statsRes = await remote(
    data + "/user-stats",
    { user: address },
    signal,
  );
  const st = statsRes?.data;
  const allPnl = st?.all_time_pnl;
  // Single metrics may be null. A response without any of them is unusable.
  if (!Object.values(allPnl ?? {}).some((v) => num(v) !== null))
    throw Error("Missing all-time wallet stats");

  return st;
}

async function fetchOpenPortfolio(address, signal) {
  const openRes = await remote(
    data + "/positions",
    { user: address, status: "OPEN", limit: 100 },
    signal,
  ).catch(() => null);
  signal?.throwIfAborted();
  const openUnavailable = !Array.isArray(openRes?.data);
  const openPositions = openUnavailable ? [] : normalizePositions(openRes);
  const openTruncated =
    Boolean(openRes?.pagination?.has_more) ||
    (!openUnavailable && openPositions.length !== openRes.data.length);
  let openValue = null;
  if (openTruncated || openUnavailable) {
    const value = await remote(
      data + "/value",
      { user: address },
      signal,
    ).catch(() => null);
    openValue = num(value?.data?.value);
  }
  return { openPositions, openValue, openUnavailable, openTruncated };
}

// History and all-time totals share one precision so the audit compares like with like.
const feeMetrics = (row) => ({
  feesGross: rounded(row.fees, 4),
  feesRefunded: rounded(row.fees_refunded, 4),
  makerRebate: rounded(row.maker_rebate, 4),
  takerRebate: rounded(row.taker_rebate, 4),
  rewardIncome: rounded(row.reward_income, 4),
  yieldIncome: rounded(row.yield_income, 4),
  referralIncome: rounded(row.referral_income, 4),
  walletIncome: rounded(row.wallet_income, 4),
});

async function fetchWalletProfile(address, subscriber) {
  const controller = new AbortController();
  const { signal } = controller;
  const forward = () => controller.abort(subscriber.reason);
  if (subscriber?.aborted) forward();
  subscriber?.addEventListener("abort", forward, { once: true });
  try {
    return await loadWalletProfile(address, signal);
  } catch (error) {
    // Without the mandatory stats every other response would be thrown away.
    controller.abort();
    throw error;
  } finally {
    subscriber?.removeEventListener("abort", forward);
  }
}

// USDC has six decimals, so whole micro-dollars add up without drift.
const microDollars = (events) =>
  events.reduce((sum, e) => sum + Math.round(shift(e.amount, 6)), 0);

async function loadWalletProfile(address, signal) {
  const [
    pubRes,
    st,
    pnlRes,
    { openPositions, openValue, openUnavailable, openTruncated },
    closedRes,
    redeemRes,
    cfRes,
    payoutRes,
    balances,
  ] = await Promise.all([
    remote(gamma + "/public-profile", { address }, signal).catch(() => ({})),
    fetchStats(address, signal),
    remote(
      data + "/user-pnl",
      { user: address, interval: "all", fidelity: "1d" },
      signal,
    ).catch(() => null),
    fetchOpenPortfolio(address, signal),
    remote(
      data + "/positions",
      {
        user: address,
        status: "CLOSED",
        sort_by: "TIMESTAMP",
        sort_direction: "DESC",
        limit: 100,
      },
      signal,
    ).catch(() => null),
    remote(
      data + "/positions",
      {
        user: address,
        status: "REDEEMABLE",
        sort_by: "TIMESTAMP",
        sort_direction: "DESC",
        limit: 100,
      },
      signal,
    ).catch(() => null),
    fetchActivity(address, signal, true).catch(() => null),
    fetchActivity(address, signal, false).catch(() => null),
    fetchPolygonCash(address, signal).catch(() => null),
  ]);

  const pub = pubRes && typeof pubRes === "object" ? pubRes : {};
  const allPnl = st.all_time_pnl;
  const rawPoints = pnlRes?.data?.points;
  const equityCurve = list(rawPoints)
    .map((pt) => {
      const ts = num(pt?.timestamp);
      if (!(ts > 0 && ts < 1e11)) return null;
      return {
        timestamp: Math.trunc(ts),
        economicPnl: rounded(pt.economic_pnl, 2),
        realizedPnl: rounded(pt.realized_pnl, 2),
        unrealizedPnl: rounded(pt.unrealized_pnl, 2),
        feesPaid: rounded(pt.fees_paid, 4),
        ...feeMetrics(pt),
        volumeUsdc: rounded(pt.volume_usdc, 2),
        tradeCount: count(pt.trade_count),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.timestamp - b.timestamp);

  const historyUnavailable =
    !Array.isArray(rawPoints) || equityCurve.length !== rawPoints.length;
  const cashflows = cfRes?.events ?? [];
  const transfersIncomplete = Boolean(cfRes?.truncated || cfRes?.skipped);
  const deps = cashflows.filter((e) => e.type === "DEPOSIT");
  const wds = cashflows.filter((e) => e.type === "WITHDRAWAL");
  const totalDeposited = microDollars(deps);
  const totalWithdrawn = microDollars(wds);
  const netDeposited = rounded((totalDeposited - totalWithdrawn) / 1e6, 2);

  const mergedClosed = new Map();
  // Wins and losses arrive on separate pages, so compare them over one shared period.
  // A page can end midway through a second, so statistics start after this edge.
  const edges = [];
  let closedUnavailable = false;
  let closedSkipped = 0;
  for (const [status, batch] of [
    ["CLOSED", closedRes],
    ["REDEEMABLE", redeemRes],
  ]) {
    if (!Array.isArray(batch?.data)) {
      closedUnavailable = true;
      continue;
    }
    const rows = normalizePositions(batch, status);
    closedSkipped += batch.data.length - rows.length;
    for (const item of rows) {
      // A row the feed still calls open has no final result yet.
      if (item.status === "OPEN") continue;
      const key =
        item.tokenId || `${item.conditionId || item.title}:${item.outcome}`;
      if (!mergedClosed.has(key)) mergedClosed.set(key, item);
    }
    if (batch.pagination?.has_more) edges.push(loadedSince(batch));
  }
  signal?.throwIfAborted();
  // A result without a date cannot be placed inside or outside a shorter period.
  const closedCut = edges.length > 0 || mergedClosed.size > closedLimit;
  const closedEdgeUnknown =
    edges.includes(null) ||
    (closedCut &&
      [...mergedClosed.values()].some((item) => item.lastEventAt <= 0));
  let closedSince =
    edges.length && !closedEdgeUnknown ? Math.max(...edges) : null;
  const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const closedPositions = [...mergedClosed.values()]
    .filter((item) => item.lastEventAt >= (closedSince ?? 0))
    .sort(
      (a, b) =>
        b.lastEventAt - a.lastEventAt ||
        byText(a.conditionId, b.conditionId) ||
        byText(a.outcome ?? "", b.outcome ?? ""),
    );
  if (closedPositions.length > closedLimit) {
    if (!closedEdgeUnknown)
      closedSince = Math.max(
        closedSince ?? 0,
        closedPositions[closedLimit].lastEventAt,
      );
    closedPositions.length = closedLimit;
  }

  const createdSec = Date.parse(pub.createdAt);
  const joinDate =
    Math.trunc(num(st.join_date) ?? 0) ||
    (Number.isFinite(createdSec) ? Math.floor(createdSec / 1000) : null);
  const rawTier = num(pub.takerTier);

  return {
    wallet: address,
    name: traderLabel(pub.name, pub.pseudonym, address),
    pseudonym: String(pub.pseudonym || "")
      .trim()
      .slice(0, 48),
    bio: String(pub.bio || "")
      .trim()
      .slice(0, 220),
    verified: Boolean(pub.verifiedBadge),
    xUsername: String(pub.xUsername || "")
      .trim()
      .slice(0, 32),
    takerTier: rawTier !== null ? Math.trunc(rawTier) : null,
    takerTierName: String(pub.takerTierName || "")
      .trim()
      .slice(0, 24),
    weightedVolume: rounded(pub.weightedVolume, 2),
    joinDate,
    views: count(st.views),
    marketsTraded: count(st.trades),
    biggestWin: rounded(st.biggest_win, 2),
    attribution: {
      economicPnl: rounded(allPnl.economic_pnl, 2),
      realizedPnl: rounded(allPnl.realized_pnl, 2),
      realizedLpPnl: rounded(allPnl.realized_lp_pnl, 2),
      realizedComboPnl: rounded(allPnl.realized_combo_pnl, 2),
      unrealizedPnl: rounded(allPnl.unrealized_pnl, 2),
      positionPnl: rounded(allPnl.position_pnl, 2),
      settledPnl: rounded(allPnl.settled_pnl, 2),
      tradePnl: rounded(allPnl.trade_pnl, 2),
      feesPaid: rounded(allPnl.fees_paid, 4),
      ...feeMetrics(allPnl),
      sponsoredIncome: rounded(allPnl.sponsored_income, 4),
      volumeUsdc: rounded(allPnl.volume_usdc, 2),
      shareVolume: rounded(allPnl.volume, 2),
      tradeCount: count(allPnl.trade_count),
    },
    balances,
    cashflowSummary: {
      totalDeposited: rounded(totalDeposited / 1e6, 2),
      totalWithdrawn: rounded(totalWithdrawn / 1e6, 2),
      netDeposited,
      depositCount: deps.length,
      withdrawalCount: wds.length,
      firstDepositAt: deps.length ? deps[deps.length - 1].timestamp : null,
      lastDepositAt: deps.length ? deps[0].timestamp : null,
      largestDeposit: deps.reduce((m, e) => Math.max(m, e.amount), 0),
      largestWithdrawal: wds.reduce((m, e) => Math.max(m, e.amount), 0),
      avgDeposit: deps.length
        ? rounded(totalDeposited / (1e6 * deps.length), 2)
        : 0,
      houseMoney: deps.length > 0 && netDeposited < 0 && !transfersIncomplete,
      truncated: transfersIncomplete,
      skipped: cfRes?.skipped ?? 0,
      unavailable: !cfRes,
    },
    cashflows,
    payouts: payoutRes?.events ?? [],
    payoutsTruncated: Boolean(payoutRes?.truncated || payoutRes?.skipped),
    partial:
      !payoutRes ||
      payoutRes.interrupted ||
      !cfRes ||
      cfRes.interrupted ||
      historyUnavailable ||
      openUnavailable ||
      closedUnavailable ||
      !balances ||
      (openTruncated && openValue === null),
    payoutsUnavailable: !payoutRes,
    historyUnavailable,
    equityCurve: historyUnavailable ? [] : equityCurve,
    openValue,
    openUnavailable,
    openTruncated,
    closedUnavailable,
    closedTruncated: closedCut || closedSkipped > 0,
    closedSkipped,
    closedSince,
    closedEdgeUnknown,
    openPositions,
    closedPositions,
  };
}

export async function api(url, source, signal) {
  signal?.throwIfAborted();
  const sample = typeof source === "function" ? source : () => source;
  const path = url.pathname.slice("/api/markets".length);
  const fail = (status) =>
    Response.json({ error: "Market data unavailable" }, { status });
  const json = (value, ttl = 0) =>
    Response.json(value, {
      headers: { "Cache-Control": ttl ? "public, max-age=" + ttl : "no-store" },
    });
  try {
    if (!path) {
      const demo = flag(url, "sample");
      if (demo === undefined) return fail(422);
      return json(
        demo ? sampleView(await sample()) : await overview(sample, signal),
      );
    }
    if (path === "/search") {
      const q = url.searchParams.get("q")?.trim();
      if (!q || q.length < 2 || q.length > 80) return fail(422);
      return json(
        await cached("q:" + q.toLowerCase(), 120, signal, (s) => search(q, s)),
      );
    }
    if (path === "/profiles/search") {
      const q = url.searchParams.get("q")?.trim();
      if (!q || q.length < 2 || q.length > 60) return fail(422);
      return json(
        await cached("ps:" + q.toLowerCase(), 60, signal, (s) =>
          searchProfiles(q, s),
        ),
      );
    }
    if (path === "/flow") {
      const rawMin = url.searchParams.get("min");
      const minAmount = rawMin === null ? 1000 : num(rawMin);
      if (
        !Number.isInteger(minAmount) ||
        minAmount < 100 ||
        minAmount > 1000000
      )
        return fail(422);
      return json(
        await cached("flow:" + minAmount, 15, signal, (s) =>
          fetchFlow(minAmount, s),
        ),
      );
    }
    if (path === "/leaderboard") {
      const period = (url.searchParams.get("period") || "WEEK").toUpperCase();
      const category = (
        url.searchParams.get("category") || "OVERALL"
      ).toUpperCase();
      const sortBy = (url.searchParams.get("sort_by") || "PNL").toUpperCase();
      if (
        !leaderboardPeriods.has(period) ||
        !leaderboardCategories.has(category) ||
        !leaderboardSorts.has(sortBy)
      )
        return fail(422);
      return json(
        await cached(`lb:${period}:${category}:${sortBy}`, 120, signal, (s) =>
          fetchLeaderboard(period, category, sortBy, s),
        ),
        60,
      );
    }
    if (path === "/winners") {
      const period = (url.searchParams.get("period") || "WEEK").toUpperCase();
      const category = (
        url.searchParams.get("category") || "OVERALL"
      ).toUpperCase();
      if (
        !leaderboardPeriods.has(period) ||
        !leaderboardCategories.has(category)
      )
        return fail(422);
      return json(
        await cached(`win:${period}:${category}`, 120, signal, (s) =>
          fetchBiggestWinners(period, category, s),
        ),
        60,
      );
    }
    const profileMatch = path.match(/^\/wallet\/(0x[0-9a-fA-F]{40})\/profile$/);
    if (profileMatch) {
      const address = profileMatch[1].toLowerCase();
      return json(
        await cached("profile:" + address, 45, signal, (s) =>
          fetchWalletProfile(address, s),
        ),
      );
    }
    const walletMatch = path.match(/^\/wallet\/(0x[0-9a-fA-F]{40})$/);
    if (walletMatch) {
      const address = walletMatch[1].toLowerCase();
      return json(
        await cached("wallet:" + address, 30, signal, (s) =>
          fetchWalletPositions(address, s),
        ),
      );
    }
    const conditionMatch = path.match(/^\/condition\/(0x[0-9a-fA-F]{64})$/);
    if (conditionMatch) {
      const row = await lookupCondition(
        conditionMatch[1].toLowerCase(),
        signal,
      );
      return row ? json(row) : fail(404);
    }
    // A known route with a malformed identifier is invalid, not missing.
    if (/^\/(condition\/[^/]+|wallet\/[^/]+(\/profile)?)$/.test(path))
      return fail(422);
    const match = path.match(/^\/([^/]+)(?:\/(history|book|trades|holders))?$/);
    if (!match) return fail(404);
    const [, id, kind] = match;
    if (!/^\d{1,20}$/.test(id)) return fail(422);
    let mode = kind;
    if (kind === "history") {
      const demo = flag(url, "sample");
      const intraday = flag(url, "intraday");
      if (demo === undefined || intraday === undefined) return fail(422);
      if (demo) return json((await sample()).histories[id] ?? []);
      if (intraday) mode = "intraday";
      // History stays fresh longer than its market metadata.
      const history =
        fresh("id:" + id) === null ? undefined : fresh(id + ":" + mode);
      if (history !== undefined) return json(history, intraday ? 0 : 60);
    }
    const market = await lookup(id, signal);
    if (!market) return fail(404);
    if (!kind) return json(market);
    if (
      (kind === "book" && !market.token) ||
      ((kind === "trades" || kind === "holders") && !market.condition)
    )
      return fail(404);
    return json(
      await cached(
        id + ":" + mode,
        { history: 300, intraday: 60, book: 0, trades: 15, holders: 60 }[mode],
        signal,
        (s) => detail(market, mode, s),
      ),
      mode === "history" ? 60 : 0,
    );
  } catch (err) {
    signal?.throwIfAborted();
    console.error("Feed error", err.message);
    return fail(502);
  }
}
