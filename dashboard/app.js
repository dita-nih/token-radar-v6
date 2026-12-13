// Token Radar v6 dashboard. Renders the evidence cover, the ranked board
// (sortable, filterable) and a detail view for every protocol from
// window.RADAR (data.js, written by main.ts). No network, no libraries.
// Rows arrive tab-joined with base-36 integers and dictionary indices;
// farm gas, rewards and net/hour are derived here with the same formulas
// lib/farm.ts uses, and the build asserts the step strings match
// board.json word for word.

const R = window.RADAR;
const M = R.meta;
const VERDICTS = ['FARM', 'MARGINAL', 'WAIT'];
const PART_LABELS = ['peers', 'category', 'cohort', 'age'];
// Gas per transaction (USD) by chain: same table as lib/farm.ts.
const GAS = {
  Ethereum: 16, Arbitrum: 0.35, Base: 0.25, Optimism: 0.3, Polygon: 0.15,
  'BNB Chain': 0.25, BSC: 0.25, Solana: 0.04, Avalanche: 0.4, 'zkSync Era': 0.2,
  Linea: 0.2, Scroll: 0.2, Mantle: 0.15, Blast: 0.2, Sui: 0.05, Aptos: 0.05,
  Bitcoin: 6, Tron: 1.5, Gnosis: 0.1, Fantom: 0.05, Celo: 0.05,
};
// Farm templates: [transactions, minutes] per step, then the step texts.
// Identical to lib/farm.ts FARM_TEMPLATES.
const TMPL_META = [
  [[2, 12], [3, 15], [8, 40], [2, 10]],
  [[3, 15], [10, 50], [2, 10], [4, 25]],
  [[2, 12], [3, 15], [2, 15], [1, 8]],
  [[4, 25], [12, 70], [2, 12], [3, 15]],
  [[2, 12], [1, 8], [1, 5], [1, 10]],
  [[0, 30], [2, 15], [2, 12], [0, 8]],
  [[6, 30], [12, 60], [4, 20], [3, 12]],
  [[3, 20], [8, 45], [2, 15], [1, 10]],
];
const TMPL = [
  ['Supply {amt} of a major stablecoin or ETH to {name} on {chain}; keep the receipt token in the same wallet you farm from.',
   'Borrow against the position at a conservative 40% loan-to-value and re-supply the borrowed asset once; this doubles your activity footprint without leverage risk.',
   'Use the protocol weekly: one small supply or repay each week so the account shows sustained, non-sybil activity over the 90-day window.',
   'Claim any points, badges or incentive rewards the protocol shows in its app, and vote in one governance poll if voting is open to depositors.'],
  ['Provide {amt} of liquidity to a top-volume pool on {name} ({chain}), choosing the pair with the deepest existing liquidity to limit slippage.',
   'Route a few genuine swaps through {name} each week (rebalancing your own holdings counts); volume history is the activity most DEX airdrops have rewarded.',
   'Stake the LP position in the protocol incentives program if one is live, and keep it staked for the full 90-day window.',
   'Check the position weekly and rebalance only if the pool range or your allocation drifts more than 20%; churn burns gas without adding credit.'],
  ['Deposit {amt} into a core vault or strategy on {name} on {chain}; prefer the vault with the longest track record over the highest headline APY.',
   'Leave the deposit compounding for the 90-day window; add one small top-up per month so the account reads as an active user, not a one-shot deposit.',
   'Try one secondary product surface (a second vault, the zapper, or the mobile app) so the account shows breadth of use, not a single transaction.',
   'Record the deposit date and amount; if a points program is announced, confirm your position is visible in its tracker within the first week.'],
  ['Open a small, hedged position on {name} ({chain}): a long and an offsetting short, or a delta-neutral trade, sized from your {amt} margin so liquidation risk stays minimal.',
   'Trade on at least eight separate days across the 90-day window; derivatives airdrops have consistently rewarded distinct active days over one large trade.',
   'Provide liquidity to the market-making or insurance vault if {name} offers one, keeping total exposure inside the same {amt} budget.',
   'Close or roll positions before funding turns sharply against you; the farm is the activity record, not directional profit.'],
  ['Deposit {amt} of ETH or an ETH liquid-staking token into {name} on {chain} and delegate to an operator with a long, slash-free record.',
   'Opt the position into the protocol points or rewards program and confirm the points balance is accruing in the app after 48 hours.',
   'Hold through the full 90-day window; restaking rewards have historically weighted duration and consistency over deposit size alone.',
   'Review operator and slashing conditions monthly; undelegate only if the operator is jailed or the protocol announces adverse terms.'],
  ['Complete any KYC or allowlist step {name} requires before depositing; RWA airdrops, if any, will almost certainly be gated on verified accounts.',
   'Deposit {amt} into the flagship RWA product on {chain} and hold the receipt token; redemptions inside the window usually forfeit pro-rata credit.',
   'Use one adjacent feature (auto-reinvest, secondary market, or reporting export) so the account shows genuine product use.',
   'Keep records of deposits and yield statements; regulated products may distribute any future token through the same verified channel.'],
  ['Fund an account on {name} ({chain}) with {amt} and place small positions in several liquid markets rather than one large bet.',
   'Trade on at least ten separate days and provide liquidity in one market if the protocol rewards makers; breadth of activity is the usual eligibility signal.',
   'Keep position sizes small enough that being wrong costs less than the gas saved by not over-trading; the farm is the track record.',
   'Withdraw resolved winnings promptly and leave a small balance active so the account never reads as abandoned.'],
  ['Use {name} on {chain} with {amt} in its core product flow (deposit, stake or transact, whichever the protocol is built around) from a single consistent wallet.',
   'Repeat genuine use weekly across the 90-day window: at least eight distinct active days, since launch distributions reward sustained users over one-shot wallets.',
   'Use a second product surface if {name} offers one (a second pool, app feature or governance vote) so the account shows breadth, not a single scripted action.',
   'Watch for a points or eligibility tracker and confirm your wallet appears in it; fix any missing credit while the program is still running.'],
];

const b36 = (s) => parseInt(s, 36);
const ROWS = R.rows.split('\n').map((line) => {
  const f = line.split('\t');
  const tvlK = b36(f[5]);
  const evK = b36(f[8]);
  const tmpl = b36(f[19]);
  const chain = R.farmChains[b36(f[20])];
  const gasPerTx = GAS[chain] ?? 1.1;
  const stepGas = TMPL_META[tmpl].map(([txs]) => Math.round(txs * gasPerTx * 100) / 100);
  const stepMins = TMPL_META[tmpl].map(([, m]) => m);
  const gasUsd = Math.round(stepGas.reduce((s, v) => s + v, 0) * 100) / 100;
  const minutes = stepMins.reduce((s, v) => s + v, 0) + 180;
  const farmers = Math.max(1500, Math.min(40000, Math.round(1500 + 5000 * Math.sqrt((tvlK * 1000) / 1e8))));
  const pool = evK * 1000 * 0.12;
  const rewards = [1000, 10000, 25000].map((t) => Math.round((pool * t) / (farmers * 4000 + t)));
  const net = rewards[1] - gasUsd - (10000 * 0.043 * 90) / 365;
  const netH = Math.round((net / Math.max(0.25, minutes / 60)) * 10) / 10;
  return {
    rank: Number(f[0]), slug: f[1], name: f[2], cat: R.cats[b36(f[3])],
    chains: R.chainLists[b36(f[4])], tvlK, sizeK: b36(f[6]), oddsM: b36(f[7]),
    evK, evLoK: b36(f[9]), evHiK: b36(f[10]), rankLo: b36(f[11]), rankHi: b36(f[12]),
    verdict: VERDICTS[Number(f[13])], watch: f[14] === '1', flag: f[15],
    age10: f[16] === '-1' ? -1 : b36(f[16]), g7txt: f[17],
    peers: f[18] ? f[18].split(',').map((s) => {
      const [i, v] = s.split(':');
      return { name: R.peerNames[b36(i)], ratio: Number(v) / 100 };
    }) : [],
    tmpl, chain, stepGas, stepMins, gasUsd, minutes, farmers, rewards, netH,
    oddsLoM: b36(f[21]), oddsHiM: b36(f[22]),
    parts: f[23] ? f[23].split(',').map((s) => {
      const [i, v] = s.split(':');
      return { name: PART_LABELS[Number(i)], delta: Number(v) / 100 };
    }) : [],
  };
});

function farmSteps(r) {
  const steps = TMPL[r.tmpl].map((t, i) => {
    const s = t.split('{name}').join(r.name).split('{chain}').join(r.chain)
      .split('{amt}').join('$10,000');
    return `${s} (about $${r.stepGas[i].toFixed(2)} gas, ${r.stepMins[i]} min)`;
  });
  const g7 = r.g7txt;
  steps.push(`Exit rule: stop farming and withdraw if the 7-day TVL change falls below -15% (now ${g7}) or a refreshed launch-odds estimate drops under 10%; if a launch is announced, claim within 7 days and sell into first-week liquidity unless the token stakes for governance.`);
  return steps;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const usdK = (k) => (k >= 1000 ? '$' + (k / 1000).toFixed(1) + 'M' : '$' + Math.round(k) + 'K');
const pct = (m) => Math.round(m / 10) + '%';
const badge = (r) => r.flag
  ? '<span class="badge b-FLAG">SET ASIDE</span>'
  : `<span class="badge b-${r.verdict}">${r.verdict}</span>`;

function rangeBar(r) {
  const lo = Math.log10(Math.max(1, r.evLoK));
  const hi = Math.log10(Math.max(2, r.evHiK));
  const pt = Math.log10(Math.max(1, r.evK));
  const span = Math.max(0.3, hi - lo);
  const left = 4 + ((lo - (pt - span)) / (2 * span)) * 92;
  const width = Math.max(4, ((hi - lo) / (2 * span)) * 92);
  const pleft = 4 + ((pt - (pt - span)) / (2 * span)) * 92;
  return `<div class="barwrap"><div class="rng" style="left:${left}%;width:${width}%"></div><div class="pt" style="left:${pleft}%"></div></div>`;
}

function coverHtml() {
  const [total, tok, ranked, aside] = M.acc;
  const pctW = (n) => ((n / total) * 100).toFixed(1);
  const reasons = M.asideReasons.map((a) => `${esc(a[0])} (${a[1]})`).join(' · ');
  return `
  <div class="kpis">
    <div class="kpi"><div class="lab">Value model, walk-forward</div>
      <div class="big">median miss <b>x${M.size.wf}</b></div>
      <div class="sub">naive size-ratio x${M.size.wfN} · rolling WF x${M.size.roll} vs x${M.size.rollN} · LOO x${M.size.loo} · 5-fold x${M.size.cv} · ${M.size.n} genuine launches</div></div>
    <div class="kpi"><div class="lab">Launch odds, 10-fold CV x3 seeds</div>
      <div class="big">AUC <b>${M.odds.auc.toFixed(3)}</b></div>
      <div class="sub">Brier ${M.odds.brier.toFixed(3)} (calibrated ${M.odds.brierC.toFixed(3)}) · walk-forward AUC ${M.odds.wfAuc.toFixed(3)} · ${M.odds.n} peers, ${M.odds.nl} launched</div></div>
    <div class="kpi"><div class="lab">Ranges, measured coverage</div>
      <div class="big">80% range <b>x${M.size.q}</b></div>
      <div class="sub">value coverage ${M.size.cov}% on walk-forward test · odds conformal sets cover ${M.odds.cov}% (avg size ${M.odds.set}) · bootstrap rank ranges on every row</div></div>
    <div class="kpi"><div class="lab">Self-check</div>
      <div class="big checkline">${M.checks ? esc(M.checks.headline) : ''}</div>
      <div class="sub">${M.checks ? esc(M.checks.detail) : ''}</div></div>
  </div>
  <div class="panel"><h2>All ${total} snapshot protocols accounted</h2>
    <div class="accbar">
      <div class="seg-tok" style="width:${pctW(tok)}%">${tok} record a token</div>
      <div class="seg-rank" style="width:${pctW(ranked)}%">${ranked} ranked below</div>
      <div class="seg-aside" style="width:${pctW(aside)}%">${aside} set aside</div>
    </div>
    <div class="accnote">Set aside with named reasons: ${reasons}. Category set-asides are token products, chains or exchanges that cannot launch a token of their own. Watchlist coverage 40/40 (the two watchlist chains sit at the foot of the board, flagged).</div>
  </div>`;
}

function evidenceHtml() {
  const terms = M.size.terms.map((t) =>
    `<tr><td>${esc(t[0])}</td><td class="num">x${t[1]}</td><td class="num">x${t[2]}</td><td class="${t[3] ? 'kept' : 'dropped'}">${t[3] ? 'kept' : 'dropped'}</td></tr>`).join('');
  const abl = M.odds.abl.map((a) =>
    `<tr><td>${esc(a[0])}</td><td class="num">${a[1]}</td><td class="num">${a[2]}</td></tr>`).join('');
  return `<div class="cols" style="margin-top:14px">
    <div class="panel"><h2>Size model — every term held-out tested twice</h2>
      <div class="eq">${esc(M.size.eq)}</div>
      <table class="mini"><tr><th>term</th><th class="num">5-fold miss</th><th class="num">walk-fwd miss</th><th>verdict</th></tr>${terms}</table>
      <div class="accnote">A term is kept only if both tests improve. The placebo (slug length) is there to prove the gate can say no.</div>
    </div>
    <div class="panel"><h2>Odds model — ablations (10-fold CV)</h2>
      <table class="mini"><tr><th>variant</th><th class="num">AUC</th><th class="num">Brier</th></tr>${abl}</table>
      <div class="accnote">Peer record = category, listing-cohort and nearest-peer launch rates. Odds fall as a protocol ages without launching.</div>
    </div>
  </div>`;
}

const state = { q: '', cat: '', verdict: '', watch: false, minOdds: 0, sort: 'rank', dir: 1 };

function filteredRows() {
  const rows = ROWS.filter((r) => {
    if (state.cat && r.cat !== state.cat) return false;
    if (state.verdict && r.verdict !== state.verdict) return false;
    if (state.watch && !r.watch) return false;
    if (r.oddsM / 10 < state.minOdds) return false;
    if (state.q) {
      const q = state.q.toLowerCase();
      if (!r.name.toLowerCase().includes(q) && !r.slug.includes(q)) return false;
    }
    return true;
  });
  const key = { rank: 'rank', name: 'name', tvl: 'tvlK', size: 'sizeK', odds: 'oddsM', ev: 'evK', netH: 'netH' }[state.sort];
  rows.sort((a, b) => {
    const d = typeof a[key] === 'string' ? a[key].localeCompare(b[key]) : a[key] - b[key];
    return d * state.dir || a.rank - b.rank;
  });
  return rows;
}

function boardHtml() {
  const cats = [...new Set(ROWS.map((r) => r.cat))].sort();
  return `${coverHtml()}
  <div class="filters">
    <input type="search" id="fQ" placeholder="Search protocol..." value="${esc(state.q)}">
    <select id="fCat"><option value="">All categories</option>${cats.map((c) => `<option ${c === state.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
    <select id="fVerdict"><option value="">All verdicts</option>${VERDICTS.map((v) => `<option ${v === state.verdict ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <label><input type="checkbox" id="fWatch" ${state.watch ? 'checked' : ''}> watchlist only</label>
    <label>min odds <input type="range" id="fOdds" min="0" max="90" step="5" value="${state.minOdds}"> <span id="fOddsV">${state.minOdds}%</span></label>
    <span class="count" id="fCount"></span>
  </div>
  <table class="board"><thead><tr>
    ${[['rank', '#'], ['name', 'Protocol'], ['tvl', 'TVL'], ['size', 'Token size if launched'], ['odds', 'Launch odds'], ['ev', 'Implied value'], [null, '80% range'], ['netH', 'Farm net/h'], [null, 'Verdict']]
      .map(([k, label]) => `<th ${k ? `data-sort="${k}"` : ''}>${label}${state.sort === k ? (state.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}
  </tr></thead><tbody id="tbody"></tbody></table>
  <div class="accnote" style="margin-top:8px">Implied value = token size x launch odds. Farm net/h: $10,000 position, 12% of implied value to farmers pro-rata, gas + 4.3% T-bill hurdle over 90 days. Click a row for the full detail and farm plan.</div>${evidenceHtml()}`;
}

function rowsHtml(rows) {
  return rows.map((r) => `<tr class="row" data-slug="${esc(r.slug)}">
    <td class="rk">${r.rank}</td>
    <td class="nm">${esc(r.name)} ${r.watch ? '<span class="watch">WATCHLIST</span>' : ''}
      <span class="sub">${esc(r.cat)} · ${esc(r.chains)}</span></td>
    <td>${usdK(r.tvlK)}</td>
    <td>${usdK(r.sizeK)}</td>
    <td>${r.flag ? '—' : pct(r.oddsM)}</td>
    <td><b>${r.flag ? '$1' : usdK(r.evK)}</b><span class="sub">rank ${r.rankLo}–${r.rankHi}</span></td>
    <td>${r.flag ? '<span class="sub">set aside</span>' : rangeBar(r)}</td>
    <td>${r.flag ? '—' : '$' + r.netH.toFixed(0)}</td>
    <td>${badge(r)}</td></tr>`).join('');
}

function renderBoard() {
  document.getElementById('app').innerHTML = boardHtml();
  const paint = () => {
    const rows = filteredRows();
    document.getElementById('tbody').innerHTML = rowsHtml(rows);
    document.getElementById('fCount').textContent = `${rows.length} of ${ROWS.length} protocols`;
    document.querySelectorAll('tr.row').forEach((tr) => {
      tr.addEventListener('click', () => { location.hash = 'detail=' + tr.dataset.slug; });
    });
  };
  paint();
  const on = (id, ev, fn) => document.getElementById(id).addEventListener(ev, fn);
  on('fQ', 'input', (e) => { state.q = e.target.value; paint(); });
  on('fCat', 'change', (e) => { state.cat = e.target.value; paint(); });
  on('fVerdict', 'change', (e) => { state.verdict = e.target.value; paint(); });
  on('fWatch', 'change', (e) => { state.watch = e.target.checked; paint(); });
  on('fOdds', 'input', (e) => {
    state.minOdds = Number(e.target.value);
    document.getElementById('fOddsV').textContent = state.minOdds + '%';
    paint();
  });
  document.querySelectorAll('th[data-sort]').forEach((th) => {
    th.addEventListener('click', () => {
      const k = th.dataset.sort;
      if (state.sort === k) state.dir *= -1; else { state.sort = k; state.dir = k === 'rank' || k === 'name' ? 1 : -1; }
      renderBoard();
    });
  });
}

function detailHtml(r) {
  const steps = farmSteps(r);
  const ageTxt = r.age10 < 0 ? 'age unrecorded' : `${(r.age10 / 10).toFixed(1)} years listed`;
  const g7Txt = r.g7txt === 'unreported' ? '7d change unreported' : `7d TVL ${r.g7txt}`;
  const peers = r.peers.map((q) =>
    `<tr><td>${esc(q.name)}</td><td class="num">${q.ratio.toFixed(2)}x</td></tr>`).join('');
  const parts = r.parts.map((q) =>
    `<tr><td>${esc(q.name)}</td><td class="num">${q.delta >= 0 ? '+' : ''}${q.delta.toFixed(2)}</td></tr>`).join('');
  return `<a class="back" href="#board">← back to board</a>
  <div class="dhead"><div>
    <h1>#${r.rank} ${esc(r.name)} ${r.watch ? '<span class="watch">WATCHLIST</span>' : ''}</h1>
    <div class="meta">${esc(r.cat)} · ${esc(r.chains)} · TVL ${usdK(r.tvlK)} · ${ageTxt} · ${g7Txt}</div>
    ${r.flag ? `<div class="meta">Set aside: ${esc(r.flag)}. It stays on the board for watchlist coverage at $1 and is not ranked as a launch candidate.</div>` : ''}
  </div><div style="text-align:right">
    <div class="lab" style="color:var(--muted);font-size:11px;letter-spacing:.1em">IMPLIED VALUE</div>
    <div class="big-ev">${r.flag ? '$1' : usdK(r.evK)}</div>
    <div>${badge(r)}</div>
  </div></div>
  <div class="grid3" style="margin-top:14px">
    <div class="panel stat"><div class="lab">Token size if launched</div>
      <div class="val">${usdK(r.sizeK)}</div>
      <div class="sub">80% conformal range ${usdK(r.sizeK / M.size.q)} – ${usdK(r.sizeK * M.size.q)} (x${M.size.q})</div></div>
    <div class="panel stat"><div class="lab">Launch odds</div>
      <div class="val">${r.flag ? '0% (set aside)' : pct(r.oddsM)}</div>
      <div class="sub">bootstrap 80% range ${pct(r.oddsLoM)} – ${pct(r.oddsHiM)}</div></div>
    <div class="panel stat"><div class="lab">Implied value range</div>
      <div class="val">${usdK(r.evLoK)} – ${usdK(r.evHiK)}</div>
      <div class="sub">bootstrap rank range #${r.rankLo} – #${r.rankHi} (160 resamples)</div></div>
  </div>
  <div class="cols">
    <div class="panel"><h2>Nearest launched peers (mcap / TVL)</h2>
      <table class="mini"><tr><th>peer</th><th class="num">mcap/TVL</th></tr>${peers}</table>
      ${parts ? `<h2 style="margin-top:12px">What moves the odds (leave-one-term-out)</h2>
      <table class="mini"><tr><th>term block</th><th class="num">odds delta</th></tr>${parts}</table>` : ''}
    </div>
    <div class="panel"><h2>Farm economics (pro-rata)</h2>
      <table class="mini"><tr><th>capital</th><th class="num">expected reward</th></tr>
      <tr><td>$1,000</td><td class="num">$${r.rewards[0]}</td></tr>
      <tr><td>$10,000</td><td class="num">$${r.rewards[1]}</td></tr>
      <tr><td>$25,000</td><td class="num">$${r.rewards[2]}</td></tr></table>
      <div class="accnote">Pool = 12% of implied value split pro-rata against ~${r.farmers} estimated farmers (avg $4,000). Costs: $${r.gasUsd.toFixed(2)} gas on ${esc(r.chain)}, ${r.minutes} active minutes incl. 3h of weekly checks, 4.3% T-bill hurdle on capital over 90 days. Net $${r.netH.toFixed(1)}/active hour → ${r.verdict}.</div>
    </div>
  </div>
  <div class="panel"><h2>Farm plan — ${esc(r.chain)}</h2>
    <ol class="steps">${steps.slice(0, -1).map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    <div class="exit">${esc(steps[steps.length - 1])}</div>
  </div>`;
}

function render() {
  const h = location.hash.replace(/^#/, '');
  const params = new URLSearchParams(h);
  if (params.has('detail')) {
    const r = ROWS.find((x) => x.slug === params.get('detail'));
    if (r) { document.getElementById('app').innerHTML = detailHtml(r); window.scrollTo(0, 0); return; }
  }
  if (params.has('cat')) state.cat = params.get('cat');
  if (params.has('v')) state.verdict = params.get('v');
  if (params.has('q')) state.q = params.get('q');
  renderBoard();
}

document.getElementById('topMeta').textContent =
  `Sealed snapshot as of ${M.asOf} · ${M.acc[2]} ranked · implied value = size x odds`;
window.addEventListener('hashchange', render);
render();
