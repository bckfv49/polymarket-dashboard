import { useQuery } from "@tanstack/react-query";
import type { Market, Point } from "./market";

export async function get<T>(path: string, signal: AbortSignal): Promise<T> {
  const endpoint = "/api/markets" + path;
  const res =
    import.meta.env.MODE === "static"
      ? await (await import("./direct")).request(endpoint, signal)
      : await fetch(endpoint, { signal });
  if (!res.ok) throw new Error("Data unavailable");
  return res.json();
}

export const marketQuery = (id: string) => ({
  queryKey: ["market", id],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    get<Market>("/" + id, signal),
  staleTime: 120000,
  refetchInterval: 120000,
  retry: false,
});

export function useHistory(
  m: Market | undefined,
  sample: boolean,
  intraday = false,
) {
  const fine = intraday && !sample;
  return useQuery({
    queryKey: ["history", m?.id, sample, fine],
    queryFn: ({ signal }) =>
      get<Point[]>(
        "/" +
          m?.id +
          "/history" +
          (sample ? "?sample=true" : fine ? "?intraday=true" : ""),
        signal,
      ),
    enabled: !!m,
    staleTime: fine ? 60000 : 300000,
    refetchInterval: sample ? false : fine ? 60000 : 300000,
  });
}
