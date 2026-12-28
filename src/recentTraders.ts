import { useCallback, useEffect, useRef, useState } from "react";

export type RecentTrader = { wallet: string; name: string };
const key = "bckfv.traderSearch.v1";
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
  const current = useRef(recent);
  const save = useCallback((next: RecentTrader[]) => {
    current.current = next;
    setRecent(next);
    try {
      if (next.length) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
    } catch {
      // Storage is optional.
    }
  }, []);

  const remember = useCallback(
    (address: string, name: string) => {
      const wallet = address.toLowerCase();
      const previous = current.current;
      if (previous[0]?.wallet === wallet && previous[0].name === name) return;
      save(
        [
          { wallet, name },
          ...previous.filter((r) => r.wallet !== wallet),
        ].slice(0, limit),
      );
    },
    [save],
  );

  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key !== key && e.key !== null) return;
      current.current = readRecent();
      setRecent(current.current);
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  return { recent, remember, clear: () => save([]) };
}
