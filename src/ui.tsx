import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  ChartLine,
  Star,
  X,
  Search,
  ArrowDownRight,
  ArrowUpRight,
} from "lucide-react";
import {
  delta,
  formatOdds,
  matches,
  type Market,
  type OddsFormat,
} from "./market";

export function liveFeedUrl() {
  const url = new URL(location.href);
  url.searchParams.delete("sample");
  return url.href;
}

export function Thumbnail({ m, lazy = false }: { m: Market; lazy?: boolean }) {
  const [failed, setFailed] = useState("");
  return m.image && failed !== m.image ? (
    <img
      className="thumb"
      src={m.image}
      loading={lazy ? "lazy" : "eager"}
      decoding="async"
      referrerPolicy="no-referrer"
      alt=""
      onError={() => setFailed(m.image)}
    />
  ) : (
    <span className="thumb fallback">
      <ChartLine />
    </span>
  );
}

export function Change({
  n,
  arrow = false,
}: {
  n: number | null;
  arrow?: boolean;
}) {
  return (
    <span
      className={"change " + (n === null || !n ? "" : n > 0 ? "up" : "down")}
      title="Change in percentage points"
    >
      {arrow && !!n && (n > 0 ? <ArrowUpRight /> : <ArrowDownRight />)}
      {delta(n)}
    </span>
  );
}

export function StarButton({
  m,
  saved,
  toggle,
}: {
  m: Market;
  saved: boolean;
  toggle: () => void;
}) {
  const label = saved ? "Remove from watchlist" : "Add to watchlist";
  return (
    <button
      className={"icon star " + (saved ? "saved" : "")}
      aria-label={label + " · " + m.question}
      aria-pressed={saved}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        toggle();
      }}
    >
      <Star fill={saved ? "currentColor" : "none"} />
    </button>
  );
}

export function Segments<T extends string | number>({
  items,
  selected,
  select,
  label,
}: {
  items: [T, string][];
  selected: T;
  select: (value: T) => void;
  label: string;
}) {
  return (
    <div className="segments" role="group" aria-label={label}>
      {items.map(([value, name]) => (
        <button
          key={value}
          aria-pressed={selected === value}
          onClick={() => select(value)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

export function Modal({
  label,
  close,
  children,
  wide = false,
}: {
  label: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>("input[type=search]")?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      className={wide ? "wide" : ""}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="inside">{children}</div>
    </dialog>
  );
}

export function Close({ close }: { close: () => void }) {
  return (
    <button className="icon" aria-label="Close" title="Close" onClick={close}>
      <X />
    </button>
  );
}

export function Picker({
  title,
  rows,
  oddsFormat,
  choose,
  close,
}: {
  title: string;
  rows: Market[];
  oddsFormat: OddsFormat;
  choose: (m: Market) => void;
  close: () => void;
}) {
  const [term, set] = useState("");
  const filtered = rows.filter((m) => matches(m, term));
  return (
    <Modal label={title} close={close}>
      <div className="dialog-heading">
        <h2>{title}</h2>
        <Close close={close} />
      </div>
      <label className="search">
        <Search />
        <input
          type="search"
          placeholder="Search markets"
          aria-label="Search markets"
          value={term}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              filtered.length &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              choose(filtered[0]);
            }
          }}
        />
      </label>
      <div className="picker-list">
        {filtered.map((m) => (
          <button key={m.id} onClick={() => choose(m)}>
            <Thumbnail m={m} lazy />
            <span>{m.question}</span>
            <b>{formatOdds(m.probability, oddsFormat)}</b>
          </button>
        ))}
        {!filtered.length && <p>No matching markets</p>}
      </div>
    </Modal>
  );
}
