// Every address here was confirmed in Phase 0 against the issuer's Supported Blockchains page
// and onchain reads (see docs/verification/2026-11-09.md). Do not add an address from an
// aggregator alone.

export const ISSUER_CHAINS_SOURCE = 'https://tetradg.com/legal/supported-blockchains';

export type EvmChainId = 'ethereum' | 'base' | 'tempo' | 'arc';
export type ChainId = EvmChainId | 'solana';

export interface EvmChainConfig {
  kind: 'evm';
  id: EvmChainId;
  name: string;
  chainId: number;
  token: string;
  decimals: number;
  /** Blocks behind head to pin reads, so both RPCs have the block and reorg risk is low. */
  confirmations: number;
  rpcs: string[];
}

export interface SolanaChainConfig {
  kind: 'solana';
  id: 'solana';
  name: string;
  mint: string;
  decimals: number;
  tokenProgram: string;
  rpcs: string[];
}

export type ChainConfig = EvmChainConfig | SolanaChainConfig;

function rpcList(envPrefix: string, defaults: [string, string]): string[] {
  const primary = process.env[`${envPrefix}_RPC_URL`]?.trim() || defaults[0];
  const fallback = process.env[`${envPrefix}_RPC_URL_FALLBACK`]?.trim() || defaults[1];
  return [primary, fallback];
}

export const CADD_EVM = '0x16F93eBC5320C89EfC8701577efe49d14A276a06';

export function chains(): ChainConfig[] {
  return [
    {
      kind: 'evm', id: 'ethereum', name: 'Ethereum', chainId: 1, token: CADD_EVM, decimals: 18, confirmations: 3,
      rpcs: rpcList('ETHEREUM', ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org']),
    },
    {
      kind: 'evm', id: 'base', name: 'Base', chainId: 8453, token: CADD_EVM, decimals: 18, confirmations: 30,
      rpcs: rpcList('BASE', ['https://mainnet.base.org', 'https://base-rpc.publicnode.com']),
    },
    {
      kind: 'evm', id: 'tempo', name: 'Tempo', chainId: 4217, token: '0x20c000000000000000000000D65B4808c85DbB81',
      decimals: 6, confirmations: 10,
      rpcs: rpcList('TEMPO', ['https://rpc.tempo.xyz', 'https://tempo-mainnet.drpc.org']),
    },
    {
      kind: 'evm', id: 'arc', name: 'Arc', chainId: 5042, token: '0x24Bf8ae7B8E073d766A3509C25b45a6Ad30e9046',
      decimals: 18, confirmations: 10,
      rpcs: rpcList('ARC', ['https://rpc.mainnet.arc.io', 'https://rpc.blockdaemon.mainnet.arc.io']),
    },
    {
      kind: 'solana', id: 'solana', name: 'Solana', mint: 'Az9eyxEaiZD9AX4j5nP19Cm79eyfNriTuddMSQmLNEBm', decimals: 6,
      tokenProgram: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
      rpcs: rpcList('SOLANA', ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com']),
    },
  ];
}

export interface QuoteToken { symbol: string; address: string; decimals: number }

export const QUOTE_TOKENS = {
  baseUSDC: { symbol: 'USDC', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 },
  baseFrxUSD: { symbol: 'frxUSD', address: '0xe5020A6d073a794B6E7f05678707dE47986Fb0b6', decimals: 18 },
  ethUSDC: { symbol: 'USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 },
  ethFrxUSD: { symbol: 'frxUSD', address: '0xCAcd6fd266aF91b8AeD52aCCc382b4e165586E29', decimals: 18 },
  solUSDC: { symbol: 'USDC', address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 },
} as const satisfies Record<string, QuoteToken>;

export type PoolConfig =
  | { kind: 'cl'; chain: 'base'; address: string; label: string; factory: string; quote: QuoteToken }
  | { kind: 'curve'; chain: 'ethereum'; address: string; label: string; quote: QuoteToken }
  | { kind: 'whirlpool'; chain: 'solana'; address: string; label: string; program: string; quote: QuoteToken };

// Pools were discovered via GeckoTerminal and then verified onchain (tokens, factory, program).
// Venue labels describe what the contract is, not a brand claim we could not confirm.
export const POOLS: PoolConfig[] = [
  {
    kind: 'cl', chain: 'base', address: '0xd89017fe0899b0dc087d677388e5a9e5162ecad6',
    label: 'Base CL pool CADD/USDC (factory 0x9cb2...7a76)', factory: '0x9cb220581b91b0c83223012fe69688b92ad07a76',
    quote: QUOTE_TOKENS.baseUSDC,
  },
  {
    kind: 'cl', chain: 'base', address: '0x36afe2acff94c3bebae8312ea36024d80af1094e',
    label: 'Base CL pool CADD/frxUSD (factory 0x9cb2...7a76)', factory: '0x9cb220581b91b0c83223012fe69688b92ad07a76',
    quote: QUOTE_TOKENS.baseFrxUSD,
  },
  {
    kind: 'curve', chain: 'ethereum', address: '0x384ca8992f955009bdd94849488e580559590157',
    label: 'Ethereum Curve pool CADD/frxUSD', quote: QUOTE_TOKENS.ethFrxUSD,
  },
  {
    kind: 'curve', chain: 'ethereum', address: '0x4fdccb810f22578ad6700fc10a8c9b6c1df61852',
    label: 'Ethereum Curve pool CADD/USDC', quote: QUOTE_TOKENS.ethUSDC,
  },
  {
    kind: 'whirlpool', chain: 'solana', address: '3AfrTUBKBytUYnWNCvuoZ58U1EF1mzuVneLfGJaWNneA',
    label: 'Solana Orca Whirlpool CADD/USDC', program: 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc',
    quote: QUOTE_TOKENS.solUSDC,
  },
];

/** Peg venues. Primary: Base CL CADD/USDC spot. Secondary: Ethereum Curve CADD/USDC executable quote. */
export const PEG = {
  primaryPool: '0xd89017fe0899b0dc087d677388e5a9e5162ecad6',
  secondaryPool: '0x4fdccb810f22578ad6700fc10a8c9b6c1df61852',
  secondaryQuoteAmountCadd: 1000n,
};

export const FX = {
  series: 'FXUSDCAD',
  url: (start: string, end: string) =>
    `https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?start_date=${start}&end_date=${end}`,
  maxAgeDays: 5,
};

export const TRACKERS = {
  defillamaAsset: 'https://stablecoins.llama.fi/stablecoin/387',
  defillamaList: 'https://stablecoins.llama.fi/stablecoins?includePrices=true',
  defillamaId: '387',
  diaSupply: 'https://api.diadata.org/v1/supply/CADD',
};

export const ISSUER = {
  reserveAttestationsPage: 'https://tetradg.com/legal/cadd-reserve-attestations',
  dailyReserveReportView: 'https://drive.google.com/file/d/1F5PQvP4Uoi2ZPwsuWbKl3gtA3H-Nebz_/view',
  dailyReserveReportDownload:
    'https://drive.usercontent.google.com/download?id=1F5PQvP4Uoi2ZPwsuWbKl3gtA3H-Nebz_&export=download',
  maxBytes: 5_000_000,
};

export const LIMITS = {
  /** A day-over-day change fails only if it exceeds BOTH the relative and the absolute bound. */
  supplyJumpRatio: 0.5,
  supplyJumpAbsolute: 100_000n,
  maxBlockAgeSeconds: 15 * 60,
  pegBand: { min: '0.90', max: '1.10' },
  rpcTimeoutMs: 20_000,
  rpcAttempts: 3,
};
