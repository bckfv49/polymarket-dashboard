import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { request } from "./transport";
import type { Market, Point } from "./market";

export interface FlowTrade {
  timestamp: number;
  price: number;
  size: number;
  notional: number;
  side: string;
  outcome: string;
  title: string;
  slug: string;
  eventSlug: string;
  conditionId: string;
  icon: string;
  wallet: string;
  trader: string;
}

export interface Holder {
  wallet: string;
  name: string;
  amount: number;
  verified: boolean;
  avgPrice?: number | null;
  entryCost?: number | null;
  currentValue?: number | null;
  unrealizedPnl?: number | null;
  totalPnl?: number | null;
}

export interface MarketHolders {
  openInterest: number | null;
  yes: Holder[];
  no: Holder[];
}

export interface LeaderboardEntry {
  rank: number;
  wallet: string;
  name: string;
  pnl: number;
  volume: number;
  roi: number | null;
  verified: boolean;
  xUsername: string;
}

export interface BiggestWinner {
  rank: number;
  wallet: string;
  name: string;
  eventTitle: string;
  eventSlug: string;
  pnl: number;
  initialValue: number;
  finalValue: number;
  multiple: number | null;
  resolvedAt: number;
}

export interface ProfileSearchHit {
  wallet: string;
  name: string;
  pseudonym: string;
  bio: string;
  verified: boolean;
}

export interface WalletPosition {
  title: string;
  status?: "OPEN" | "CLOSED" | "REDEEMABLE";
  /** The side, size and prices are null when the feed leaves them out. */
  outcome: string | null;
  eventSlug: string;
  conditionId: string;
  tokenId?: string;
  icon: string;
  size: number | null;
  avgPrice: number | null;
  currentPrice: number | null;
  cost: number;
  value: number;
  pnl: number | null;
  pnlPct: number | null;
  /** Which metric both pnl and pnlPct describe. */
  pnlBasis?: "unrealized" | "total" | "realized";
  realizedPnl: number | null;
  endDate: string;
  firstEntryAt?: number;
  lastEventAt?: number;
}

/** Every metric is null when the feed leaves it out. */
export interface PnlAttribution {
  economicPnl: number | null;
  feesPaid: number | null;
  realizedPnl: number | null;
  realizedLpPnl?: number | null;
  realizedComboPnl?: number | null;
  unrealizedPnl: number | null;
  positionPnl?: number | null;
  settledPnl?: number | null;
  tradePnl: number | null;
  feesGross?: number | null;
  feesRefunded?: number | null;
  makerRebate: number | null;
  takerRebate: number | null;
  rewardIncome: number | null;
  yieldIncome: number | null;
  referralIncome: number | null;
  sponsoredIncome?: number | null;
  walletIncome: number | null;
  volumeUsdc: number | null;
  shareVolume?: number | null;
  tradeCount: number | null;
}

export interface CashBalances {
  pusd: number;
  usdce: number;
  usdc: number;
  totalCash: number;
}

export interface CashflowEvent {
  timestamp: number;
  type: "DEPOSIT" | "WITHDRAWAL";
  amount: number;
  txHash: string;
}

export type PayoutType = "REWARD" | "MAKER_REBATE" | "TAKER_REBATE" | "YIELD";

export interface PayoutEvent {
  timestamp: number;
  type: PayoutType;
  amount: number;
  txHash: string;
}

export interface CashflowSummary {
  totalDeposited: number;
  totalWithdrawn: number;
  netDeposited: number;
  depositCount: number;
  withdrawalCount: number;
  firstDepositAt: number | null;
  lastDepositAt: number | null;
  largestDeposit: number;
  largestWithdrawal: number;
  avgDeposit: number;
  houseMoney: boolean;
  truncated: boolean;
  /** Transfers dropped because their amount or date was unreadable. */
  skipped?: number;
  unavailable?: boolean;
}

export interface EquityPoint {
  timestamp: number;
  economicPnl: number | null;
  feesPaid: number | null;
  realizedPnl: number | null;
  unrealizedPnl: number | null;
  feesGross?: number | null;
  feesRefunded?: number | null;
  makerRebate?: number | null;
  takerRebate?: number | null;
  rewardIncome?: number | null;
  yieldIncome?: number | null;
  referralIncome?: number | null;
  walletIncome: number | null;
  volumeUsdc: number | null;
  tradeCount?: number | null;
}

export interface WalletProfile {
  wallet: string;
  name: string;
  pseudonym: string;
  bio: string;
  verified: boolean;
  xUsername: string;
  takerTier?: number | null;
  takerTierName: string;
  weightedVolume?: number | null;
  joinDate: number | null;
  views: number | null;
  marketsTraded: number | null;
  biggestWin: number | null;
  attribution: PnlAttribution;
  balances: CashBalances | null;
  cashflowSummary: CashflowSummary;
  cashflows: CashflowEvent[];
  payouts?: PayoutEvent[];
  payoutsTruncated?: boolean;
  partial?: boolean;
  payoutsUnavailable?: boolean;
  historyUnavailable?: boolean;
  openValue?: number | null;
  openTruncated?: boolean;
  openUnavailable?: boolean;
  closedTruncated?: boolean;
  /** Closed positions dropped because nothing in them names a market. */
  closedSkipped?: number;
  closedUnavailable?: boolean;
  /** Closed results are complete only after this second. Null covers the whole history. */
  closedSince?: number | null;
  /** The feed cut the list off and some dates are missing, so its period is unknown. */
  closedEdgeUnknown?: boolean;
  equityCurve: EquityPoint[];
  openPositions: WalletPosition[];
  closedPositions: WalletPosition[];
}

export type LeaderboardPeriod = "DAY" | "WEEK" | "MONTH" | "ALL";
export type LeaderboardCategory =
  | "OVERALL"
  | "POLITICS"
  | "SPORTS"
  | "CRYPTO"
  | "ECONOMICS"
  | "TECH"
  | "CULTURE"
  | "FINANCE"
  | "WEATHER";
export type LeaderboardSort = "PNL" | "VOLUME";

export class MissingMarketError extends Error {}

export async function get<T>(path: string, signal: AbortSignal): Promise<T> {
  const res = await request("/api/markets" + path, signal);
  if (res.status === 404) throw new MissingMarketError("Market unavailable");
  if (!res.ok) throw new Error("Data unavailable");
  return res.json();
}

let active = 0;
const waiting: (() => void)[] = [];

/** A long watchlist must not open a request per saved market at once. */
async function queued<T>(signal: AbortSignal, load: () => Promise<T>) {
  if (active < 4) active++;
  else {
    // The finished request hands its slot over, so `active` stays the same.
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  try {
    signal.throwIfAborted();
    return await load();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

/** `urgent` lets the market the user is opening skip the background queue. */
export const marketQuery = (id: string, urgent = false) => ({
  queryKey: ["market", id],
  queryFn: ({ signal }: { signal: AbortSignal }) => {
    const load = () => get<Market>("/" + id, signal);
    return urgent ? load() : queued(signal, load);
  },
  staleTime: 120000,
  refetchInterval: 120000,
  refetchOnWindowFocus: true,
  retry: false,
});

export function useHistory(
  m: Market | undefined,
  sample: boolean,
  intraday = false,
  poll = true,
) {
  const fine = intraday && !sample;
  return useQuery({
    queryKey: ["history", m?.id, sample, fine],
    queryFn: ({ signal }) =>
      get<Point[]>(
        "/" +
          m?.id +
          "/history" +
          (sample ? "?sample=true" : fine ? "?intraday=true" : ""),
        signal,
      ),
    enabled: !!m,
    staleTime: fine ? 60000 : 300000,
    refetchInterval: sample || !poll ? false : fine ? 60000 : 300000,
    refetchOnWindowFocus: poll && !sample,
  });
}

export function useFlow(minAmount: number, enabled: boolean) {
  return useQuery({
    queryKey: ["flow", minAmount],
    queryFn: ({ signal }) => get<FlowTrade[]>("/flow?min=" + minAmount, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 12000,
    refetchInterval: enabled ? 15000 : false,
  });
}

export function useHolders(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ["holders", id],
    queryFn: ({ signal }) => get<MarketHolders>("/" + id + "/holders", signal),
    enabled,
    staleTime: 60000,
  });
}

export function useLeaderboard(
  period: LeaderboardPeriod,
  category: LeaderboardCategory,
  sortBy: LeaderboardSort,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["leaderboard", period, category, sortBy],
    queryFn: ({ signal }) =>
      get<LeaderboardEntry[]>(
        `/leaderboard?period=${period}&category=${category}&sort_by=${sortBy}`,
        signal,
      ),
    enabled,
    staleTime: 120000,
  });
}

export function useBiggestWinners(
  period: LeaderboardPeriod,
  category: LeaderboardCategory,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["winners", period, category],
    queryFn: ({ signal }) =>
      get<BiggestWinner[]>(
        `/winners?period=${period}&category=${category}`,
        signal,
      ),
    enabled,
    staleTime: 120000,
  });
}

export function useProfileSearch(term: string, enabled: boolean) {
  const cleaned = term.trim();
  const key = cleaned.toLowerCase();
  const searchable =
    enabled &&
    key.length >= 2 &&
    key.length <= 60 &&
    !/^0x[0-9a-f]{40}$/.test(key);
  const [settled, setSettled] = useState("");
  useEffect(() => {
    if (!searchable) return;
    const timer = window.setTimeout(() => setSettled(key), 200);
    return () => window.clearTimeout(timer);
  }, [key, searchable]);
  return useQuery({
    queryKey: ["profile-search", key],
    queryFn: ({ signal }) =>
      get<ProfileSearchHit[]>(
        "/profiles/search?q=" + encodeURIComponent(cleaned),
        signal,
      ),
    enabled: searchable && key === settled,
    staleTime: 60000,
  });
}

export function useWalletProfile(wallet: string | null) {
  return useQuery({
    queryKey: ["wallet-profile", wallet],
    queryFn: ({ signal }) =>
      get<WalletProfile>(
        "/wallet/" + encodeURIComponent(wallet!) + "/profile",
        signal,
      ),
    enabled: !!wallet,
    staleTime: (query) => (query.state.data?.partial ? 0 : 45000),
  });
}

export function useWalletPositions(wallet: string | null) {
  return useQuery({
    queryKey: ["wallet", wallet],
    queryFn: ({ signal }) =>
      get<WalletPosition[]>("/wallet/" + encodeURIComponent(wallet!), signal),
    enabled: !!wallet,
    staleTime: 30000,
  });
}
