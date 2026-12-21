// A reconstructed day is a different kind of record from a daily snapshot: it was read later,
// from archive state, at the block nearest the day's scheduled collection time. It lives in
// data/backfill/, never in data/snapshots/, and says so in every file.
import { z } from 'zod';
import { checkSchema, pegSchema, poolEntrySchema, SCHEMA_VERSION, supplyEntrySchema } from '../schema.ts';

const isoTime = z.string().datetime({ offset: false });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const reconstructedSchema = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  kind: z.literal('reconstructed'),
  date: isoDate,
  targetTime: isoTime,
  reconstructedAt: isoTime,
  collector: z.strictObject({ name: z.literal('cadd-watch'), version: z.string(), gitSha: z.string(), node: z.string() }),
  asset: z.strictObject({ symbol: z.literal('CADD'), peggedTo: z.literal('CAD'), addressSource: z.string().url() }),
  reconstruction: z.strictObject({
    reason: z.string().min(10),
    method: z.string().min(10),
    bracket: z.strictObject({ before: isoDate, after: isoDate }),
    notCaptured: z.array(z.string()).min(1),
  }),
  supply: z.strictObject({
    chains: z.array(supplyEntrySchema).length(5),
    total: z.strictObject({ value: z.string().regex(/^\d+(\.\d+)?$/), chainsIncluded: z.array(z.string()).length(5), method: z.string() }),
  }),
  liquidity: z.strictObject({ pools: z.array(poolEntrySchema).min(1), method: z.string() }),
  peg: pegSchema,
  validation: z.strictObject({ checks: z.array(checkSchema).min(1) }),
  notes: z.array(z.string()),
});

export type Reconstructed = z.infer<typeof reconstructedSchema>;
