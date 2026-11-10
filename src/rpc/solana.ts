import { base58Encode } from '../base58.ts';
import { hostOf, jsonRpc } from './jsonrpc.ts';

interface Ctx<T> { context: { slot: number }; value: T }

export interface ParsedMint {
  slot: number;
  owner: string;
  supply: bigint;
  decimals: number;
  mintAuthority: string | null;
  extensions: { extension: string; state?: Record<string, unknown> }[];
}

interface RawAccount {
  owner: string;
  data: { parsed?: { type: string; info: Record<string, unknown> } } | [string, string];
}

/** getAccountInfo(jsonParsed) for a mint. Works on RPCs that refuse indexed calls like getTokenSupply. */
export async function getParsedMint(url: string, mint: string, minContextSlot?: number): Promise<ParsedMint> {
  const cfg: Record<string, unknown> = { encoding: 'jsonParsed', commitment: 'finalized' };
  if (minContextSlot !== undefined) cfg.minContextSlot = minContextSlot;
  const r = await jsonRpc<Ctx<RawAccount | null>>(url, 'getAccountInfo', [mint, cfg]);
  const acct = r.value;
  if (!acct || Array.isArray(acct.data) || acct.data.parsed?.type !== 'mint') {
    throw new Error(`${hostOf(url)}: ${mint} is not a parsed mint account`);
  }
  const info = acct.data.parsed.info;
  return {
    slot: r.context.slot,
    owner: acct.owner,
    supply: BigInt(String(info.supply)),
    decimals: Number(info.decimals),
    mintAuthority: (info.mintAuthority as string | null) ?? null,
    extensions: (info.extensions as ParsedMint['extensions']) ?? [],
  };
}

export async function getTokenSupply(url: string, mint: string): Promise<{ slot: number; amount: bigint; decimals: number }> {
  const r = await jsonRpc<Ctx<{ amount: string; decimals: number }>>(url, 'getTokenSupply', [mint, { commitment: 'finalized' }]);
  return { slot: r.context.slot, amount: BigInt(r.value.amount), decimals: r.value.decimals };
}

export async function getBlockTime(url: string, slot: number): Promise<number | null> {
  return jsonRpc<number | null>(url, 'getBlockTime', [slot]);
}

export async function getRawAccount(url: string, address: string): Promise<{ slot: number; owner: string; data: Buffer }> {
  const r = await jsonRpc<Ctx<{ owner: string; data: [string, string] } | null>>(url, 'getAccountInfo', [
    address,
    { encoding: 'base64', commitment: 'finalized' },
  ]);
  if (!r.value) throw new Error(`${hostOf(url)}: account ${address} not found`);
  return { slot: r.context.slot, owner: r.value.owner, data: Buffer.from(r.value.data[0], 'base64') };
}

export interface TokenAccountBalance { address: string; mint: string; owner: string; amount: bigint; decimals: number }

export async function getTokenAccounts(url: string, addresses: string[]): Promise<{ slot: number; accounts: TokenAccountBalance[] }> {
  const r = await jsonRpc<Ctx<(RawAccount | null)[]>>(url, 'getMultipleAccounts', [
    addresses,
    { encoding: 'jsonParsed', commitment: 'finalized' },
  ]);
  const accounts = r.value.map((acct, i) => {
    const address = addresses[i] ?? '';
    if (!acct || Array.isArray(acct.data) || acct.data.parsed?.type !== 'account') {
      throw new Error(`${hostOf(url)}: ${address} is not a parsed token account`);
    }
    const info = acct.data.parsed.info as { mint: string; owner: string; tokenAmount: { amount: string; decimals: number } };
    return { address, mint: info.mint, owner: info.owner, amount: BigInt(info.tokenAmount.amount), decimals: info.tokenAmount.decimals };
  });
  return { slot: r.context.slot, accounts };
}

/**
 * Orca Whirlpool account layout (8-byte Anchor discriminator first):
 * whirlpools_config 32 | bump 1 | tick_spacing 2 | fee_tier_seed 2 | fee_rate 2 | protocol_fee_rate 2 |
 * liquidity 16 | sqrt_price 16 | tick_current_index 4 | protocol_fee_owed_a 8 | protocol_fee_owed_b 8 |
 * token_mint_a 32 | token_vault_a 32 | fee_growth_global_a 16 | token_mint_b 32 | token_vault_b 32 | ...
 * Callers must check the decoded mints against expected values; that check also guards the offsets.
 */
export function parseWhirlpool(data: Uint8Array): { mintA: string; vaultA: string; mintB: string; vaultB: string; sqrtPrice: bigint } {
  if (data.length < 245) throw new Error(`whirlpool account too short: ${data.length} bytes`);
  const key = (o: number) => base58Encode(data.subarray(o, o + 32));
  let sqrtPrice = 0n;
  for (let i = 15; i >= 0; i--) sqrtPrice = (sqrtPrice << 8n) | BigInt(data[65 + i] ?? 0); // u128 little-endian
  return { mintA: key(101), vaultA: key(133), mintB: key(181), vaultB: key(213), sqrtPrice };
}
