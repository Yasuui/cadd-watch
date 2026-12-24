import { LIMITS } from '../config.ts';

export class RpcError extends Error {
  constructor(url: string, message: string) {
    super(`${hostOf(url)}: ${redact(message, url)}`);
  }
}

/** Host only, so logs and snapshots never carry a keyed RPC URL path or query. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'invalid-url';
  }
}

/**
 * Removes an endpoint's URL, and any path, query or login part long enough to be an API key, from
 * text that will be logged or committed. Providers echo keys in error bodies, and fetch() puts the
 * whole URL in its message when the URL is malformed.
 */
export function redact(text: string, url: string): string {
  let out = text.replaceAll(url, hostOf(url));
  if (URL.canParse(url)) {
    const u = new URL(url);
    const parts = [u.username, u.password, ...u.pathname.split('/'), ...u.searchParams.values()];
    for (const p of parts) if (p.length >= 8) out = out.replaceAll(p, '[redacted]');
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One JSON-RPC call with timeout and exponential backoff retries on the same endpoint. */
export async function jsonRpc<T>(url: string, method: string, params: unknown[], attempts = LIMITS.rpcAttempts): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': 'cadd-watch-collector' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(LIMITS.rpcTimeoutMs),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${method}: ${redact(text, url).slice(0, 120)}`);
      let body: { result?: T; error?: { code?: number; message?: string } };
      try {
        body = JSON.parse(text);
      } catch {
        throw new Error(`non-JSON response for ${method}: ${redact(text, url).slice(0, 80)}`);
      }
      if (body.error) throw new Error(`${method} error ${body.error.code}: ${body.error.message}`);
      if (body.result === undefined) throw new Error(`${method} returned no result`);
      return body.result;
    } catch (err) {
      last = err;
      if (i < attempts - 1) await sleep(500 * 2 ** i);
    }
  }
  throw new RpcError(url, last instanceof Error ? last.message : String(last));
}

/** Fetch JSON over HTTP GET with timeout and retries. */
export async function getJson<T>(url: string, attempts = LIMITS.rpcAttempts): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        headers: { accept: 'application/json', 'user-agent': 'cadd-watch-collector' },
        signal: AbortSignal.timeout(LIMITS.rpcTimeoutMs),
      });
      if (!res.ok) throw new Error(`${hostOf(url)}: HTTP ${res.status}`);
      return (await res.json()) as T;
    } catch (err) {
      last = err;
      if (i < attempts - 1) await sleep(500 * 2 ** i);
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}
