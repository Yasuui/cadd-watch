import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import type { EvmChainConfig } from '../src/config.ts';
import { LIMITS } from '../src/config.ts';
import { evmSupply } from '../src/metrics/supply.ts';
import { combineReads, EvmSession } from '../src/rpc/evm.ts';
import { jsonRpc, redact } from '../src/rpc/jsonrpc.ts';

// The two-RPC rule, tested against local JSON-RPC stubs.
LIMITS.rpcAttempts = 1;
const servers: Server[] = [];
after(() => servers.forEach((s) => s.close()));

const word = (n: bigint) => '0x' + n.toString(16).padStart(64, '0');
const HASH_A = '0x' + 'a'.repeat(64);
const HASH_B = '0x' + 'b'.repeat(64);

type Stub = { chainId?: number; hash?: string; supply?: bigint; fail?: string[] };

/** A stub node. `fail` lists methods (or `totalSupply`) that answer HTTP 429 and echo the request path, as providers do. */
async function rpc({ chainId = 1, hash = HASH_A, supply = 5n * 10n ** 18n, fail = [] }: Stub = {}): Promise<string> {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c)).on('end', () => {
      const { method, params } = JSON.parse(body) as { method: string; params: [{ data?: string } | string] };
      const data = typeof params[0] === 'object' ? params[0].data : undefined;
      const name = data === '0x18160ddd' ? 'totalSupply' : method;
      if (fail.includes(method) || fail.includes(name)) {
        res.writeHead(429).end(`rate limited: ${req.url}`);
        return;
      }
      const result = {
        eth_chainId: '0x' + chainId.toString(16),
        eth_blockNumber: '0x64',
        eth_getBlockByNumber: { number: params[0], hash, timestamp: '0x1' },
        eth_call: '',
        totalSupply: word(supply),
      }[name] || word(18n);
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v2/SECRETKEY123`;
}

const chain = (...rpcs: string[]): EvmChainConfig => ({
  kind: 'evm', id: 'ethereum', name: 'Test', chainId: 1, token: '0x' + '1'.repeat(40), decimals: 18, confirmations: 3, rpcs,
});

test('two agreeing RPCs give a cross-checked value at the same pinned block', async () => {
  const s = await evmSupply(await EvmSession.open(chain(await rpc(), await rpc())));
  assert.equal(s.value, '5');
  assert.equal(s.crossChecked, true);
  assert.equal(s.anchor.kind === 'evm-block' && s.anchor.number, '97'); // head 100 minus 3 confirmations
});

test('two RPCs that answer differently stop the run', async () => {
  const session = await EvmSession.open(chain(await rpc(), await rpc({ supply: 6n })));
  await assert.rejects(evmSupply(session), /RPC mismatch at block 97/);
});

test('two RPCs on different forks stop the run', async () => {
  await assert.rejects(EvmSession.open(chain(await rpc(), await rpc({ hash: HASH_B }))), /hash mismatch/);
});

test('an RPC on the wrong chain is not used', async () => {
  const session = await EvmSession.open(chain(await rpc({ chainId: 5, supply: 6n }), await rpc()));
  const s = await evmSupply(session);
  assert.equal(s.value, '5');
  assert.equal(s.crossChecked, false);
});

test('when one RPC fails a read, the value is kept and marked single-source', async () => {
  const s = await evmSupply(await EvmSession.open(chain(await rpc(), await rpc({ fail: ['totalSupply'] }))));
  assert.equal(s.value, '5');
  assert.equal(s.crossChecked, false);
  assert.deepEqual(s.sources.map((x) => x.ok), [true, false]);
});

test('a primary that fails after its chain ID check hands over to the second RPC', async () => {
  for (const method of ['eth_blockNumber', 'eth_getBlockByNumber']) {
    const session = await EvmSession.open(chain(await rpc({ fail: [method] }), await rpc()));
    const s = await evmSupply(session);
    assert.equal(s.value, '5');
    assert.equal(s.crossChecked, false);
  }
  await assert.rejects(EvmSession.open(chain(await rpc({ fail: ['eth_blockNumber'] }), await rpc({ fail: ['eth_chainId'] }))), /no healthy RPC/);
});

test('an RPC key never reaches the errors and notes that are stored in a snapshot', async () => {
  const session = await EvmSession.open(chain(await rpc({ fail: ['totalSupply'] }), await rpc(), 'nodes.example.com/v2/SECRETKEY123'));
  const stored = JSON.stringify([session.notes, await evmSupply(session)]);
  assert.match(stored, /429/);
  assert.match(stored, /invalid-url/);
  assert.doesNotMatch(stored, /SECRETKEY/);
  await assert.rejects(jsonRpc(await rpc({ fail: ['eth_chainId'] }), 'eth_chainId', []), (e: Error) => !/SECRETKEY/.test(e.message));
  assert.equal(redact('bad key abcdefgh12 for u', 'https://x.io/?key=abcdefgh12'), 'bad key [redacted] for u');
});

test('combineReads reports a host as failed when any one of its reads failed', () => {
  const good = { value: '0x', crossChecked: true, sources: [{ rpcHost: 'a', ok: true }, { rpcHost: 'b', ok: true }] };
  const half = { value: '0x', crossChecked: false, sources: [{ rpcHost: 'a', ok: true }, { rpcHost: 'b', ok: false, error: 'x' }] };
  assert.deepEqual(combineReads(good, half), { crossChecked: false, sources: half.sources });
  assert.deepEqual(combineReads(good, good), { crossChecked: true, sources: good.sources });
});
