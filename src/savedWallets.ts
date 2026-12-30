import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { walletRe } from "./urlState";

export type SavedWallet = { wallet: string; name: string };
const recentLimit = 5;
export const trackedLimit = 200;

function readWallets(key: string, limit: number): SavedWallet[] {
  const entries = new Map<string, SavedWallet>();
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(saved)) return [];
    for (const item of saved) {
      if (typeof item?.wallet !== "string" || typeof item.name !== "string")
        continue;
      const wallet = item.wallet.toLowerCase();
      const name = item.name.trim().slice(0, 64);
      if (!name || !walletRe.test(wallet) || entries.has(wallet)) continue;
      entries.set(wallet, { wallet, name });
      if (entries.size === limit) break;
    }
  } catch {
    return [];
  }
  return [...entries.values()];
}

function useWalletList(key: string, limit: number) {
  const [list, setList] = useState(() => readWallets(key, limit));
  const [failed, setFailed] = useState(false);
  const current = useRef(list);
  const save = useCallback(
    (next: SavedWallet[]) => {
      current.current = next.slice(0, limit);
      setList(current.current);
      try {
        if (next.length)
          localStorage.setItem(key, JSON.stringify(current.current));
        else localStorage.removeItem(key);
      } catch {
        setFailed(true);
      }
    },
    [key, limit],
  );
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key !== key && e.key !== null) return;
      current.current = readWallets(key, limit);
      setList(current.current);
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key, limit]);
  return { list, current, save, failed };
}

export function useRecentTraders() {
  const { list, current, save } = useWalletList(
    "bckfv.traderSearch.v1",
    recentLimit,
  );
  const remember = useCallback(
    (address: string, name: string) => {
      const wallet = address.toLowerCase();
      const previous = current.current;
      if (previous[0]?.wallet === wallet && previous[0].name === name) return;
      save([{ wallet, name }, ...previous.filter((r) => r.wallet !== wallet)]);
    },
    [current, save],
  );
  return { recent: list, remember, clear: () => save([]) };
}

export function useTrackedWallets() {
  const { list, current, save, failed } = useWalletList(
    "bckfv.trackedWallets.v1",
    trackedLimit,
  );
  const toggle = useCallback(
    (address: string, name: string) => {
      const wallet = address.toLowerCase();
      const previous = current.current;
      const rest = previous.filter((r) => r.wallet !== wallet);
      if (rest.length < previous.length) save(rest);
      // Adding past the limit would silently drop the oldest wallet.
      else if (previous.length < trackedLimit)
        save([{ wallet, name }, ...previous]);
    },
    [current, save],
  );
  const ids = useMemo(() => new Set(list.map((r) => r.wallet)), [list]);
  return { list, ids, toggle, failed, full: list.length >= trackedLimit };
}
