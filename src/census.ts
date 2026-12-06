// What a pool's reported liquidity is made of, and how much of it is SOL or dollars.
// Pure functions over CoinGecko's pool data (with include_composition=true), so they can be tested offline.

export const SOL = "So11111111111111111111111111111111111111112";
export const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
/** Assets whose price doesn't depend on the pool they sit in. */
export const HARD: Record<string, string> = { [SOL]: "SOL", [USDC]: "USDC", [USDT]: "USDT" };

/** A pool keeping less than this share of its value in SOL or dollars is hollow. Real pools sit near 50%. */
export const HOLLOW_SHARE = 0.01;
/** Pools reporting less than this are too small to matter either way. */
export const MIN_RESERVE = 10_000;

export interface Side {
  address: string;
  symbol: string;
  name: string;
  image: string | null;
  balance: number; // tokens in the pool, per CoinGecko
  usd: number; // their value, per CoinGecko
  hard: boolean;
}
export interface Lookalike {
  id: string;
  name: string;
  symbol: string;
  rank: number;
  solana: string | null;
}
export interface Pool {
  address: string;
  name: string;
  dex: string;
  dexName: string;
  created: string | null;
  reserve: number; // CoinGecko reserve_in_usd
  base: Side;
  quote: Side;
  hardUsd: number; // the SOL, USDC and USDT inside, in dollars
  share: number | null; // hardUsd / reserve, for pools with exactly one hard side
  kind: "one" | "both" | "none";
  volume24: number;
  trades24: { buys: number; sells: number; buyers: number; sellers: number };
  looksLike: Lookalike | null; // the non-hard token shares a top coin's name
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const idToAddress = (id: string) => id.replace(/^solana_/, "");

/** One pool from /onchain/networks/solana/pools/multi/...?include_composition=true&include=base_token,quote_token,dex */
export function poolFromCoinGecko(d: any, included: Map<string, any>): Pool {
  const a = d.attributes;
  const r = d.relationships;
  const side = (rel: any, which: "base" | "quote"): Side => {
    const address = idToAddress(rel.data.id);
    const t = included.get(rel.data.id)?.attributes ?? {};
    return {
      address,
      symbol: t.symbol ?? "?",
      name: t.name ?? "",
      image: t.image_url && t.image_url !== "missing.png" ? t.image_url : null,
      balance: num(a[`${which}_token_balance`]),
      usd: num(a[`${which}_token_liquidity_usd`]),
      hard: address in HARD,
    };
  };
  const base = side(r.base_token, "base");
  const quote = side(r.quote_token, "quote");
  const reserve = num(a.reserve_in_usd);
  const hardUsd = (base.hard ? base.usd : 0) + (quote.hard ? quote.usd : 0);
  const kind = base.hard && quote.hard ? "both" : base.hard || quote.hard ? "one" : "none";
  const t = a.transactions?.h24 ?? {};
  return {
    address: a.address,
    name: a.name,
    dex: r.dex?.data?.id ?? "",
    dexName: included.get(`dex:${r.dex?.data?.id}`)?.attributes?.name ?? r.dex?.data?.id ?? "",
    created: a.pool_created_at ?? null,
    reserve,
    base,
    quote,
    hardUsd,
    share: kind === "one" && reserve > 0 ? Math.min(1, hardUsd / reserve) : null,
    kind,
    volume24: num(a.volume_usd?.h24),
    trades24: { buys: num(t.buys), sells: num(t.sells), buyers: num(t.buyers), sellers: num(t.sellers) },
    looksLike: null,
  };
}

/** CoinGecko's `included` list, keyed the way relationships point at it. */
export function includedMap(included: any[] = []): Map<string, any> {
  const m = new Map<string, any>();
  for (const x of included) m.set(x.type === "dex" ? `dex:${x.id}` : x.id, x);
  return m;
}

export const isHollow = (p: Pool) => p.kind === "one" && p.reserve >= MIN_RESERVE && (p.share ?? 1) < HOLLOW_SHARE;
export const isReal = (p: Pool) => p.kind === "one" && p.reserve >= MIN_RESERVE && (p.share ?? 0) >= HOLLOW_SHARE;
/** The token in a one-hard-side pool that isn't SOL or a dollar. */
export const otherSide = (p: Pool) => (p.base.hard ? p.quote : p.base);

export interface Summary {
  pools: number;
  reported: number; // pools with SOL or a dollar on at least one side
  hard: number;
  hollow: { count: number; reported: number; hard: number; lookalikes: number };
  real: { count: number; reported: number; hard: number };
  both: { count: number; reported: number };
  /** 20 bins of 5% each: how much of each pool's value is SOL or dollars. */
  histogram: { from: number; to: number; count: number; reported: number }[];
  byDex: { dex: string; dexName: string; hollow: number; real: number; hollowReported: number }[];
  byQuote: { symbol: string; hollow: number; hollowReported: number; hollowHard: number }[];
}

export function summarize(pools: Pool[]): Summary {
  const sum = (xs: Pool[], f: (p: Pool) => number) => xs.reduce((n, p) => n + f(p), 0);
  const priced = pools.filter((p) => p.kind !== "none");
  const hollow = pools.filter(isHollow);
  const real = pools.filter(isReal);
  const both = pools.filter((p) => p.kind === "both");
  const histogram = Array.from({ length: 20 }, (_, i) => ({ from: i * 0.05, to: (i + 1) * 0.05, count: 0, reported: 0 }));
  for (const p of pools) {
    if (p.kind !== "one" || p.reserve < MIN_RESERVE || p.share == null) continue;
    const bin = histogram[Math.min(19, Math.floor(p.share * 20))];
    bin.count++;
    bin.reported += p.reserve;
  }
  const dexes = new Map<string, Summary["byDex"][number]>();
  for (const p of [...hollow, ...real]) {
    const d = dexes.get(p.dex) ?? { dex: p.dex, dexName: p.dexName, hollow: 0, real: 0, hollowReported: 0 };
    if (isHollow(p)) {
      d.hollow++;
      d.hollowReported += p.reserve;
    } else d.real++;
    dexes.set(p.dex, d);
  }
  const quotes = new Map<string, Summary["byQuote"][number]>();
  for (const p of hollow) {
    const symbol = p.base.hard ? p.base.symbol : p.quote.symbol;
    const q = quotes.get(symbol) ?? { symbol, hollow: 0, hollowReported: 0, hollowHard: 0 };
    q.hollow++;
    q.hollowReported += p.reserve;
    q.hollowHard += p.hardUsd;
    quotes.set(symbol, q);
  }
  return {
    pools: pools.length,
    reported: sum(priced, (p) => p.reserve),
    hard: sum(priced, (p) => p.hardUsd),
    hollow: { count: hollow.length, reported: sum(hollow, (p) => p.reserve), hard: sum(hollow, (p) => p.hardUsd), lookalikes: hollow.filter((p) => p.looksLike).length },
    real: { count: real.length, reported: sum(real, (p) => p.reserve), hard: sum(real, (p) => p.hardUsd) },
    both: { count: both.length, reported: sum(both, (p) => p.reserve) },
    histogram,
    byDex: [...dexes.values()].sort((a, b) => b.hollow - a.hollow || b.real - a.real),
    byQuote: [...quotes.values()].sort((a, b) => b.hollow - a.hollow),
  };
}

// ---------- tokens named after other coins ----------

// Letters from other scripts that look like Latin capitals (enough for the impostors seen on Solana).
const CONFUSABLES: Record<string, string> = {
  // Cyrillic
  А: "A", В: "B", С: "C", Е: "E", Н: "H", І: "I", Ј: "J", К: "K", М: "M", О: "O", Р: "P", Ѕ: "S", Т: "T", Х: "X", У: "Y",
  а: "A", в: "B", с: "C", е: "E", н: "H", і: "I", ј: "J", к: "K", м: "M", о: "O", р: "P", ѕ: "S", т: "T", х: "X", у: "Y",
  // Greek
  Α: "A", Β: "B", Ε: "E", Ζ: "Z", Η: "H", Ι: "I", Κ: "K", Μ: "M", Ν: "N", Ο: "O", Ρ: "P", Τ: "T", Υ: "Y", Χ: "X",
  // Armenian
  Ս: "U", Տ: "S", Օ: "O", Ո: "N", Ց: "G",
  // Cherokee
  Ꭰ: "D", Ꭱ: "R", Ꭲ: "T", Ꭺ: "A", Ᏼ: "B", Ꮯ: "C", Ꭼ: "E", Ꮋ: "H", Ꮶ: "K", Ꮇ: "M", Ꮲ: "P", Ꮪ: "S", Ꮩ: "V", Ꮃ: "W", Ꮤ: "W", Ꮓ: "Z", Ꮮ: "L", Ꮐ: "G",
};

/** "ՍЅᎠТ" -> "USDT", "Lite Coin" -> "LITECOIN". */
export function normalizeName(s: string): string {
  return [...s.normalize("NFKC")]
    .map((c) => CONFUSABLES[c] ?? c)
    .join("")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/** A top coin this token shares a name or symbol with, when the token isn't that coin's Solana address. */
export function lookalike(token: { address: string; symbol: string; name: string }, refs: Lookalike[]): Lookalike | null {
  const keys = new Set([normalizeName(token.symbol), normalizeName(token.name)].filter((k) => k.length >= 2));
  for (const ref of refs) {
    const names = [normalizeName(ref.symbol), normalizeName(ref.name)].filter((k) => k.length >= 2);
    if (!names.some((n) => keys.has(n))) continue;
    return ref.solana === token.address ? null : ref;
  }
  return null;
}

/** Top coins by market cap with their Solana address, from /coins/markets and /coins/list?include_platform=true. */
export function buildRefs(markets: any[], list: any[]): Lookalike[] {
  const sol = new Map<string, string>(list.filter((c) => c.platforms?.solana).map((c) => [c.id, c.platforms.solana]));
  sol.set("solana", SOL);
  return markets
    .filter((c) => c.market_cap_rank)
    .sort((a, b) => a.market_cap_rank - b.market_cap_rank)
    .map((c) => ({ id: c.id, name: c.name, symbol: String(c.symbol).toUpperCase(), rank: c.market_cap_rank, solana: sol.get(c.id) ?? null }));
}

// ---------- the words ----------

export function usd(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(a >= 1e11 ? 0 : 1)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(a >= 1e8 ? 0 : 1)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K`;
  return `$${n.toFixed(0)}`;
}

/** The census in plain sentences. Every number comes from the summary. */
export function story(s: Summary): { headline: string; lines: string[] } {
  const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : 0);
  const hollowPct = pct(s.hollow.reported, s.reported);
  const lines = [
    `${s.hollow.count} of the ${s.hollow.count + s.real.count} pools that pair a token with SOL or a dollar keep less than 1% of their reported value in SOL or dollars. Together they report ${usd(s.hollow.reported)} and hold ${usd(s.hollow.hard)}.`,
    `That is ${hollowPct.toFixed(hollowPct > 99 ? 2 : 1)}% of all the liquidity reported for these pools. The other ${s.real.count} pools hold ${usd(s.real.hard)} of SOL or dollars, about ${pct(s.real.hard, s.real.reported).toFixed(0)}% of what they report, as a real two-sided pool should.`,
  ];
  const dex = s.byDex.filter((d) => d.hollow > 0);
  if (dex.length) {
    const top = dex[0];
    lines.push(`${top.hollow} of the hollow pools are on ${top.dexName}${dex[1] ? `, ${dex[1].hollow} on ${dex[1].dexName}` : ""}.`);
  }
  if (s.hollow.lookalikes) lines.push(`${s.hollow.lookalikes} of them trade a token named after a top-250 coin, such as Monero or Bittensor, at an address that isn't that coin's.`);
  return {
    headline: `CoinGecko reports ${usd(s.reported)} of liquidity in Solana's busiest pools paired with SOL, USDC or USDT. ${usd(s.hard)} of it is SOL or dollars.`,
    lines,
  };
}
