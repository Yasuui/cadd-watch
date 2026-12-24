import { z } from 'zod';

export const SCHEMA_VERSION = 1;

const decimal = z.string().regex(/^\d+(\.\d+)?$/, 'exact non-negative decimal string');
const rawInt = z.string().regex(/^\d+$/, 'raw integer string');
const isoTime = z.string().datetime({ offset: false });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const evmAddress = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const solAddress = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const blockHash = z.string().regex(/^0x[0-9a-f]{64}$/);
const host = z.string().min(1).refine((h) => !h.includes('/') && !h.includes('?'), 'host only, no path or query');

const rpcSource = z.strictObject({ rpcHost: host, ok: z.boolean(), error: z.string().optional() });

const evmAnchor = z.strictObject({
  kind: z.literal('evm-block'),
  chainId: z.number().int().positive(),
  number: rawInt,
  hash: blockHash,
  timestamp: isoTime,
});
const solanaAnchor = z.strictObject({
  kind: z.literal('solana-slot'),
  slot: z.number().int().positive(),
  blockTime: isoTime,
  crossCheckSlot: z.number().int().positive().optional(),
});
export const anchorSchema = z.discriminatedUnion('kind', [evmAnchor, solanaAnchor]);

export const supplyEntrySchema = z.strictObject({
  chain: z.enum(['ethereum', 'base', 'tempo', 'arc', 'solana']),
  chainName: z.string(),
  token: z.union([evmAddress, solAddress]),
  decimals: z.number().int().min(0).max(36),
  raw: rawInt,
  value: decimal,
  anchor: anchorSchema,
  sources: z.array(rpcSource).min(1),
  crossChecked: z.boolean(),
  method: z.string().min(10),
  extra: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
});

export const poolEntrySchema = z.strictObject({
  chain: z.enum(['ethereum', 'base', 'solana']),
  pool: z.union([evmAddress, solAddress]),
  label: z.string(),
  venueEvidence: z.string(),
  anchor: anchorSchema,
  caddHeld: z.strictObject({ raw: rawInt, value: decimal, decimals: z.number().int() }),
  quoteHeld: z.strictObject({ symbol: z.string(), token: z.union([evmAddress, solAddress]), raw: rawInt, value: decimal, decimals: z.number().int() }),
  sources: z.array(rpcSource).min(1),
  crossChecked: z.boolean(),
  method: z.string().min(10),
});

// Added in collector 0.2.0. Optional, because earlier snapshots are immutable and do not have them.
const pegProvenance = { sources: z.array(rpcSource).min(1).optional(), crossChecked: z.boolean().optional() };

export const pegSchema = z.strictObject({
  fx: z.strictObject({
    series: z.literal('FXUSDCAD'),
    description: z.string(),
    observationDate: isoDate,
    usdcad: decimal,
    sameDayAsSnapshot: z.boolean(),
    source: z.string().url(),
  }),
  primary: z.strictObject({
    venue: z.string(),
    pool: evmAddress,
    chain: z.literal('base'),
    anchor: anchorSchema,
    sqrtPriceX96: rawInt,
    usdcPerCadd: decimal,
    impliedCadPerCadd: decimal,
    ...pegProvenance,
    method: z.string().min(10),
  }),
  secondary: z.strictObject({
    venue: z.string(),
    pool: evmAddress,
    chain: z.literal('ethereum'),
    anchor: anchorSchema,
    quoteInCadd: decimal,
    quoteOutUsdc: decimal,
    usdcPerCadd: decimal,
    impliedCadPerCadd: decimal,
    ...pegProvenance,
    method: z.string().min(10),
  }),
  assumptions: z.array(z.string()).min(1),
});

const trackerResult = z.strictObject({
  status: z.enum(['ok', 'error']),
  url: z.string().url(),
  fetchedAt: isoTime,
  error: z.string().optional(),
  values: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).optional(),
  note: z.string().optional(),
});

export const issuerReportSchema = z.strictObject({
  status: z.enum(['ok', 'error']),
  url: z.string().url(),
  viewUrl: z.string().url(),
  fetchedAt: isoTime,
  error: z.string().optional(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  bytes: z.number().int().positive().optional(),
  contentType: z.string().optional(),
  httpLastModified: z.string().optional(),
  archivedPath: z.string().optional(),
  note: z.string(),
});

export const checkSchema = z.strictObject({ name: z.string(), passed: z.boolean(), blocking: z.boolean(), detail: z.string() });

export const snapshotSchema = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  date: isoDate,
  collectedAt: isoTime,
  collector: z.strictObject({ name: z.literal('cadd-watch'), version: z.string(), gitSha: z.string(), node: z.string() }),
  asset: z.strictObject({
    symbol: z.literal('CADD'),
    peggedTo: z.literal('CAD'),
    addressSource: z.string().url(),
  }),
  supply: z.strictObject({
    chains: z.array(supplyEntrySchema).length(5),
    total: z.strictObject({ value: decimal, chainsIncluded: z.array(z.string()).length(5), method: z.string() }),
  }),
  liquidity: z.strictObject({ pools: z.array(poolEntrySchema).min(1), method: z.string() }),
  peg: pegSchema,
  trackers: z.strictObject({ defillama: trackerResult, defillamaList: trackerResult, dia: trackerResult }),
  issuerDisclosures: z.strictObject({ dailyReserveReport: issuerReportSchema }),
  validation: z.strictObject({
    previousSnapshot: isoDate.nullable(),
    allowJumpReason: z.string().nullable(),
    checks: z.array(checkSchema).min(1),
  }),
  deferred: z.array(z.string()),
  notes: z.array(z.string()),
});

export type Snapshot = z.infer<typeof snapshotSchema>;
export type SupplyEntry = z.infer<typeof supplyEntrySchema>;
export type PoolEntry = z.infer<typeof poolEntrySchema>;
export type Peg = z.infer<typeof pegSchema>;
export type Anchor = z.infer<typeof anchorSchema>;
export type TrackerResult = z.infer<typeof trackerResult>;
export type IssuerReport = z.infer<typeof issuerReportSchema>;
export type Check = z.infer<typeof checkSchema>;
