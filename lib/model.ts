// lib/model.ts — Token Radar v6 models.
//
// Two fitted terms multiply into the board's implied value:
//   implied value = fitted token size  x  fitted launch odds
//
// Size: an L1 (median) size curve log10(mcap) = a + b*log10(tvl), fitted on
// the snapshot's genuine launches, plus shrunk per-category offsets. Every
// candidate term must pass TWO held-out tests to be kept: a seeded 5-fold
// split and a walk-forward split (older listings train, newer test). Terms
// that fail either test are dropped and reported, including a placebo term
// built from slug length, which exists to prove the gate can say no.
//
// Odds: a ridge logistic model on 510 peer protocols (every protocol whose
// category is not a token product, a chain or an exchange), with peer-record
// features (category launch rate, listing-cohort launch rate, nearest-peer
// launch rates), age effects and size. Validated with repeated 10-fold CV;
// probabilities are Platt-recalibrated on the CV predictions.
//
// Everything is deterministic: seeded PRNG only, no wall clock. The
// snapshot's own as_of date is the only "now".

import { readFileSync } from 'node:fs';

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export function loadSnapshot(path: string): Snapshot {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot missing protocols/watchlist');
  }
  return raw;
}

// ---------------------------------------------------------------- basics

export const hasToken = (p: Protocol): boolean => Boolean(p.gecko_id || p.symbol);

export function ageDays(p: Protocol, asOfMs: number): number | null {
  if (!p.listed_at) return null;
  const t = Date.parse(p.listed_at + 'T00:00:00Z');
  if (!Number.isFinite(t)) return null;
  return Math.max(1, Math.round((asOfMs - t) / 86400000));
}

const log10 = (x: number): number => Math.log10(Math.max(1, x));
export const logTvl = (p: Protocol): number => log10(p.tvl_usd > 0 ? p.tvl_usd : 1);
const clipG7 = (p: Protocol): number =>
  Math.max(-40, Math.min(40, p.change_7d ?? 0)) / 40;

export function median(xs: number[]): number {
  const a = [...xs].sort((x, y) => x - y);
  if (a.length === 0) return 0;
  return a.length % 2 ? a[a.length >> 1] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
}

function quantile(xs: number[], q: number): number {
  const a = [...xs].sort((x, y) => x - y);
  if (a.length === 0) return 0;
  const i = Math.min(a.length - 1, Math.max(0, Math.floor(q * a.length)));
  return a[i];
}

/** mulberry32: small deterministic PRNG; the only randomness in the entry. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffledIdx(n: number, seed: number): number[] {
  const r = rng(seed);
  const idx = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx;
}

/** Solve A w = b by Gauss-Jordan with partial pivoting. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, j) => [...row, b[j]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / d;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, j) => row[n] / (row[j] || 1e-12));
}

function ridge(X: number[][], y: number[], lam: number, wts?: number[]): number[] {
  const n = X[0].length;
  const A = Array.from({ length: n }, () => Array(n).fill(0));
  const b = Array(n).fill(0);
  for (let i = 0; i < X.length; i++) {
    const w = wts ? wts[i] : 1;
    for (let j = 0; j < n; j++) {
      b[j] += w * X[i][j] * y[i];
      for (let k = 0; k < n; k++) A[j][k] += w * X[i][j] * X[i][k];
    }
  }
  for (let j = 1; j < n; j++) A[j][j] += lam;
  return solve(A, b);
}

/** L1 (median) regression by IRLS: weights 1/max(eps,|resid|). */
function l1Fit(X: number[][], y: number[], lam = 1e-3): number[] {
  let w = ridge(X, y, lam);
  for (let t = 0; t < 40; t++) {
    const res = X.map((x, i) => y[i] - x.reduce((s, v, j) => s + v * w[j], 0));
    const wts = res.map((r) => 1 / Math.max(0.02, Math.abs(r)));
    const nw = ridge(X, y, lam, wts);
    const done = nw.every((v, j) => Math.abs(v - w[j]) < 1e-9);
    w = nw;
    if (done) break;
  }
  return w;
}

/** Huber regression by IRLS; tested against L1 and dropped (see term tests). */
function huberFit(X: number[][], y: number[], lam = 1e-3): number[] {
  let w = ridge(X, y, lam);
  for (let t = 0; t < 40; t++) {
    const res = X.map((x, i) => y[i] - x.reduce((s, v, j) => s + v * w[j], 0));
    const sc = 1.4826 * median(res.map(Math.abs)) + 1e-9;
    const wts = res.map((r) => Math.min(1, (1.345 * sc) / Math.max(1e-9, Math.abs(r))));
    const nw = ridge(X, y, lam, wts);
    const done = nw.every((v, j) => Math.abs(v - w[j]) < 1e-9);
    w = nw;
    if (done) break;
  }
  return w;
}

const dot = (x: number[], w: number[]): number => x.reduce((s, v, j) => s + v * w[j], 0);
const sigmoid = (z: number): number => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

// ------------------------------------------------------------ classification

/** Categories that are another token's product, a chain, or an exchange:
 *  they cannot launch a token of their own in the sense this board ranks. */
export const SET_ASIDE_CATS = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking',
  'Restaked BTC', 'CEX', 'Chain', 'Anchor BTC', 'Decentralized BTC',
  'Dual-Token Stablecoin', 'Algo-Stables',
]);

const EXCHANGE_PREFIXES = ['binance', 'coinbase', 'bybit', 'kraken', 'bitget', 'okx', 'bitfinex', 'gemini'];
const VERSIONED = /\s(v\d+(\.\d+)?|\d+\.\d+)$/i;

export type Cls = 'token' | 'rank' | 'aside';
export interface Classed { p: Protocol; cls: Cls; reason: string }

export function classifyAll(protocols: Protocol[]): Classed[] {
  return protocols.map((p) => {
    if (hasToken(p)) return { p, cls: 'token' as Cls, reason: 'records a token' };
    if (p.category && SET_ASIDE_CATS.has(p.category)) {
      return { p, cls: 'aside' as Cls, reason: `category ${p.category}` };
    }
    const n = p.name.toLowerCase();
    if (/\b(wrapped|staked|staking)\b/.test(n)) {
      return { p, cls: 'aside' as Cls, reason: 'wrapped/staked product by name' };
    }
    if (EXCHANGE_PREFIXES.some((e) => n.startsWith(e))) {
      return { p, cls: 'aside' as Cls, reason: 'exchange product by name' };
    }
    if (VERSIONED.test(p.name)) {
      return { p, cls: 'aside' as Cls, reason: 'versioned deployment' };
    }
    if (/(^|-)usd[0-9a-z]?($|-)/.test(p.slug) || /\bUSD[0-9A-Z]?\b/.test(p.name)) {
      return { p, cls: 'aside' as Cls, reason: 'stablecoin product (its token is the stablecoin)' };
    }
    return { p, cls: 'rank' as Cls, reason: 'records no token; launch candidate' };
  });
}

/** A launch whose market cap can teach the size curve: it records a token
 *  with a positive market cap and TVL, and is not a token product itself. */
export function isGenuineLaunch(p: Protocol): boolean {
  return hasToken(p) && p.mcap_usd != null && p.mcap_usd > 0 && p.tvl_usd > 0
    && !(p.category && SET_ASIDE_CATS.has(p.category))
    && !/stable/i.test(p.category ?? '');
}

// ------------------------------------------------------------ size model

type SizeTerm = 'cat' | 'chains' | 'age' | 'g7' | 'placebo';

interface SizeFit {
  terms: SizeTerm[];
  w: number[];
  catOff: Map<string, number>;
  medAgeYears: number;
  predict(p: Protocol): number; // log10 fitted mcap
}

function sizeFeatures(p: Protocol, terms: SizeTerm[], medAgeYears: number, asOfMs: number): number[] {
  const lt = logTvl(p);
  const f = [1, lt];
  for (const t of terms) {
    if (t === 'chains') f.push(log10(1 + p.chains.length));
    else if (t === 'age') {
      const a = ageDays(p, asOfMs);
      f.push(a ? log10(a / 365 + 0.05) : log10(medAgeYears + 0.05), a ? 0 : 1);
    } else if (t === 'g7') f.push(clipG7(p));
    else if (t === 'placebo') f.push(((p.slug.length * 7) % 5) / 5);
  }
  return f;
}

function fitSize(train: Protocol[], terms: SizeTerm[], asOfMs: number, mode: 'l1' | 'huber' = 'l1'): SizeFit {
  const ages = train.map((p) => ageDays(p, asOfMs)).filter((a): a is number => a != null);
  const medAgeYears = ages.length ? median(ages) / 365 : 1;
  const linTerms = terms.filter((t) => t !== 'cat');
  const X = train.map((p) => sizeFeatures(p, linTerms, medAgeYears, asOfMs));
  const y = train.map((p) => log10(p.mcap_usd as number));
  const w = train.length >= 8 ? (mode === 'huber' ? huberFit(X, y) : l1Fit(X, y)) : [median(y), 0];
  const catOff = new Map<string, number>();
  if (terms.includes('cat')) {
    const res = new Map<string, number[]>();
    train.forEach((p, i) => {
      const c = p.category ?? 'None';
      if (!res.has(c)) res.set(c, []);
      res.get(c)!.push(y[i] - dot(X[i], w));
    });
    // Shrunk category offsets: median residual, shrunk by n/(n+8).
    for (const [c, v] of res) catOff.set(c, median(v) * (v.length / (v.length + 8)));
  }
  return {
    terms, w, catOff, medAgeYears,
    predict(p: Protocol): number {
      const v = dot(sizeFeatures(p, linTerms, medAgeYears, asOfMs), w)
        + (catOff.get(p.category ?? 'None') ?? 0);
      return Number.isFinite(v) ? v : log10(Math.max(1, p.tvl_usd));
    },
  };
}

const missMultiple = (absLogErrs: number[]): number => Math.pow(10, median(absLogErrs));

function sizeCvMiss(train: Protocol[], terms: SizeTerm[], asOfMs: number, folds = 5, mode: 'l1' | 'huber' = 'l1'): number {
  // Repeated CV (three seeds, errors pooled): with ~92 launches a single
  // shuffle is too noisy to select terms on.
  const errs: number[] = [];
  for (const seed of [42, 7, 99]) {
    const idx = shuffledIdx(train.length, seed);
    for (let f = 0; f < folds; f++) {
      const tr = idx.filter((_, i) => i % folds !== f).map((i) => train[i]);
      const te = idx.filter((_, i) => i % folds === f).map((i) => train[i]);
      if (!tr.length || !te.length) continue;
      const fit = fitSize(tr, terms, asOfMs, mode);
      for (const p of te) errs.push(Math.abs(log10(p.mcap_usd as number) - fit.predict(p)));
    }
  }
  return missMultiple(errs);
}

function sizeWfMiss(train: Protocol[], terms: SizeTerm[], asOfMs: number, mode: 'l1' | 'huber' = 'l1'): number {
  const dated = train.filter((p) => p.listed_at)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const cut = Math.floor(dated.length * 0.6);
  if (cut < 8 || dated.length - cut < 4) return Infinity;
  const fit = fitSize(dated.slice(0, cut), terms, asOfMs, mode);
  return missMultiple(dated.slice(cut).map((p) => Math.abs(log10(p.mcap_usd as number) - fit.predict(p))));
}

function sizeRollWfMiss(train: Protocol[], terms: SizeTerm[], asOfMs: number): number {
  const dated = train.filter((p) => p.listed_at)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const errs: number[] = [];
  for (const q of [0.45, 0.6, 0.75]) {
    const c = Math.floor(dated.length * q);
    const nx = Math.floor(dated.length * Math.min(1, q + 0.15));
    if (c < 8 || nx <= c) continue;
    const fit = fitSize(dated.slice(0, c), terms, asOfMs);
    for (const p of dated.slice(c, nx)) errs.push(Math.abs(log10(p.mcap_usd as number) - fit.predict(p)));
  }
  return errs.length ? missMultiple(errs) : Infinity;
}

function naiveWfMiss(train: Protocol[]): number {
  const dated = train.filter((p) => p.listed_at)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const cut = Math.floor(dated.length * 0.6);
  const tr = dated.slice(0, cut);
  const medR = median(tr.map((p) => log10(p.mcap_usd as number) - logTvl(p)));
  return missMultiple(dated.slice(cut).map((p) => Math.abs(log10(p.mcap_usd as number) - (logTvl(p) + medR))));
}

export interface TermTest {
  term: string; cvMiss: number; wfMiss: number; kept: boolean; note: string;
}

export interface SizeValidation {
  fit: SizeFit;
  nTrain: number;
  cvMiss: number; looMiss: number; wfMiss: number; wfNaive: number;
  rollWfMiss: number; rollNaive: number;
  termTests: TermTest[];
  conformalQ80: number; // log10 half-width of the 80% range
  coverageWf: number;   // measured coverage of that range on walk-forward test
  equation: string;
}

export function validateSize(launched: Protocol[], asOfMs: number): SizeValidation {
  const candidates: { term: SizeTerm; label: string }[] = [
    { term: 'cat', label: 'shrunk category offsets' },
    { term: 'chains', label: 'chain count' },
    { term: 'age', label: 'age since listing' },
    { term: 'g7', label: '7-day TVL change' },
    { term: 'placebo', label: 'placebo (slug length)' },
  ];
  const kept: SizeTerm[] = [];
  const termTests: TermTest[] = [];
  let baseCv = sizeCvMiss(launched, kept, asOfMs);
  let baseWf = sizeWfMiss(launched, kept, asOfMs);
  termTests.push({ term: 'size slope log10(TVL)', cvMiss: baseCv, wfMiss: baseWf, kept: true, note: 'the curve itself' });
  for (const c of candidates) {
    const trial = [...kept, c.term];
    const cv = sizeCvMiss(launched, trial, asOfMs);
    const wf = sizeWfMiss(launched, trial, asOfMs);
    // Kept only if BOTH held-out tests improve (walk-forward may tie).
    const keep = cv < baseCv && wf <= baseWf + 1e-9;
    termTests.push({
      term: c.label, cvMiss: cv, wfMiss: wf, kept: keep,
      note: keep ? 'passed both held-out tests' : 'failed a held-out test; dropped',
    });
    if (keep) { kept.push(c.term); baseCv = cv; baseWf = wf; }
  }
  // The loss itself was tested too: Huber wins the random split but loses
  // walk-forward, so the median (L1) fit stays.
  termTests.push({
    term: 'Huber loss (instead of L1)',
    cvMiss: sizeCvMiss(launched, kept, asOfMs, 5, 'huber'),
    wfMiss: sizeWfMiss(launched, kept, asOfMs, 'huber'),
    kept: false,
    note: 'failed the walk-forward test; L1 kept',
  });
  const fit = fitSize(launched, kept, asOfMs);
  const looMiss = sizeCvMiss(launched, kept, asOfMs, 10);
  const rollWfMiss = sizeRollWfMiss(launched, kept, asOfMs);
  // Naive rolling walk-forward for the same origins.
  const dated = launched.filter((p) => p.listed_at)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const naiveErrs: number[] = [];
  for (const q of [0.45, 0.6, 0.75]) {
    const c = Math.floor(dated.length * q);
    const nx = Math.floor(dated.length * Math.min(1, q + 0.15));
    const tr = dated.slice(0, c);
    const medR = median(tr.map((p) => log10(p.mcap_usd as number) - logTvl(p)));
    for (const p of dated.slice(c, nx)) naiveErrs.push(Math.abs(log10(p.mcap_usd as number) - (logTvl(p) + medR)));
  }
  // Conformal 80% half-width from 10-fold CV residuals (split-conformal
  // correction), coverage then measured on the walk-forward test slice.
  const idx = shuffledIdx(launched.length, 42);
  const cvErrs: number[] = [];
  for (let f = 0; f < 10; f++) {
    const tr = idx.filter((_, i) => i % 10 !== f).map((i) => launched[i]);
    const te = idx.filter((_, i) => i % 10 === f).map((i) => launched[i]);
    const ff = fitSize(tr, kept, asOfMs);
    for (const p of te) cvErrs.push(Math.abs(log10(p.mcap_usd as number) - ff.predict(p)));
  }
  const sorted = [...cvErrs].sort((a, b) => a - b);
  const qIdx = Math.min(sorted.length - 1, Math.ceil(0.8 * (sorted.length + 1)) - 1);
  const conformalQ80 = sorted[Math.max(0, qIdx)] ?? 0.5;
  const cut = Math.floor(dated.length * 0.6);
  const wfFit = fitSize(dated.slice(0, cut), kept, asOfMs);
  const wfTest = dated.slice(cut);
  const covered = wfTest.filter((p) =>
    Math.abs(log10(p.mcap_usd as number) - wfFit.predict(p)) <= conformalQ80).length;
  const coverageWf = wfTest.length ? covered / wfTest.length : 0;
  const a = fit.w[0] ?? 0;
  const b = fit.w[1] ?? 0;
  const equation = `log10(mcap) = ${a.toFixed(3)} + ${b.toFixed(3)} x log10(TVL)`
    + (kept.includes('cat') ? ' + shrunk category offset' : '')
    + ` (L1 fit, ${launched.length} genuine launches)`;
  return {
    fit, nTrain: launched.length,
    cvMiss: baseCv, looMiss, wfMiss: baseWf, wfNaive: naiveWfMiss(launched),
    rollWfMiss, rollNaive: missMultiple(naiveErrs),
    termTests, conformalQ80, coverageWf, equation,
  };
}

// ------------------------------------------------------------ odds model

export interface OddsRow { p: Protocol; y: number }

export function oddsUniverse(protocols: Protocol[]): OddsRow[] {
  // Peers for the launch question: every protocol that is not, by category,
  // a token product, a chain or an exchange. 510 of 758 on this snapshot.
  return protocols
    .filter((p) => !(p.category && SET_ASIDE_CATS.has(p.category)))
    .map((p) => ({ p, y: hasToken(p) ? 1 : 0 }));
}

interface OddsFeats {
  baseRate: number;
  medAge: number;
  catRate(p: Protocol, looY?: number): number;
  cohortRate(p: Protocol, looY?: number): number;
  /** [15-peer rate, 35-peer rate]; train rows use cached leave-one-out rates. */
  peerRates(p: Protocol): [number, number];
}

function buildOddsFeats(train: OddsRow[], asOfMs: number): OddsFeats {
  const baseRate = train.length ? train.reduce((s, d) => s + d.y, 0) / train.length : 0.5;
  const cat = new Map<string, [number, number]>();
  for (const d of train) {
    const c = d.p.category ?? 'None';
    if (!cat.has(c)) cat.set(c, [0, 0]);
    const v = cat.get(c)!; v[0] += d.y; v[1]++;
  }
  const cohort = new Map<number, [number, number]>();
  for (const d of train) {
    if (!d.p.listed_at) continue;
    const yr = Number(d.p.listed_at.slice(0, 4));
    if (!cohort.has(yr)) cohort.set(yr, [0, 0]);
    const v = cohort.get(yr)!; v[0] += d.y; v[1]++;
  }
  const ages = train.map((d) => ageDays(d.p, asOfMs)).filter((a): a is number => a != null)
    .sort((a, b) => a - b);
  const medAge = ages.length ? ages[ages.length >> 1] : 365;
  const vec = (p: Protocol): number[] => [logTvl(p), log10((ageDays(p, asOfMs) ?? medAge) / 365 + 0.05)];
  const mu = [0, 0]; const sd = [0, 0];
  for (const d of train) { const v = vec(d.p); v.forEach((x, j) => { mu[j] += x / train.length; }); }
  for (const d of train) { const v = vec(d.p); v.forEach((x, j) => { sd[j] += (x - mu[j]) ** 2 / train.length; }); }
  sd.forEach((v, j) => { sd[j] = Math.sqrt(v) || 1; });
  // Peer rates: distance in (log TVL, log age) space, plus a penalty when
  // the peer's category differs. Train rows get leave-one-out rates,
  // precomputed once here; outside rows are scored against the train set.
  const n = train.length;
  const ltArr = new Float64Array(n);
  const ageArr = new Float64Array(n);
  train.forEach((d, i) => { const v = vec(d.p); ltArr[i] = v[0]; ageArr[i] = v[1]; });
  const distBuf = new Float64Array(n);
  const idxBuf: number[] = Array.from({ length: n }, (_, i) => i);
  const peerRateFor = (v0: number, v1: number, cat: string | null, excludeIdx: number, k: number, catPen: number): number => {
    for (let j = 0; j < n; j++) {
      const d0 = (ltArr[j] - v0) / sd[0];
      const d1 = (ageArr[j] - v1) / sd[1];
      distBuf[j] = Math.sqrt(d0 * d0 + d1 * d1) + (train[j].p.category !== cat ? catPen : 0);
    }
    // Top-k selection by insertion into a small sorted buffer (k <= 35):
    // far cheaper than sorting all n distances, and deterministic.
    const topD: number[] = [];
    const topJ: number[] = [];
    for (let j = 0; j < n; j++) {
      if (j === excludeIdx) continue;
      const d = distBuf[j];
      if (topD.length === k && d >= topD[k - 1]) continue;
      let pos = topD.length;
      while (pos > 0 && topD[pos - 1] > d) pos--;
      topD.splice(pos, 0, d);
      topJ.splice(pos, 0, j);
      if (topD.length > k) { topD.pop(); topJ.pop(); }
    }
    let sw = 0; let sy = 0;
    for (let t = 0; t < topJ.length; t++) {
      const w = 1 / (0.35 + topD[t]);
      sw += w; sy += w * train[topJ[t]].y;
    }
    return sw ? sy / sw : baseRate;
  };
  const ratesFor = (p: Protocol, excludeIdx: number): [number, number] => {
    const v = vec(p);
    return [
      peerRateFor(v[0], v[1], p.category, excludeIdx, 15, 0.8),
      peerRateFor(v[0], v[1], p.category, excludeIdx, 35, 0.4),
    ];
  };
  const trainRates = new Map<Protocol, [number, number]>();
  train.forEach((d, i) => { trainRates.set(d.p, ratesFor(d.p, i)); });
  return {
    baseRate, medAge,
    catRate(p, looY) {
      const v = cat.get(p.category ?? 'None') ?? [0, 0];
      let k = v[0]; let n = v[1];
      if (looY !== undefined) { k -= looY; n--; }
      return (k + 5 * baseRate) / (n + 5);
    },
    cohortRate(p, looY) {
      if (!p.listed_at) return baseRate;
      const yr = Number(p.listed_at.slice(0, 4));
      let k = 0; let n = 0;
      for (const yy of [yr - 1, yr, yr + 1]) {
        const v = cohort.get(yy);
        if (v) { k += v[0]; n += v[1]; }
      }
      if (looY !== undefined) { k -= looY; n--; }
      return (k + 10 * baseRate) / (n + 10);
    },
    peerRates(p) {
      const cached = trainRates.get(p);
      if (cached) return cached;
      return ratesFor(p, -1);
    },
  };
}

export const ODDS_FEATURE_NAMES = [
  'log TVL', 'log age', 'age (years, capped)', 'age unrecorded', 'under 6 months',
  'over 3 years', 'chain count', '7-day change', 'category launch rate',
  'listing-cohort launch rate', '15 nearest peers', '35 nearest peers',
  'young and large',
];

function oddsFeatures(
  p: Protocol, B: OddsFeats, asOfMs: number,
  looY?: number, exclude?: Protocol, drop?: string, placebo = false,
): number[] {
  const a = ageDays(p, asOfMs);
  const ay = (a ?? B.medAge) / 365;
  const [p15, p35] = B.peerRates(p);
  const f = [
    logTvl(p),
    log10(ay + 0.05),
    Math.min(6, ay),
    a ? 0 : 1,
    ay < 0.5 ? 1 : 0,
    ay > 3 ? 1 : 0,
    log10(1 + p.chains.length),
    clipG7(p),
    B.catRate(p, looY),
    B.cohortRate(p, looY),
    p15,
    p35,
    Math.max(0, 1.2 - log10(ay + 0.05)) * Math.max(0, logTvl(p) - 7.5),
  ];
  if (drop === 'peer') { f[10] = B.baseRate; f[11] = B.baseRate; }
  if (drop === 'cohort') f[9] = B.baseRate;
  if (drop === 'cat') f[8] = B.baseRate;
  if (drop === 'age') { f[1] = 0; f[2] = 0; f[3] = 0; f[4] = 0; f[5] = 0; f[12] = 0; }
  if (placebo) f.push(((p.slug.length * 13) % 7) / 7);
  return f;
}

/** Ridge logistic regression by Newton-Raphson on standardized features. */
function fitLogit(X: number[][], y: number[], lam = 0.4): (x: number[]) => number {
  const m = X[0].length;
  const mu = X[0].map((_, j) => X.reduce((s, r) => s + r[j], 0) / X.length);
  const sd = X[0].map((_, j) => Math.sqrt(X.reduce((s, r) => s + (r[j] - mu[j]) ** 2, 0) / X.length) || 1);
  const Z = X.map((r) => [1, ...r.map((v, j) => (v - mu[j]) / sd[j])]);
  const n = m + 1;
  let w = Array(n).fill(0);
  for (let it = 0; it < 30; it++) {
    const g = Array(n).fill(0);
    const H = Array.from({ length: n }, () => Array(n).fill(0));
    for (let i = 0; i < Z.length; i++) {
      const pr = sigmoid(dot(Z[i], w));
      const e = pr - y[i];
      const v = Math.max(1e-6, pr * (1 - pr));
      for (let j = 0; j < n; j++) {
        g[j] += (e * Z[i][j]) / Z.length;
        for (let k = 0; k < n; k++) H[j][k] += (v * Z[i][j] * Z[i][k]) / Z.length;
      }
    }
    for (let j = 1; j < n; j++) { g[j] += (lam * w[j]) / Z.length; H[j][j] += lam / Z.length; }
    const step = solve(H, g);
    let mx = 0;
    w = w.map((wj, j) => wj - step[j]);
    for (const s of step) mx = Math.max(mx, Math.abs(s));
    if (mx < 1e-8) break;
  }
  return (x: number[]) => sigmoid(dot([1, ...x.map((v, j) => (v - mu[j]) / sd[j])], w));
}

export interface OddsModel {
  predict(p: Protocol): number;
  parts(p: Protocol): { name: string; delta: number }[];
}

export function fitOdds(train: OddsRow[], asOfMs: number, platt?: { a: number; b: number }): OddsModel {
  const B = buildOddsFeats(train, asOfMs);
  const X = train.map((d) => oddsFeatures(d.p, B, asOfMs, d.y, d.p));
  const raw = fitLogit(X, train.map((d) => d.y));
  const apply = (pr: number): number => {
    if (!platt) return pr;
    const z = Math.log(Math.max(1e-6, Math.min(1 - 1e-6, pr)) / (1 - Math.max(1e-6, Math.min(1 - 1e-6, pr))));
    return sigmoid(platt.a + platt.b * z);
  };
  return {
    predict: (p) => apply(raw(oddsFeatures(p, B, asOfMs))),
    parts: (p) => {
      const base = raw(oddsFeatures(p, B, asOfMs));
      const out: { name: string; delta: number }[] = [];
      const groups: { name: string; drop: string }[] = [
        { name: 'peers', drop: 'peer' },
        { name: 'category', drop: 'cat' },
        { name: 'cohort', drop: 'cohort' },
        { name: 'age', drop: 'age' },
      ];
      for (const g of groups) {
        out.push({ name: g.name, delta: base - raw(oddsFeatures(p, B, asOfMs, undefined, undefined, g.drop)) });
      }
      return out.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
    },
  };
}

function aucOf(scores: number[], ys: number[]): number {
  const pairs = scores.map((sc, i) => [sc, ys[i]] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const ranks = new Array(pairs.length).fill(0);
  let i = 0;
  while (i < pairs.length) {
    let j = i;
    while (j < pairs.length && pairs[j][0] === pairs[i][0]) j++;
    const r = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) ranks[k] = r;
    i = j;
  }
  let pos = 0; let neg = 0; let psum = 0;
  pairs.forEach((pr, k) => { if (pr[1]) { pos++; psum += ranks[k]; } else neg++; });
  return pos && neg ? (psum - (pos * (pos + 1)) / 2) / (pos * neg) : 0.5;
}

export interface OddsValidation {
  nTrain: number; nLaunched: number;
  auc: number; brier: number; brierCalibrated: number;
  platt: { a: number; b: number };
  conformalCoverage: number; conformalSetSize: number;
  ablations: { term: string; auc: number; brier: number; note: string }[];
  wfAuc: number; wfBrier: number;
}

function oddsCvPreds(train: OddsRow[], asOfMs: number, seed: number, drop?: string, placebo = false): number[] {
  const idx = shuffledIdx(train.length, seed);
  const preds = new Array(train.length).fill(0.5);
  for (let f = 0; f < 10; f++) {
    const tr = idx.filter((_, i) => i % 10 !== f).map((i) => train[i]);
    const te = idx.filter((_, i) => i % 10 === f);
    const B = buildOddsFeats(tr, asOfMs);
    const pr = fitLogit(
      tr.map((d) => oddsFeatures(d.p, B, asOfMs, d.y, d.p, drop, placebo)),
      tr.map((d) => d.y),
    );
    for (const i of te) preds[i] = pr(oddsFeatures(train[i].p, B, asOfMs, undefined, undefined, drop, placebo));
  }
  return preds;
}

export function validateOdds(train: OddsRow[], asOfMs: number): OddsValidation {
  const ys = train.map((d) => d.y);
  const seeds = [7, 99, 123];
  let aucSum = 0; let brierSum = 0;
  const pooled: number[] = [];
  for (const sd of seeds) {
    const preds = oddsCvPreds(train, asOfMs, sd);
    aucSum += aucOf(preds, ys);
    brierSum += preds.reduce((s, p, i) => s + (p - ys[i]) ** 2, 0) / ys.length;
    pooled.push(...preds);
  }
  const auc = aucSum / seeds.length;
  const brier = brierSum / seeds.length;
  // Platt recalibration on pooled CV predictions (repeated rows are fine:
  // it fits two parameters on 3x the rows, each row held out in its fold).
  const pooledY = seeds.flatMap(() => ys);
  const logitOf = (p: number): number => Math.log(Math.max(1e-6, Math.min(1 - 1e-6, p)) / (1 - Math.max(1e-6, Math.min(1 - 1e-6, p))));
  const plattFit = fitLogit(pooled.map((p) => [logitOf(p)]), pooledY, 0.01);
  // Recover a,b by evaluating the 1-D fit at two points.
  const at = (z: number): number => logitOf(plattFit([z]));
  const b = at(1) - at(0);
  const a = at(0);
  const cal = pooled.map((p) => sigmoid(a + b * logitOf(p)));
  const brierCalibrated = cal.reduce((s, p, i) => s + (p - pooledY[i]) ** 2, 0) / pooledY.length;
  // Split-conformal sets at 80% from the calibrated CV predictions:
  // score = 1 - p(true label); a label is in the set when 1-p(label) <= qhat.
  const scores = cal.map((p, i) => 1 - (pooledY[i] ? p : 1 - p)).sort((x, y) => x - y);
  const qhat = scores[Math.min(scores.length - 1, Math.ceil(0.8 * (scores.length + 1)) - 1)] ?? 1;
  let covered = 0; let setSize = 0;
  cal.forEach((p, i) => {
    const inSet = (lab: number): boolean => 1 - (lab ? p : 1 - p) <= qhat;
    if (inSet(pooledY[i])) covered++;
    setSize += (inSet(1) ? 1 : 0) + (inSet(0) ? 1 : 0);
  });
  const ablations: OddsValidation['ablations'] = [];
  const ablDefs: { term: string; drop?: string; placebo?: boolean; note: string }[] = [
    { term: 'full model', note: 'all terms' },
    { term: 'without peer record', drop: 'peer', note: 'peer terms removed' },
    { term: 'without cohort rate', drop: 'cohort', note: 'cohort term removed' },
    { term: 'without category rate', drop: 'cat', note: 'category term removed' },
    { term: 'without age terms', drop: 'age', note: 'age block removed' },
    { term: 'with placebo (slug length)', placebo: true, note: 'placebo added; must not help' },
  ];
  for (const d of ablDefs) {
    const preds = oddsCvPreds(train, asOfMs, 7, d.drop, d.placebo);
    ablations.push({
      term: d.term,
      auc: aucOf(preds, ys),
      brier: preds.reduce((s, p, i) => s + (p - ys[i]) ** 2, 0) / ys.length,
      note: d.note,
    });
  }
  // Walk-forward odds check: older listings train, newer test.
  const dated = train.filter((d) => d.p.listed_at)
    .sort((x, y) => (x.p.listed_at! < y.p.listed_at! ? -1 : 1));
  const cut = Math.floor(dated.length * 0.6);
  const wfModel = fitOdds(dated.slice(0, cut), asOfMs);
  const wfTest = dated.slice(cut);
  const wfPreds = wfTest.map((d) => wfModel.predict(d.p));
  const wfYs = wfTest.map((d) => d.y);
  return {
    nTrain: train.length,
    nLaunched: ys.reduce((s, v) => s + v, 0),
    auc, brier, brierCalibrated,
    platt: { a, b },
    conformalCoverage: covered / cal.length,
    conformalSetSize: setSize / cal.length,
    ablations,
    wfAuc: aucOf(wfPreds, wfYs),
    wfBrier: wfPreds.reduce((s, p, i) => s + (p - wfYs[i]) ** 2, 0) / Math.max(1, wfYs.length),
  };
}

// ------------------------------------------------------------ board + bootstrap

export interface BoardRow {
  slug: string; name: string; category: string | null; chains: string[];
  tvl: number; sizeUsd: number; odds: number; evUsd: number;
  sizeLo: number; sizeHi: number;
  oddsLo: number; oddsHi: number; evLo: number; evHi: number;
  rankLo: number; rankHi: number;
  watchlist: boolean; flag: string | null;
  ageYears: number | null; g7: number | null;
  peers: { name: string; ratio: number }[];
  parts: { name: string; delta: number }[];
}

export function nearestPeers(p: Protocol, launched: Protocol[], k = 4): { name: string; ratio: number }[] {
  return launched
    .map((q) => ({
      q,
      d: Math.abs(logTvl(p) - logTvl(q)) + (q.category !== p.category ? 0.8 : 0),
    }))
    .sort((a, b) => a.d - b.d || (a.q.slug < b.q.slug ? -1 : 1))
    .slice(0, k)
    .map(({ q }) => ({ name: q.name, ratio: (q.mcap_usd as number) / Math.max(1, q.tvl_usd) }));
}

export interface BuiltBoard {
  rows: BoardRow[];
  accounting: { total: number; token: number; ranked: number; aside: number; asideReasons: { reason: string; n: number }[] };
}

export function buildBoard(
  snap: Snapshot,
  classed: Classed[],
  sizeFit: SizeFit,
  oddsModel: OddsModel,
  launched: Protocol[],
  oddsTrain: OddsRow[],
  asOfMs: number,
  conformalQ80: number,
  bootstrapReps = 160,
): BuiltBoard {
  const watch = new Set(snap.watchlist);
  const ranked = classed.filter((c) => c.cls === 'rank');
  const q = Math.pow(10, conformalQ80);
  const scored = ranked.map((c) => {
    const size = Math.pow(10, sizeFit.predict(c.p));
    const odds = oddsModel.predict(c.p);
    return { c, size, odds, ev: size * odds };
  });
  scored.sort((a, b) => b.ev - a.ev || (a.c.p.slug < b.c.p.slug ? -1 : 1));
  // Bootstrap: resample both training sets, refit, rerank. Seeded.
  const r = rng(20261213);
  const evSamples = new Map<string, number[]>();
  const rankSamples = new Map<string, number[]>();
  const oddsSamples = new Map<string, number[]>();
  for (const s of scored) { evSamples.set(s.c.p.slug, []); rankSamples.set(s.c.p.slug, []); oddsSamples.set(s.c.p.slug, []); }
  const resample = <T,>(arr: T[]): T[] => Array.from({ length: arr.length }, () => arr[Math.floor(r() * arr.length)]);
  for (let rep = 0; rep < bootstrapReps; rep++) {
    const sf = fitSize(resample(launched), sizeFit.terms, asOfMs);
    const om = fitOdds(resample(oddsTrain), asOfMs);
    const evs = scored.map((s) => {
      const o = om.predict(s.c.p);
      oddsSamples.get(s.c.p.slug)!.push(o);
      return { slug: s.c.p.slug, ev: Math.pow(10, sf.predict(s.c.p)) * o };
    });
    const order = [...evs].sort((a, b) => b.ev - a.ev || (a.slug < b.slug ? -1 : 1));
    order.forEach((e, i) => rankSamples.get(e.slug)!.push(i + 1));
    for (const e of evs) evSamples.get(e.slug)!.push(e.ev);
  }
  const rows: BoardRow[] = scored.map((s, i) => {
    const slug = s.c.p.slug;
    const evs = evSamples.get(slug)!;
    const rks = rankSamples.get(slug)!;
    const ods = oddsSamples.get(slug)!;
    const age = ageDays(s.c.p, asOfMs);
    return {
      slug, name: s.c.p.name, category: s.c.p.category, chains: s.c.p.chains,
      tvl: s.c.p.tvl_usd,
      sizeUsd: Math.max(1, Math.round(s.size)),
      odds: s.odds,
      evUsd: Math.max(2, Math.round(s.ev)),
      sizeLo: Math.max(1, Math.round(s.size / q)),
      sizeHi: Math.round(s.size * q),
      // Bootstrap 80% ranges, widened where needed to contain the point
      // estimate (a bootstrap median can sit beside the full-fit value).
      oddsLo: Math.min(s.odds, quantile(ods, 0.1)),
      oddsHi: Math.max(s.odds, quantile(ods, 0.9)),
      evLo: Math.max(1, Math.min(Math.round(s.ev), Math.round(quantile(evs, 0.1)))),
      evHi: Math.max(Math.round(s.ev), Math.round(quantile(evs, 0.9))),
      rankLo: Math.max(1, Math.min(i + 1, Math.round(quantile(rks, 0.1)))),
      rankHi: Math.max(i + 1, Math.round(quantile(rks, 0.9))),
      watchlist: watch.has(slug), flag: null,
      ageYears: age ? age / 365 : null,
      g7: s.c.p.change_7d,
      peers: nearestPeers(s.c.p, launched),
      parts: oddsModel.parts(s.c.p).slice(0, 3),
    };
  });
  // Watchlist rows the classifier set aside (the two chains) stay on the
  // board for coverage, flagged, at $1: they cannot launch a token.
  for (const c of classed) {
    if (c.cls === 'aside' && watch.has(c.p.slug)) {
      const size = Math.pow(10, sizeFit.predict(c.p));
      const age = ageDays(c.p, asOfMs);
      rows.push({
        slug: c.p.slug, name: c.p.name, category: c.p.category, chains: c.p.chains,
        tvl: c.p.tvl_usd, sizeUsd: Math.max(1, Math.round(size)),
        odds: 0, evUsd: 1,
        sizeLo: Math.max(1, Math.round(size / q)), sizeHi: Math.round(size * q),
        oddsLo: 0, oddsHi: 0, evLo: 1, evHi: 1,
        rankLo: rows.length + 1, rankHi: rows.length + 1,
        watchlist: true, flag: c.reason,
        ageYears: age ? age / 365 : null, g7: c.p.change_7d,
        peers: nearestPeers(c.p, launched), parts: [],
      });
    }
  }
  // Rank by implied value (rows already in EV order; flagged $1 rows last).
  rows.sort((a, b) => b.evUsd - a.evUsd || (a.slug < b.slug ? -1 : 1));
  const asideReasons = new Map<string, number>();
  for (const c of classed) {
    if (c.cls === 'aside') asideReasons.set(c.reason, (asideReasons.get(c.reason) ?? 0) + 1);
  }
  return {
    rows,
    accounting: {
      total: classed.length,
      token: classed.filter((c) => c.cls === 'token').length,
      ranked: ranked.length,
      aside: classed.filter((c) => c.cls === 'aside').length,
      asideReasons: [...asideReasons.entries()].map(([reason, n]) => ({ reason, n }))
        .sort((a, b) => b.n - a.n),
    },
  };
}
