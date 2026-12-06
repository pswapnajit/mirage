// Finding a pool's SOL and dollar vaults on Solana, for any DEX that stores its vault addresses in its pool
// account (Raydium, Raydium CLMM, Orca, Meteora, PumpSwap, ZeroFi and more): take a recent transaction that
// touched the pool, and keep the SOL/USDC/USDT token accounts whose address appears in the pool's own data.

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const INDEX = new Map([...ALPHABET].map((c, i) => [c, i]));

export function base58decode(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) {
    const v = INDEX.get(c);
    if (v === undefined) throw new Error("Not base58");
    n = n * 58n + BigInt(v);
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  for (const c of s) {
    if (c !== "1") break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

export const isAddress = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) && base58decode(s).length === 32;

export function contains(hay: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

export interface ParsedTx {
  transaction: { message: { accountKeys: ({ pubkey: string } | string)[] } };
  meta: { postTokenBalances?: { accountIndex: number; mint: string; owner?: string }[] } | null;
}
export interface Vault {
  address: string;
  mint: string;
}

/** The token accounts in `tx` holding one of `mints` whose address is written in the pool's account data. */
export function vaultsInTx(poolData: Uint8Array, tx: ParsedTx, mints: Set<string>): Vault[] {
  const keys = tx.transaction.message.accountKeys.map((k) => (typeof k === "string" ? k : k.pubkey));
  const out: Vault[] = [];
  for (const b of tx.meta?.postTokenBalances ?? []) {
    if (!mints.has(b.mint)) continue;
    const address = keys[b.accountIndex];
    if (!address || out.some((v) => v.address === address)) continue;
    if (contains(poolData, base58decode(address))) out.push({ address, mint: b.mint });
  }
  return out;
}
