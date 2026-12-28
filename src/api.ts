import { useQuery } from "@tanstack/react-query";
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
}

export type LeaderboardPeriod = "DAY" | "WEEK" | "MONTH" | "ALL";

export async function get<T>(path: string, signal: AbortSignal): Promise<T> {
  const endpoint = "/api/markets" + path;
  const res =
    import.meta.env.MODE === "static"
      ? await (await import("./direct")).request(endpoint, signal)
      : await fetch(endpoint, { signal });
  if (!res.ok) throw new Error("Data unavailable");
  return res.json();
}

export const marketQuery = (id: string) => ({
  queryKey: ["market", id],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    get<Market>("/" + id, signal),
  staleTime: 120000,
  refetchInterval: 120000,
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

export function useLeaderboard(period: LeaderboardPeriod, enabled: boolean) {
  return useQuery({
    queryKey: ["leaderboard", period],
    queryFn: ({ signal }) =>
      get<LeaderboardEntry[]>("/leaderboard?period=" + period, signal),
    enabled,
    staleTime: 120000,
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
