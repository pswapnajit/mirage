// Mirage API (Cloudflare Worker). Holds the CoinGecko and Helius keys; the page in public/ calls it.
//   GET /v1/census                 the latest census of Solana's busiest SOL/USDC/USDT pools (refreshed every 2 hours)
//   GET /v1/history                one summary line per census run
//   GET /v1/tokens/:mint           a token's top pools: what is reported and what is SOL or dollars
//   GET /v1/pools/:address/onchain the pool's SOL/USDC/USDT vaults read on Solana, next to CoinGecko's figures

import {
  HARD,
  SOL,
  USDC,
  USDT,
  buildRefs,
  includedMap,
  isHollow,
  lookalike,
  otherSide,
  poolFromCoinGecko,
  story,
  summarize,
  type Lookalike,
  type Pool,
} from "./census.ts";
import { isAddress, vaultsInTx, type ParsedTx, type Vault } from "./vaults.ts";

interface Env {
  COINGECKO_API_KEY: string;
  HELIUS_API_KEY: string;
  COINGECKO_PLAN?: string;
  DATA: KVNamespace;
  ASSETS: { fetch: (req: Request) => Promise<Response> };
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, OPTIONS" };
const json = (body: unknown, status = 200, maxAge = 60) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": `public, max-age=${maxAge}`, ...CORS },
  });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- CoinGecko ----------

async function coingecko(env: Env, path: string): Promise<any> {
  const pro = env.COINGECKO_PLAN === "pro";
  const base = pro ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(base + path, { headers: { [pro ? "x-cg-pro-api-key" : "x-cg-demo-api-key"]: env.COINGECKO_API_KEY, accept: "application/json" } });
    if (res.status === 429 && attempt < 2) {
      await sleep(2500);
      continue;
    }
    if (res.status === 404) throw new HttpError(404, "CoinGecko doesn't know this address on Solana");
    if (!res.ok) throw new HttpError(502, `CoinGecko returned ${res.status}`);
    return res.json();
  }
}

const COMPOSITION = "include_composition=true&include=base_token,quote_token,dex";

async function poolsByAddress(env: Env, addresses: string[]): Promise<Pool[]> {
  const out: Pool[] = [];
  for (let i = 0; i < addresses.length; i += 30) {
    const body = await coingecko(env, `/onchain/networks/solana/pools/multi/${addresses.slice(i, i + 30).join(",")}?${COMPOSITION}`);
    const inc = includedMap(body.included);
    for (const d of body.data ?? []) out.push(poolFromCoinGecko(d, inc));
  }
  return out;
}

/** Top 250 coins with their Solana address, refreshed daily. */
async function refs(env: Env): Promise<Lookalike[]> {
  const cached = await env.DATA.get<{ at: number; refs: Lookalike[] }>("refs", "json");
  if (cached && Date.now() - cached.at < 24 * 3600_000) return cached.refs;
  try {
    const markets = await coingecko(env, "/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1");
    const list = await coingecko(env, "/coins/list?include_platform=true");
    const r = buildRefs(markets, list);
    await env.DATA.put("refs", JSON.stringify({ at: Date.now(), refs: r }));
    return r;
  } catch (e) {
    if (cached) return cached.refs;
    throw e;
  }
}

function markLookalikes(pools: Pool[], r: Lookalike[]) {
  for (const p of pools) if (p.kind === "one") p.looksLike = lookalike(otherSide(p), r);
}

// ---------- the census ----------

interface Census {
  generatedAt: string;
  sources: string[];
  pools: Pool[];
}

async function buildCensus(env: Env): Promise<Census> {
  const sources: string[] = [];
  for (let p = 1; p <= 5; p++) sources.push(`/onchain/networks/solana/pools?page=${p}&sort=h24_volume_usd_desc`);
  for (let p = 1; p <= 3; p++) sources.push(`/onchain/networks/solana/tokens/${SOL}/pools?page=${p}`);
  for (let p = 1; p <= 2; p++) sources.push(`/onchain/networks/solana/tokens/${USDC}/pools?page=${p}`);
  sources.push(`/onchain/networks/solana/tokens/${USDT}/pools?page=1`);
  const addresses = new Set<string>();
  for (const s of sources) {
    const body = await coingecko(env, s);
    for (const d of body.data ?? []) addresses.add(d.attributes.address);
  }
  const pools = await poolsByAddress(env, [...addresses]);
  markLookalikes(pools, await refs(env));
  pools.sort((a, b) => b.reserve - a.reserve);
  const census = { generatedAt: new Date().toISOString(), sources, pools };
  await env.DATA.put("census", JSON.stringify(census));
  const s = summarize(pools);
  const history = (await env.DATA.get<any[]>("history", "json")) ?? [];
  history.push({ t: census.generatedAt, pools: s.pools, reported: s.reported, hard: s.hard, hollow: s.hollow.count, hollowReported: s.hollow.reported, hollowHard: s.hollow.hard });
  await env.DATA.put("history", JSON.stringify(history.slice(-1000)));
  return census;
}

async function census(env: Env, ctx: ExecutionContext): Promise<Census> {
  const c = await env.DATA.get<Census>("census", "json");
  if (!c) return buildCensus(env);
  if (Date.now() - Date.parse(c.generatedAt) > 3 * 3600_000) ctx.waitUntil(buildCensus(env).catch(() => {}));
  return c;
}

// ---------- one token ----------

async function token(env: Env, mint: string) {
  const key = `token:${mint}`;
  const cached = await env.DATA.get(key, "json");
  if (cached) return cached;
  const t = (await coingecko(env, `/onchain/networks/solana/tokens/${mint}`)).data.attributes;
  const list = await coingecko(env, `/onchain/networks/solana/tokens/${mint}/pools?page=1`);
  const pools = await poolsByAddress(env, (list.data ?? []).map((d: any) => d.attributes.address));
  const r = await refs(env);
  markLookalikes(pools, r);
  pools.sort((a, b) => b.reserve - a.reserve);
  const sum = (xs: Pool[], f: (p: Pool) => number) => xs.reduce((n, p) => n + f(p), 0);
  // Pools where this token sits opposite SOL or a dollar: what you could sell it for.
  const exitPools = mint in HARD ? [] : pools.filter((p) => p.kind === "one" && otherSide(p).address === mint);
  const hollow = pools.filter(isHollow);
  const out = {
    token: {
      address: mint,
      name: t.name,
      symbol: t.symbol,
      image: t.image_url && t.image_url !== "missing.png" ? t.image_url : null,
      priceUsd: Number(t.price_usd) || null,
      fdvUsd: Number(t.fdv_usd) || null,
      totalReserveUsd: Number(t.total_reserve_in_usd) || 0,
      volume24: Number(t.volume_usd?.h24) || 0,
      hard: mint in HARD,
      looksLike: lookalike({ address: mint, symbol: t.symbol, name: t.name }, r),
    },
    pools,
    totals: {
      topPools: pools.length,
      reported: sum(pools, (p) => p.reserve),
      hollowPools: hollow.length,
      hollowReported: sum(hollow, (p) => p.reserve),
      exitHard: sum(exitPools, (p) => p.hardUsd),
      exitReported: sum(exitPools, (p) => p.reserve),
    },
    checkedAt: new Date().toISOString(),
  };
  await env.DATA.put(key, JSON.stringify(out), { expirationTtl: 600 });
  return out;
}

// ---------- reading a pool's vaults on Solana ----------

async function rpc(env: Env, method: string, params: unknown[]): Promise<any> {
  const res = await fetch(`https://mainnet.helius-rpc.com/?api-key=${env.HELIUS_API_KEY}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body: any = await res.json().catch(() => ({}));
  if (body.error) throw new HttpError(502, `Solana RPC: ${body.error.message}`);
  return body.result;
}

async function findVaults(env: Env, address: string, mints: Set<string>): Promise<Vault[]> {
  const key = `vaults:${address}`;
  const cached = await env.DATA.get<Vault[]>(key, "json");
  if (cached) return cached;
  const info = await rpc(env, "getAccountInfo", [address, { encoding: "base64" }]);
  if (!info?.value) throw new HttpError(404, "This pool account doesn't exist on Solana");
  const data = Uint8Array.from(atob(info.value.data[0]), (c) => c.charCodeAt(0));
  const sigs: any[] = (await rpc(env, "getSignaturesForAddress", [address, { limit: 12 }])) ?? [];
  const found: Vault[] = [];
  for (const s of sigs.filter((s) => !s.err).slice(0, 5)) {
    const tx: ParsedTx | null = await rpc(env, "getTransaction", [s.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1, commitment: "confirmed" }]);
    if (!tx) continue;
    for (const v of vaultsInTx(data, tx, mints)) if (!found.some((f) => f.address === v.address)) found.push(v);
    if (new Set(found.map((f) => f.mint)).size >= mints.size) break;
  }
  if (found.length) await env.DATA.put(key, JSON.stringify(found));
  return found;
}

// The price of SOL/USDC/USDT, from the deepest census pool holding it (a tiny side's own USD figure rounds to 0).
function priceOf(pools: Pool[], mint: string): number {
  let best = { usd: 0, balance: 0 };
  for (const p of pools) for (const s of [p.base, p.quote]) if (s.address === mint && s.usd > best.usd && s.balance > 0) best = s;
  return best.balance > 0 ? best.usd / best.balance : 0;
}

async function onchain(env: Env, ctx: ExecutionContext, address: string) {
  const key = `onchain2:${address}`;
  const cached = await env.DATA.get(key, "json");
  if (cached) return cached;
  const c = await census(env, ctx);
  const pool = c.pools.find((p) => p.address === address) ?? (await poolsByAddress(env, [address]))[0];
  if (!pool) throw new HttpError(404, "CoinGecko doesn't list this pool");
  const sides = [pool.base, pool.quote].filter((s) => s.hard);
  if (!sides.length) throw new HttpError(400, "Neither side of this pool is SOL, USDC or USDT");
  const vaults = await findVaults(env, address, new Set(sides.map((s) => s.address)));
  const accounts = vaults.length ? (await rpc(env, "getMultipleAccounts", [vaults.map((v) => v.address), { encoding: "jsonParsed" }])).value : [];
  const out = {
    pool: { address, name: pool.name, dexName: pool.dexName, reserve: pool.reserve, hardUsd: pool.hardUsd },
    vaults: vaults.map((v, i) => {
      const side = sides.find((s) => s.address === v.mint)!;
      const parsed = accounts[i]?.data?.parsed?.info;
      const amount = parsed ? Number(parsed.tokenAmount.uiAmountString) : null;
      return {
        address: v.address,
        mint: v.mint,
        symbol: HARD[v.mint],
        authority: parsed?.owner ?? null,
        amount,
        coingecko: side.balance,
        differencePct: amount != null && side.balance > 0 ? ((amount - side.balance) / side.balance) * 100 : null,
        // Tiny balances make percentages meaningless (1e-9 vs 2e-5 SOL is +2,000,000% and $0.003), so give dollars too.
        differenceUsd: amount != null ? (amount - side.balance) * priceOf(c.pools, v.mint) : null,
      };
    }),
    note: vaults.length
      ? null
      : "Couldn't locate this pool's vaults from its recent transactions. Some DEXes keep reserves in a separate program or don't store vault addresses in the pool account.",
    checkedAt: new Date().toISOString(),
  };
  await env.DATA.put(key, JSON.stringify(out), { expirationTtl: 300 });
  return out;
}

// ---------- routes ----------

async function handle(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "GET") throw new HttpError(405, "Only GET");
  const path = url.pathname;

  if (path === "/v1/census") {
    const c = await census(env, ctx);
    const s = summarize(c.pools);
    return json({ generatedAt: c.generatedAt, summary: s, story: story(s), pools: c.pools, attribution: "Data from CoinGecko API" }, 200, 300);
  }
  if (path === "/v1/history") return json((await env.DATA.get("history", "json")) ?? [], 200, 300);
  let m = path.match(/^\/v1\/tokens\/([^/]+)$/);
  if (m) {
    if (!isAddress(m[1])) throw new HttpError(400, "That isn't a Solana token address");
    return json(await token(env, m[1]), 200, 300);
  }
  m = path.match(/^\/v1\/pools\/([^/]+)\/onchain$/);
  if (m) {
    if (!isAddress(m[1])) throw new HttpError(400, "That isn't a Solana address");
    return json(await onchain(env, ctx, m[1]), 200, 120);
  }
  if (path === "/v1/health") return json({ ok: true }, 200, 0);
  throw new HttpError(404, "Not found");
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (!new URL(req.url).pathname.startsWith("/v1/")) return env.ASSETS.fetch(req);
    try {
      return await handle(req, env, ctx);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      return json({ error: e instanceof Error ? e.message : "Something went wrong" }, status, 0);
    }
  },
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(buildCensus(env));
  },
};

