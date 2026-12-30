import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import { Bell, BellPlus, Trash2 } from "lucide-react";
import { Close, Modal, Segments, Thumbnail, useTopDialog } from "./ui";
import { clock, date, pct, relativeTime, type Market } from "./market";

type Rule = {
  /** Market id. Older versions kept one rule per market and used it as the key. */
  id: string;
  key: string;
  question: string;
  outcome: string;
  threshold: number;
  above: boolean;
  createdAt?: number;
  /** Time of the quote the rule was set against, in seconds. */
  baselineAt?: number;
  hit?: number;
  hitPrice?: number;
  seen?: boolean;
};
export type AlertQuote = {
  id: string;
  price: number;
  /** When the price was observed, in seconds. */
  at: number;
  live: boolean;
};
export type MarketStatus = "closed" | "ended" | "failed";
type NotificationState = "unsupported" | "off" | "blocked" | "on";

const storageKey = "bckfv.rules.v1";
const notifyKey = "bckfv.notify";
const limit = 25;

function readRules(): Rule[] {
  try {
    const rows = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (!Array.isArray(rows)) return [];
    const keys = new Set<string>();
    return rows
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
      .slice(0, limit)
      .map((r, i) => {
        let key = typeof r.key === "string" ? r.key : r.id;
        if (keys.has(key)) key += ":" + i;
        keys.add(key);
        return { ...r, key };
      });
  } catch {
    return [];
  }
}

const target = (r: Pick<Rule, "above" | "threshold">) =>
  `${r.above ? "≥" : "≤"} ${pct(r.threshold, 2)}`;

const reached = (r: Pick<Rule, "above" | "threshold">, price: number) =>
  r.above ? price >= r.threshold : price <= r.threshold;

function notificationState(): NotificationState {
  if (!("Notification" in window)) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  try {
    return Notification.permission === "granted" &&
      localStorage.getItem(notifyKey) === "1"
      ? "on"
      : "off";
  } catch {
    return "off";
  }
}

function notify(rule: Rule) {
  try {
    new Notification(rule.question, {
      body: `${rule.outcome} ${target(rule)}. Now ${pct(rule.hitPrice!, 2)}`,
      tag: rule.key,
    });
  } catch {
    // Some mobile browsers only allow notifications from a service worker.
  }
}

export function useRules() {
  const [rules, setState] = useState(readRules);
  const [error, setError] = useState(false);
  const [notifications, setNotifications] = useState(notificationState);
  const current = useRef(rules);
  const persistent = useRef(true);
  const reviewing = useRef(false);
  const checked = useRef(new Map<string, AlertQuote>());

  const update = useCallback((change: (rules: Rule[]) => Rule[]) => {
    // Another tab may have written since the last storage event.
    const next = change(persistent.current ? readRules() : current.current);
    current.current = next;
    setState(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      persistent.current = true;
    } catch {
      persistent.current = false;
    }
    setError(!persistent.current);
  }, []);

  const check = useCallback(
    (quotes: AlertQuote[]) => {
      const hits = new Map<string, number>();
      for (const quote of quotes) {
        for (const rule of current.current) {
          if (rule.id !== quote.id) continue;
          const last = checked.current.get(rule.id);
          if (!last || quote.at >= last.at) checked.current.set(rule.id, quote);
          // A tab can hold a snapshot from before the rule was set.
          if (
            !rule.hit &&
            quote.at >= (rule.baselineAt ?? 0) &&
            reached(rule, quote.price)
          )
            hits.set(rule.key, quote.price);
        }
      }
      if (!hits.size) return;
      const fired: Rule[] = [];
      update((rows) =>
        rows.map((rule) => {
          const hitPrice = hits.get(rule.key);
          if (hitPrice === undefined || rule.hit) return rule;
          const next = {
            ...rule,
            hit: Date.now(),
            hitPrice,
            seen: reviewing.current,
          };
          fired.push(next);
          return next;
        }),
      );
      if (notificationState() === "on") fired.forEach(notify);
    },
    [update],
  );

  const toggleNotifications = useCallback(async () => {
    const enable = notificationState() !== "on";
    try {
      if (enable && (await Notification.requestPermission()) === "granted")
        localStorage.setItem(notifyKey, "1");
      else localStorage.removeItem(notifyKey);
    } catch {
      // Alerts still appear inside the terminal.
    }
    setNotifications(notificationState());
  }, []);

  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key === storageKey || e.key === null) {
        current.current = readRules();
        setState(current.current);
      }
      if (e.key === notifyKey || e.key === null)
        setNotifications(notificationState());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  return {
    rules,
    update,
    check,
    checked,
    reviewing,
    error,
    notifications,
    toggleNotifications,
  };
}

type Store = ReturnType<typeof useRules>;

const popoverSupported = "showPopover" in HTMLElement.prototype;

function Toast({ text, review }: { text: string; review: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  // A modal dialog makes everything outside it inert, so the toast moves inside.
  const host = useTopDialog() ?? document.body;
  useLayoutEffect(() => {
    // The top layer keeps it clear of the dialog's own clipping and animation.
    if (popoverSupported) ref.current?.showPopover();
  }, [host]);
  return createPortal(
    <button
      ref={ref}
      popover={popoverSupported ? "manual" : undefined}
      className="alert-toast"
      onClick={review}
    >
      {text}
    </button>,
    host,
  );
}

function RuleStatus({
  rule,
  last,
  status,
  enabled,
}: {
  rule: Rule;
  last?: AlertQuote;
  status?: MarketStatus;
  enabled: boolean;
}) {
  if (rule.hit)
    return (
      <>
        Triggered {date(rule.hit / 1000, true)} · {clock(rule.hit / 1000)} UTC
        {rule.hitPrice !== undefined && ` at ${pct(rule.hitPrice, 2)}`}
      </>
    );
  if (status === "closed")
    return <>Market closed. This alert can no longer trigger</>;
  if (last)
    return (
      <>
        {pct(last.price, 2)} {last.live ? "live" : "snapshot"},{" "}
        {relativeTime(last.at)} ago
        {status === "ended" && ". Ended, awaiting resolution"}
      </>
    );
  return (
    <>
      {status === "failed"
        ? "Quote unavailable. Trying again automatically"
        : enabled
          ? "Waiting for the first quote"
          : "Paused"}
    </>
  );
}

export function Alerts({
  store,
  quotes,
  statuses,
  enabled,
  open,
}: {
  store: Store;
  quotes: AlertQuote[];
  statuses: Map<string, MarketStatus>;
  enabled: boolean;
  open: (id: string) => void;
}) {
  const { rules, update, check, checked, reviewing, error, notifications } =
    store;
  const [show, set] = useState(false);
  const [, refresh] = useState(0);
  const unread = rules.filter((r) => r.hit && !r.seen);
  function review() {
    if (unread.length)
      update((rows) => rows.map((r) => (r.hit ? { ...r, seen: true } : r)));
    set(true);
  }
  useEffect(() => {
    if (enabled) check(quotes);
  }, [enabled, quotes, rules, check]);
  useEffect(() => {
    reviewing.current = show;
    if (!show) return;
    const timer = window.setInterval(() => refresh((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [show, reviewing]);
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
          <Toast
            text={`${unread.length} triggered · ${unread[0].question}`}
            review={review}
          />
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
              ? "Snapshot checks are paused until live quotes return."
              : notifications === "on"
                ? "Open markets are checked live. Others are checked about every 2 minutes, including in a background tab."
                : "Open markets are checked live. Others are checked about every 2 minutes while this tab is visible."}{" "}
            {error ? "Storage unavailable." : "Saved on this device."}
          </p>
          {notifications === "blocked" ? (
            <p className="muted">
              System notifications are blocked in your browser settings.
            </p>
          ) : (
            notifications !== "unsupported" && (
              <button
                className="control"
                aria-pressed={notifications === "on"}
                onClick={store.toggleNotifications}
              >
                {notifications === "on"
                  ? "Turn off system notifications"
                  : "Turn on system notifications"}
              </button>
            )
          )}
          {!rules.length && (
            <p className="alert-help">
              Use the bell beside a market title to set a probability target.
            </p>
          )}
          {rules.map((r) => (
            <div key={r.key} className="rule">
              <button
                onClick={() => {
                  set(false);
                  open(r.id);
                }}
              >
                <span>
                  {r.question}
                  <small>
                    {r.outcome} {target(r)} ·{" "}
                    <RuleStatus
                      rule={r}
                      last={checked.current.get(r.id)}
                      status={statuses.get(r.id)}
                      enabled={enabled}
                    />
                  </small>
                </span>
              </button>
              <button
                className="icon"
                aria-label={`Delete alert for ${r.question} ${target(r)}`}
                onClick={() =>
                  update((rows) => rows.filter((v) => v.key !== r.key))
                }
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </Modal>
      )}
    </>
  );
}

function AlertForm({
  store,
  market: m,
  quote,
  rule,
  done,
}: {
  store: Store;
  market: Market;
  quote: AlertQuote;
  rule?: Rule;
  done: () => void;
}) {
  const { rules, update } = store;
  const { price } = quote;
  const [value, setValue] = useState(() => {
    if (rule) return String(Number((rule.threshold * 100).toFixed(4)));
    const now = Number((price * 100).toFixed(3));
    return String(
      Math.min(now > 95 ? Math.floor(now - 5) : Math.ceil(now + 5), 100),
    );
  });
  // Until a direction is picked it follows the target, except for a pending rule.
  const [picked, pick] = useState<boolean | undefined>(
    rule && !rule.hit ? rule.above : undefined,
  );
  const input = useRef<HTMLInputElement>(null);
  const threshold = value.trim() ? Number(value) / 100 : NaN;
  const above = picked ?? !(threshold < price);

  function save(e: FormEvent) {
    e.preventDefault();
    if (!(threshold >= 0 && threshold <= 1)) return;
    const field = input.current!;
    if (
      rule &&
      !rule.hit &&
      threshold === rule.threshold &&
      above === rule.above
    )
      return done();
    if (reached({ above, threshold }, price)) {
      field.setCustomValidity(
        threshold === price
          ? "Choose a target above or below the current probability."
          : `The price is already ${above ? "above" : "below"} this target.`,
      );
      field.reportValidity();
      return;
    }
    const next: Rule = {
      id: m.id,
      key: rule?.key ?? crypto.randomUUID?.() ?? `${m.id}-${Date.now()}`,
      question: m.question,
      outcome: m.outcomes[0],
      threshold,
      above,
      createdAt: Date.now(),
      baselineAt: quote.at,
    };
    update((rows) => [
      next,
      ...rows.filter(
        (r) =>
          r.key !== next.key &&
          !(r.id === m.id && r.above === above && r.threshold === threshold),
      ),
    ]);
    done();
  }

  return (
    <form onSubmit={save}>
      <div className="alert-direction">
        <span>Alert when {m.outcomes[0]} is</span>
        <Segments<"above" | "below">
          label="Alert direction"
          items={[
            ["above", "≥ At or above"],
            ["below", "≤ At or below"],
          ]}
          selected={above ? "above" : "below"}
          select={(side) => {
            pick(side === "above");
            input.current?.setCustomValidity("");
          }}
        />
      </div>
      <label>
        Target probability (%)
        <input
          ref={input}
          type="number"
          min={0}
          max={100}
          step="any"
          name="target"
          required
          value={value}
          onInput={(e) => e.currentTarget.setCustomValidity("")}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <p>
        Checked live while this market is open, otherwise about every 2 minutes.
      </p>
      <div className="actions">
        {rule ? (
          <button
            className="control"
            type="button"
            onClick={() => {
              update((rows) => rows.filter((r) => r.key !== rule.key));
              done();
            }}
          >
            Delete alert
          </button>
        ) : (
          <span>
            {rules.length} / {limit}
          </span>
        )}
        <button
          className="control primary"
          disabled={!rule && rules.length >= limit}
        >
          Save alert
        </button>
      </div>
    </form>
  );
}

export function AlarmButton({
  store,
  market: m,
  quote,
}: {
  store: Store;
  market: Market;
  quote: AlertQuote;
}) {
  const [show, set] = useState(false);
  const [selected, select] = useState("");
  const rules = useMemo(
    () => store.rules.filter((r) => r.id === m.id),
    [store.rules, m.id],
  );
  const rule = rules.find((r) => r.key === selected);
  const label = rules.length ? "Edit alert" : "Set price alert";
  return (
    <>
      <button
        className={"icon " + (rules.length ? "armed" : "")}
        title={label}
        aria-label={label}
        onClick={() => {
          select(rules[0]?.key ?? "");
          set(true);
        }}
      >
        {rules.length ? <Bell /> : <BellPlus />}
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
                {m.outcomes[0]} · {quote.live ? "Live" : "Snapshot"}{" "}
                {pct(quote.price, 2)}
              </small>
            </span>
          </div>
          {!!rules.length && (
            <Segments
              label="Alerts for this market"
              items={[
                ...rules.map((r): [string, string] => [
                  r.key,
                  target(r) + (r.hit ? " · Triggered" : ""),
                ]),
                ["", "Add another"],
              ]}
              selected={rule?.key ?? ""}
              select={select}
            />
          )}
          <AlertForm
            key={rule?.key ?? "new"}
            store={store}
            market={m}
            quote={quote}
            rule={rule}
            done={() => set(false)}
          />
        </Modal>
      )}
    </>
  );
}
