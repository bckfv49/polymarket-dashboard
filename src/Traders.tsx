import { useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Award,
  ExternalLink,
  History,
  Search,
  Trophy,
  UserSearch,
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
import { Segments } from "./ui";
import type { RecentTrader } from "./recentTraders";

const walletRe = /^0x[0-9a-fA-F]{40}$/;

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

export function TradersView({
  sample,
  recent,
  clearRecent,
  onSearchResult,
  onInspectWallet,
}: {
  sample: boolean;
  recent: RecentTrader[];
  clearRecent: () => void;
  onSearchResult: (wallet: string, label?: string) => void;
  onInspectWallet: (wallet: string, label?: string) => void;
}) {
  const [boardTab, setBoardTab] = useState<"leaderboard" | "winners">(
    "leaderboard",
  );
  const [period, setPeriod] = useState<LeaderboardPeriod>("WEEK");
  const [category, setCategory] = useState<LeaderboardCategory>("OVERALL");
  const [sortBy, setSortBy] = useState<LeaderboardSort>("PNL");
  const input = useRef<HTMLInputElement>(null);
  const [queryInput, setQueryInput] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [walletError, setWalletError] = useState("");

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
  const profileSearch = useProfileSearch(queryInput, !sample);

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

  const trimmed = queryInput.trim();
  const isAddress = walletRe.test(trimmed);
  const showRecent = !trimmed && recent.length > 0;
  const showDropdown =
    searchOpen && (showRecent || (trimmed.length >= 2 && !isAddress));
  const options = showRecent ? recent : (profileSearch.data ?? []);

  function inspect(wallet: string, name?: string) {
    input.current?.blur();
    setSearchOpen(false);
    setWalletError("");
    setQueryInput("");
    onSearchResult(wallet, name);
  }

  function submitLookup(e: React.FormEvent) {
    e.preventDefault();
    if (isAddress) return inspect(trimmed.toLowerCase());
    const first = profileSearch.data?.[0];
    if (first) return inspect(first.wallet, first.name);
    if (trimmed.length < 2) {
      setWalletError("Enter a trader username or 42-character 0x address");
      return;
    }
    if (!profileSearch.isPending) {
      setWalletError("No Polymarket profile matched that name or address");
    }
  }

  if (sample) {
    return (
      <section className="panel empty big" role="status">
        <Trophy />
        <h2>Trader intelligence unavailable in sample mode</h2>
        <p>
          Profile search, deposit histories, PnL attribution and live
          leaderboards read directly from Polymarket Data API v2.
        </p>
        <a className="control primary" href={import.meta.env.BASE_URL}>
          Return to live feed
        </a>
      </section>
    );
  }

  return (
    <div className="view-stack">
      {boardTab === "leaderboard" ? (
        <dl className="stats ledger" aria-label="Leaderboard summary">
          <div>
            <dt>Ranked traders</dt>
            <dd>{board.isPending ? "—" : summary.count}</dd>
            <small>
              {category === "OVERALL" ? "All sectors" : category.toLowerCase()}{" "}
              · {period.toLowerCase()}
            </small>
          </div>
          <div>
            <dt>Combined PnL</dt>
            <dd className={summary.totalPnl >= 0 ? "up" : "down"}>
              {board.isPending
                ? "—"
                : (summary.totalPnl > 0 ? "+" : "") + money(summary.totalPnl)}
            </dd>
            <small>Top 50 realized &amp; mark</small>
          </div>
          <div>
            <dt>Combined volume</dt>
            <dd>{board.isPending ? "—" : money(summary.totalVol)}</dd>
            <small>Notional traded</small>
          </div>
          <div>
            <dt>Median PnL</dt>
            <dd className={summary.medianPnl >= 0 ? "up" : "down"}>
              {board.isPending
                ? "—"
                : (summary.medianPnl > 0 ? "+" : "") + money(summary.medianPnl)}
            </dd>
            <small>Typical top-50 trader</small>
          </div>
        </dl>
      ) : (
        <dl className="stats ledger" aria-label="Biggest wins summary">
          <div>
            <dt>Resolved wins</dt>
            <dd>{winners.isPending ? "—" : winnerSummary.count}</dd>
            <small>
              {category === "OVERALL" ? "All sectors" : category.toLowerCase()}{" "}
              · {period.toLowerCase()}
            </small>
          </div>
          <div>
            <dt>Largest single win</dt>
            <dd className="up">
              {winners.isPending ? "—" : "+" + money(winnerSummary.topWin)}
            </dd>
            <small>Single contract payout</small>
          </div>
          <div>
            <dt>Combined profits</dt>
            <dd className="up">
              {winners.isPending ? "—" : "+" + money(winnerSummary.totalPnl)}
            </dd>
            <small>Top 30 resolved winners</small>
          </div>
          <div>
            <dt>Peak return multiple</dt>
            <dd className="up">
              {winners.isPending
                ? "—"
                : winnerSummary.topMult > 0
                  ? winnerSummary.topMult.toFixed(1) + "×"
                  : "—"}
            </dd>
            <small>Final payout / cost</small>
          </div>
        </dl>
      )}

      <div className="toolbar traders-bar">
        <div
          className="trader-search-wrap"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              input.current?.focus();
              setSearchOpen(false);
              setWalletError("");
            } else if (
              showDropdown &&
              (e.key === "ArrowDown" || e.key === "ArrowUp")
            ) {
              const rows = Array.from(
                e.currentTarget.querySelectorAll<HTMLButtonElement>(
                  '[role="option"]',
                ),
              );
              if (!rows.length) return;
              e.preventDefault();
              const index = rows.findIndex((row) => row === e.target);
              const next =
                e.key === "ArrowDown"
                  ? Math.min(index + 1, rows.length - 1)
                  : index - 1;
              (rows[next] ?? input.current)?.focus();
            }
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget))
              setSearchOpen(false);
          }}
        >
          <form className="wallet-lookup" onSubmit={submitLookup}>
            <div className="search wallet-search">
              <Search />
              <input
                aria-label="Search trader by username or 0x wallet"
                placeholder="Search trader username or paste 0x… wallet"
                value={queryInput}
                maxLength={60}
                ref={input}
                autoComplete="off"
                aria-haspopup="listbox"
                onFocus={() => setSearchOpen(true)}
                onClick={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearchOpen(true);
                  setQueryInput(e.target.value);
                  if (walletError) setWalletError("");
                }}
              />
              {queryInput && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    input.current?.focus();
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
                role="listbox"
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
                  options.map((hit) => (
                    <button
                      onMouseDown={(e) => e.preventDefault()}
                      key={hit.wallet}
                      role="option"
                      onClick={() => inspect(hit.wallet, hit.name)}
                    >
                      {showRecent ? (
                        <History size={15} />
                      ) : (
                        <Wallet size={15} />
                      )}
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
                        Dossier <ArrowUpRight size={13} />
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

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
              <button className="control" onClick={() => board.refetch()}>
                Try again
              </button>
            </div>
          ) : board.isPending ? (
            <div className="skeleton-stack pad" aria-busy="true">
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="skeleton-row" />
              ))}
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
                  <th aria-label="Inspect" />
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
                        Dossier <ArrowUpRight size={14} />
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
              <button className="control" onClick={() => winners.refetch()}>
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
