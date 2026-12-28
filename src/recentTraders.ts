import { useCallback, useEffect, useState } from "react";

export type RecentTrader = { wallet: string; name: string };
const key = "bckfv.recentTraders.v1";
const limit = 5;

function readRecent(): RecentTrader[] {
  const entries: RecentTrader[] = [];
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(saved)) return entries;
    for (const item of saved) {
      if (typeof item?.wallet !== "string" || typeof item.name !== "string")
        continue;
      const wallet = item.wallet.toLowerCase();
      const name = item.name.trim().slice(0, 64);
      if (
        !name ||
        !/^0x[0-9a-f]{40}$/.test(wallet) ||
        entries.some((r) => r.wallet === wallet)
      )
        continue;
      entries.push({ wallet, name });
      if (entries.length === limit) break;
    }
  } catch {
    return [];
  }
  return entries;
}

export function useRecentTraders() {
  const [recent, setRecent] = useState(readRecent);

  const remember = useCallback((address: string, name: string) => {
    const wallet = address.toLowerCase();
    setRecent((previous) => {
      if (previous[0]?.wallet === wallet && previous[0].name === name)
        return previous;
      return [
        { wallet, name },
        ...previous.filter((r) => r.wallet !== wallet),
      ].slice(0, limit);
    });
  }, []);

  useEffect(() => {
    try {
      if (recent.length) localStorage.setItem(key, JSON.stringify(recent));
      else localStorage.removeItem(key);
    } catch {
      // Keep the list available for this session when storage is disabled.
    }
  }, [recent]);

  return { recent, remember, clear: () => setRecent([]) };
}
