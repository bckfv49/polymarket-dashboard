import { api } from "../worker/feeds.mjs";
import sampleUrl from "../sample.json?url";

// Fetch the recorded snapshot only for demo mode or a cold-start outage.
let snapshot: Promise<unknown> | undefined;
function loadSample() {
  snapshot ??= fetch(sampleUrl)
    .then((res) => {
      if (!res.ok) throw new Error("Sample unavailable");
      return res.json();
    })
    .catch((error) => {
      snapshot = undefined;
      throw error;
    });
  return snapshot;
}

export function request(endpoint: string, signal: AbortSignal) {
  signal.throwIfAborted();
  return api(new URL(endpoint, location.origin), loadSample, signal);
}
