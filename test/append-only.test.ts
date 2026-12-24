import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/check-append-only.sh', import.meta.url));

/** A throwaway repo with one committed snapshot on `main`, checked out on branch `work`. */
function withRepo(fn: (r: { dir: string; git: (...a: string[]) => string; guard: (...a: string[]) => number | null; write: (p: string, s: string) => void }) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'cadd-guard-'));
  // Ignore any GIT_* variables from the caller so this never touches a real repository.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  const git = (...args: string[]) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const write = (p: string, s: string) => writeFileSync(join(dir, p), s);
  try {
    git('init', '-q', '-b', 'main');
    mkdirSync(join(dir, 'data/snapshots'), { recursive: true });
    write('data/snapshots/2026-01-01.json', '{"day":1}\n');
    git('add', '.');
    git('commit', '-qm', 'day 1');
    git('switch', '-qc', 'work');
    fn({ dir, git, write, guard: (...a) => spawnSync('bash', [script, ...a], { cwd: dir, env, encoding: 'utf8' }).status });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('guard: a new, correctly named snapshot passes in every mode', () => {
  withRepo(({ git, guard, write }) => {
    write('data/snapshots/2026-01-02.json', '{}\n');
    assert.equal(guard('working'), 0);
    git('add', '.');
    git('commit', '-qm', 'day 2');
    assert.equal(guard('diff', 'main'), 0);
    assert.equal(guard('push', 'main'), 0);
  });
});

test('guard: edits, deletions and renames of existing data fail', () => {
  const cases: [string, (dir: string) => void][] = [
    ['edit', (d) => writeFileSync(join(d, 'data/snapshots/2026-01-01.json'), '{"day":2}\n')],
    ['delete', (d) => rmSync(join(d, 'data/snapshots/2026-01-01.json'))],
    ['rename', (d) => renameSync(join(d, 'data/snapshots/2026-01-01.json'), join(d, 'data/snapshots/2026-01-02.json'))],
  ];
  for (const [name, change] of cases) {
    withRepo(({ dir, git, guard }) => {
      change(dir);
      assert.equal(guard('working'), 1, `working accepted: ${name}`);
      git('add', '-A');
      git('commit', '-qm', name);
      assert.equal(guard('diff', 'main'), 1, `diff accepted: ${name}`);
      assert.equal(guard('push', 'main'), 1, `push accepted: ${name}`);
    });
  }
});

test('guard: a commit may not add files under data/ that the collector would not write', () => {
  withRepo(({ git, guard, write }) => {
    write('data/snapshots/2026-01-02-fixed.json', '{}\n');
    git('add', '.');
    git('commit', '-qm', 'stray file');
    assert.equal(guard('diff', 'main'), 1);
  });
});

test('guard: fails closed when git cannot answer', () => {
  withRepo(({ guard }) => {
    assert.notEqual(guard('diff', 'no-such-ref'), 0);
    assert.notEqual(guard('push', '0'.repeat(40)), 0);
  });
});

test('guard: a push that drops a recorded day by rewriting history fails', () => {
  withRepo(({ git, guard, write }) => {
    write('data/snapshots/2026-01-02.json', '{}\n');
    git('add', '.');
    git('commit', '-qm', 'day 2');
    const before = git('rev-parse', 'HEAD');
    git('reset', '-q', '--hard', 'main');
    write('data/snapshots/2026-01-03.json', '{}\n');
    git('add', '.');
    git('commit', '-qm', 'day 3');
    assert.equal(guard('push', before), 1);
  });
});
