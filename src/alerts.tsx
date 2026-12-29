import { useCallback, useEffect, useMemo, useState } from "react";
import { Bell, BellPlus, Trash2 } from "lucide-react";
import { Close, Modal, Thumbnail } from "./ui";
import { clock, date, pct, type Market } from "./market";

type Rule = {
  id: string;
  question: string;
  outcome: string;
  threshold: number;
  above: boolean;
  hit?: number;
  seen?: boolean;
};
const key = "bckfv.rules.v1";

function readRules(): Rule[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(rows)
      ? rows
          .filter(
            (r) =>
              r &&
              typeof r.id === "string" &&
              /^\d{1,20}$/.test(r.id) &&
              typeof r.question === "string" &&
              typeof r.outcome === "string" &&
              (r.hit === undefined ||
                (Number.isFinite(r.hit) &&
                  Number.isFinite(new Date(r.hit).getTime()))) &&
              Number.isFinite(r.threshold) &&
              r.threshold >= 0 &&
              r.threshold <= 1 &&
              typeof r.above === "boolean",
          )
          .slice(0, 25)
      : [];
  } catch {
    return [];
  }
}

export function useRules() {
  const [rules, update] = useState(readRules);
  const [error, setError] = useState(false);
  const setRules = useCallback((next: Rule[]) => {
    update(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setError(false);
    } catch {
      setError(true);
    }
  }, []);
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key === key || e.key === null) update(readRules());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  return { rules, setRules, error };
}

type Store = ReturnType<typeof useRules>;
export function Alerts({
  store,
  markets,
  enabled,
  open,
}: {
  store: Store;
  markets: Market[];
  enabled: boolean;
  open: (id: string) => void;
}) {
  const { rules, setRules, error } = store;
  const [show, set] = useState(false);
  const unread = rules.filter((r) => r.hit && !r.seen);
  function review() {
    if (unread.length)
      setRules(rules.map((r) => (r.hit ? { ...r, seen: true } : r)));
    set(true);
  }
  const marketById = useMemo(
    () => new Map(markets.map((m) => [m.id, m])),
    [markets],
  );
  useEffect(() => {
    if (!enabled || !rules.length) return;
    let changed = false;
    const next = rules.map((r) => {
      const market = marketById.get(r.id);
      if (
        r.hit ||
        !market ||
        (r.above
          ? market.probability < r.threshold
          : market.probability > r.threshold)
      )
        return r;
      changed = true;
      return { ...r, hit: Date.now(), seen: show };
    });
    if (changed) setRules(next);
  }, [enabled, marketById, rules, setRules, show]);
  return (
    <>
      <button
        className="icon alarm"
        aria-label="Price alerts"
        title="Price alerts"
        onClick={review}
      >
        <Bell />
        {!!rules.length && (
          <b className={unread.length ? "fired" : ""}>
            {unread.length || rules.length}
          </b>
        )}
      </button>
      <div role="status">
        {!!unread.length && !show && (
          <button className="alert-toast" onClick={review}>
            {unread.length} triggered · {unread[0].question}
          </button>
        )}
      </div>
      {show && (
        <Modal label="Price alerts" close={() => set(false)}>
          <div className="dialog-heading">
            <h2>Price alerts</h2>
            <Close close={() => set(false)} />
          </div>
          <p>
            {!enabled
              ? "Monitoring paused until live quotes return."
              : "Alerts are checked on quote refresh while this tab is active."}{" "}
            {error ? "Storage unavailable." : "Saved on this device."}
          </p>
          {!rules.length && (
            <p className="alert-help">
              Use the bell beside a market title to set a probability target.
            </p>
          )}
          {rules.map((r) => {
            const m = marketById.get(r.id);
            return (
              <div key={r.id} className="rule">
                <button
                  onClick={() => {
                    set(false);
                    open(r.id);
                  }}
                >
                  <span>
                    {r.question}
                    <small>
                      {r.outcome} {r.above ? "≥" : "≤"} {pct(r.threshold, 2)} ·{" "}
                      {r.hit
                        ? `Triggered ${date(r.hit / 1000, true)} · ${clock(r.hit / 1000)} UTC`
                        : m && enabled
                          ? "Now " + pct(m.probability, 2)
                          : "Waiting for quotes"}
                    </small>
                  </span>
                </button>
                <button
                  className="icon"
                  aria-label={"Delete alert for " + r.question}
                  onClick={() => setRules(rules.filter((v) => v.id !== r.id))}
                >
                  <Trash2 />
                </button>
              </div>
            );
          })}
        </Modal>
      )}
    </>
  );
}

export function AlarmButton({
  store,
  market: m,
}: {
  store: Store;
  market: Market;
}) {
  const [show, set] = useState(false);
  const { rules, setRules } = store;
  const rule = rules.find((r) => r.id === m.id);
  const current = Number((m.probability * 100).toFixed(3));
  return (
    <>
      <button
        className={"icon " + (rule ? "armed" : "")}
        title={rule ? "Edit alert" : "Set price alert"}
        aria-label={rule ? "Edit alert" : "Set price alert"}
        onClick={() => set(true)}
      >
        {rule ? <Bell /> : <BellPlus />}
      </button>
      {show && (
        <Modal label="Set price alert" close={() => set(false)}>
          <div className="dialog-heading">
            <h2>Price alert</h2>
            <Close close={() => set(false)} />
          </div>
          <div className="rule">
            <Thumbnail m={m} />
            <span>
              {m.question}
              <small>
                {m.outcomes[0]} · Snapshot {pct(m.probability, 2)}
              </small>
            </span>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const target = e.currentTarget.elements.namedItem("target");
              if (!(target instanceof HTMLInputElement)) return;
              const threshold = target.valueAsNumber / 100;
              if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1)
                return;
              if (rule && !rule.hit && threshold === rule.threshold) {
                set(false);
                return;
              }
              if (Math.abs(threshold - m.probability) < Number.EPSILON) {
                target.setCustomValidity(
                  "Choose a target above or below the current probability.",
                );
                target.reportValidity();
                return;
              }
              setRules([
                {
                  id: m.id,
                  question: m.question,
                  outcome: m.outcomes[0],
                  threshold,
                  above: threshold > m.probability,
                },
                ...rules.filter((v) => v.id !== m.id),
              ]);
              set(false);
            }}
          >
            <label>
              Target probability (%)
              <input
                type="number"
                min={0}
                max={100}
                step="any"
                name="target"
                required
                onInput={(e) => e.currentTarget.setCustomValidity("")}
                defaultValue={
                  rule
                    ? Number((rule.threshold * 100).toFixed(4))
                    : Math.min(
                        current > 95
                          ? Math.floor(current - 5)
                          : Math.ceil(current + 5),
                        100,
                      )
                }
              />
            </label>
            <p>
              Higher targets trigger at or above the target. Lower targets
              trigger at or below it. Keep the tab active to see alerts on quote
              refresh.
            </p>
            <div className="actions">
              {rule ? (
                <button
                  className="control"
                  type="button"
                  onClick={() => {
                    setRules(rules.filter((v) => v.id !== m.id));
                    set(false);
                  }}
                >
                  Delete alert
                </button>
              ) : (
                <span>{rules.length} / 25</span>
              )}
              <button
                className="control primary"
                disabled={!rule && rules.length >= 25}
              >
                Save alert
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
