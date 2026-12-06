import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SOL,
  USDC,
  USDT,
  buildRefs,
  includedMap,
  isHollow,
  isReal,
  lookalike,
  normalizeName,
  poolFromCoinGecko,
  story,
  summarize,
  usd,
} from "../src/census.ts";
import { base58decode, contains, isAddress, vaultsInTx } from "../src/vaults.ts";

const MONERO = "2HeAfXbSTiEhbW4ENtScdwYonXzf1CMt3NJQv4ZVtUg7";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

// A pool as CoinGecko's /pools/multi?include_composition=true returns it (values from a real response).
function cgPool(address: string, base: string, quote: string, a: Record<string, string>) {
  return {
    data: {
      id: `solana_${address}`,
      attributes: { address, name: "X / Y", pool_created_at: "2026-12-05T21:51:01Z", volume_usd: { h24: "3999594.99" }, transactions: { h24: { buys: 68, sells: 379, buyers: 10, sellers: 316 } }, ...a },
      relationships: { base_token: { data: { id: `solana_${base}` } }, quote_token: { data: { id: `solana_${quote}` } }, dex: { data: { id: "raydium-clmm" } } },
    },
    included: [
      { id: `solana_${base}`, type: "token", attributes: { address: base, symbol: "MONERO", name: "XMR", image_url: "missing.png" } },
      { id: `solana_${quote}`, type: "token", attributes: { address: quote, symbol: "SOL", name: "Wrapped SOL", image_url: "https://x/sol.png" } },
      { id: "raydium-clmm", type: "dex", attributes: { name: "Raydium (CLMM)" } },
    ],
  };
}

test("a pool's SOL side is counted as real; the self-priced side isn't", () => {
  const r = cgPool("HWwd82pM8UbLybbBMfCnBKJNikThREAF8nHTh9Jp9g8c", MONERO, SOL, {
    reserve_in_usd: "1973864716.5623",
    base_token_balance: "6469717.984799",
    base_token_liquidity_usd: "1973678270.07",
    quote_token_balance: "3001.29299427",
    quote_token_liquidity_usd: "186446.48",
  });
  const p = poolFromCoinGecko(r.data, includedMap(r.included));
  assert.equal(p.kind, "one");
  assert.equal(p.hardUsd, 186446.48);
  assert.equal(p.quote.balance, 3001.29299427);
  assert.ok(p.share! < 0.0001);
  assert.equal(p.dexName, "Raydium (CLMM)");
  assert.equal(p.base.image, null); // CoinGecko's "missing.png" is not an image
  assert.ok(isHollow(p) && !isReal(p));
});

test("SOL/USDC pools count both sides and aren't judged", () => {
  const r = cgPool("58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2", SOL, USDC, {
    reserve_in_usd: "9736986.36",
    base_token_liquidity_usd: "4864345.64",
    quote_token_liquidity_usd: "4872640.72",
  });
  const p = poolFromCoinGecko(r.data, includedMap(r.included));
  assert.equal(p.kind, "both");
  assert.equal(p.share, null);
  assert.ok(Math.abs(p.hardUsd - 9736986.36) < 0.01);
  assert.ok(!isHollow(p) && !isReal(p));
});

const mk = (reserve: number, hardUsd: number, dex = "raydium-clmm", kind: "one" | "both" | "none" = "one") =>
  ({
    address: Math.random().toString(36),
    name: "T / SOL",
    dex,
    dexName: dex,
    created: null,
    reserve,
    base: { address: "T", symbol: "T", name: "T", image: null, balance: 0, usd: reserve - hardUsd, hard: kind === "both" },
    quote: { address: SOL, symbol: "SOL", name: "SOL", image: null, balance: 0, usd: hardUsd, hard: kind !== "none" },
    hardUsd: kind === "none" ? 0 : hardUsd,
    share: kind === "one" ? hardUsd / reserve : null,
    kind,
    volume24: 0,
    trades24: { buys: 0, sells: 0, buyers: 0, sellers: 0 },
    looksLike: null,
  }) as any;

test("the census adds up, and splits hollow from real at 1%", () => {
  const pools = [mk(2e9, 186_000), mk(1e9, 9_000), mk(1_000_000, 500_000, "orca"), mk(200_000, 90_000, "raydium"), mk(5_000, 0), mk(9e6, 9e6, "raydium", "both")];
  const s = summarize(pools);
  assert.equal(s.hollow.count, 2);
  assert.equal(s.real.count, 2);
  assert.equal(s.hollow.reported, 3e9);
  assert.equal(s.hollow.hard, 195_000);
  assert.equal(s.reported, 2e9 + 1e9 + 1_000_000 + 200_000 + 5_000 + 9e6); // under-$10K pools still count in the total
  assert.equal(s.histogram[0].count, 2);
  assert.equal(s.histogram[9].count, 1); // 45%
  assert.equal(s.histogram[10].count, 1); // 50%
  assert.equal(s.histogram.reduce((n, b) => n + b.count, 0), 4); // the $5K pool and SOL/USDC aren't binned
  assert.deepEqual(s.byDex[0], { dex: "raydium-clmm", dexName: "raydium-clmm", hollow: 2, real: 0, hollowReported: 3e9 });
  const st = story(s);
  assert.match(st.headline, /\$3\.0B of liquidity/);
  assert.match(st.lines[0], /^2 of the 4 pools/);
});

test("lookalike letters are mapped before comparing names", () => {
  assert.equal(normalizeName("ՍЅᎠТ"), "USDT"); // Armenian, Cyrillic, Cherokee, Cyrillic
  assert.equal(normalizeName("Lite Coin"), "LITECOIN");
  assert.equal(normalizeName("ＭＯＮＥＲＯ"), "MONERO"); // full-width
});

test("a token is flagged when it shares a top coin's name but not its address", () => {
  const refs = buildRefs(
    [
      { id: "tether", symbol: "usdt", name: "Tether", market_cap_rank: 3 },
      { id: "solana", symbol: "sol", name: "Solana", market_cap_rank: 7 },
      { id: "monero", symbol: "xmr", name: "Monero", market_cap_rank: 17 },
      { id: "litecoin", symbol: "ltc", name: "Litecoin", market_cap_rank: 28 },
    ],
    [{ id: "tether", platforms: { solana: USDT, ethereum: "0xdac17f958d2ee523a2206206994597c13d831ec7" } }, { id: "monero", platforms: {} }],
  );
  assert.equal(lookalike({ address: MONERO, symbol: "MONERO", name: "XMR" }, refs)?.id, "monero");
  assert.equal(lookalike({ address: "FakeUSDT1111111111111111111111111111111111", symbol: "ՍЅᎠТ", name: "ՍЅᎠТ" }, refs)?.id, "tether");
  assert.equal(lookalike({ address: USDT, symbol: "USDT", name: "USDT" }, refs), null); // the real one
  assert.equal(lookalike({ address: SOL, symbol: "SOL", name: "Wrapped SOL" }, refs), null); // wrapped SOL is Solana's address
  assert.equal(lookalike({ address: "x", symbol: "LiteCoin", name: "LiteCoin" }, refs)?.id, "litecoin");
  assert.equal(lookalike({ address: BONK, symbol: "Bonk", name: "Bonk" }, refs), null);
});

test("base58 decodes Solana addresses to 32 bytes", () => {
  assert.equal(base58decode(SOL).length, 32);
  assert.equal(base58decode("11111111111111111111111111111111").every((b) => b === 0), true);
  assert.equal(isAddress(USDC), true);
  assert.equal(isAddress("0xdac17f958d2ee523a2206206994597c13d831ec7"), false);
  assert.equal(isAddress("not an address"), false);
});

test("a vault is a SOL/USDC/USDT account in the transaction whose address is stored in the pool", () => {
  const vault = "53bquHFP9rdBMqQvtLYqkL8kgaGcxGmsCJUt4TNTRfU"; // a real token account address
  const userWsol = BONK;
  const vaultBytes = base58decode(vault);
  const poolData = new Uint8Array(200);
  poolData.set(vaultBytes, 73); // at an odd offset, as packed layouts put it
  const tx = {
    transaction: { message: { accountKeys: [{ pubkey: "payer" }, { pubkey: userWsol }, { pubkey: vault }, { pubkey: "otherMintVault" }] } },
    meta: {
      postTokenBalances: [
        { accountIndex: 1, mint: SOL, owner: "payer" },
        { accountIndex: 2, mint: SOL, owner: "authority" },
        { accountIndex: 3, mint: MONERO, owner: "authority" },
      ],
    },
  };
  assert.deepEqual(vaultsInTx(poolData, tx, new Set([SOL])), [{ address: vault, mint: SOL }]);
  assert.equal(contains(poolData, base58decode(userWsol)), false);
});

test("dollar amounts read the way a person says them", () => {
  assert.equal(usd(126_000_000_000), "$126B");
  assert.equal(usd(91_000_000), "$91.0M");
  assert.equal(usd(186_446), "$186K");
  assert.equal(usd(35_244), "$35.2K");
  assert.equal(usd(140), "$140");
});
