import pkg from "../package.json" with { type: "json" };

// Web-API stand-ins for the Node globals the readers would otherwise need, so the same modules run under Node, Bun and
// workerd (test/workerd checks that nothing else slips in).

/** Environment variables under Node, Bun and workerd with `nodejs_compat`; none under workerd without it. */
export const processEnv = (): Record<string, string | undefined> =>
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

/** Ripple time counts seconds from 2000-01-01 UTC. */
export const fromRippleTime = (seconds: number): Date => new Date((seconds + 946_684_800) * 1000);

const USER_AGENT = `xrpler/${pkg.version}`;

/** One GET (or HEAD) under xrpler's name, given up after `timeoutMs` or when `signal` aborts. */
export const get = ({
  url,
  timeoutMs,
  headers,
  method,
  redirect,
  signal,
  fetcher = fetch,
}: {
  url: string | URL;
  timeoutMs: number;
  headers?: Record<string, string>;
  method?: "HEAD";
  /** To read where a page points instead of going there. */
  redirect?: "manual";
  signal?: AbortSignal;
  fetcher?: typeof fetch;
}): Promise<Response> => fetcher(url, { method, redirect, headers: { "User-Agent": USER_AGENT, ...headers }, signal: deadline(timeoutMs, signal) });

/** Puts the source's name on a request that got no answer (timeout, DNS, TLS), whose own message does not say whose it was. */
export const named =
  (name: string) =>
  (error: Error): never => {
    // The caller stopped it; the source did not fail.
    if (error.name === "AbortError") throw error;
    throw new Error(`${name}: ${error.message}`);
  };

/** A fetch that also stops when `signal` does, so a reader that takes a `fetcher` can be cancelled from outside. */
export const abortable = (signal: AbortSignal | undefined): typeof fetch =>
  signal ? (((input: Request | string | URL, init: RequestInit = {}) => fetch(input, { ...init, signal: init.signal ? AbortSignal.any([init.signal, signal]) : signal })) as typeof fetch) : fetch;

/** Aborts after `ms` or when `signal` does, whichever comes first. */
export const deadline = (ms: number, signal?: AbortSignal): AbortSignal => AbortSignal.any([AbortSignal.timeout(ms), ...(signal ? [signal] : [])]);

/** PI_OFFLINE as pi reads it (isTruthyEnvFlag in its main.js): only 1, true or yes; PI_OFFLINE=0 is online. */
export function isOffline(env = processEnv()): boolean {
  const value = env.PI_OFFLINE?.toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

/**
 * Standard or URL-safe base64, with full padding or none. Throws on malformed input (a length of 4n+1, partial or
 * extra padding, `=` before the end), which Node's Buffer would silently decode.
 */
export function fromBase64(text: string): Uint8Array {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // In slices: spreading megabytes into one String.fromCharCode call overflows the stack.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
