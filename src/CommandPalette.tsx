import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Box,
  Download,
  Flame,
  LayoutGrid,
  Moon,
  Search,
  SlidersHorizontal,
  Star,
  Sun,
  Trophy,
  UserSearch,
  Wallet,
} from "lucide-react";
import { useProfileSearch } from "./api";
import {
  formatOdds,
  matches,
  money,
  shortWallet,
  type Market,
  type OddsFormat,
  type ScreenerPreset,
} from "./market";
import { Change, Close, Modal, Thumbnail } from "./ui";

const walletRe = /^0x[0-9a-fA-F]{40}$/;

type Page = "Markets" | "Flow" | "Traders" | "Landscape" | "Watchlist";

interface PaletteProps {
  markets: Market[];
  oddsFormat: OddsFormat;
  light: boolean;
  sample: boolean;
  onNavigate: (page: Page) => void;
  onOpenMarket: (m: Market) => void;
  onSelectPreset: (preset: ScreenerPreset) => void;
  onToggleTheme: () => void;
  onCycleOdds: () => void;
  onExportCsv: () => void;
  onInspectWallet: (wallet: string) => void;
  close: () => void;
}

type CommandItem = {
  id: string;
  group: string;
  label: string;
  meta?: string;
  run: () => void;
  icon: React.ReactNode;
  market?: Market;
};

export function CommandPalette({
  markets,
  oddsFormat,
  light,
  sample,
  onNavigate,
  onOpenMarket,
  onSelectPreset,
  onToggleTheme,
  onCycleOdds,
  onExportCsv,
  onInspectWallet,
  close,
}: PaletteProps) {
  const [term, setTerm] = useState("");
  const [cursor, setCursor] = useState(0);
  const profileHits = useProfileSearch(
    term,
    !sample && term.trim().length >= 3,
  );

  const items = useMemo<CommandItem[]>(() => {
    const q = term.trim();
    const list: CommandItem[] = [];

    if (!sample && walletRe.test(q)) {
      list.push({
        id: "wallet:" + q,
        group: "Wallet",
        label: "Inspect wallet " + shortWallet(q),
        meta: "Dossier & deposits",
        icon: <Wallet size={16} />,
        run: () => {
          close();
          onInspectWallet(q.toLowerCase());
        },
      });
    }

    if (!sample && profileHits.data?.length) {
      for (const hit of profileHits.data.slice(0, 4)) {
        list.push({
          id: "trader:" + hit.wallet,
          group: "Traders",
          label: hit.name,
          meta: shortWallet(hit.wallet),
          icon: <UserSearch size={16} />,
          run: () => {
            close();
            onInspectWallet(hit.wallet);
          },
        });
      }
    }

    const matchedMarkets = (q ? markets.filter((m) => matches(m, q)) : markets)
      .slice(0, q ? 8 : 5)
      .map((m) => ({
        id: "m:" + m.id,
        group: "Markets",
        label: m.question,
        meta: money(m.volume24h) + " 24h",
        icon: <Thumbnail m={m} lazy />,
        market: m,
        run: () => {
          close();
          onOpenMarket(m);
        },
      }));
    list.push(...matchedMarkets);

    const navActions: CommandItem[] = [
      {
        id: "nav:markets",
        group: "Views",
        label: "Markets screener",
        meta: "1",
        icon: <LayoutGrid size={16} />,
        run: () => {
          onNavigate("Markets");
          close();
        },
      },
      {
        id: "nav:flow",
        group: "Views",
        label: "Whale flow tape",
        meta: "2",
        icon: <Activity size={16} />,
        run: () => {
          onNavigate("Flow");
          close();
        },
      },
      {
        id: "nav:traders",
        group: "Views",
        label: "Top traders & wallet lookup",
        meta: "3",
        icon: <Trophy size={16} />,
        run: () => {
          onNavigate("Traders");
          close();
        },
      },
      {
        id: "nav:landscape",
        group: "Views",
        label: "3D market landscape",
        meta: "4",
        icon: <Box size={16} />,
        run: () => {
          onNavigate("Landscape");
          close();
        },
      },
      {
        id: "nav:watchlist",
        group: "Views",
        label: "Saved watchlist",
        meta: "5",
        icon: <Star size={16} />,
        run: () => {
          onNavigate("Watchlist");
          close();
        },
      },
      {
        id: "preset:surge",
        group: "Screener presets",
        label: "Volume surge contracts (≥1.5× 7d avg)",
        icon: <Flame size={16} />,
        run: () => {
          onNavigate("Markets");
          onSelectPreset("surge");
          close();
        },
      },
      {
        id: "preset:contested",
        group: "Screener presets",
        label: "Contested markets (35%–65%)",
        icon: <SlidersHorizontal size={16} />,
        run: () => {
          onNavigate("Markets");
          onSelectPreset("contested");
          close();
        },
      },
      {
        id: "preset:closing",
        group: "Screener presets",
        label: "Closing within 7 days",
        icon: <SlidersHorizontal size={16} />,
        run: () => {
          onNavigate("Markets");
          onSelectPreset("closing");
          close();
        },
      },
      {
        id: "action:odds",
        group: "Actions",
        label: "Switch odds format (% / ¢ / Dec / US)",
        meta: oddsFormat.toUpperCase(),
        icon: <SlidersHorizontal size={16} />,
        run: () => {
          onCycleOdds();
          close();
        },
      },
      {
        id: "action:theme",
        group: "Actions",
        label: light ? "Switch to dark theme" : "Switch to light theme",
        icon: light ? <Moon size={16} /> : <Sun size={16} />,
        run: () => {
          onToggleTheme();
          close();
        },
      },
      {
        id: "action:csv",
        group: "Actions",
        label: "Export filtered markets CSV",
        icon: <Download size={16} />,
        run: () => {
          onExportCsv();
          close();
        },
      },
    ];

    const lower = q.toLowerCase();
    for (const action of navActions) {
      if (
        !lower ||
        action.label.toLowerCase().includes(lower) ||
        action.group.toLowerCase().includes(lower)
      ) {
        list.push(action);
      }
    }
    return list;
  }, [
    term,
    markets,
    oddsFormat,
    light,
    sample,
    profileHits.data,
    close,
    onInspectWallet,
    onOpenMarket,
    onNavigate,
    onSelectPreset,
    onCycleOdds,
    onToggleTheme,
    onExportCsv,
  ]);

  useEffect(() => {
    setCursor(0);
  }, [term]);

  const activeIdx = Math.max(0, Math.min(cursor, items.length - 1));
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, items[activeIdx]?.id]);

  return (
    <Modal label="Command palette" close={close}>
      <div className="palette">
        <div className="palette-input">
          <Search />
          <input
            type="search"
            placeholder="Jump to market, trader name, command, or 0x wallet…"
            aria-label="Command palette search"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setCursor(Math.min(items.length - 1, activeIdx + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setCursor(Math.max(0, activeIdx - 1));
              } else if (
                e.key === "Enter" &&
                items[activeIdx] &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                items[activeIdx].run();
              }
            }}
          />
          <Close close={close} />
        </div>
        <div className="picker-list palette-list" role="listbox">
          {items.map((item, idx) => (
            <button
              key={item.id}
              ref={idx === activeIdx ? selected : undefined}
              role="option"
              aria-selected={idx === activeIdx}
              className={idx === activeIdx ? "active-option" : ""}
              onMouseMove={() => setCursor(idx)}
              onClick={item.run}
            >
              {item.icon}
              <span className="palette-label">
                {item.label}
                <small>{item.group}</small>
              </span>
              {item.market ? (
                <span className="palette-quote">
                  <b>{formatOdds(item.market.probability, oddsFormat)}</b>
                  <Change n={item.market.change24h} />
                </span>
              ) : (
                item.meta && <kbd className="palette-kbd">{item.meta}</kbd>
              )}
            </button>
          ))}
          {!items.length && <p>No matching markets or commands</p>}
        </div>
        <div className="palette-footer">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> navigate
          </span>
          <span>
            <kbd>↵</kbd> run
          </span>
          <span>
            <kbd>/</kbd> table filter
          </span>
          <span>
            <kbd>j</kbd>/<kbd>k</kbd> rows
          </span>
        </div>
      </div>
    </Modal>
  );
}
