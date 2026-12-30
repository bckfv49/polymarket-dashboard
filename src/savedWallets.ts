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
  const persistent = useRef(true);
  /** Applies a change to the stored list. Returning null refuses it. */
  const update = useCallback(
    (change: (rows: SavedWallet[]) => SavedWallet[] | null) => {
      // Another tab may have written since the last storage event.
      const rows = persistent.current
        ? readWallets(key, limit)
        : current.current;
      const next = change(rows);
      current.current = next?.slice(0, limit) ?? rows;
      setList(current.current);
      if (!next) return false;
      try {
        if (next.length)
          localStorage.setItem(key, JSON.stringify(current.current));
        else localStorage.removeItem(key);
        persistent.current = true;
      } catch {
        persistent.current = false;
      }
      setFailed(!persistent.current);
      return true;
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
  return { list, current, update, failed };
}

export function useRecentTraders() {
  const { list, update } = useWalletList("bckfv.traderSearch.v1", recentLimit);
  const remember = useCallback(
    (address: string, name: string) => {
      const wallet = address.toLowerCase();
      update((rows) =>
        rows[0]?.wallet === wallet && rows[0].name === name
          ? null
          : [{ wallet, name }, ...rows.filter((r) => r.wallet !== wallet)],
      );
    },
    [update],
  );
  return { recent: list, remember, clear: () => update(() => []) };
}

export function useTrackedWallets() {
  const { list, current, update, failed } = useWalletList(
    "bckfv.trackedWallets.v1",
    trackedLimit,
  );
  /** Follows the star on screen. False means that no place was left. */
  const toggle = useCallback(
    (address: string, name: string) => {
      const wallet = address.toLowerCase();
      const same = (r: SavedWallet) => r.wallet === wallet;
      const adding = !current.current.some(same);
      return update((rows) => {
        if (!adding) return rows.filter((r) => !same(r));
        if (rows.some(same)) return rows;
        // Adding past the limit would silently drop the oldest wallet.
        return rows.length < trackedLimit ? [{ wallet, name }, ...rows] : null;
      });
    },
    [current, update],
  );
  const ids = useMemo(() => new Set(list.map((r) => r.wallet)), [list]);
  return { list, ids, toggle, failed, full: list.length >= trackedLimit };
}
