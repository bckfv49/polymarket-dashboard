import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  ArrowUpToLine,
  Award,
  ChartNoAxesCombined,
  ChartPie,
  ChartSpline,
  ExternalLink,
  History,
  Percent,
  Search,
  Trophy,
  UserSearch,
  Users,
  Wallet,
  X,
} from "lucide-react";
import {
  useBiggestWinners,
  useLeaderboard,
  useProfileSearch,
  type LeaderboardCategory,
  type LeaderboardPeriod,
  type LeaderboardSort,
} from "./api";
import { date, dollars, money, shortWallet } from "./market";
import { liveFeedUrl, Segments } from "./ui";
import type { SavedWallet } from "./savedWallets";
import { walletRe } from "./urlState";

const categoryOptions: [LeaderboardCategory, string][] = [
  ["OVERALL", "All"],
  ["POLITICS", "Politics"],
  ["SPORTS", "Sports"],
  ["CRYPTO", "Crypto"],
  ["ECONOMICS", "Economics"],
  ["TECH", "Tech"],
  ["FINANCE", "Finance"],
  ["CULTURE", "Culture"],
  ["WEATHER", "Weather"],
];

type TraderSearchProps = {
  recent: SavedWallet[];
  clearRecent: () => void;
  onSearchResult: (wallet: string, label?: string) => void;
};

function TraderSearch({
  recent,
  clearRecent,
  onSearchResult,
}: TraderSearchProps) {
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const request = useRef(0);
  const [queryInput, setQueryInput] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [walletError, setWalletError] = useState("");
  const [activeWallet, setActiveWallet] = useState("");

  const trimmed = queryInput.trim();
  const isAddress = walletRe.test(trimmed);
  const profileSearch = useProfileSearch(queryInput, !isAddress);
  const showRecent = !trimmed && recent.length > 0;
  const showDropdown =
    searchOpen && (showRecent || (trimmed.length >= 2 && !isAddress));
  const options = showRecent ? recent : (profileSearch.data ?? []);
  const hasOptions =
    showDropdown &&
    options.length > 0 &&
    (showRecent || profileSearch.isSuccess);
  const activeIndex = hasOptions
    ? options.findIndex((hit) => hit.wallet === activeWallet)
    : -1;
  const activeOption = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    activeOption.current?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  function inspect(wallet: string, name?: string) {
    request.current++;
    input.current?.blur();
    setSearchOpen(false);
    setActiveWallet("");
    setWalletError("");
    setQueryInput("");
    onSearchResult(wallet, name);
  }

  async function submitLookup(e: React.FormEvent) {
    e.preventDefault();
    const chosen = options[activeIndex];
    if (chosen) return inspect(chosen.wallet, chosen.name);
    if (isAddress) return inspect(trimmed.toLowerCase());
    if (trimmed.length < 2) {
      setWalletError("Enter a trader username or 42-character 0x address");
      return;
    }
    const id = ++request.current;
    const results = profileSearch.isSuccess
      ? profileSearch
      : await profileSearch.refetch({ cancelRefetch: false });
    if (!input.current || request.current !== id) return;
    const first = results.isSuccess ? results.data?.[0] : undefined;
    if (first) return inspect(first.wallet, first.name);
    setSearchOpen(false);
    setWalletError(
      results.isError
        ? "Search unavailable. Try again."
        : "No Polymarket profile matched that name or address",
    );
  }

  return (
    <div
      className="trader-search-wrap"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (
          e.key === "ArrowDown" &&
          !searchOpen &&
          e.target === input.current
        ) {
          e.preventDefault();
          setSearchOpen(true);
        } else if (e.key === "Escape") {
          request.current++;
          e.stopPropagation();
          input.current?.focus();
          setSearchOpen(false);
          setActiveWallet("");
          setWalletError("");
        } else if (
          showDropdown &&
          (e.key === "ArrowDown" || e.key === "ArrowUp")
        ) {
          if (!hasOptions || e.target !== input.current) return;
          e.preventDefault();
          // One step above the first option returns to the typed text.
          const next =
            e.key === "ArrowDown"
              ? Math.min(activeIndex + 1, options.length - 1)
              : activeIndex - 1;
          setActiveWallet(options[next]?.wallet ?? "");
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          request.current++;
          setSearchOpen(false);
        }
      }}
    >
      <form className="wallet-lookup" onSubmit={submitLookup}>
        <div className="search wallet-search">
          <Search />
          <input
            aria-label="Search trader by username or 0x wallet"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={hasOptions}
            aria-controls={hasOptions ? listId : undefined}
            aria-activedescendant={
              activeIndex >= 0 ? listId + "-" + activeIndex : undefined
            }
            placeholder="Trader username or 0x… wallet"
            value={queryInput}
            maxLength={60}
            ref={input}
            autoComplete="off"
            aria-haspopup="listbox"
            onFocus={() => setSearchOpen(true)}
            onClick={() => setSearchOpen(true)}
            onChange={(e) => {
              request.current++;
              setSearchOpen(true);
              setActiveWallet("");
              setQueryInput(e.target.value);
              if (walletError) setWalletError("");
            }}
          />
          {queryInput && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                request.current++;
                input.current?.focus();
                setSearchOpen(true);
                setQueryInput("");
                setWalletError("");
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>
        <button className="control primary" type="submit">
          {isAddress ? <Wallet size={15} /> : <UserSearch size={15} />}
          {isAddress ? "Inspect wallet" : "Find trader"}
        </button>
        {walletError && (
          <span className="field-error" role="alert">
            {walletError}
          </span>
        )}
      </form>

      {showDropdown && (
        <div className="profile-dropdown">
          {showRecent && (
            <div className="recent-header">
              <span>Recent searches</span>
              <button
                type="button"
                aria-label="Clear recent traders"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  input.current?.focus();
                  clearRecent();
                }}
              >
                Clear
              </button>
            </div>
          )}
          <div
            id={listId}
            role={hasOptions ? "listbox" : "status"}
            aria-label={
              showRecent
                ? "Recent trader searches"
                : "Matching Polymarket profiles"
            }
          >
            {!showRecent && profileSearch.isPending ? (
              <p className="muted">Searching Polymarket profiles…</p>
            ) : !showRecent && profileSearch.isError ? (
              <p className="muted">Profile search unavailable right now.</p>
            ) : !options.length ? (
              <p className="muted">No profiles matched “{trimmed}”</p>
            ) : (
              options.map((hit, i) => (
                <button
                  id={listId + "-" + i}
                  ref={i === activeIndex ? activeOption : undefined}
                  type="button"
                  tabIndex={-1}
                  aria-selected={i === activeIndex}
                  onMouseDown={(e) => e.preventDefault()}
                  key={hit.wallet}
                  role="option"
                  onClick={() => inspect(hit.wallet, hit.name)}
                >
                  {showRecent ? <History size={15} /> : <Wallet size={15} />}
                  <span className="profile-hit-main">
                    <strong>{hit.name}</strong>
                    <small className="mono">
                      {shortWallet(hit.wallet)}
                      {"pseudonym" in hit &&
                      hit.pseudonym &&
                      hit.pseudonym !== hit.name
                        ? " · " + hit.pseudonym
                        : ""}
                    </small>
                  </span>
                  <span className="inspect-cue">
                    Profile <ArrowUpRight size={13} />
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function TradersView({
  sample,
  recent,
  clearRecent,
  onSearchResult,
  onInspectWallet,
}: TraderSearchProps & {
  sample: boolean;
  onInspectWallet: (wallet: string, label?: string) => void;
}) {
  const [boardTab, setBoardTab] = useState<"leaderboard" | "winners">(
    "leaderboard",
  );
  const [period, setPeriod] = useState<LeaderboardPeriod>("WEEK");
  const [category, setCategory] = useState<LeaderboardCategory>("OVERALL");
  const [sortBy, setSortBy] = useState<LeaderboardSort>("PNL");
  const board = useLeaderboard(
    period,
    category,
    sortBy,
    !sample && boardTab === "leaderboard",
  );
  const winners = useBiggestWinners(
    period,
    category,
    !sample && boardTab === "winners",
  );

  const summary = useMemo(() => {
    const rows = board.data ?? [];
    const totalPnl = rows.reduce((acc, r) => acc + r.pnl, 0);
    const totalVol = rows.reduce((acc, r) => acc + r.volume, 0);
    const pnls = rows.map((r) => r.pnl).sort((a, b) => a - b);
    const mid = Math.floor(pnls.length / 2);
    const medianPnl = pnls.length
      ? pnls.length % 2
        ? pnls[mid]
        : (pnls[mid - 1] + pnls[mid]) / 2
      : 0;
    return { count: rows.length, totalPnl, totalVol, medianPnl };
  }, [board.data]);

  const winnerSummary = useMemo(() => {
    const rows = winners.data ?? [];
    const totalPnl = rows.reduce((acc, r) => acc + r.pnl, 0);
    const topWin = rows.reduce((best, r) => Math.max(best, r.pnl), 0);
    const topMult = rows.reduce(
      (best, r) => (r.multiple && r.multiple > best ? r.multiple : best),
      0,
    );
    return { count: rows.length, totalPnl, topWin, topMult };
  }, [winners.data]);

  if (sample) {
    return (
      <section className="panel empty big" role="status">
        <Trophy />
        <h2>Trader profiles unavailable in sample mode</h2>
        <p>Switch to the live feed to search profiles and view rankings.</p>
        <a className="control primary" href={liveFeedUrl()}>
          Return to live feed
        </a>
      </section>
    );
  }

  const hasRankings = board.isSuccess && summary.count > 0;
  const hasWins = winners.isSuccess && winnerSummary.count > 0;
  const sector = categoryOptions.find(([id]) => id === category)?.[1];
  const windowLabel = {
    DAY: "24 hours",
    WEEK: "7 days",
    MONTH: "30 days",
    ALL: "All time",
  }[period];
  return (
    <div className="view-stack">
      {boardTab === "leaderboard" ? (
        <dl className="stats ledger" aria-label="Leaderboard summary">
          <div>
            <dt>
              <Users />
              Ranked traders
            </dt>
            <dd>{board.isSuccess ? summary.count : "—"}</dd>
            <dd className="stat-note">
              {category === "OVERALL" ? "All sectors" : sector} · {windowLabel}
            </dd>
          </div>
          <div>
            <dt>
              <ChartSpline />
              Combined PnL
            </dt>
            <dd
              className={
                !hasRankings ? "" : summary.totalPnl >= 0 ? "up" : "down"
              }
            >
              {!hasRankings
                ? "—"
                : (summary.totalPnl > 0 ? "+" : "") + money(summary.totalPnl)}
            </dd>
            <dd className="stat-note">Ranked traders only</dd>
          </div>
          <div>
            <dt>
              <ChartNoAxesCombined />
              Combined volume
            </dt>
            <dd>{hasRankings ? money(summary.totalVol) : "—"}</dd>
            <dd className="stat-note">Notional traded</dd>
          </div>
          <div>
            <dt>
              <ChartPie />
              Median PnL
            </dt>
            <dd
              className={
                !hasRankings ? "" : summary.medianPnl >= 0 ? "up" : "down"
              }
            >
              {!hasRankings
                ? "—"
                : (summary.medianPnl > 0 ? "+" : "") + money(summary.medianPnl)}
            </dd>
            <dd className="stat-note">Median per trader</dd>
          </div>
        </dl>
      ) : (
        <dl className="stats ledger" aria-label="Biggest wins summary">
          <div>
            <dt>
              <Award />
              Resolved wins
            </dt>
            <dd>{winners.isSuccess ? winnerSummary.count : "—"}</dd>
            <dd className="stat-note">
              {category === "OVERALL" ? "All sectors" : sector} · {windowLabel}
            </dd>
          </div>
          <div>
            <dt>
              <ArrowUpToLine />
              Largest single win
            </dt>
            <dd className={hasWins ? "up" : ""}>
              {hasWins ? "+" + money(winnerSummary.topWin) : "—"}
            </dd>
            <dd className="stat-note">Profit on one contract</dd>
          </div>
          <div>
            <dt>
              <ChartSpline />
              Combined profits
            </dt>
            <dd className={hasWins ? "up" : ""}>
              {hasWins ? "+" + money(winnerSummary.totalPnl) : "—"}
            </dd>
            <dd className="stat-note">Displayed wins</dd>
          </div>
          <div>
            <dt>
              <Percent />
              Peak return multiple
            </dt>
            <dd className={hasWins && winnerSummary.topMult > 0 ? "up" : ""}>
              {!hasWins
                ? "—"
                : winnerSummary.topMult > 0
                  ? winnerSummary.topMult.toFixed(1) + "×"
                  : "—"}
            </dd>
            <dd className="stat-note">Final payout / cost</dd>
          </div>
        </dl>
      )}

      <div className="toolbar traders-bar">
        <TraderSearch
          recent={recent}
          clearRecent={clearRecent}
          onSearchResult={onSearchResult}
        />
        <div className="traders-filters">
          <Segments<"leaderboard" | "winners">
            label="Traders view"
            items={[
              ["leaderboard", "Leaderboard"],
              ["winners", "Biggest wins"],
            ]}
            selected={boardTab}
            select={setBoardTab}
          />
          {boardTab === "leaderboard" && (
            <Segments<LeaderboardSort>
              label="Leaderboard sort"
              items={[
                ["PNL", "By PnL"],
                ["VOLUME", "By Vol"],
              ]}
              selected={sortBy}
              select={setSortBy}
            />
          )}
          <Segments<LeaderboardPeriod>
            label="Leaderboard window"
            items={[
              ["DAY", "24H"],
              ["WEEK", "7D"],
              ["MONTH", "30D"],
              ["ALL", "All"],
            ]}
            selected={period}
            select={setPeriod}
          />
        </div>
      </div>

      <div className="presets" role="group" aria-label="Trader category">
        <span className="presets-label">Sector</span>
        {categoryOptions.map(([id, label]) => (
          <button
            key={id}
            aria-pressed={category === id}
            onClick={() => setCategory(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {boardTab === "leaderboard" ? (
        <section className="table-section" aria-label="Top Polymarket traders">
          {board.isError ? (
            <div className="empty big">
              <h2>Unable to load leaderboard</h2>
              <button
                className="control"
                disabled={board.isFetching}
                onClick={() => board.refetch()}
              >
                Try again
              </button>
            </div>
          ) : board.isPending ? (
            <div className="skeleton-stack pad" aria-busy="true">
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="skeleton-row" />
              ))}
            </div>
          ) : !hasRankings ? (
            <div className="empty big">
              <h2>No ranked traders in this window</h2>
              <p>Choose another sector or time period.</p>
            </div>
          ) : (
            <table className="traders-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Trader</th>
                  <th>PnL</th>
                  <th>Volume</th>
                  <th className="hide-sm">PnL / vol</th>
                  <th className="action-col">
                    <span className="sr-only">Inspect</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(board.data ?? []).map((row) => (
                  <tr
                    key={row.wallet}
                    onClick={() => onInspectWallet(row.wallet, row.name)}
                  >
                    <td className="mono muted">{row.rank}</td>
                    <td className="trader-cell">
                      <div>
                        <button
                          className="trader-name"
                          aria-label={"Inspect " + row.name}
                        >
                          <strong>{row.name}</strong>
                        </button>
                        <small className="mono">
                          {shortWallet(row.wallet)}
                          {row.xUsername ? " · @" + row.xUsername : ""}
                        </small>
                      </div>
                    </td>
                    <td
                      className={"mono " + (row.pnl >= 0 ? "up" : "down")}
                      title={dollars(row.pnl)}
                    >
                      {(row.pnl > 0 ? "+" : "") + money(row.pnl)}
                    </td>
                    <td className="mono" title={dollars(row.volume)}>
                      {money(row.volume)}
                    </td>
                    <td
                      className={
                        "mono hide-sm " +
                        (row.roi !== null && row.roi > 0
                          ? "up"
                          : row.roi !== null && row.roi < 0
                            ? "down"
                            : "muted")
                      }
                    >
                      {row.roi === null || row.volume < 1000
                        ? "—"
                        : row.roi > 9.99
                          ? ">999%"
                          : (row.roi > 0 ? "+" : "") +
                            (row.roi * 100).toFixed(1) +
                            "%"}
                    </td>
                    <td className="action-col">
                      <span className="inspect-cue">
                        Profile <ArrowUpRight size={14} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ) : (
        <section className="table-section" aria-label="Biggest single wins">
          {winners.isError ? (
            <div className="empty big">
              <h2>Unable to load biggest winners</h2>
              <button
                className="control"
                disabled={winners.isFetching}
                onClick={() => winners.refetch()}
              >
                Try again
              </button>
            </div>
          ) : winners.isPending ? (
            <div className="skeleton-stack pad" aria-busy="true">
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="skeleton-row" />
              ))}
            </div>
          ) : !winners.data?.length ? (
            <div className="empty big">
              <Award />
              <h2>No recorded wins in this window</h2>
            </div>
          ) : (
            <table className="traders-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Trader &amp; Event</th>
                  <th className="hide-sm">Stake</th>
                  <th className="hide-sm">Payout</th>
                  <th>Profit</th>
                  <th>Multiple</th>
                </tr>
              </thead>
              <tbody>
                {winners.data.map((row) => (
                  <tr
                    key={row.rank + ":" + row.wallet + ":" + row.eventSlug}
                    onClick={() => onInspectWallet(row.wallet, row.name)}
                  >
                    <td className="mono muted">{row.rank}</td>
                    <td className="trader-cell">
                      <div>
                        <button
                          className="trader-name"
                          aria-label={"Inspect " + row.name}
                        >
                          <strong>{row.name}</strong>
                        </button>
                        <small>
                          {row.eventTitle || shortWallet(row.wallet)}
                          {row.resolvedAt
                            ? " · " + date(row.resolvedAt, true)
                            : ""}
                          {row.eventSlug && (
                            <>
                              {" · "}
                              <a
                                className="inline-link"
                                href={
                                  "https://polymarket.com/event/" +
                                  encodeURIComponent(row.eventSlug)
                                }
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                              >
                                Event <ExternalLink size={11} />
                              </a>
                            </>
                          )}
                        </small>
                      </div>
                    </td>
                    <td
                      className="mono hide-sm muted"
                      title={dollars(row.initialValue)}
                    >
                      {money(row.initialValue)}
                    </td>
                    <td
                      className="mono hide-sm"
                      title={dollars(row.finalValue)}
                    >
                      {money(row.finalValue)}
                    </td>
                    <td className="mono up" title={dollars(row.pnl)}>
                      +{money(row.pnl)}
                    </td>
                    <td className="mono">
                      {row.multiple ? (
                        <span className="vel-pill">{row.multiple}×</span>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
}
