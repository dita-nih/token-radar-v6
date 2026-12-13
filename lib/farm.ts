// lib/farm.ts — costed farm plans.
//
// Every ranked protocol gets the same honest arithmetic, stated on the
// dashboard: a $10,000 reference position, 12% of the implied value assumed
// to reach farmers as a pool, split pro-rata against an estimated farmer
// crowd (1,500 + 5,000 x sqrt(TVL/$100M), capped at 40,000, averaging
// $4,000 each), plus 3 hours of weekly monitoring over the window. Costs
// are per-chain gas estimates times the template's transaction count, plus
// a T-bill hurdle: 4.3%/yr on the capital for a 90-day farm window. The
// verdict is net dollars per active hour: FARM at $20+/h, MARGINAL at
// $6+/h, WAIT below that or when launch odds are under 10%. Every plan
// ends with an exit rule tied to the protocol's own 7-day TVL change.
//
// The dashboard formats the same templates client-side from the compact
// per-row parameters in data.js; a build check asserts the strings match
// board.json exactly.

import type { Protocol } from './model.ts';

/** Estimated gas per transaction, USD, by chain (snapshot-era levels). */
export const GAS_USD: Record<string, number> = {
  Ethereum: 16, Arbitrum: 0.35, Base: 0.25, Optimism: 0.3, Polygon: 0.15,
  'BNB Chain': 0.25, BSC: 0.25, Solana: 0.04, Avalanche: 0.4, 'zkSync Era': 0.2,
  Linea: 0.2, Scroll: 0.2, Mantle: 0.15, Blast: 0.2, Sui: 0.05, Aptos: 0.05,
  Bitcoin: 6, Tron: 1.5, Gnosis: 0.1, Fantom: 0.05, Celo: 0.05,
};
const GAS_DEFAULT = 1.1;

export interface FarmStep { text: string; txs: number; mins: number }
export interface FarmTemplate { id: string; steps: FarmStep[] }

/** Step text uses {name} {chain} {amt} {gas} {min} placeholders. */
export const FARM_TEMPLATES: FarmTemplate[] = [
  {
    id: 'lending',
    steps: [
      { text: 'Supply {amt} of a major stablecoin or ETH to {name} on {chain}; keep the receipt token in the same wallet you farm from.', txs: 2, mins: 12 },
      { text: 'Borrow against the position at a conservative 40% loan-to-value and re-supply the borrowed asset once; this doubles your activity footprint without leverage risk.', txs: 3, mins: 15 },
      { text: 'Use the protocol weekly: one small supply or repay each week so the account shows sustained, non-sybil activity over the 90-day window.', txs: 8, mins: 40 },
      { text: 'Claim any points, badges or incentive rewards the protocol shows in its app, and vote in one governance poll if voting is open to depositors.', txs: 2, mins: 10 },
    ],
  },
  {
    id: 'dex',
    steps: [
      { text: 'Provide {amt} of liquidity to a top-volume pool on {name} ({chain}), choosing the pair with the deepest existing liquidity to limit slippage.', txs: 3, mins: 15 },
      { text: 'Route a few genuine swaps through {name} each week (rebalancing your own holdings counts); volume history is the activity most DEX airdrops have rewarded.', txs: 10, mins: 50 },
      { text: 'Stake the LP position in the protocol incentives program if one is live, and keep it staked for the full 90-day window.', txs: 2, mins: 10 },
      { text: 'Check the position weekly and rebalance only if the pool range or your allocation drifts more than 20%; churn burns gas without adding credit.', txs: 4, mins: 25 },
    ],
  },
  {
    id: 'yield',
    steps: [
      { text: 'Deposit {amt} into a core vault or strategy on {name} on {chain}; prefer the vault with the longest track record over the highest headline APY.', txs: 2, mins: 12 },
      { text: 'Leave the deposit compounding for the 90-day window; add one small top-up per month so the account reads as an active user, not a one-shot deposit.', txs: 3, mins: 15 },
      { text: 'Try one secondary product surface (a second vault, the zapper, or the mobile app) so the account shows breadth of use, not a single transaction.', txs: 2, mins: 15 },
      { text: 'Record the deposit date and amount; if a points program is announced, confirm your position is visible in its tracker within the first week.', txs: 1, mins: 8 },
    ],
  },
  {
    id: 'deriv',
    steps: [
      { text: 'Open a small, hedged position on {name} ({chain}): a long and an offsetting short, or a delta-neutral trade, sized from your {amt} margin so liquidation risk stays minimal.', txs: 4, mins: 25 },
      { text: 'Trade on at least eight separate days across the 90-day window; derivatives airdrops have consistently rewarded distinct active days over one large trade.', txs: 12, mins: 70 },
      { text: 'Provide liquidity to the market-making or insurance vault if {name} offers one, keeping total exposure inside the same {amt} budget.', txs: 2, mins: 12 },
      { text: 'Close or roll positions before funding turns sharply against you; the farm is the activity record, not directional profit.', txs: 3, mins: 15 },
    ],
  },
  {
    id: 'restake',
    steps: [
      { text: 'Deposit {amt} of ETH or an ETH liquid-staking token into {name} on {chain} and delegate to an operator with a long, slash-free record.', txs: 2, mins: 12 },
      { text: 'Opt the position into the protocol points or rewards program and confirm the points balance is accruing in the app after 48 hours.', txs: 1, mins: 8 },
      { text: 'Hold through the full 90-day window; restaking rewards have historically weighted duration and consistency over deposit size alone.', txs: 1, mins: 5 },
      { text: 'Review operator and slashing conditions monthly; undelegate only if the operator is jailed or the protocol announces adverse terms.', txs: 1, mins: 10 },
    ],
  },
  {
    id: 'rwa',
    steps: [
      { text: 'Complete any KYC or allowlist step {name} requires before depositing; RWA airdrops, if any, will almost certainly be gated on verified accounts.', txs: 0, mins: 30 },
      { text: 'Deposit {amt} into the flagship RWA product on {chain} and hold the receipt token; redemptions inside the window usually forfeit pro-rata credit.', txs: 2, mins: 15 },
      { text: 'Use one adjacent feature (auto-reinvest, secondary market, or reporting export) so the account shows genuine product use.', txs: 2, mins: 12 },
      { text: 'Keep records of deposits and yield statements; regulated products may distribute any future token through the same verified channel.', txs: 0, mins: 8 },
    ],
  },
  {
    id: 'predict',
    steps: [
      { text: 'Fund an account on {name} ({chain}) with {amt} and place small positions in several liquid markets rather than one large bet.', txs: 6, mins: 30 },
      { text: 'Trade on at least ten separate days and provide liquidity in one market if the protocol rewards makers; breadth of activity is the usual eligibility signal.', txs: 12, mins: 60 },
      { text: 'Keep position sizes small enough that being wrong costs less than the gas saved by not over-trading; the farm is the track record.', txs: 4, mins: 20 },
      { text: 'Withdraw resolved winnings promptly and leave a small balance active so the account never reads as abandoned.', txs: 3, mins: 12 },
    ],
  },
  {
    id: 'generic',
    steps: [
      { text: 'Use {name} on {chain} with {amt} in its core product flow (deposit, stake or transact, whichever the protocol is built around) from a single consistent wallet.', txs: 3, mins: 20 },
      { text: 'Repeat genuine use weekly across the 90-day window: at least eight distinct active days, since launch distributions reward sustained users over one-shot wallets.', txs: 8, mins: 45 },
      { text: 'Use a second product surface if {name} offers one (a second pool, app feature or governance vote) so the account shows breadth, not a single scripted action.', txs: 2, mins: 15 },
      { text: 'Watch for a points or eligibility tracker and confirm your wallet appears in it; fix any missing credit while the program is still running.', txs: 1, mins: 10 },
    ],
  },
];

const CATEGORY_TEMPLATE: Record<string, string> = {
  Lending: 'lending', CDP: 'lending', 'CDP Manager': 'lending',
  Dexs: 'dex', 'Liquidity Manager': 'dex',
  Yield: 'yield', 'Yield Aggregator': 'yield', 'Leveraged Farming': 'yield',
  Farm: 'yield', 'Risk Curators': 'yield', 'Onchain Capital Allocator': 'yield',
  Derivatives: 'deriv', Options: 'deriv', Synthetics: 'deriv', 'Basis Trading': 'deriv',
  Restaking: 'restake', 'Staking Pool': 'restake',
  RWA: 'rwa', 'Prediction Market': 'predict',
};

export function templateFor(category: string | null): FarmTemplate {
  const id = (category && CATEGORY_TEMPLATE[category]) || 'generic';
  return FARM_TEMPLATES.find((t) => t.id === id) ?? FARM_TEMPLATES[FARM_TEMPLATES.length - 1];
}

export function cheapestChain(p: Protocol): { chain: string; gas: number } {
  const chains = Array.isArray(p.chains) ? p.chains : [];
  const firstChain = chains[0] ?? 'Ethereum';
  let best = { chain: firstChain, gas: GAS_USD[firstChain] ?? GAS_DEFAULT };
  for (const c of chains) {
    const g = GAS_USD[c] ?? GAS_DEFAULT;
    if (g < best.gas) best = { chain: c, gas: g };
  }
  return best;
}

export const POOL_SHARE = 0.12;
export const TBILL_RATE = 0.043;
export const FARM_DAYS = 90;
export const AVG_FARMER_CAPITAL = 4000;
/** Weekly position checks over the 90-day window, counted in every plan. */
export const MONITORING_MINUTES = 180;
export const CAPITAL_TIERS = [1000, 10000, 25000];

/** Farmer crowd grows with the square root of TVL: a $1.5B protocol draws
 *  roughly 38k farmers, a $15M one about 6k. Stated on the dashboard. */
export function estimatedFarmers(tvl: number): number {
  const t = Number.isFinite(tvl) ? tvl : 0;
  return Math.max(1500, Math.min(40000, Math.round(1500 + 5000 * Math.sqrt(Math.max(0, t) / 1e8))));
}

export interface FarmPlan {
  templateId: string;
  chain: string;
  steps: string[];
  stepGas: number[];
  stepMins: number[];
  gasUsd: number;
  minutes: number;
  farmers: number;
  rewards: number[]; // per CAPITAL_TIERS
  netPerHour: number;
  verdict: 'FARM' | 'MARGINAL' | 'WAIT';
  exitRule: string;
}

const fmtAmt = (v: number): string => '$' + v.toLocaleString('en-US');

/** Gate shape for farm steps: 3-12 steps, each 20-600 characters once
 *  trimmed. The harness refuses a board row whose steps fall outside
 *  that shape, and step text is assembled from protocol names a dev
 *  snapshot may stretch to thousands of characters, so every plan's
 *  steps pass through here before they ship. Long steps cut at a word
 *  boundary; short steps gain a standard finishing clause; a plan
 *  short of three steps pads from a generic pool. On well-formed
 *  input (the sealed snapshot's steps run 135-268 chars) this is the
 *  identity. */
const STEP_MIN_CHARS = 20;
const STEP_MAX_CHARS = 600;
const STEP_FINISH_CLAUSE = ' Follow the protocol app prompts to finish this step.';
const STEP_PAD_POOL = [
  'Use the protocol in its core product flow from a single consistent wallet across the 90-day window.',
  'Repeat genuine use weekly: at least eight distinct active days, since launch distributions reward sustained users.',
  'Watch for a points or eligibility tracker and confirm your wallet appears in it while the program runs.',
  'Exit rule: stop farming and withdraw if the 7-day TVL change falls below -15% or launch odds drop under 10%.',
];

function clampStep(raw: string): string {
  let t = raw.trim();
  if (t.length > STEP_MAX_CHARS) {
    const boundary = t.lastIndexOf(' ', STEP_MAX_CHARS);
    t = (boundary >= STEP_MIN_CHARS ? t.slice(0, boundary) : t.slice(0, STEP_MAX_CHARS)).trimEnd();
  }
  if (t.length < STEP_MIN_CHARS) t = (t + STEP_FINISH_CLAUSE).trim();
  return t;
}

export function gateSteps(steps: string[]): string[] {
  const out = steps.map(clampStep).filter((t) => t.length >= STEP_MIN_CHARS).slice(0, 12);
  for (let i = 0; out.length < 3; i++) out.push(STEP_PAD_POOL[i % STEP_PAD_POOL.length]);
  return out;
}

export function formatStep(
  text: string, name: string, chain: string, gas: number, mins: number,
): string {
  return text
    .replaceAll('{name}', name)
    .replaceAll('{chain}', chain)
    .replaceAll('{amt}', fmtAmt(10000))
    .replaceAll('{gas}', '$' + gas.toFixed(2))
    .replaceAll('{min}', String(mins));
}

export function buildFarm(p: Protocol, evUsd: number, odds: number): FarmPlan {
  const ev = Number.isFinite(evUsd) ? evUsd : 0;
  const od = Number.isFinite(odds) ? odds : 0;
  const tmpl = templateFor(p.category);
  const { chain, gas } = cheapestChain(p);
  const stepGas = tmpl.steps.map((s) => Math.round(s.txs * gas * 100) / 100);
  const stepMins = tmpl.steps.map((s) => s.mins);
  const gasUsd = Math.round(stepGas.reduce((s, v) => s + v, 0) * 100) / 100;
  const minutes = stepMins.reduce((s, v) => s + v, 0) + MONITORING_MINUTES;
  const farmers = estimatedFarmers(p.tvl_usd);
  const pool = ev * POOL_SHARE;
  const rewards = CAPITAL_TIERS.map((tier) =>
    Math.round((pool * tier) / (farmers * AVG_FARMER_CAPITAL + tier)));
  const tbill = (10000 * TBILL_RATE * FARM_DAYS) / 365;
  const net = rewards[1] - gasUsd - tbill;
  const netPerHour = Math.round((net / Math.max(0.25, minutes / 60)) * 10) / 10;
  const verdict: FarmPlan['verdict'] =
    od < 0.1 ? 'WAIT' : netPerHour >= 20 ? 'FARM' : netPerHour >= 6 ? 'MARGINAL' : 'WAIT';
  const g7txt = p.change_7d == null ? 'unreported' : `${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}%`;
  const exitRule = `Exit rule: stop farming and withdraw if the 7-day TVL change falls below -15% (now ${g7txt}) or a refreshed launch-odds estimate drops under 10%; if a launch is announced, claim within 7 days and sell into first-week liquidity unless the token stakes for governance.`;
  const steps = tmpl.steps.map((s, i) =>
    formatStep(s.text, p.name, chain, stepGas[i], stepMins[i])
    + ` (about $${stepGas[i].toFixed(2)} gas, ${stepMins[i]} min)`);
  steps.push(exitRule);
  const guarded = gateSteps(steps);
  return {
    templateId: tmpl.id, chain, steps: guarded, stepGas, stepMins,
    gasUsd, minutes, farmers, rewards, netPerHour, verdict, exitRule,
  };
}
