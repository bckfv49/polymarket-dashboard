import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { get } from "./api";
import { formatOdds, type Market, type OddsFormat } from "./market";
import { Close, Modal, Thumbnail } from "./ui";

/** Searches every active contract, not only the loaded selection. */
export function Catalog({
  initial,
  oddsFormat,
  open,
  close,
}: {
  initial: string;
  oddsFormat: OddsFormat;
  open: (m: Market) => void;
  close: () => void;
}) {
  const client = useQueryClient();
  const [text, setText] = useState(initial);
  const [term, setTerm] = useState(initial);
  const next = text.trim();
  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(next), 300);
    return () => window.clearTimeout(timer);
  }, [next]);
  const enabled = term.length >= 2;
  const { data, isError, refetch } = useQuery({
    queryKey: ["catalog", term],
    queryFn: ({ signal }) =>
      get<Market[]>("/search?q=" + encodeURIComponent(term), signal),
    enabled,
    staleTime: 120000,
  });
  return (
    <Modal label="Search Polymarket" close={close}>
      <div className="dialog-heading">
        <h2>Search Polymarket</h2>
        <Close close={close} />
      </div>
      <label className="search">
        <Search />
        <input
          type="search"
          placeholder="Any active contract"
          aria-label="Search every active contract"
          maxLength={80}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) setTerm(next);
          }}
        />
      </label>
      {enabled && (
        <p className="query-title">
          Active contracts for “{term}” · Sorted by 24h volume
        </p>
      )}
      <div className="picker-list">
        {data?.map((m) => (
          <button
            key={m.id}
            onClick={() => {
              client.setQueryData(["market", m.id], m);
              open(m);
            }}
          >
            <Thumbnail m={m} lazy />
            <span>{m.question}</span>
            <b>{formatOdds(m.probability, oddsFormat)}</b>
          </button>
        ))}
        {!enabled ? (
          <p>Enter at least two characters</p>
        ) : isError ? (
          <button onClick={() => refetch()}>Search failed · Retry</button>
        ) : !data ? (
          <p>Searching…</p>
        ) : !data.length ? (
          <p>No active contracts found</p>
        ) : null}
      </div>
    </Modal>
  );
}
