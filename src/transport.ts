export function request(endpoint: string, signal: AbortSignal) {
  return fetch(endpoint, { signal });
}
