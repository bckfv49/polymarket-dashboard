export function api(
  url: URL,
  sample: () => Promise<unknown>,
  signal?: AbortSignal,
): Promise<Response>;
