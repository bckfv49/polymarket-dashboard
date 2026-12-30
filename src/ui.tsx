import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
  type ReactNode,
} from "react";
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

export const paletteKeys = /Mac|iPhone|iPad/.test(navigator.platform)
  ? "⌘K"
  : "Ctrl+K";

export function shortcutKey(e: KeyboardEvent) {
  // AltGr reports Ctrl+Alt and still types text.
  const command = (e.ctrlKey || e.metaKey) && !e.altKey;
  if (
    e.isComposing ||
    (!command &&
      e.target instanceof HTMLElement &&
      (e.target.isContentEditable ||
        e.target.matches("input, textarea, select")))
  )
    return "";
  const nonLatin =
    /^\p{Letter}$/u.test(e.key) && !/\p{Script=Latin}/u.test(e.key);
  // The Russian layout puts a period on the physical slash key.
  if (e.code === "Slash" && !e.shiftKey && (nonLatin || e.key === "."))
    return "/";
  if (nonLatin && /^Key[JKS]$/.test(e.code))
    return e.shiftKey ? e.code[3] : e.code[3].toLowerCase();
  return e.key;
}

export function Thumbnail({
  m,
  lazy = false,
}: {
  m: Pick<Market, "image">;
  lazy?: boolean;
}) {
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
          type="button"
          aria-pressed={selected === value}
          onClick={() => select(value)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

function onBackdrop(e: PointerEvent<HTMLDialogElement>) {
  if (e.target !== e.currentTarget) return false;
  // Touch capture can keep the dialog as the target after moving inside.
  const { left, right, top, bottom } = e.currentTarget.getBoundingClientRect();
  return (
    e.clientX < left ||
    e.clientX >= right ||
    e.clientY < top ||
    e.clientY >= bottom
  );
}

let openDialogs: HTMLDialogElement[] = [];
const dialogListeners = new Set<() => void>();

function setOpenDialogs(next: HTMLDialogElement[]) {
  openDialogs = next;
  dialogListeners.forEach((notify) => notify());
}

/** The dialog that currently receives input, or null when none is open. */
export function useTopDialog() {
  return useSyncExternalStore(
    (notify) => {
      dialogListeners.add(notify);
      return () => dialogListeners.delete(notify);
    },
    () => openDialogs.at(-1) ?? null,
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
  const backdropPointer = useRef<number | null>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>("input[type=search]")?.focus();
    setOpenDialogs([...openDialogs, dialog]);
    return () => {
      setOpenDialogs(openDialogs.filter((item) => item !== dialog));
      dialog.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      className={wide ? "wide" : ""}
      onCancel={(e) => {
        // React also bubbles cancel from dialogs nested in this one.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        close();
      }}
      onPointerDown={(e) => {
        if (e.isPrimary)
          backdropPointer.current =
            e.button === 0 && onBackdrop(e) ? e.pointerId : null;
      }}
      onPointerCancel={(e) => {
        if (e.pointerId === backdropPointer.current)
          backdropPointer.current = null;
      }}
      onPointerUp={(e) => {
        if (e.pointerId !== backdropPointer.current) return;
        backdropPointer.current = null;
        if (onBackdrop(e)) close();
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
