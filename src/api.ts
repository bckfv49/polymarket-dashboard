import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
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
  outcome: string;
  eventSlug: string;
  conditionId: string;
  icon: string;
  size: number;
  avgPrice: number;
  currentPrice: number;
  cost: number;
  value: number;
  pnl: number;
  pnlPct: number;
  realizedPnl: number;
  endDate: string;
  firstEntryAt?: number;
  lastEventAt?: number;
}

export interface PnlAttribution {
  economicPnl: number;
  realizedPnl: number;
  realizedLpPnl?: number;
  realizedComboPnl?: number;
  unrealizedPnl: number;
  positionPnl?: number;
  settledPnl?: number;
  tradePnl: number;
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
  shareVolume?: number;
  tradeCount: number;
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
  unavailable?: boolean;
}

export interface EquityPoint {
  timestamp: number;
  economicPnl: number;
  realizedPnl: number;
  unrealizedPnl: number;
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

export interface WalletProfile {
  wallet: string;
  name: string;
  pseudonym: string;
  bio: string;
  verified: boolean;
  xUsername: string;
  takerTier?: number | null;
  takerTierName: string;
  weightedVolume?: number;
  joinDate: number | null;
  views: number;
  marketsTraded: number;
  biggestWin: number;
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
  closedUnavailable?: boolean;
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

export const marketQuery = (id: string) => ({
  queryKey: ["market", id],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    get<Market>("/" + id, signal),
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
