# Mirage

**How much of Solana's reported DEX liquidity is real?**

Live: **https://mirage.alibi-line.workers.dev** · Demo video (2:20): https://youtu.be/Asfk1GfHbEo

CoinGecko's pool data puts a dollar figure on every Solana pool: `reserve_in_usd`. Pool lists, rankings and "liquidity" filters in apps are built on it. Mirage takes Solana's ~200 busiest pools paired with SOL, USDC or USDT and splits that figure into its two sides, using CoinGecko's own composition data. It then asks one question: how much of it is SOL or dollars?

At the first census (6 Dec 2026, UTC):

- **$126B** of liquidity reported across 206 pools. **$91M** of it is SOL or dollars.
- **77 pools** keep less than 1% of their reported value in SOL or dollars. Together they report $126B and hold $1.3M.
- The split is clean. Real pools sit near 50% (a two-sided pool holds both sides at equal value). Hollow pools sit near 0%. Almost nothing falls in between.
- 73 of the 77 are Raydium CLMM pools. 46 trade tokens named after top-250 coins that don't live on Solana: "MONERO", "TAO", "APT", "LiteCoin", "XRP", "Stellar". None of them is at the address CoinGecko lists for that coin.
- Mirage reads the vaults onchain. The "MONERO / SOL" pool reports $2.0B and holds exactly 3,001.29 SOL (about $186K). That matches CoinGecko's own `quote_token_balance` to the last digit.

The numbers on the live site refresh every two hours.

![The census](docs/1-census.png)

| Real pools cluster at 50%, hollow ones at 0% | The hollowest pools, vault read on Solana |
|---|---|
| ![Histogram](docs/2-histogram.png) | ![Pool table](docs/3-pools.png) |

![Checking a token](docs/4-token.png)

## What's on the page

- **The census:** reported liquidity vs SOL and dollars inside, in two numbers, an area chart to scale, and a few auto-written sentences. Every figure in the sentences comes from the data.
- **The split:** a histogram of each pool's SOL/dollar share, and where hollow pools sit by exchange.
- **The hollowest pools:** largest reported first, with a "named like" badge when a token copies a top coin's name. "Read the vault" finds the pool's SOL/USDC/USDT token account on Solana, reads its balance and compares it with CoinGecko's figure.
- **Check a token:** paste any Solana token. Mirage shows CoinGecko's liquidity figure for it, how much SOL or dollars you could actually sell it into across its top pools, and which of its pools are hollow. Each check has a shareable link (`/?token=<mint>`), a "Share on X" button and an embed code for writers (`/embed.html?token=<mint>`, a small live card).
- **Over time:** every census is stored, and the share of reported liquidity sitting in hollow pools is charted once there are enough runs.

## How CoinGecko API is used

CoinGecko is the data Mirage examines. Every pool, balance and price on the page comes from it.

| Endpoint | Used for |
|---|---|
| `GET /onchain/networks/solana/pools?sort=h24_volume_usd_desc` (pages 1–5) | the 100 busiest Solana pools |
| `GET /onchain/networks/solana/tokens/{SOL,USDC,USDT}/pools` | the top pools for each of the three "hard" assets (60 + 40 + 20) |
| `GET /onchain/networks/solana/pools/multi/{≤30 addresses}?include_composition=true&include=base_token,quote_token,dex` | the core data: `reserve_in_usd`, plus `base_token_balance`, `base_token_liquidity_usd`, `quote_token_balance` and `quote_token_liquidity_usd` for each side. Also token symbols, names and logos, the DEX name, 24h volume and trades, and pool age |
| `GET /onchain/networks/solana/tokens/{mint}` and `.../tokens/{mint}/pools` | the token check: CoinGecko's token-level `total_reserve_in_usd`, price and logo, and the token's top 20 pools, which then go through the multi endpoint above |
| `GET /coins/markets?per_page=250` and `GET /coins/list?include_platform=true` | the top 250 coins and their Solana addresses, refreshed daily, used to flag tokens named after a top coin at an address that isn't that coin's |

A census costs about 20 calls and runs every two hours, so the whole site fits the free Demo plan. The key stays in the Worker. CoinGecko is credited next to the numbers and in the footer, and every pool links to its GeckoTerminal page.

One thing the token check makes visible: for hollow tokens, CoinGecko's token-level `total_reserve_in_usd` is sensible ($745K for that MONERO token). The pool-level `reserve_in_usd` says $2.0B, and that is the figure pool lists use.

## How Solana is used

- **Reading the vaults.** For any pool, Mirage takes a few recent transactions that touched the pool account (`getSignaturesForAddress`, `getTransaction`). It keeps the SOL/USDC/USDT token accounts in them whose 32-byte address is written inside the pool account's own data (`getAccountInfo`). Those are the pool's vaults. It doesn't depend on any DEX's layout and works for Raydium AMM, Raydium CLMM, Orca Whirlpools, Meteora DLMM, PumpSwap and ZeroFi. Vault addresses are cached.
- **Checking CoinGecko against the chain.** `getMultipleAccounts` (jsonParsed) reads the vault balances. Mirage shows them next to CoinGecko's balance for that side, with a Solscan link. In a check of 19 pools on 6 Dec (Raydium AMM and CLMM, Orca, Meteora, PumpSwap), the vault was found for all 19. Every hollow pool matched CoinGecko to within a cent. The real pools were within 1.5%, the drift you'd expect between a CoinGecko snapshot and a live read of a busy pool. (Two hollow PumpSwap pools hold about 0.00002 SOL against CoinGecko's 0.000000001. Both are effectively zero, so Mirage compares dollars when balances are that small, not percentages.)
- **Solana's assets as the yardstick.** SOL, USDC and USDT are priced by the whole market, so they are the part of a pool that can't be inflated by the pool's own price.

## Method and limits

- A pool is **hollow** when less than 1% of its reported value is SOL, USDC or USDT and it reports at least $10K. Pools with two such sides (SOL/USDC) or none are not judged.
- **"Inside" means what the vault holds.** Concentrated-liquidity pools hold some tokens outside the current price range, so one trade can't always take all of it.
- **The "named like" flag** matches names and symbols against CoinGecko's top 250 coins, after mapping lookalike letters (Cyrillic, Greek, Armenian, Cherokee) to Latin. A flagged token may be an honest bridged version; the flag only says it isn't the Solana address CoinGecko lists.
- Some DEXes (proprietary AMMs such as HumidiFi) don't keep readable vaults. For those, "Read the vault" says it couldn't locate them.
- Mirage reports what CoinGecko and Solana show and doesn't accuse any team.

## Run it yourself

You need Node 22.7+, a free [CoinGecko Demo API key](https://www.coingecko.com/en/api) and a free [Helius](https://www.helius.dev) RPC key.

```bash
git clone https://github.com/pswapnajit/mirage && cd mirage
npm install
cp .env.example .dev.vars          # then fill in COINGECKO_API_KEY and HELIUS_API_KEY
npx wrangler kv namespace create DATA   # put the id it prints into wrangler.toml
npm run dev                        # http://localhost:8787 (the first page load runs a census, ~10 s)
npm test                           # unit tests, no network needed
```

To deploy: `npx wrangler secret put COINGECKO_API_KEY`, `npx wrangler secret put HELIUS_API_KEY`, then `npm run deploy`. The cron trigger in `wrangler.toml` refreshes the census every two hours.

## API

All JSON, CORS open.

| | |
|---|---|
| `GET /v1/census` | the latest census: every pool with both sides, the summary, histogram, by-exchange counts and the written summary |
| `GET /v1/history` | one line per census run |
| `GET /v1/tokens/:mint` | a token's top pools, its CoinGecko liquidity, what you could sell it into, and the "named like" check |
| `GET /v1/pools/:address/onchain` | the pool's SOL/USDC/USDT vaults read on Solana, next to CoinGecko's balances |

## Code

- `src/census.ts`: turning CoinGecko pools into sides, hollow/real, the summary, lookalike names and the written sentences (pure functions).
- `src/vaults.ts`: base58 and finding a pool's vaults from a transaction (pure functions).
- `src/index.ts`: the Worker (CoinGecko, Helius, KV, cron).
- `public/`: the page and charts (plain HTML, CSS, JS and SVG) and the embed card.
- `test/`: unit tests using values from real CoinGecko responses.

Built from scratch for the Long Tail hackathon, December 2026. MIT licensed.
