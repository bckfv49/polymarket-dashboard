import { useMemo, useState } from "react";
import { Check, Copy, ExternalLink, Wallet } from "lucide-react";
import { useWalletPositions } from "./api";
import { dollars, money, pct, shortWallet } from "./market";
import { Close, Modal } from "./ui";

export function WalletModal({
  wallet,
  label,
  close,
}: {
  wallet: string;
  label?: string;
  close: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const { data, isPending, isError, refetch } = useWalletPositions(wallet);

  const summary = useMemo(() => {
    const rows = data ?? [];
    const totalValue = rows.reduce((acc, r) => acc + r.value, 0);
    const totalCost = rows.reduce((acc, r) => acc + r.cost, 0);
    const totalPnl = rows.reduce((acc, r) => acc + r.pnl, 0);
    const roi = totalCost > 0 ? (totalPnl / totalCost) * 100 : null;
    return { count: rows.length, totalValue, totalCost, totalPnl, roi };
  }, [data]);

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(wallet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Wallet address", wallet);
    }
  }

  return (
    <Modal wide label="Wallet positions" close={close}>
      <div className="wallet-modal">
        <div className="dialog-heading">
          <div className="wallet-head">
            <span className="thumb fallback">
              <Wallet />
            </span>
            <div>
              <h2>{label || shortWallet(wallet)}</h2>
              <div className="meta">
                <span className="mono">{shortWallet(wallet)}</span>
                <button
                  className="inline-link"
                  onClick={copyAddress}
                  title="Copy full address"
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? "Copied" : "Copy"}
                </button>
                <a
                  className="inline-link"
                  href={"https://polymarket.com/profile/" + wallet}
                  target="_blank"
                  rel="noreferrer"
                >
                  Polymarket
                  <ExternalLink size={14} />
                </a>
              </div>
            </div>
          </div>
          <Close close={close} />
        </div>

        <dl className="wallet-stats">
          <div>
            <dt>Open positions</dt>
            <dd>{isPending ? "—" : summary.count}</dd>
          </div>
          <div>
            <dt>Portfolio value</dt>
            <dd>{isPending ? "—" : money(summary.totalValue)}</dd>
          </div>
          <div>
            <dt>Unrealized PnL</dt>
            <dd
              className={
                isPending
                  ? ""
                  : summary.totalPnl > 0
                    ? "up"
                    : summary.totalPnl < 0
                      ? "down"
                      : ""
              }
            >
              {isPending
                ? "—"
                : (summary.totalPnl > 0 ? "+" : "") + money(summary.totalPnl)}
            </dd>
          </div>
          <div>
            <dt>Weighted ROI</dt>
            <dd
              className={
                summary.roi == null
                  ? ""
                  : summary.roi > 0
                    ? "up"
                    : summary.roi < 0
                      ? "down"
                      : ""
              }
            >
              {summary.roi == null
                ? "—"
                : (summary.roi > 0 ? "+" : "") + summary.roi.toFixed(1) + "%"}
            </dd>
          </div>
        </dl>

        {isError ? (
          <div className="empty">
            <p>Unable to load wallet positions</p>
            <button className="control" onClick={() => refetch()}>
              Retry
            </button>
          </div>
        ) : isPending ? (
          <div className="skeleton-stack" aria-busy="true">
            <div className="skeleton-row" />
            <div className="skeleton-row" />
            <div className="skeleton-row" />
            <div className="skeleton-row" />
          </div>
        ) : !data?.length ? (
          <div className="empty">
            <p>No active open positions found for this wallet</p>
          </div>
        ) : (
          <div className="scroll">
            <table className="compact-table">
              <thead>
                <tr>
                  <th>Market</th>
                  <th>Side</th>
                  <th>Shares</th>
                  <th>Entry</th>
                  <th>Now</th>
                  <th>Value</th>
                  <th>Unrealized PnL</th>
                </tr>
              </thead>
              <tbody>
                {data.map((pos, idx) => (
                  <tr key={pos.conditionId + ":" + pos.outcome + ":" + idx}>
                    <td className="cell-title">
                      {pos.eventSlug ? (
                        <a
                          href={
                            "https://polymarket.com/event/" +
                            encodeURIComponent(pos.eventSlug)
                          }
                          target="_blank"
                          rel="noreferrer"
                        >
                          {pos.title}
                        </a>
                      ) : (
                        pos.title
                      )}
                    </td>
                    <td>
                      <span
                        className={
                          "badge " +
                          (pos.outcome.toLowerCase() === "no" ? "down" : "up")
                        }
                      >
                        {pos.outcome || "Yes"}
                      </span>
                    </td>
                    <td className="mono">
                      {pos.size.toLocaleString("en-US", {
                        maximumFractionDigits: 1,
                      })}
                    </td>
                    <td className="mono">{pct(pos.avgPrice, 1)}</td>
                    <td className="mono">{pct(pos.currentPrice, 1)}</td>
                    <td className="mono" title={dollars(pos.value)}>
                      {money(pos.value)}
                    </td>
                    <td
                      className={
                        "mono " +
                        (pos.pnl > 0 ? "up" : pos.pnl < 0 ? "down" : "")
                      }
                    >
                      {(pos.pnl > 0 ? "+" : "") + money(pos.pnl)}{" "}
                      <span className="muted">
                        ({pos.pnlPct > 0 ? "+" : ""}
                        {pos.pnlPct.toFixed(1)}%)
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}
