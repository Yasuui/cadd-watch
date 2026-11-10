import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ISSUER, LIMITS } from '../config.ts';
import { hostOf } from '../rpc/jsonrpc.ts';
import type { IssuerReport } from '../schema.ts';

/**
 * The issuer's daily reserve report is a PDF that is replaced in place, so its URL is not a stable citation.
 * We record its SHA-256 and archive the bytes once per unique hash. Fields are not parsed (the PDF text uses
 * glyph encodings that need a PDF library); the archived file is the evidence.
 */
export async function captureDailyReserveReport(repoRoot: string, archive: boolean): Promise<IssuerReport> {
  const fetchedAt = new Date().toISOString();
  const base = {
    url: ISSUER.dailyReserveReportDownload,
    viewUrl: ISSUER.dailyReserveReportView,
    fetchedAt,
    note: 'Prepared by CAD Digital Inc.; the issuer states daily reports are not independently audited or reviewed. Values are not parsed by the collector.',
  };
  try {
    const res = await fetch(ISSUER.dailyReserveReportDownload, {
      headers: { 'user-agent': 'cadd-watch-collector' },
      redirect: 'follow',
      signal: AbortSignal.timeout(LIMITS.rpcTimeoutMs),
    });
    if (!res.ok) throw new Error(`${hostOf(ISSUER.dailyReserveReportDownload)}: HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > ISSUER.maxBytes) throw new Error(`unexpected size ${bytes.length}`);
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('response is not a PDF');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    let archivedPath: string | undefined;
    if (archive) {
      const dir = join(repoRoot, 'data', 'issuer', 'daily-reserve-report');
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${sha256}.pdf`);
      if (!existsSync(file)) writeFileSync(file, bytes, { flag: 'wx' });
      archivedPath = relative(repoRoot, file);
    }
    const lastModified = res.headers.get('last-modified');
    return {
      status: 'ok',
      ...base,
      sha256,
      bytes: bytes.length,
      contentType: res.headers.get('content-type') ?? 'unknown',
      ...(lastModified ? { httpLastModified: lastModified } : {}),
      ...(archivedPath ? { archivedPath } : {}),
    };
  } catch (err) {
    return { status: 'error', ...base, error: (err as Error).message };
  }
}
