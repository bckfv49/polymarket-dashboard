import { Star, Wallet } from "lucide-react";
import type { SavedWallet } from "./savedWallets";
import { shortWallet } from "./market";

export function TrackedWallets({
  wallets,
  sample,
  inspect,
  remove,
}: {
  wallets: SavedWallet[];
  sample: boolean;
  inspect: (wallet: string, label?: string) => void;
  remove: (wallet: string, name: string) => void;
}) {
  if (!wallets.length)
    return (
      <div className="empty big" role="status">
        <Star />
        <h2>No tracked wallets yet</h2>
        <p>
          Open a trader profile and press the star. The wallet stays in this
          browser.
        </p>
      </div>
    );
  return (
    <section className="panel tracked" aria-label="Tracked wallets">
      {sample && (
        <p className="tracked-note">
          Trader profiles are unavailable in sample mode.
        </p>
      )}
      <ul className="tracked-list">
        {wallets.map(({ wallet, name }) => (
          <li key={wallet}>
            <button
              className="tracked-open"
              disabled={sample}
              title={"Open profile " + wallet}
              onClick={() => inspect(wallet, name)}
            >
              <Wallet />
              <span>{name}</span>
              <small className="mono">{shortWallet(wallet)}</small>
            </button>
            <button
              className="icon star saved"
              aria-label={"Stop tracking " + name}
              title="Stop tracking"
              onClick={() => remove(wallet, name)}
            >
              <Star fill="currentColor" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
