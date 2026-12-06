// Mirage page: the census, the charts, the pool table and the token check.

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const HARD = { So11111111111111111111111111111111111111112: "SOL", EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC", Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT" };
const SVGNS = "http://www.w3.org/2000/svg";

function usd(n) {
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(a >= 1e11 ? 0 : 1)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(a >= 1e8 ? 0 : 1)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K`;
  return `$${Math.round(n)}`;
}
function pct(x) {
  if (x == null) return "–";
  const p = x * 100;
  if (p === 0) return "0%";
  if (p < 0.01) return "<0.01%";
  return `${p < 1 ? p.toFixed(2) : p.toFixed(0)}%`;
}
const n = (x) => Number(x).toLocaleString("en-US", { maximumFractionDigits: x >= 100 ? 2 : 6 });
const age = (iso) => {
  if (!iso) return "–";
  const d = (Date.now() - Date.parse(iso)) / 86400_000;
  return d < 1 ? `${Math.max(1, Math.round(d * 24))}h` : d < 60 ? `${Math.round(d)}d` : `${Math.round(d / 30)}mo`;
};
const hollow = (p) => p.kind === "one" && p.reserve >= 10_000 && p.share < 0.01;
const real = (p) => p.kind === "one" && p.reserve >= 10_000 && p.share >= 0.01;
const other = (p) => (p.base.hard ? p.quote : p.base);
async function api(path) {
  const res = await fetch(path);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Something went wrong (${res.status})`);
  return body;
}

// ---------- tooltip ----------
const tip = $("tip");
function showTip(ev, html) {
  tip.innerHTML = html;
  tip.hidden = false;
  const x = Math.min(ev.clientX + 14, innerWidth - tip.offsetWidth - 8);
  const y = ev.clientY + 14 + tip.offsetHeight > innerHeight ? ev.clientY - tip.offsetHeight - 10 : ev.clientY + 14;
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}
const hideTip = () => (tip.hidden = true);
function el(name, attrs = {}, parent) {
  const e = document.createElementNS(SVGNS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent?.appendChild(e);
  return e;
}
function text(parent, x, y, s, attrs = {}) {
  const t = el("text", { x, y, ...attrs }, parent);
  t.textContent = s;
  return t;
}
// A bar with rounded data end (top for columns, right for rows), square at the baseline.
function roundedRect(x, y, w, h, r, dir) {
  r = Math.min(r, dir === "up" ? h : w, (dir === "up" ? w : h) / 2);
  if (dir === "up") return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
}
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// ---------- census ----------

let census = null;
function renderCensus(c) {
  census = c;
  const s = c.summary;
  $("reported").textContent = usd(s.reported);
  $("hard").textContent = usd(s.hard);
  $("poolCount").textContent = s.pools;
  $("story").innerHTML = c.story.lines.map((l) => `<p>${esc(l)}</p>`).join("");
  const at = new Date(c.generatedAt);
  $("updated").textContent = `Census at ${at.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}, refreshed every 2 hours`;
  $("shareCensus").onclick = () =>
    shareX(`CoinGecko reports ${usd(s.reported)} of liquidity in Solana's busiest SOL/USDC/USDT pools. ${usd(s.hard)} of it is actually SOL or dollars. ${s.hollow.count} pools are over 99% hollow.`, location.origin);
  renderArea(s);
  renderHistogram(c.pools);
  renderDex(s);
  renderPoolTable(c.pools);
  const ex = c.pools.filter(hollow).find((p) => p.looksLike) ?? c.pools.find(hollow);
  if (ex) {
    const t = other(ex);
    $("exampleHollow").innerHTML = `<button class="chip" data-mint="${esc(t.address)}">${esc(t.symbol)}${ex.looksLike ? ` (named like ${esc(ex.looksLike.name)})` : ""}</button>`;
    bindChips();
  }
}

function renderArea(s) {
  const box = $("area");
  const W = 400;
  const side = W * Math.sqrt(Math.max(0, s.hard) / s.reported);
  const svg = el("svg", { viewBox: `0 0 ${W + 2} ${W + 2}`, role: "img", "aria-label": `Reported ${usd(s.reported)}; SOL or dollars inside ${usd(s.hard)}` });
  const outer = el("rect", { x: 1, y: 1, width: W, height: W, rx: 4, fill: cssVar("--hollow"), "fill-opacity": 0.16, stroke: cssVar("--hollow"), "stroke-width": 2 }, svg);
  const s2 = Math.max(side, 3);
  const inner = el("rect", { x: 1, y: W + 1 - s2, width: s2, height: s2, rx: s2 > 8 ? 2 : 0, fill: cssVar("--real") }, svg);
  if (side < 30) el("circle", { cx: 1 + s2 / 2, cy: W + 1 - s2 / 2, r: 16, fill: "none", stroke: cssVar("--ink"), "stroke-width": 1.5 }, svg);
  outer.addEventListener("mousemove", (e) => showTip(e, `<b>Reported: ${usd(s.reported)}</b>The whole square`));
  inner.addEventListener("mousemove", (e) => showTip(e, `<b>SOL or dollars: ${usd(s.hard)}</b>${pct(s.hard / s.reported)} of the reported total`));
  for (const r of [outer, inner]) r.addEventListener("mouseleave", hideTip);
  box.innerHTML = "";
  box.append(svg);
  const notes = document.createElement("div");
  notes.className = "notes";
  notes.innerHTML = `<p><i class="sw hollow"></i><b>${usd(s.reported)}</b> reported by CoinGecko across ${s.pools} pools.</p>
    <p><i class="sw real"></i><b>${usd(s.hard)}</b> of it is SOL, USDC or USDT: ${pct(s.hard / s.reported)} of the square${side < 30 ? ", circled at the bottom left" : ""}.</p>
    <p class="muted">Most of the difference comes from ${s.hollow.count} hollow pools, which report ${usd(s.hollow.reported)} and hold ${usd(s.hollow.hard)}.</p>`;
  box.append(notes);
}

function renderHistogram(pools) {
  const bins = Array.from({ length: 20 }, (_, i) => ({ from: i * 5, to: i * 5 + 5, hollow: 0, real: 0, reported: 0 }));
  for (const p of pools) {
    if (!(hollow(p) || real(p))) continue;
    const b = bins[Math.min(19, Math.floor(p.share * 20))];
    hollow(p) ? b.hollow++ : b.real++;
    b.reported += p.reserve;
  }
  const W = 900, H = 300, L = 36, B = 30, T = 30;
  const max = Math.max(...bins.map((b) => b.hollow + b.real), 1);
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const bw = (W - L) / 20;
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Pools by share of value in SOL or dollars" });
  const step = max > 40 ? 20 : max > 16 ? 10 : 5;
  for (let v = 0; v <= max; v += step) {
    el("line", { x1: L, x2: W, y1: y(v), y2: y(v), stroke: cssVar("--grid"), "stroke-width": 1 }, svg);
    text(svg, L - 8, y(v) + 4, v, { "text-anchor": "end" });
  }
  for (const t of [0, 25, 50, 75, 100]) text(svg, L + (t / 5) * bw, H - 8, `${t}%`, { "text-anchor": "middle" });
  bins.forEach((b, i) => {
    const x = L + i * bw + 1, w = bw - 2;
    const g = el("g", {}, svg);
    const base = b.hollow + b.real;
    // hollow at the baseline, real stacked above with a 2px gap; only the top segment is rounded
    if (b.hollow) {
      const top = y(b.hollow);
      el("path", { d: b.real ? `M${x},${top}h${w}V${y(0)}H${x}Z` : roundedRect(x, top, w, y(0) - top, 4, "up"), fill: cssVar("--hollow") }, g);
    }
    if (b.real) {
      const top = y(base), bottom = b.hollow ? y(b.hollow) - 2 : y(0);
      el("path", { d: roundedRect(x, top, w, Math.max(1, bottom - top), 4, "up"), fill: cssVar("--real") }, g);
    }
    const hit = el("rect", { x: L + i * bw, y: T - 10, width: bw, height: H - T - B + 10, fill: "transparent" }, g);
    hit.addEventListener("mousemove", (e) =>
      showTip(e, `<b>${b.from}–${b.to}% SOL or dollars</b>${base} pool${base === 1 ? "" : "s"}${b.hollow ? ` (${b.hollow} hollow)` : ""}<br>reporting ${usd(b.reported)}`),
    );
    hit.addEventListener("mouseleave", hideTip);
  });
  // direct labels: the hollow pile and the real peak
  const h0 = bins[0].hollow;
  if (h0) text(svg, L + bw * 1.2, y(h0) + 12, `${h0} hollow pools, under 1%`, { class: "ink" });
  const peak = bins.slice(1).reduce((a, b, i) => (b.real > a.b.real ? { b, i: i + 1 } : a), { b: bins[1], i: 1 });
  if (peak.b.real) text(svg, L + (peak.i + 0.5) * bw, y(peak.b.real + peak.b.hollow) - 8, "real pools, near 50%", { class: "ink", "text-anchor": "middle" });
  $("hist").innerHTML = "";
  $("hist").append(svg);
  $("histTable").innerHTML =
    `<tr><th>SOL or dollars</th><th class="num">Hollow pools</th><th class="num">Real pools</th><th class="num">Reported</th></tr>` +
    bins.map((b) => `<tr><td>${b.from}–${b.to}%</td><td class="num">${b.hollow}</td><td class="num">${b.real}</td><td class="num">${usd(b.reported)}</td></tr>`).join("");
}

function renderDex(s) {
  const rows = s.byDex.slice(0, 8);
  const W = 900, rowH = 34, L = 170, R = 150, H = rows.length * rowH + 6;
  const max = Math.max(...rows.map((d) => d.hollow + d.real), 1);
  const x = (v) => ((W - L - R) * v) / max;
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Hollow and real pools by exchange" });
  rows.forEach((d, i) => {
    const yy = i * rowH + 6;
    text(svg, L - 10, yy + 17, d.dexName, { "text-anchor": "end", class: "ink" });
    let x0 = L;
    const segs = [["hollow", d.hollow], ["real", d.real]].filter(([, v]) => v > 0);
    segs.forEach(([kind, v], j) => {
      const w = Math.max(2, x(v) - (j ? 2 : 0));
      const last = j === segs.length - 1;
      el("path", { d: last ? roundedRect(x0 + (j ? 2 : 0), yy + 4, w, 18, 4, "right") : `M${x0},${yy + 4}h${w}v18h${-w}Z`, fill: cssVar(kind === "hollow" ? "--hollow" : "--real") }, svg);
      x0 += w + (j ? 2 : 0);
    });
    text(svg, x0 + 8, yy + 17, `${d.hollow} hollow · ${d.real} real`);
    const hit = el("rect", { x: 0, y: yy, width: W, height: rowH, fill: "transparent" }, svg);
    hit.addEventListener("mousemove", (e) => showTip(e, `<b>${esc(d.dexName)}</b>${d.hollow} hollow, reporting ${usd(d.hollowReported)}<br>${d.real} real`));
    hit.addEventListener("mouseleave", hideTip);
  });
  $("dex").innerHTML = "";
  $("dex").append(svg);
}

// ---------- pool tables ----------

function sideImg(s) {
  return s.image ? `<img src="${esc(s.image)}" alt="" loading="lazy">` : `<img alt="">`;
}
function poolRow(p, i) {
  const t = p.kind === "one" ? other(p) : p.base;
  const badge = p.looksLike ? `<span class="badge" title="Name matches ${esc(p.looksLike.name)}, #${p.looksLike.rank} on CoinGecko, but this isn't the Solana address CoinGecko lists for it">named like ${esc(p.looksLike.name)}</span>` : "";
  const kindBar = p.kind === "one" ? `<span class="bar ${hollow(p) ? "" : "real"}" style="width:${Math.max(2, Math.round((p.share ?? 0) * 60))}px"></span> ${pct(p.share)}` : p.kind === "both" ? "both sides" : "neither side";
  return `<tr data-i="${i}">
    <td><div class="pair">${sideImg(t)}<div>${esc(p.name)}${badge}<small>${esc(p.dexName)} · ${age(p.created)} old</small></div></div></td>
    <td class="num">${usd(p.reserve)}</td>
    <td class="num">${usd(p.hardUsd)}</td>
    <td class="num">${kindBar}</td>
    <td class="num">${usd(p.volume24)}</td>
    <td class="num"><button class="small" data-vault="${esc(p.address)}" ${p.kind === "none" ? "disabled" : ""}>Read the vault</button>
      <a class="small" href="https://www.geckoterminal.com/solana/pools/${esc(p.address)}" target="_blank" rel="noopener" title="Open on GeckoTerminal">↗</a></td>
  </tr>`;
}
const HEAD = `<tr><th>Pool</th><th class="num">Reported</th><th class="num">SOL or $ inside</th><th class="num">Share</th><th class="num">24h volume</th><th></th></tr>`;

function bindVaultButtons(table, pools) {
  for (const b of table.querySelectorAll("button[data-vault]")) {
    b.onclick = async () => {
      const tr = b.closest("tr");
      const next = tr.nextElementSibling;
      if (next?.classList.contains("vault")) return next.remove();
      const row = document.createElement("tr");
      row.className = "vault";
      row.innerHTML = `<td colspan="6">Reading this pool's vault on Solana…</td>`;
      tr.after(row);
      try {
        const r = await api(`/v1/pools/${b.dataset.vault}/onchain`);
        row.firstElementChild.innerHTML = r.vaults.length
          ? r.vaults
              .map((v) => {
                const same = (v.differencePct != null && Math.abs(v.differencePct) < 0.5) || (v.differenceUsd != null && Math.abs(v.differenceUsd) < 1);
                return `${esc(v.symbol)} vault <a href="https://solscan.io/account/${esc(v.address)}" target="_blank" rel="noopener">${short(v.address)}</a> holds <b>${n(v.amount)} ${esc(v.symbol)}</b> on Solana right now. CoinGecko says ${n(v.coingecko)}${same ? " ✓ matches" : v.differencePct != null ? ` (${v.differencePct > 0 ? "+" : ""}${v.differencePct.toFixed(1)}% since CoinGecko's figure)` : ""}.`;
              })
              .join("<br>")
          : esc(r.note);
      } catch (e) {
        row.firstElementChild.innerHTML = `<span class="error">${esc(e.message)}</span>`;
      }
    };
  }
}

function renderPoolTable(pools) {
  const list = pools.filter(hollow).slice(0, 30);
  $("poolTable").innerHTML = HEAD + list.map(poolRow).join("");
  bindVaultButtons($("poolTable"), list);
}

// ---------- token check ----------

function bindChips() {
  for (const c of document.querySelectorAll(".chip[data-mint]")) c.onclick = () => checkToken(c.dataset.mint);
}
async function checkToken(mint) {
  $("mint").value = mint;
  const out = $("tokenOut");
  out.innerHTML = `<p class="muted">Looking up its pools on CoinGecko…</p>`;
  history.replaceState(null, "", `?token=${mint}#check`);
  try {
    const r = await api(`/v1/tokens/${mint}`);
    const t = r.token, x = r.totals;
    const look = t.looksLike
      ? `<div class="warnbox">This token's name matches <b>${esc(t.looksLike.name)}</b> (${esc(t.looksLike.symbol)}, #${t.looksLike.rank} on CoinGecko). ${
          t.looksLike.solana ? `CoinGecko lists ${esc(t.looksLike.name)}'s Solana address as <code>${short(t.looksLike.solana)}</code>; this is a different address.` : `CoinGecko lists no Solana address for ${esc(t.looksLike.name)}, so this is a different token.`
        }</div>`
      : "";
    let verdict;
    if (t.hard) verdict = `${esc(t.symbol)} is one of the assets Mirage counts as real. Of its top ${x.topPools} pools on CoinGecko, <b>${x.hollowPools} are hollow</b>, reporting ${usd(x.hollowReported)}: ${pct(x.hollowReported / x.reported)} of what those pools report.`;
    else if (!x.exitReported) verdict = `None of its top ${x.topPools} pools pairs it with SOL, USDC or USDT, so there's no SOL or dollar side to measure.`;
    else if (x.exitHard / x.exitReported < 0.01) verdict = `<b>Almost none of it is real.</b> Its SOL and dollar pools report ${usd(x.exitReported)} and hold ${usd(x.exitHard)} of SOL or dollars.`;
    else verdict = `Its SOL and dollar pools report ${usd(x.exitReported)} and hold <b>${usd(x.exitHard)}</b> of SOL or dollars (${pct(x.exitHard / x.exitReported)}), as a real two-sided pool should.`;
    if (!t.hard && x.reported > 0 && t.totalReserveUsd < x.reported * 0.5)
      verdict += ` CoinGecko's token-level liquidity figure is ${usd(t.totalReserveUsd)}, far below the ${usd(x.reported)} its pools report: the pool figure values the token at whatever price the pool itself sets.`;
    const top = `top ${x.topPools} pool${x.topPools === 1 ? "" : "s"}`;
    out.innerHTML = `<div class="tokencard">
      <div class="tokenhead">${t.image ? `<img src="${esc(t.image)}" alt="">` : `<img alt="">`}<div><h3>${esc(t.name)} (${esc(t.symbol)})</h3><small>${esc(t.address)}</small></div></div>
      ${look}
      <div class="stats">
        <div><b>${usd(t.totalReserveUsd)}</b><span>liquidity CoinGecko reports for it, all pools</span></div>
        <div><b>${t.hard ? "–" : usd(x.exitHard)}</b><span>SOL or dollars you could sell it into, ${top}</span></div>
        <div><b>${x.hollowPools}</b><span>hollow pool${x.hollowPools === 1 ? "" : "s"} among its ${top}, reporting ${usd(x.hollowReported)}</span></div>
      </div>
      <p class="verdict">${verdict}</p>
      <div class="shareRow"><button class="small" id="shareToken">Share on X</button><button class="small" id="copyLink">Copy link</button><button class="small" id="copyEmbed">Copy embed code</button></div>
      <div class="tablewrap"><table class="pools" id="tokenPools">${HEAD}${r.pools.map(poolRow).join("")}</table></div>
      <p class="fine">${top[0].toUpperCase() + top.slice(1)} from CoinGecko, checked ${new Date(r.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. Data from CoinGecko API.</p>
    </div>`;
    bindVaultButtons($("tokenPools"), r.pools);
    const link = `${location.origin}/?token=${mint}`;
    $("shareToken").onclick = () =>
      shareX(t.hard ? `${t.symbol}: ${x.hollowPools} of its top ${x.topPools} pools on Solana are hollow, reporting ${usd(x.hollowReported)}.` : `${t.symbol} on Solana: ${usd(x.exitReported)} of liquidity reported in its SOL/dollar pools, ${usd(x.exitHard)} of it is actually SOL or dollars.`, link);
    $("copyLink").onclick = (e) => copy(link, e.target);
    $("copyEmbed").onclick = (e) => copy(`<iframe src="${location.origin}/embed.html?token=${mint}" width="420" height="150" style="border:0" title="Mirage: ${t.symbol} liquidity"></iframe>`, e.target);
  } catch (e) {
    out.innerHTML = `<p class="error">${esc(e.message)}</p>`;
  }
}
async function copy(s, btn) {
  await navigator.clipboard.writeText(s).catch(() => {});
  const was = btn.textContent;
  btn.textContent = "Copied";
  setTimeout(() => (btn.textContent = was), 1500);
}
function shareX(text, url) {
  open(`https://x.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`, "_blank", "noopener");
}

// ---------- trend ----------

function renderTrend(h) {
  const pts = h.filter((x) => x.reported > 0).map((x) => ({ t: Date.parse(x.t), v: x.hollowReported / x.reported }));
  if (pts.length < 3) return;
  $("trend").hidden = false;
  const W = 900, H = 220, L = 46, B = 28, T = 14;
  const t0 = pts[0].t, t1 = pts.at(-1).t;
  const lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
  const pad = Math.max(0.001, (hi - lo) * 0.2);
  const y0 = Math.max(0, lo - pad), y1 = Math.min(1, hi + pad);
  const X = (t) => L + ((W - L - 10) * (t - t0)) / Math.max(1, t1 - t0);
  const Y = (v) => T + (H - T - B) * (1 - (v - y0) / (y1 - y0));
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Hollow share of reported liquidity over time" });
  for (let k = 0; k <= 3; k++) {
    const v = y0 + ((y1 - y0) * k) / 3;
    el("line", { x1: L, x2: W, y1: Y(v), y2: Y(v), stroke: cssVar("--grid") }, svg);
    text(svg, L - 6, Y(v) + 4, `${(v * 100).toFixed(2)}%`, { "text-anchor": "end" });
  }
  text(svg, L, H - 6, new Date(t0).toLocaleDateString([], { month: "short", day: "numeric" }));
  text(svg, W - 10, H - 6, new Date(t1).toLocaleDateString([], { month: "short", day: "numeric" }), { "text-anchor": "end" });
  el("path", { d: pts.map((p, i) => `${i ? "L" : "M"}${X(p.t)},${Y(p.v)}`).join(""), fill: "none", stroke: cssVar("--hollow"), "stroke-width": 2 }, svg);
  const dot = el("circle", { r: 5, fill: cssVar("--hollow"), stroke: "#fff", "stroke-width": 2, visibility: "hidden" }, svg);
  const hit = el("rect", { x: L, y: 0, width: W - L, height: H, fill: "transparent" }, svg);
  hit.addEventListener("mousemove", (e) => {
    const r = svg.getBoundingClientRect();
    const tx = t0 + ((e.clientX - r.left) * (W / r.width) - L) / ((W - L - 10) / Math.max(1, t1 - t0));
    const p = pts.reduce((a, b) => (Math.abs(b.t - tx) < Math.abs(a.t - tx) ? b : a));
    dot.setAttribute("cx", X(p.t));
    dot.setAttribute("cy", Y(p.v));
    dot.setAttribute("visibility", "visible");
    showTip(e, `<b>${(p.v * 100).toFixed(2)}% hollow</b>${new Date(p.t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`);
  });
  hit.addEventListener("mouseleave", () => {
    hideTip();
    dot.setAttribute("visibility", "hidden");
  });
  $("trendChart").append(svg);
}

// ---------- start ----------

$("tokenForm").onsubmit = (e) => {
  e.preventDefault();
  const m = $("mint").value.trim();
  if (m) checkToken(m);
};
bindChips();
api("/v1/census")
  .then(renderCensus)
  .catch((e) => ($("story").innerHTML = `<p class="error">${esc(e.message)}</p>`));
api("/v1/history").then(renderTrend).catch(() => {});
const q = new URLSearchParams(location.search).get("token");
if (q) checkToken(q).then(() => $("check").scrollIntoView());
