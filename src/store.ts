import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Snapshot, snapshotSchema } from './schema.ts';

const FILE_RE = /^(\d{4}-\d{2}-\d{2})\.json$/;

export class SnapshotExistsError extends Error {}

export function snapshotPath(dir: string, date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`bad date ${date}`);
  return join(dir, `${date}.json`);
}

export function listSnapshotDates(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((f) => FILE_RE.exec(f)?.[1])
    .filter((d): d is string => Boolean(d))
    .sort();
}

export function readSnapshot(dir: string, date: string): Snapshot {
  return snapshotSchema.parse(JSON.parse(readFileSync(snapshotPath(dir, date), 'utf8')));
}

export function previousSnapshot(dir: string, date: string): Snapshot | null {
  const prior = listSnapshotDates(dir).filter((d) => d < date);
  const last = prior[prior.length - 1];
  return last ? readSnapshot(dir, last) : null;
}

export function serialize(s: Snapshot): string {
  return JSON.stringify(s, null, 2) + '\n';
}

/** Validates, then creates the file exclusively. Never overwrites an existing snapshot. */
export function writeSnapshotExclusive(dir: string, s: Snapshot): string {
  const valid = snapshotSchema.parse(s);
  const path = snapshotPath(dir, valid.date);
  try {
    writeFileSync(path, serialize(valid), { flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new SnapshotExistsError(`${path} already exists; snapshots are immutable`);
    throw err;
  }
  return path;
}
