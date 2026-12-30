import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  SlidersHorizontal,
} from "lucide-react";
import {
  date,
  dollars,
  download,
  endStatus,
  formatOdds,
  hasEnded,
  money,
  pct,
  rank,
  relativeTime,
  spreadCents,
  unlimited,
  velocity,
  type Filters,
  type Market,
  type OddsFormat,
  type ScreenerPreset,
  type Sort,
} from "./market";
import { Change, Close, Modal, shortcutKey, StarButton, Thumbnail } from "./ui";
import { Spark } from "./Chart";
import { naturalDesc, pageSizes, type TableOrder } from "./urlState";

const presetDefs: [ScreenerPreset, string][] = [
  ["", "All"],
  ["surge", "Volume surge"],
  ["contested", "Contested 35–65%"],
  ["tight", "Tight spread ≤1¢"],
  ["closing", "Closing ≤7d"],
  ["multi", "Multi-outcome"],
];

const sortNames: [Sort, string][] = [
  ["volume24h", "24h volume"],
  ["volume", "Total volume"],
  ["liquidity", "Liquidity"],
  ["end", "End date"],
  ["probability", "Probability"],
  ["change24h", "24h change"],
  ["question", "Name"],
];

function FilterForm({
  value,
  apply,
  close,
}: {
  value: Filters;
  apply: (value: Filters) => void;
  close: () => void;
}) {
  const [draft, set] = useState<
    Omit<Filters, "min" | "max"> & { min: number | ""; max: number | "" }
  >(value);
  const [savedOnOpen] = useState(() => {
    try {
      return localStorage.getItem("bckfv.filters") === JSON.stringify(value);
    } catch {
      return false;
    }
  });
  const [persist, setPersist] = useState(savedOnOpen);
  const [storageFailed, setStorageFailed] = useState(false);
  return (
    <Modal label="Market filters" close={close}>
      <div className="dialog-heading">
        <h2>Market filters</h2>
        <Close close={close} />
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (
            draft.min === "" ||
            draft.max === "" ||
            !Number.isFinite(draft.min) ||
            !Number.isFinite(draft.max)
          )
            return;
          if (persist || savedOnOpen) {
            try {
              if (persist)
                localStorage.setItem("bckfv.filters", JSON.stringify(draft));
              else localStorage.removeItem("bckfv.filters");
            } catch {
              setStorageFailed(true);
              if (persist) return;
            }
          }
          apply({ ...draft, min: draft.min, max: draft.max });
          close();
        }}
      >
        <label>
          Minimum total volume
          <select
            value={draft.volume}
            onChange={(e) => set({ ...draft, volume: Number(e.target.value) })}
          >
            {[0, 10000, 100000, 500000, 1000000, 5000000, 10000000].map((v) => (
              <option key={v} value={v}>
                {v ? money(v) : "Any volume"}
              </option>
            ))}
          </select>
        </label>
        <div className="pair">
          <label>
            Min probability (%)
            <input
              type="number"
              step="any"
              min={0}
              max={draft.max}
              required
              value={draft.min}
              onChange={(e) =>
                set({
                  ...draft,
                  min: e.target.value === "" ? "" : e.target.valueAsNumber,
                })
              }
            />
          </label>
          <label>
            Max probability (%)
            <input
              type="number"
              step="any"
              min={draft.min}
              max={100}
              required
              value={draft.max}
              onChange={(e) =>
                set({
                  ...draft,
                  max: e.target.value === "" ? "" : e.target.valueAsNumber,
                })
              }
            />
          </label>
        </div>
        <div className="pair">
          <label>
            Minimum liquidity
            <select
              value={draft.liquidity}
              onChange={(e) =>
                set({ ...draft, liquidity: Number(e.target.value) })
              }
            >
              {[0, 10000, 50000, 100000, 500000, 1000000].map((v) => (
                <option key={v} value={v}>
                  {v ? money(v) : "Any liquidity"}
                </option>
              ))}
            </select>
          </label>
          <label>
            Closing within
            <select
              value={draft.days}
              onChange={(e) => set({ ...draft, days: Number(e.target.value) })}
            >
              {[0, 1, 7, 30, 90].map((v) => (
                <option key={v} value={v}>
                  {v ? (v === 1 ? "24 hours" : v + " days") : "Any time"}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="remember">
          <input
            type="checkbox"
            checked={persist}
            onChange={(e) => setPersist(e.target.checked)}
          />
          Use these filters on startup
        </label>
        {storageFailed && (
          <span role="alert">
            Storage unavailable. Uncheck the startup option to continue.
          </span>
        )}
        <p>
          Probability, history and changes follow the first listed outcome.
          Changes are in percentage points.
        </p>
        <div className="actions">
          <button
            type="button"
            className="control"
            onClick={() => set(unlimited)}
          >
            Clear limits
          </button>
          <button className="control primary">Apply filters</button>
        </div>
      </form>
    </Modal>
  );
}

export type QuoteStatus = "current" | "stale" | "sample";

export function exportMarketsCsv(
  rows: Market[],
  timestamp: number,
  status: (m: Market) => QuoteStatus,
) {
  download("polymarket-" + timestamp, [
    [
      "id",
      "Market",
      "Category",
      "Outcome",
      "Probability",
      "1h change (pp)",
      "24h change (pp)",
      "7d change (pp)",
      "Spread (cents)",
      "24h volume USD",
      "Total volume USD",
      "Volume velocity (x)",
      "Liquidity USD",
      "End UTC",
      "As of UTC",
      "Quote status",
    ],
    ...rows.map((m) => [
      m.id,
      m.question,
      m.category,
      m.outcomes[0],
      m.probability,
      m.change1h == null ? null : Number((m.change1h * 100).toFixed(4)),
      m.change24h === null ? null : Number((m.change24h * 100).toFixed(4)),
      m.change7d === null ? null : Number((m.change7d * 100).toFixed(4)),
      spreadCents(m),
      m.volume24h,
      m.volume,
      velocity(m),
      m.liquidity,
      m.end ? new Date(m.end * 1000).toISOString() : null,
      new Date((m.asOf ?? timestamp) * 1000).toISOString(),
      status(m),
    ]),
  ]);
}

export function Controls({
  category,
  categories,
  select,
  filters,
  apply,
  onExport,
}: {
  category: string;
  categories: string[];
  select: (c: string) => void;
  filters: Filters;
  apply: (f: Filters) => void;
  onExport?: () => void;
}) {
  const [show, set] = useState(false);
  const count =
    Number(filters.volume > 0) +
    Number(!!filters.days) +
    Number(!!filters.liquidity) +
    Number(filters.min > 0 || filters.max < 100);
  return (
    <div className="controls">
      <div className="categories" role="group" aria-label="Market category">
        {["", ...categories].map((c) => (
          <button
            key={c}
            aria-pressed={category === c}
            onClick={() => select(c)}
          >
            {c || "All markets"}
          </button>
        ))}
      </div>
      <div className="tools">
        <button className="control" onClick={() => set(true)}>
          <SlidersHorizontal />
          Filters{!!count && <span className="count">{count}</span>}
        </button>
        <button
          className="control export"
          aria-label="Export CSV"
          title="Export filtered markets as CSV"
          onClick={onExport}
          disabled={!onExport}
        >
          <Download />
          <span>Export</span>
        </button>
      </div>
      {show && (
        <FilterForm value={filters} apply={apply} close={() => set(false)} />
      )}
    </div>
  );
}

export function PresetBar({
  preset,
  select,
}: {
  preset: ScreenerPreset;
  select: (p: ScreenerPreset) => void;
}) {
  return (
    <div className="presets" role="group" aria-label="Quick screener views">
      <span className="presets-label">Views</span>
      {presetDefs.map(([id, label]) => (
        <button
          key={id}
          aria-pressed={preset === id}
          onClick={() => select(preset === id ? "" : id)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

interface TableProps {
  scope: string;
  rows: Market[];
  sample: boolean;
  watchIds: ReadonlySet<string>;
  oddsFormat?: OddsFormat;
  /** Single-key shortcuts can be turned off in the command palette. */
  shortcuts: boolean;
  order: TableOrder;
  setOrder: (order: TableOrder) => void;
  toggle: (id: string) => void;
  open: (m: Market) => void;
  timestamp: number;
}

export const MarketTable = memo(function MarketTable({
  scope,
  rows,
  sample,
  watchIds,
  oddsFormat = "pct",
  shortcuts,
  order,
  setOrder,
  toggle,
  open,
  timestamp,
}: TableProps) {
  const { sort, desc, size } = order;
  const [paging, setPaging] = useState({ scope, page: 0 });
  const body = useRef<HTMLTableSectionElement>(null);
  const page = paging.scope === scope ? paging.page : 0;
  function setPage(value: number) {
    setPaging({ scope, page: value });
  }

  const sorted = useMemo(() => rank(rows, sort, desc), [rows, sort, desc]);
  const index = Math.min(
    page,
    Math.max(0, Math.ceil(sorted.length / size) - 1),
  );
  const offset = index * size;
  const visible = useMemo(
    () => sorted.slice(offset, offset + size),
    [sorted, offset, size],
  );

  useEffect(() => {
    if (!shortcuts) return;
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const key = shortcutKey(e);
      if (!body.current || !["j", "k", "s"].includes(key)) return;
      if (document.querySelector("dialog[open]")) return;
      const current =
        body.current.querySelector<HTMLTableRowElement>("tr:focus-within")
          ?.sectionRowIndex ?? -1;
      if (key === "s") {
        if (!visible[current] || e.repeat) return;
        e.preventDefault();
        toggle(visible[current].id);
        return;
      }
      e.preventDefault();
      const next =
        key === "j"
          ? Math.min(visible.length - 1, current + 1)
          : Math.max(0, current - 1);
      const title =
        body.current.rows[next]?.querySelector<HTMLButtonElement>(".row-title");
      title?.focus({ preventScroll: true });
      title?.scrollIntoView({ block: "nearest" });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, toggle, shortcuts]);

  function sortBy(key: Sort) {
    setOrder({
      ...order,
      sort: key,
      desc: key === sort ? !desc : naturalDesc(key),
    });
    setPage(0);
  }
  function col(key: Sort, name: string, cls = "") {
    return (
      <th
        className={cls}
        aria-sort={sort === key ? (desc ? "descending" : "ascending") : "none"}
      >
        <button onClick={() => sortBy(key)}>
          {name}
          {key === sort ? desc ? <ArrowDown /> : <ArrowUp /> : <ArrowUpDown />}
        </button>
      </th>
    );
  }
  return (
    <section className="table-section" aria-label="Market list">
      <div className="sort-bar">
        <label>
          Sort by
          <select value={sort} onChange={(e) => sortBy(e.target.value as Sort)}>
            {sortNames.map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <button
          className="icon"
          aria-label={
            desc ? "Sorted high to low. Reverse" : "Sorted low to high. Reverse"
          }
          title="Reverse order"
          onClick={() => sortBy(sort)}
        >
          {desc ? <ArrowDown /> : <ArrowUp />}
        </button>
      </div>
      <table className="markets">
        <thead>
          <tr>
            <th>
              <span className="sr-only">Watchlist</span>
            </th>
            {col("question", "Market")}
            {col("probability", "Probability")}
            {col("change24h", "24h change")}
            <th className="trend">7d trend</th>
            {col("volume24h", "24h volume", "daily")}
            {col("volume", "Total volume", "total")}
            {col("liquidity", "Liquidity", "liquid")}
            {col("end", "Ends", "ends")}
          </tr>
        </thead>
        <tbody ref={body}>
          {visible.map((m) => {
            const vel = velocity(m);
            const sp = spreadCents(m);
            return (
              <tr key={m.id} onClick={() => open(m)}>
                <td>
                  <StarButton
                    m={m}
                    saved={watchIds.has(m.id)}
                    toggle={() => toggle(m.id)}
                  />
                </td>
                <td>
                  <button className="row-title" title={m.question}>
                    <Thumbnail m={m} />
                    <span>
                      {m.question}
                      <small>
                        {m.category}
                        {m.outcomes[0] !== "Yes" && " · " + m.outcomes[0]}
                        {sp !== null && " · " + sp + "¢ spread"}
                      </small>
                    </span>
                  </button>
                </td>
                <td>
                  <span className="probability">
                    <span className="bar">
                      <span style={{ width: m.probability * 100 + "%" }} />
                    </span>
                    <b title={pct(m.probability, 3)}>
                      {formatOdds(m.probability, oddsFormat)}
                    </b>
                  </span>
                </td>
                <td>
                  <Change n={m.change24h} />
                </td>
                <td className="trend">
                  <Spark m={m} sample={sample} />
                </td>
                <td className="daily" title={dollars(m.volume24h)}>
                  <span className="vol-cell">
                    {money(m.volume24h)}
                    {vel !== null && vel >= 1.8 && (
                      <span
                        className="vel-pill"
                        title="24h volume vs 7-day average"
                      >
                        {vel.toFixed(1)}×
                      </span>
                    )}
                  </span>
                </td>
                <td className="total" title={dollars(m.volume)}>
                  {money(m.volume)}
                </td>
                <td className="liquid" title={dollars(m.liquidity)}>
                  {money(m.liquidity)}
                </td>
                <td className="ends" title={endStatus(m.end, timestamp)}>
                  {hasEnded(m.end, timestamp)
                    ? `Ended ${relativeTime(m.end!, timestamp)} ago`
                    : date(m.end, true)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="pager">
        <span>
          {offset + 1}–{offset + visible.length} of {rows.length} markets
        </span>
        {shortcuts && (
          <span className="pager-hint hide-sm">
            <kbd>j</kbd>/<kbd>k</kbd> move · <kbd>↵</kbd> inspect · <kbd>s</kbd>{" "}
            star
          </span>
        )}
        <label>
          Rows
          <select
            value={size}
            onChange={(e) => {
              setPage(0);
              setOrder({ ...order, size: Number(e.target.value) });
            }}
          >
            {pageSizes.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <button
          className="icon"
          aria-label="Previous page"
          disabled={!index}
          onClick={() => setPage(index - 1)}
        >
          <ChevronLeft />
        </button>
        <button
          className="icon"
          aria-label="Next page"
          disabled={offset + size >= rows.length}
          onClick={() => setPage(index + 1)}
        >
          <ChevronRight />
        </button>
      </div>
    </section>
  );
});
