import { LIMITS } from '../config.ts';

export class RpcError extends Error {
  readonly url: string;
  constructor(url: string, message: string) {
    super(`${hostOf(url)}: ${message}`);
    this.url = url;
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
      if (!res.ok) throw new RpcError(url, `HTTP ${res.status} for ${method}: ${text.slice(0, 120)}`);
      let body: { result?: T; error?: { code?: number; message?: string } };
      try {
        body = JSON.parse(text);
      } catch {
        throw new RpcError(url, `non-JSON response for ${method}: ${text.slice(0, 80)}`);
      }
      if (body.error) throw new RpcError(url, `${method} error ${body.error.code}: ${body.error.message}`);
      if (body.result === undefined) throw new RpcError(url, `${method} returned no result`);
      return body.result;
    } catch (err) {
      last = err;
      if (i < attempts - 1) await sleep(500 * 2 ** i);
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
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
