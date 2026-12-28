export const day = 86400;

export function formatHoldTime(hours: number | null) {
  if (hours === null || !Number.isFinite(hours) || hours < 0) return "—";
  if (hours < 1) return Math.max(1, Math.round(hours * 60)) + "m";
  if (hours < 48) return hours.toFixed(1) + "h";
  return (hours / 24).toFixed(1) + "d";
}

export interface TraderAnalyticsInput {
  joinDate: number | null;
  takerTierName: string;
  attribution: {
    economicPnl: number;
    feesPaid: number;
    makerRebate: number;
    walletIncome: number;
    volumeUsdc: number;
    tradeCount: number;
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
  equityCurve: { timestamp: number; economicPnl: number }[];
  historyUnavailable?: boolean;
  openValue?: number | null;
  openUnavailable?: boolean;
  openTruncated?: boolean;
  closedUnavailable?: boolean;
  openPositions: {
    value: number;
    avgPrice: number;
    pnl: number;
    cost: number;
  }[];
  closedPositions: {
    avgPrice: number;
    pnl: number;
    firstEntryAt?: number;
    lastEventAt?: number;
  }[];
}

export interface TraderAnalytics {
  edgeScore: number;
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
  netFeeDelta: number;
  accountAgeDays: number | null;
  tags: string[];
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
    dep > 0 && hasFundingHistory
      ? Number(((economicPnl / dep) * 100).toFixed(1))
      : null;

  // Closed position track record
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  const holdHours: number[] = [];

  for (const pos of closed) {
    if (pos.pnl > 0) {
      wins += 1;
      grossWin += pos.pnl;
    } else if (pos.pnl < 0) {
      losses += 1;
      grossLoss += Math.abs(pos.pnl);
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
  const winRatePct =
    closedDecided > 0
      ? Number(((wins / closedDecided) * 100).toFixed(1))
      : null;
  const avgWin = wins > 0 ? grossWin / wins : 0;
  const avgLoss = losses > 0 ? grossLoss / losses : 0;
  const profitFactor =
    grossLoss > 0
      ? Number((grossWin / grossLoss).toFixed(2))
      : grossWin > 0
        ? Infinity
        : null;
  const payoffRatio =
    avgLoss > 0 ? Number((avgWin / avgLoss).toFixed(2)) : null;

  holdHours.sort((a, b) => a - b);
  const mid = Math.floor(holdHours.length / 2);
  const medianHoldHours = holdHours.length
    ? (holdHours[mid] + holdHours[holdHours.length - 1 - mid]) / 2
    : null;

  // Entry price DNA across open + closed positions
  let entryCount = 0;
  let entrySum = 0;
  let longshots = 0;
  let favorites = 0;
  for (const list of [open, closed]) {
    for (const pos of list) {
      const p = pos.avgPrice;
      if (p > 0 && p < 1) {
        entryCount += 1;
        entrySum += p;
        if (p < 0.25) longshots += 1;
        else if (p > 0.75) favorites += 1;
      }
    }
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
  for (const { economicPnl: value } of history) {
    peak = Math.max(peak, value);
    maxDd = Math.max(maxDd, peak - value);
  }
  for (const [i, [dayTs, point]] of closes.entries()) {
    const previous = closes[i - 1]?.[1];
    if (previous && previous.timestamp < dayTs) continue;
    const change = point.economicPnl - (previous?.economicPnl ?? 0);
    if (change !== 0) {
      activeDays += 1;
      if (change > 0) upDays += 1;
    }
  }
  const latestCurve = closes.at(-1)?.[1].economicPnl ?? economicPnl;
  const currentDrawdownUsd = Math.max(0, peak - latestCurve);
  const profitableDaysPct =
    activeDays >= 3 ? Number(((upDays / activeDays) * 100).toFixed(1)) : null;

  const netFeeDelta = Number((walletIncome + feesPaid).toFixed(2));
  const accountAgeDays =
    input.joinDate && input.joinDate > 0
      ? Math.max(1, Math.floor((nowSec - input.joinDate) / day))
      : null;

  // Edge score is capped at 100.
  let score = 20;
  if (economicPnl > 0) score += Math.min(25, Math.log10(economicPnl + 10) * 4);
  else if (economicPnl < 0)
    score -= Math.min(18, Math.log10(Math.abs(economicPnl) + 10) * 3);

  if (winRatePct !== null) score += ((winRatePct - 45) / 55) * 20;
  if (profitFactor !== null) score += Math.min(15, (profitFactor - 1) * 7);
  if (profitableDaysPct !== null) score += ((profitableDaysPct - 45) / 55) * 12;
  if (netFeeDelta > 0) score += 6;
  if (houseMoney) score += 6;
  if (tradeCount >= 50) score += 4;
  if (volumeUsdc > 0 && economicPnl / volumeUsdc > 0.05) score += 4;
  const edgeScore = Math.max(0, Math.min(100, Math.round(score)));

  // Behavioral badges
  const tags: string[] = [];
  if (houseMoney) tags.push("House money");
  if (input.takerTierName) tags.push(input.takerTierName + " tier");
  if (makerRebate >= 1000) tags.push("Market maker");
  if (netFeeDelta > 0 && walletIncome >= 250) tags.push("Fee net positive");
  if (cash >= 25000 && (cashSharePct ?? 0) >= 30) tags.push("Dry powder");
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

export interface DailyFeePointInput {
  timestamp: number;
  economicPnl: number;
  feesPaid: number;
  feesGross?: number;
  feesRefunded?: number;
  makerRebate?: number;
  takerRebate?: number;
  rewardIncome?: number;
  yieldIncome?: number;
  referralIncome?: number;
  walletIncome: number;
  volumeUsdc: number;
  tradeCount?: number;
}

export interface FeeAttributionInput {
  feesPaid: number;
  feesGross?: number;
  feesRefunded?: number;
  makerRebate: number;
  takerRebate: number;
  rewardIncome: number;
  yieldIncome: number;
  referralIncome: number;
  sponsoredIncome?: number;
  walletIncome: number;
  volumeUsdc: number;
  tradeCount: number;
}

export interface DailyFeeRow {
  dayTs: number;
  startTs: number;
  endTs: number;
  isPartialDay: boolean;
  feesBurned: number;
  feesGross: number;
  feesRefunded: number;
  makerRebate: number;
  takerRebate: number;
  lpReward: number;
  yieldIncome: number;
  referralIncome: number;
  totalIncentives: number;
  netFeeImpact: number;
  volumeUsdc: number;
  tradeCount: number;
  dailyPnl: number;
  effectiveFeeBps: number | null;
  cumFeesBurned: number;
  cumIncentives: number;
}

export function feeLedger(days: DailyFeeRow[]) {
  return days
    .filter(
      (d) =>
        d.feesBurned !== 0 ||
        d.feesGross !== 0 ||
        d.feesRefunded !== 0 ||
        d.totalIncentives !== 0 ||
        d.volumeUsdc !== 0 ||
        d.tradeCount !== 0,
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
  totalBurned: number;
  totalGrossFees: number;
  totalRefunded: number;
  burned7d: number | null;
  burned30d: number | null;
  incentives7d: number | null;
  incentives30d: number | null;
  totalIncentives: number;
  netFeeImpact: number;
  feeRecoveryPct: number | null;
  effectiveFeeBps: number | null;
  grossFeeBps: number | null;
  activeFeeDays: number;
  groupedPeriods: number;
  avgBurnPerActiveDay: number;
  peakBurnDay: { dayTs: number; amount: number; volumeUsdc: number } | null;
  peakIncentiveDay: { dayTs: number; amount: number } | null;
  reconciledDiffUsd: number;
}

function round4(n: number) {
  return Math.round(n * 10000) / 10000;
}

function feeCents(amount: number) {
  return (
    Math.sign(amount) * Math.round(Math.round(Math.abs(amount) * 10000) / 100)
  );
}

function feeWindow(rows: DailyFeeRow[], length: number) {
  const last = rows.at(-1);
  if (!last) return null;
  const start = last.dayTs - (length - 1) * day;
  let burn = 0;
  let incentives = 0;
  for (let i = rows.length - 1; i >= 0 && rows[i].dayTs >= start; i--) {
    const row = rows[i];
    // A missing closing snapshot leaves no way to split this interval.
    if (row.startTs < start) return null;
    burn += row.feesBurned;
    incentives += row.totalIncentives;
  }
  return { burn: feeCents(burn) / 100, incentives: feeCents(incentives) / 100 };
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
    const prevFeesPaid = prev?.feesPaid ?? 0;
    const prevFeesGross = prev ? (prev.feesGross ?? prev.feesPaid) : 0;
    const curFeesGross = pt.feesGross ?? pt.feesPaid;

    const feesBurned = -(pt.feesPaid - prevFeesPaid);
    const feesGross = -(curFeesGross - prevFeesGross);
    const feesRefunded = (pt.feesRefunded ?? 0) - (prev?.feesRefunded ?? 0);
    const makerRebate = (pt.makerRebate ?? 0) - (prev?.makerRebate ?? 0);
    const takerRebate = (pt.takerRebate ?? 0) - (prev?.takerRebate ?? 0);
    const lpReward = (pt.rewardIncome ?? 0) - (prev?.rewardIncome ?? 0);
    const yieldIncome = (pt.yieldIncome ?? 0) - (prev?.yieldIncome ?? 0);
    const referralIncome =
      (pt.referralIncome ?? 0) - (prev?.referralIncome ?? 0);
    const totalIncentives = pt.walletIncome - (prev?.walletIncome ?? 0);
    const volumeUsdc = pt.volumeUsdc - (prev?.volumeUsdc ?? 0);
    const tradeCount = (pt.tradeCount ?? 0) - (prev?.tradeCount ?? 0);
    const dailyPnl = pt.economicPnl - (prev?.economicPnl ?? 0);

    // Ignore an empty checkpoint before the first active day.
    if (
      i === 0 &&
      Math.abs(feesBurned) < 1e-6 &&
      Math.abs(feesGross) < 1e-6 &&
      Math.abs(feesRefunded) < 1e-6 &&
      Math.abs(totalIncentives) < 1e-6 &&
      Math.abs(volumeUsdc) < 1e-6 &&
      tradeCount === 0 &&
      Math.abs(dailyPnl) < 1e-6
    ) {
      continue;
    }

    const vol = Number(volumeUsdc.toFixed(2));
    const burn = round4(feesBurned);
    const inc = round4(totalIncentives);
    days.push({
      dayTs,
      startTs: prev?.timestamp ?? dayTs,
      endTs: pt.timestamp,
      isPartialDay: !isMidnight,
      feesBurned: burn,
      feesGross: round4(feesGross),
      feesRefunded: round4(feesRefunded),
      makerRebate: round4(makerRebate),
      takerRebate: round4(takerRebate),
      lpReward: round4(lpReward),
      yieldIncome: round4(yieldIncome),
      referralIncome: round4(referralIncome),
      totalIncentives: inc,
      netFeeImpact: round4(inc - burn),
      volumeUsdc: vol,
      tradeCount,
      dailyPnl: Number(dailyPnl.toFixed(2)),
      effectiveFeeBps:
        vol > 0 ? Number(((burn / vol) * 10000).toFixed(2)) : null,
      cumFeesBurned: round4(Math.max(0, -pt.feesPaid)),
      cumIncentives: round4(pt.walletIncome),
    });
  }

  const totals = attribution ?? closes.at(-1)?.[1];
  const sumBurned = days.reduce((sum, row) => sum + row.feesBurned, 0);
  const totalBurnedCents = Math.max(0, feeCents(-(totals?.feesPaid ?? 0)));
  const totalBurned = totalBurnedCents / 100;
  const totalGrossFees =
    Math.max(0, feeCents(-(totals?.feesGross ?? totals?.feesPaid ?? 0))) / 100;
  const totalRefunded = feeCents(totals?.feesRefunded ?? 0) / 100;
  const totalIncentives = feeCents(totals?.walletIncome ?? 0) / 100;
  const totalVolume = totals?.volumeUsdc ?? 0;

  const week = feeWindow(days, 7);
  const month = feeWindow(days, 30);
  let groupedPeriods = 0;
  let activeFeeDays = 0;
  let burnOnActiveDays = 0;
  let peakBurnDay: {
    dayTs: number;
    amount: number;
    volumeUsdc: number;
  } | null = null;
  let peakIncentiveDay: { dayTs: number; amount: number } | null = null;

  for (const r of days) {
    if (r.startTs < r.dayTs) {
      groupedPeriods++;
      continue;
    }
    if (r.feesBurned > 0) {
      burnOnActiveDays += r.feesBurned;
      activeFeeDays += 1;
    }
    if (r.feesBurned > (peakBurnDay?.amount ?? 0)) {
      peakBurnDay = {
        dayTs: r.dayTs,
        amount: r.feesBurned,
        volumeUsdc: r.volumeUsdc,
      };
    }
    if (r.totalIncentives > (peakIncentiveDay?.amount ?? 0)) {
      peakIncentiveDay = {
        dayTs: r.dayTs,
        amount: r.totalIncentives,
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
    netFeeImpact: Number((totalIncentives - totalBurned).toFixed(2)),
    feeRecoveryPct:
      totalBurned > 0
        ? Number(((totalIncentives / totalBurned) * 100).toFixed(1))
        : null,
    effectiveFeeBps:
      totalVolume > 0
        ? Number(((totalBurned / totalVolume) * 10000).toFixed(2))
        : null,
    grossFeeBps:
      totalVolume > 0
        ? Number(((totalGrossFees / totalVolume) * 10000).toFixed(2))
        : null,
    activeFeeDays,
    groupedPeriods,
    avgBurnPerActiveDay:
      activeFeeDays > 0 ? round4(burnOnActiveDays / activeFeeDays) : 0,
    peakBurnDay,
    peakIncentiveDay,
    reconciledDiffUsd: Math.abs(feeCents(sumBurned) - totalBurnedCents) / 100,
  };
}
