export const day = 86400;

export function formatHoldTime(hours: number | null) {
  if (hours === null || !Number.isFinite(hours) || hours < 0) return "—";
  if (hours < 1) return Math.max(1, Math.round(hours * 60)) + "m";
  if (hours < 48) return hours.toFixed(1) + "h";
  return (hours / 24).toFixed(1) + "d";
}

interface Entry {
  avgPrice: number | null;
  tokenId?: string;
  conditionId?: string;
  title?: string;
  outcome?: string | null;
}

/** Names the outcome a position holds, or nothing when the feed left it unclear. */
function outcomeKey({ tokenId, conditionId, title, outcome }: Entry) {
  if (tokenId) return tokenId;
  const market = conditionId || title;
  return market && outcome ? `${market}:${outcome}` : null;
}

export interface TraderAnalyticsInput {
  joinDate: number | null;
  takerTierName: string;
  attribution: {
    economicPnl: number | null;
    feesPaid: number | null;
    makerRebate: number | null;
    walletIncome: number | null;
    volumeUsdc: number | null;
    tradeCount: number | null;
  };
  balances: { totalCash: number } | null;
  cashflowSummary: {
    totalDeposited: number;
    totalWithdrawn: number;
    netDeposited: number;
    houseMoney: boolean;
    truncated?: boolean;
    unavailable?: boolean;
  };
  equityCurve: { timestamp: number; economicPnl: number | null }[];
  historyUnavailable?: boolean;
  openValue?: number | null;
  openUnavailable?: boolean;
  openTruncated?: boolean;
  closedUnavailable?: boolean;
  closedSince?: number | null;
  closedEdgeUnknown?: boolean;
  openPositions: (Entry & {
    value: number;
    pnl: number | null;
    cost: number;
  })[];
  closedPositions: (Entry & {
    pnl: number | null;
    firstEntryAt?: number;
    lastEventAt?: number;
  })[];
}

/** Which closed results the win rate and profit factor are based on. */
export interface ClosedSample {
  decided: number;
  neutral: number;
  unscored: number;
  /** Loaded, but on the edge of a truncated page where results may be missing. */
  excluded: number;
  from: number | null;
  to: number | null;
}

export interface TraderAnalytics {
  edgeScore: number | null;
  edgeParts: { label: string; points: number }[];
  closedSample: ClosedSample;
  openValue: number;
  totalEquity: number;
  cashSharePct: number | null;
  cashOnCashRoiPct: number | null;
  winRatePct: number | null;
  wins: number;
  losses: number;
  profitFactor: number | null;
  avgWin: number;
  avgLoss: number;
  payoffRatio: number | null;
  maxDrawdownUsd: number;
  peakEquity: number;
  currentDrawdownUsd: number;
  profitableDaysPct: number | null;
  avgEntryPrice: number | null;
  longshotPct: number;
  midPct: number;
  favoritePct: number;
  medianHoldHours: number | null;
  netFeeDelta: number | null;
  accountAgeDays: number | null;
  tags: string[];
}

export const minEdgeSample = 10;

/** Sums the open positions. PnL and ROI cover only those whose PnL is known. */
export function openTotals(
  positions: { value: number; cost: number; pnl: number | null }[],
) {
  let value = 0;
  let cost = 0;
  let pnl = 0;
  let priced = 0;
  for (const position of positions) {
    value += position.value;
    if (position.pnl === null) continue;
    cost += position.cost;
    pnl += position.pnl;
    priced += 1;
  }
  const known = priced > 0 || !positions.length;
  return {
    value,
    pnl: known ? pnl : null,
    roi: cost > 0 ? (pnl / cost) * 100 : null,
    priced,
  };
}

/** Running net deposits, oldest first. The feed lists transfers newest first. */
export function runningNet<
  T extends { timestamp: number; type: string; amount: number },
>(cashflows: T[]) {
  let net = 0;
  return cashflows
    .toReversed()
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((event) => {
      net += event.type === "DEPOSIT" ? event.amount : -event.amount;
      return { event, net };
    });
}

// A UTC midnight snapshot closes the preceding day. Keep the final reading
// before taking differences so partial snapshots do not count as extra days.
function dailySnapshots<T extends { timestamp: number }>(
  points: T[],
  alreadySorted = false,
) {
  const ordered = alreadySorted
    ? points
    : [...points].sort((a, b) => a.timestamp - b.timestamp);
  const close = new Map<number, T>();
  for (const point of ordered) {
    const dayTs = Math.max(0, Math.ceil(point.timestamp / day) - 1) * day;
    close.set(dayTs, point);
  }
  return [...close];
}

// Round cumulative boundaries so adjacent sections still add up to 100%.
export function percentageParts(parts: number[]) {
  const total = parts.reduce((sum, value) => sum + value, 0);
  if (total <= 0 || parts.some((value) => value < 0)) return parts.map(() => 0);
  let running = 0;
  let previous = 0;
  return parts.map((value) => {
    running += value;
    const end = Math.round((running / total) * 100);
    const width = end - previous;
    previous = end;
    return width;
  });
}

export function analyzeTrader(
  input: TraderAnalyticsInput,
  nowSec = Date.now() / 1000,
): TraderAnalytics {
  const open = input.openUnavailable ? [] : input.openPositions;
  const closed = input.closedUnavailable ? [] : input.closedPositions;
  const history = input.historyUnavailable
    ? []
    : [...input.equityCurve].sort((a, b) => a.timestamp - b.timestamp);
  const openValue =
    input.openValue ?? open.reduce((sum, p) => sum + p.value, 0);
  const cash = input.balances?.totalCash ?? 0;
  const totalEquity = openValue + cash;
  const hasOpenValue =
    input.openValue != null || (!input.openUnavailable && !input.openTruncated);
  const cashSharePct =
    input.balances && hasOpenValue && totalEquity > 0
      ? Number(((cash / totalEquity) * 100).toFixed(1))
      : null;

  const {
    economicPnl,
    feesPaid,
    makerRebate,
    walletIncome,
    volumeUsdc,
    tradeCount,
  } = input.attribution;
  const dep = input.cashflowSummary.totalDeposited;
  const hasFundingHistory =
    !input.cashflowSummary.truncated && !input.cashflowSummary.unavailable;
  const houseMoney = hasFundingHistory && input.cashflowSummary.houseMoney;
  const cashOnCashRoiPct =
    economicPnl !== null && dep > 0 && hasFundingHistory
      ? Number(((economicPnl / dep) * 100).toFixed(1))
      : null;

  // Closed position track record
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  const holdHours: number[] = [];
  const closedSample: ClosedSample = {
    decided: 0,
    neutral: 0,
    unscored: 0,
    excluded: 0,
    from: null,
    to: null,
  };

  for (const pos of closed) {
    const closedAt = pos.lastEventAt ?? 0;
    if (input.closedSince != null && closedAt <= input.closedSince) {
      closedSample.excluded += 1;
    } else {
      if (closedAt > 0) {
        closedSample.from = Math.min(closedSample.from ?? closedAt, closedAt);
        closedSample.to = Math.max(closedSample.to ?? closedAt, closedAt);
      }
      if (pos.pnl === null) {
        closedSample.unscored += 1;
      } else if (pos.pnl > 0) {
        wins += 1;
        grossWin += pos.pnl;
      } else if (pos.pnl < 0) {
        losses += 1;
        grossLoss += Math.abs(pos.pnl);
      } else {
        closedSample.neutral += 1;
      }
    }
    if (
      pos.firstEntryAt &&
      pos.lastEventAt &&
      pos.lastEventAt > pos.firstEntryAt
    ) {
      holdHours.push((pos.lastEventAt - pos.firstEntryAt) / 3600);
    }
  }
  const closedDecided = wins + losses;
  closedSample.decided = closedDecided;
  // Without a common period, one side of the record may reach back further.
  const comparable = !input.closedEdgeUnknown;
  const winRatePct =
    comparable && closedDecided > 0
      ? Number(((wins / closedDecided) * 100).toFixed(1))
      : null;
  const avgWin = wins > 0 ? grossWin / wins : 0;
  const avgLoss = losses > 0 ? grossLoss / losses : 0;
  const profitFactor = !comparable
    ? null
    : grossLoss > 0
      ? Number((grossWin / grossLoss).toFixed(2))
      : grossWin > 0
        ? Infinity
        : null;
  const payoffRatio =
    comparable && avgLoss > 0 ? Number((avgWin / avgLoss).toFixed(2)) : null;

  holdHours.sort((a, b) => a - b);
  const mid = Math.floor(holdHours.length / 2);
  const medianHoldHours = holdHours.length
    ? (holdHours[mid] + holdHours[holdHours.length - 1 - mid]) / 2
    : null;

  // Entry price mix across open + closed positions
  let entryCount = 0;
  let entrySum = 0;
  let longshots = 0;
  let favorites = 0;
  const entered = new Set<string>();
  for (const pos of [...open, ...closed]) {
    const p = pos.avgPrice;
    if (p === null || p <= 0 || p >= 1) continue;
    // The feed lists an unredeemed position as both open and redeemable.
    const key = outcomeKey(pos);
    if (key !== null) {
      if (entered.has(key)) continue;
      entered.add(key);
    }
    entryCount += 1;
    entrySum += p;
    if (p < 0.25) longshots += 1;
    else if (p > 0.75) favorites += 1;
  }
  const avgEntryPrice = entryCount ? entrySum / entryCount : null;
  const [longshotPct, midPct, favoritePct] = percentageParts([
    longshots,
    entryCount - longshots - favorites,
    favorites,
  ]);

  // Equity curve peak, drawdown and daily win rate
  let peak = 0;
  let maxDd = 0;
  let upDays = 0;
  let activeDays = 0;
  const closes = dailySnapshots(history, true);
  let latestCurve = economicPnl ?? 0;
  for (const { economicPnl: value } of history) {
    if (value === null) continue;
    latestCurve = value;
    peak = Math.max(peak, value);
    maxDd = Math.max(maxDd, peak - value);
  }
  for (const [i, [dayTs, point]] of closes.entries()) {
    const previous = closes[i - 1]?.[1];
    // Only two consecutive midnight readings show how a whole UTC day ended.
    if (previous?.timestamp !== dayTs || point.timestamp !== dayTs + day)
      continue;
    if (point.economicPnl === null || previous.economicPnl === null) continue;
    const change = point.economicPnl - previous.economicPnl;
    if (change !== 0) {
      activeDays += 1;
      if (change > 0) upDays += 1;
    }
  }
  const currentDrawdownUsd = Math.max(0, peak - latestCurve);
  const profitableDaysPct =
    activeDays >= 3 ? Number(((upDays / activeDays) * 100).toFixed(1)) : null;

  const netFeeDelta =
    walletIncome === null || feesPaid === null
      ? null
      : Number((walletIncome + feesPaid).toFixed(2));
  const accountAgeDays =
    input.joinDate && input.joinDate > 0
      ? Math.max(1, Math.floor((nowSec - input.joinDate) / day))
      : null;

  // A short record says little, so its ratios count for less.
  const damped = (points: number, sample: number, half: number) =>
    points * (sample / (sample + half));
  const pnl = economicPnl ?? 0;
  const edgeParts = [
    { label: "Starting score", points: 20 },
    {
      label: "All-time PnL",
      points:
        pnl > 0
          ? Math.min(25, Math.log10(pnl + 10) * 4)
          : pnl < 0
            ? -Math.min(18, Math.log10(Math.abs(pnl) + 10) * 3)
            : 0,
    },
    {
      label: "Win rate",
      points:
        winRatePct === null
          ? 0
          : damped(((winRatePct - 45) / 55) * 20, closedDecided, 20),
    },
    {
      label: "Profit factor",
      points:
        profitFactor === null
          ? 0
          : damped(Math.min(15, (profitFactor - 1) * 7), closedDecided, 20),
    },
    {
      label: "Profitable days",
      points:
        profitableDaysPct === null
          ? 0
          : damped(((profitableDaysPct - 45) / 55) * 12, activeDays, 10),
    },
    { label: "Rewards above fees", points: (netFeeDelta ?? 0) > 0 ? 6 : 0 },
    { label: "Deposits recovered", points: houseMoney ? 6 : 0 },
    { label: "50 or more trades", points: (tradeCount ?? 0) >= 50 ? 4 : 0 },
    {
      label: "PnL above 5% of volume",
      points: volumeUsdc && pnl / volumeUsdc > 0.05 ? 4 : 0,
    },
  ].map(({ label, points }) => ({ label, points: Number(points.toFixed(1)) }));
  const edgeScore =
    economicPnl !== null && comparable && closedDecided >= minEdgeSample
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(edgeParts.reduce((sum, part) => sum + part.points, 0)),
          ),
        )
      : null;

  // Behavioral badges
  const tags: string[] = [];
  if (houseMoney) tags.push("Deposits recovered");
  if (input.takerTierName) tags.push(input.takerTierName + " tier");
  if ((makerRebate ?? 0) >= 1000) tags.push("Market maker");
  if ((netFeeDelta ?? 0) > 0 && (walletIncome ?? 0) >= 250)
    tags.push("Fee net positive");
  if (cash >= 25000 && (cashSharePct ?? 0) >= 30) tags.push("Cash available");
  if (entryCount >= 5 && avgEntryPrice !== null) {
    if (avgEntryPrice < 0.28) tags.push("Longshot hunter");
    else if (avgEntryPrice > 0.72) tags.push("Favorite grinder");
  }
  if (medianHoldHours !== null && medianHoldHours < 6 && holdHours.length >= 5)
    tags.push("Fast scalper");
  if (accountAgeDays !== null && accountAgeDays <= 45 && dep >= 25000)
    tags.push("Fresh whale");

  return {
    edgeScore,
    edgeParts,
    closedSample,
    openValue,
    totalEquity,
    cashSharePct,
    cashOnCashRoiPct,
    winRatePct,
    wins,
    losses,
    profitFactor,
    avgWin,
    avgLoss,
    payoffRatio,
    maxDrawdownUsd: Number(maxDd.toFixed(2)),
    peakEquity: Number(peak.toFixed(2)),
    currentDrawdownUsd: Number(currentDrawdownUsd.toFixed(2)),
    profitableDaysPct,
    avgEntryPrice,
    longshotPct,
    midPct,
    favoritePct,
    medianHoldHours,
    netFeeDelta,
    accountAgeDays,
    tags: tags.slice(0, 5),
  };
}

type Metric = number | null;

export interface DailyFeePointInput {
  timestamp: number;
  economicPnl: Metric;
  feesPaid: Metric;
  feesGross?: Metric;
  feesRefunded?: Metric;
  makerRebate?: Metric;
  takerRebate?: Metric;
  rewardIncome?: Metric;
  yieldIncome?: Metric;
  referralIncome?: Metric;
  walletIncome: Metric;
  volumeUsdc: Metric;
  tradeCount?: Metric;
}

export interface FeeAttributionInput {
  feesPaid: Metric;
  feesGross?: Metric;
  feesRefunded?: Metric;
  makerRebate: Metric;
  takerRebate: Metric;
  rewardIncome: Metric;
  yieldIncome: Metric;
  referralIncome: Metric;
  sponsoredIncome?: Metric;
  walletIncome: Metric;
  volumeUsdc: Metric;
  tradeCount: Metric;
}

/** A null metric was missing from one of the two snapshots around the day. */
export interface DailyFeeRow {
  dayTs: number;
  startTs: number;
  endTs: number;
  isPartialDay: boolean;
  feesBurned: Metric;
  feesGross: Metric;
  feesRefunded: Metric;
  makerRebate: Metric;
  takerRebate: Metric;
  lpReward: Metric;
  yieldIncome: Metric;
  referralIncome: Metric;
  totalIncentives: Metric;
  netFeeImpact: Metric;
  volumeUsdc: Metric;
  tradeCount: Metric;
  dailyPnl: Metric;
  effectiveFeeBps: number | null;
  cumFeesBurned: Metric;
  cumIncentives: Metric;
}

export function feeLedger(days: DailyFeeRow[]) {
  return days
    .filter(
      (d) =>
        d.feesBurned === null ||
        [
          d.feesBurned,
          d.feesGross,
          d.feesRefunded,
          d.totalIncentives,
          d.volumeUsdc,
          d.tradeCount,
        ].some(Boolean),
    )
    .reverse();
}

export function dailyFeeExport(rows: DailyFeeRow[]) {
  return [
    [
      "Date UTC",
      "Net Fees Burned USDC",
      "Gross Fees USDC",
      "Fee Refunds USDC",
      "Maker Rebate",
      "Taker Rebate",
      "LP Rewards",
      "Yield",
      "Referral",
      "Total Incentives",
      "Net Fee Delta",
      "Volume USDC",
      "Trades",
      "Effective Fee Bps",
      "Daily PnL",
      "Day status",
      "Interval start UTC",
      "Interval end UTC",
    ],
    ...rows.map((d) => [
      new Date(d.dayTs * 1000).toISOString().slice(0, 10),
      d.feesBurned,
      d.feesGross,
      d.feesRefunded,
      d.makerRebate,
      d.takerRebate,
      d.lpReward,
      d.yieldIncome,
      d.referralIncome,
      d.totalIncentives,
      d.netFeeImpact,
      d.volumeUsdc,
      d.tradeCount,
      d.effectiveFeeBps,
      d.dailyPnl,
      d.startTs < d.dayTs ? "Grouped" : d.isPartialDay ? "Partial" : "Closed",
      new Date(d.startTs * 1000).toISOString(),
      new Date(d.endTs * 1000).toISOString(),
    ]),
  ];
}

export interface FeeRewardsSummary {
  days: DailyFeeRow[];
  totalBurned: number | null;
  totalGrossFees: number | null;
  totalRefunded: number | null;
  burned7d: number | null;
  burned30d: number | null;
  incentives7d: number | null;
  incentives30d: number | null;
  totalIncentives: number | null;
  netFeeImpact: number | null;
  feeRecoveryPct: number | null;
  effectiveFeeBps: number | null;
  grossFeeBps: number | null;
  activeFeeDays: number;
  groupedPeriods: number;
  avgBurnPerActiveDay: number;
  peakBurnDay: { dayTs: number; amount: number; volumeUsdc: Metric } | null;
  peakIncentiveDay: { dayTs: number; amount: number } | null;
  /** Null when a missing fee reading leaves nothing to compare. */
  reconciledDiffUsd: number | null;
}

function round4(n: number) {
  return Math.round(n * 10000) / 10000;
}

// Before the first snapshot every counter is zero. A null in either one is unknown.
function change(current: Metric = 0, previous: Metric = 0) {
  if (current === null || previous === null) return null;
  return round4(current - previous);
}

function feeCents(amount: number) {
  return (
    Math.sign(amount) * Math.round(Math.round(Math.abs(amount) * 10000) / 100)
  );
}

const plus = (sum: Metric, value: Metric) =>
  sum === null || value === null ? null : sum + value;

function feeWindow(rows: DailyFeeRow[], length: number) {
  const last = rows.at(-1);
  if (!last) return null;
  const start = last.dayTs - (length - 1) * day;
  let burn: Metric = 0;
  let incentives: Metric = 0;
  for (let i = rows.length - 1; i >= 0 && rows[i].dayTs >= start; i--) {
    const row = rows[i];
    // A missing closing snapshot leaves no way to split this interval.
    if (row.startTs < start) return null;
    burn = plus(burn, row.feesBurned);
    incentives = plus(incentives, row.totalIncentives);
  }
  return {
    burn: burn === null ? null : feeCents(burn) / 100,
    incentives: incentives === null ? null : feeCents(incentives) / 100,
  };
}

export function buildDailyFeeStats(
  points: DailyFeePointInput[],
  attribution?: FeeAttributionInput,
): FeeRewardsSummary {
  const closes = dailySnapshots(points);
  const days: DailyFeeRow[] = [];

  for (let i = 0; i < closes.length; i++) {
    const [dayTs, pt] = closes[i];
    const prev = closes[i - 1]?.[1];
    const isMidnight = pt.timestamp % day === 0;
    const since = (key: Exclude<keyof DailyFeePointInput, "timestamp">) =>
      change(pt[key], prev ? prev[key] : 0);

    const paid = since("feesPaid");
    const burn = paid === null ? null : 0 - paid;
    const grossChange = pt.feesGross === undefined ? paid : since("feesGross");
    const refunded = since("feesRefunded");
    const incentives = since("walletIncome");
    const volume = since("volumeUsdc");
    const tradeCount = since("tradeCount");
    const dailyPnl = since("economicPnl");

    // Ignore an empty checkpoint before the first active day.
    if (
      i === 0 &&
      ![burn, grossChange, refunded, incentives, volume, tradeCount].some(
        Boolean,
      ) &&
      !dailyPnl
    ) {
      continue;
    }

    const vol = volume === null ? null : Number(volume.toFixed(2));
    days.push({
      dayTs,
      startTs: prev?.timestamp ?? dayTs,
      endTs: pt.timestamp,
      isPartialDay: !isMidnight,
      feesBurned: burn,
      feesGross: grossChange === null ? null : 0 - grossChange,
      feesRefunded: refunded,
      makerRebate: since("makerRebate"),
      takerRebate: since("takerRebate"),
      lpReward: since("rewardIncome"),
      yieldIncome: since("yieldIncome"),
      referralIncome: since("referralIncome"),
      totalIncentives: incentives,
      netFeeImpact:
        incentives === null || burn === null ? null : round4(incentives - burn),
      volumeUsdc: vol,
      tradeCount,
      dailyPnl: dailyPnl === null ? null : Number(dailyPnl.toFixed(2)),
      effectiveFeeBps:
        vol && burn !== null ? Number(((burn / vol) * 10000).toFixed(2)) : null,
      cumFeesBurned:
        pt.feesPaid === null ? null : round4(Math.max(0, -pt.feesPaid)),
      cumIncentives: pt.walletIncome === null ? null : round4(pt.walletIncome),
    });
  }

  const totals = attribution ?? closes.at(-1)?.[1];
  const sumBurned = days.reduce<Metric>(
    (sum, row) => plus(sum, row.feesBurned),
    0,
  );
  const paidTotal = totals ? totals.feesPaid : 0;
  const totalBurnedCents =
    paidTotal === null ? null : Math.max(0, feeCents(-paidTotal));
  const totalBurned = totalBurnedCents === null ? null : totalBurnedCents / 100;
  const totalRefunded =
    totals?.feesRefunded == null ? null : feeCents(totals.feesRefunded) / 100;
  const grossTotal =
    totals?.feesGross ??
    (paidTotal === null ? null : paidTotal - (totals?.feesRefunded ?? 0));
  const totalGrossFees =
    grossTotal === null ? null : Math.max(0, feeCents(-grossTotal)) / 100;
  const totalIncentives =
    totals?.walletIncome == null ? null : feeCents(totals.walletIncome) / 100;
  const totalVolume = totals?.volumeUsdc ?? 0;

  const week = feeWindow(days, 7);
  const month = feeWindow(days, 30);
  let groupedPeriods = 0;
  let activeFeeDays = 0;
  let burnOnActiveDays = 0;
  let peakBurnDay: {
    dayTs: number;
    amount: number;
    volumeUsdc: Metric;
  } | null = null;
  let peakIncentiveDay: { dayTs: number; amount: number } | null = null;

  for (const r of days) {
    if (r.startTs < r.dayTs) {
      groupedPeriods++;
      continue;
    }
    if (r.feesBurned !== null && r.feesBurned > 0) {
      burnOnActiveDays += r.feesBurned;
      activeFeeDays += 1;
    }
    if (r.feesBurned !== null && r.feesBurned > (peakBurnDay?.amount ?? 0)) {
      peakBurnDay = {
        dayTs: r.dayTs,
        amount: r.feesBurned,
        volumeUsdc: r.volumeUsdc,
      };
    }
    if ((r.totalIncentives ?? 0) > (peakIncentiveDay?.amount ?? 0)) {
      peakIncentiveDay = {
        dayTs: r.dayTs,
        amount: r.totalIncentives!,
      };
    }
  }

  return {
    days,
    totalBurned,
    totalGrossFees,
    totalRefunded,
    burned7d: week?.burn ?? null,
    burned30d: month?.burn ?? null,
    incentives7d: week?.incentives ?? null,
    incentives30d: month?.incentives ?? null,
    totalIncentives,
    netFeeImpact:
      totalIncentives === null || totalBurned === null
        ? null
        : Number((totalIncentives - totalBurned).toFixed(2)),
    feeRecoveryPct:
      totalBurned !== null && totalBurned > 0 && totalIncentives !== null
        ? Number(((totalIncentives / totalBurned) * 100).toFixed(1))
        : null,
    effectiveFeeBps:
      totalVolume > 0 && totalBurned !== null
        ? Number(((totalBurned / totalVolume) * 10000).toFixed(2))
        : null,
    grossFeeBps:
      totalVolume > 0 && totalGrossFees !== null
        ? Number(((totalGrossFees / totalVolume) * 10000).toFixed(2))
        : null,
    activeFeeDays,
    groupedPeriods,
    avgBurnPerActiveDay:
      activeFeeDays > 0 ? round4(burnOnActiveDays / activeFeeDays) : 0,
    peakBurnDay,
    peakIncentiveDay,
    reconciledDiffUsd:
      sumBurned === null || totalBurnedCents === null
        ? null
        : Math.abs(feeCents(sumBurned) - totalBurnedCents) / 100,
  };
}
