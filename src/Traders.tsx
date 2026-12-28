import { useMemo, useState } from "react";
import { ArrowUpRight, Search, Trophy, Wallet } from "lucide-react";
import { useLeaderboard, type LeaderboardPeriod } from "./api";
import { dollars, money, shortWallet } from "./market";
import { Segments } from "./ui";

const walletRe = /^0x[0-9a-fA-F]{40}$/;

export function TradersView({
  sample,
  onInspectWallet,
}: {
  sample: boolean;
  onInspectWallet: (wallet: string, label?: string) => void;
}) {
  const [period, setPeriod] = useState<LeaderboardPeriod>("WEEK");
  const [walletInput, setWalletInput] = useState("");
  const [walletError, setWalletError] = useState("");
  const board = useLeaderboard(period, !sample);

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

  function submitWallet(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = walletInput.trim();
    if (!walletRe.test(cleaned)) {
      setWalletError("Enter a valid 42-character 0x Polygon address");
      return;
    }
    setWalletError("");
    onInspectWallet(cleaned.toLowerCase());
  }

  if (sample) {
    return (
      <section className="panel empty big" role="status">
        <Trophy />
        <h2>Leaderboard unavailable in sample mode</h2>
        <p>
          Top trader rankings and live wallet inspection connect directly to
          Polymarket Data API v2.
        </p>
        <a className="control primary" href={import.meta.env.BASE_URL}>
          Return to live feed
        </a>
      </section>
    );
  }

  return (
    <div className="view-stack">
      <dl className="stats ledger" aria-label="Leaderboard summary">
        <div>
          <dt>Ranked traders</dt>
          <dd>{board.isPending ? "—" : summary.count}</dd>
          <small>Period: {period.toLowerCase()}</small>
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

      <div className="toolbar traders-bar">
        <form className="wallet-lookup" onSubmit={submitWallet}>
          <div className="search wallet-search">
            <Search />
            <input
              aria-label="Inspect wallet address"
              placeholder="Inspect any 0x… Polymarket wallet"
              value={walletInput}
              onChange={(e) => {
                setWalletInput(e.target.value);
                if (walletError) setWalletError("");
              }}
            />
          </div>
          <button className="control primary" type="submit">
            <Wallet size={15} />
            Inspect wallet
          </button>
          {walletError && (
            <span className="field-error" role="alert">
              {walletError}
            </span>
          )}
        </form>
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
                      <strong>{row.name}</strong>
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
                      Positions <ArrowUpRight size={14} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
