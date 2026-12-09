// Aetheris Markets FX Options: client-side pricer and the options-service wire shapes.
//
// A TypeScript port of crates/optmath (generalized Black-Scholes-Merton with cost of carry, Haug ch. 1) and of
// the chain conventions of services/options/src/pricing.rs (smile from ATM + 25-delta RR/BF, vol spread, minimum
// USD spread, Greeks units). Used by:
//   * demo builds (NEXT_PUBLIC_AETHERIS_MODE=demo): a complete mock chain, so the options workspace works without
//     the options service or the trading engine;
//   * every build: the strategy builder's "today" payoff curve and the payoff maths;
//   * demo builds only: `BookSim`, a small in-browser price-time matching simulator so the order-book screens of the
//     showcase work offline (live builds trade on the engine's book, services/trading/src/book; no test uses it).
// Pure: no React, no browser APIs. Numbers are close to the service's, not identical (the service blends realized
// vol, uses holiday calendars and a business-time vol clock with holiday weights).

export type OptionRight = "call" | "put";
export type OptionModel = "gk" | "bs" | "black76";
export type ExpiryKind = "daily" | "weekly" | "monthly";
/** Dealing state of a series: `close_only` in the last minutes before the cut, `closed` after it. */
export type OptionTradeState = "open" | "close_only" | "halted" | "closed";

/* ------------------------------------------------------------------ */
/* Wire shapes (services/options/README.md, "Client (BFFs)")          */
/* ------------------------------------------------------------------ */

export interface OptionUnderlying {
  symbol: string;
  name: string;
  assetClass: "forex" | "metals" | "energies" | string;
  model: OptionModel | string;
  baseCcy: string;
  quoteCcy: string;
  contractSize: number;
  contractUnit: string;
  digits: number;
  pipSize: number;
  strikeStep: number;
  cut: { time: string; zone: string };
  twapMinutes: number;
  noOpenMinutes: number;
  closeOnlyMinutes: number;
  minContracts: number;
  maxContracts: number;
  contractStep: number;
  barriers: boolean;
  expiryKinds: ExpiryKind[];
  nextExpiry: { date: string; cutAt: string } | null;
  atmVol: number | null;
  realizedVol: number | null;
  /** order book (docs/OPTIONS-EXCHANGE.md §2): price tick in the quote currency per unit, bands in percent of the
   *  mark, the minimum band in ticks, the RFQ quote lifetime; absent before the book ships */
  premiumTick?: number;
  marketBandPct?: number;
  limitBandPct?: number;
  bandMinTicks?: number;
  rfqQuoteTtlSecs?: number;
}

export interface OptionExpiry {
  id: number;
  date: string;
  kinds: ExpiryKind[];
  cutAt: string;
  twapStart: string;
  status: string;
  state: OptionTradeState;
  series: number;
  secondsToCut: number;
}

export interface OptionQuote {
  code: string;
  /** premium per unit of the underlying, in the quote currency */
  bid: number;
  ask: number;
  mark: number;
  /** premium per contract, USD */
  bidUsd: number;
  askUsd: number;
  markUsd: number;
  /** mark in pips / points */
  markPips: number;
  iv: number;
  ivBid: number;
  ivAsk: number;
  delta: number;
  /** delta change per 1 % spot move */
  gamma: number;
  /** USD per contract per vol point */
  vega: number;
  /** USD per contract over the next calendar day */
  theta: number;
  probItm: number;
  breakeven: number;
  state: OptionTradeState;
  /** our own book (later milestones): open interest and today's volume in contracts, last traded premium */
  oi?: number | null;
  volume?: number | null;
  ltp?: number | null;
  change?: number | null;
  /**
   * Order book fields (§10: the options service merges the engine's top of book into the chain row). `bid` / `ask`
   * are then the book's best bid / offer; the service sends null for an empty side, which the terminal stores as 0
   * with `bidQty` / `askQty` null. Absent while the broker's book isn't live (house prices).
   */
  book?: boolean;
  bidQty?: number | null;
  askQty?: number | null;
  /** last trade per unit / USD per contract, its size in contracts */
  last?: number | null;
  lastUsd?: number | null;
  lastQty?: number | null;
  /** model value (theoretical) and its vol; `mark` is the model mid clamped inside the best bid / ask (§6) */
  theo?: number | null;
  theoUsd?: number | null;
  theoIv?: number | null;
  markIv?: number | null;
  bidIv?: number | null;
  askIv?: number | null;
}

/** The book of a chain (header): live for this broker and account kind, its tick, bands and fees. */
export interface ChainBook {
  active: boolean;
  /** quote currency per unit */
  premiumTick?: number;
  marketBandPct?: number;
  limitBandPct?: number;
  bandMinTicks?: number;
  /** USD per contract; negative maker = rebate */
  makerFeePerContract?: number;
  takerFeePerContract?: number;
  feeCapPct?: number;
}

export interface OptionChainRow {
  strike: number;
  strikeLabel: string;
  call: OptionQuote | null;
  put: OptionQuote | null;
}

export interface OptionChain {
  underlying: string;
  name: string;
  model: string;
  expiry: string;
  kinds: ExpiryKind[];
  cutAt: string;
  cut: { time: string; zone: string };
  twapStart: string;
  status: string;
  state: OptionTradeState;
  contractSize: number;
  contractUnit: string;
  quoteCcy: string;
  digits: number;
  pipSize: number;
  group?: string;
  volSpread: number;
  minSpreadUsd: number;
  commission: { perContract: number; capPct: number };
  spot: { bid: number; ask: number; mid: number; t: number; ageMs: number } | null;
  fixing: { price: number; source: string | null; run: number } | null;
  version: number;
  atmStrike?: number;
  error?: { code: string; message?: string };
  /** public chain only: the open expiries of the underlying */
  expiries?: { date: string; kinds: ExpiryKind[]; cutAt: string }[];
  /** order book of this chain (null / absent = house prices) */
  book?: ChainBook | null;
  /** put / call ratio of the expiry (open interest), once the book reports it */
  pcr?: number | null;
  rows: OptionChainRow[];
}

/** One price level of a series' book: price per unit (quote currency), contracts, resting orders. */
export interface DepthLevel {
  price: number;
  qty: number;
  orders?: number;
}

/** Depth of one series (options-service WS `depth`, 10 levels each side; public `book/{series}`). */
export interface SeriesDepth {
  series: string;
  bids: DepthLevel[];
  asks: DepthLevel[];
  seq?: number;
  t?: number;
}

/** A print on the trade tape (options-service WS `tape`; public `trades/{series}`): per unit, contracts, the taker's
 *  side; `kind` combo = one print per RFQ strategy fill, liquidation = a stop-out close or the backstop. */
export interface TapeTrade {
  id: string;
  series: string;
  price: number;
  qty: number;
  side: "buy" | "sell";
  t: number;
  kind?: "book" | "combo" | "liquidation" | "rfq" | string;
}

/* ------------------------------------------------------------------ */
/* Reference data (services/options/src/seed.rs)                       */
/* ------------------------------------------------------------------ */

export interface OptionUnderlyingSpec {
  symbol: string;
  name: string;
  assetClass: "forex" | "metals" | "energies";
  model: OptionModel;
  baseCcy: string;
  quoteCcy: string;
  contractSize: number;
  contractUnit: string;
  digits: number;
  pipSize: number;
  strikeStep: number;
  /** price / vol scan of the scenario margin grid */
  priceScan: number;
  volScan: number;
  /** seeded disabled (no market-data feed yet) */
  enabled: boolean;
  /** ATM vols ON, 1W, 2W, 1M, 2M, 3M */
  atm: [number, number, number, number, number, number];
  /** RR25, BF25, RR10, BF10 */
  skew: [number, number, number, number];
}

const FX = "forex" as const;

export const OPTION_UNDERLYINGS: OptionUnderlyingSpec[] = [
  { symbol: "EURUSD", name: "Euro / US Dollar", assetClass: FX, model: "gk", baseCcy: "EUR", quoteCcy: "USD", contractSize: 10_000, contractUnit: "EUR", digits: 5, pipSize: 0.0001, strikeStep: 0.0025, priceScan: 0.03, volScan: 0.03, enabled: true, atm: [0.062, 0.066, 0.068, 0.07, 0.072, 0.073], skew: [0.002, 0.0015, 0.004, 0.005] },
  { symbol: "GBPUSD", name: "British Pound / US Dollar", assetClass: FX, model: "gk", baseCcy: "GBP", quoteCcy: "USD", contractSize: 10_000, contractUnit: "GBP", digits: 5, pipSize: 0.0001, strikeStep: 0.0025, priceScan: 0.03, volScan: 0.03, enabled: true, atm: [0.068, 0.072, 0.074, 0.076, 0.078, 0.079], skew: [-0.003, 0.0018, -0.006, 0.006] },
  { symbol: "USDJPY", name: "US Dollar / Japanese Yen", assetClass: FX, model: "gk", baseCcy: "USD", quoteCcy: "JPY", contractSize: 10_000, contractUnit: "USD", digits: 3, pipSize: 0.01, strikeStep: 0.5, priceScan: 0.04, volScan: 0.035, enabled: true, atm: [0.095, 0.098, 0.1, 0.102, 0.104, 0.105], skew: [-0.01, 0.003, -0.02, 0.011] },
  { symbol: "AUDUSD", name: "Australian Dollar / US Dollar", assetClass: FX, model: "gk", baseCcy: "AUD", quoteCcy: "USD", contractSize: 10_000, contractUnit: "AUD", digits: 5, pipSize: 0.0001, strikeStep: 0.0025, priceScan: 0.035, volScan: 0.035, enabled: true, atm: [0.082, 0.086, 0.088, 0.09, 0.092, 0.093], skew: [-0.008, 0.0025, -0.015, 0.009] },
  { symbol: "USDCAD", name: "US Dollar / Canadian Dollar", assetClass: FX, model: "gk", baseCcy: "USD", quoteCcy: "CAD", contractSize: 10_000, contractUnit: "USD", digits: 5, pipSize: 0.0001, strikeStep: 0.0025, priceScan: 0.025, volScan: 0.03, enabled: true, atm: [0.05, 0.053, 0.055, 0.056, 0.058, 0.059], skew: [0.004, 0.0015, 0.008, 0.005] },
  { symbol: "USDCHF", name: "US Dollar / Swiss Franc", assetClass: FX, model: "gk", baseCcy: "USD", quoteCcy: "CHF", contractSize: 10_000, contractUnit: "USD", digits: 5, pipSize: 0.0001, strikeStep: 0.0025, priceScan: 0.035, volScan: 0.035, enabled: true, atm: [0.068, 0.071, 0.073, 0.075, 0.077, 0.078], skew: [-0.004, 0.002, -0.008, 0.007] },
  { symbol: "NZDUSD", name: "New Zealand Dollar / US Dollar", assetClass: FX, model: "gk", baseCcy: "NZD", quoteCcy: "USD", contractSize: 10_000, contractUnit: "NZD", digits: 5, pipSize: 0.0001, strikeStep: 0.0025, priceScan: 0.035, volScan: 0.035, enabled: false, atm: [0.088, 0.091, 0.093, 0.095, 0.097, 0.098], skew: [-0.008, 0.0025, -0.015, 0.009] },
  { symbol: "EURJPY", name: "Euro / Japanese Yen", assetClass: FX, model: "gk", baseCcy: "EUR", quoteCcy: "JPY", contractSize: 10_000, contractUnit: "EUR", digits: 3, pipSize: 0.01, strikeStep: 0.5, priceScan: 0.04, volScan: 0.035, enabled: true, atm: [0.088, 0.092, 0.094, 0.096, 0.098, 0.099], skew: [-0.012, 0.003, -0.024, 0.012] },
  { symbol: "GBPJPY", name: "British Pound / Japanese Yen", assetClass: FX, model: "gk", baseCcy: "GBP", quoteCcy: "JPY", contractSize: 10_000, contractUnit: "GBP", digits: 3, pipSize: 0.01, strikeStep: 0.5, priceScan: 0.045, volScan: 0.04, enabled: true, atm: [0.098, 0.102, 0.104, 0.106, 0.108, 0.109], skew: [-0.014, 0.0035, -0.027, 0.013] },
  { symbol: "XAUUSD", name: "Gold / US Dollar", assetClass: "metals", model: "bs", baseCcy: "XAU", quoteCcy: "USD", contractSize: 1, contractUnit: "oz", digits: 2, pipSize: 0.01, strikeStep: 25, priceScan: 0.05, volScan: 0.05, enabled: true, atm: [0.17, 0.18, 0.185, 0.19, 0.195, 0.2], skew: [0.015, 0.004, 0.03, 0.015] },
  { symbol: "XAGUSD", name: "Silver / US Dollar", assetClass: "metals", model: "bs", baseCcy: "XAG", quoteCcy: "USD", contractSize: 50, contractUnit: "oz", digits: 3, pipSize: 0.001, strikeStep: 0.5, priceScan: 0.08, volScan: 0.06, enabled: true, atm: [0.28, 0.3, 0.31, 0.32, 0.325, 0.33], skew: [0.02, 0.008, 0.04, 0.025] },
  { symbol: "USOIL", name: "WTI Crude Oil", assetClass: "energies", model: "black76", baseCcy: "OIL", quoteCcy: "USD", contractSize: 10, contractUnit: "bbl", digits: 2, pipSize: 0.01, strikeStep: 0.5, priceScan: 0.1, volScan: 0.08, enabled: true, atm: [0.3, 0.32, 0.33, 0.34, 0.345, 0.35], skew: [-0.01, 0.008, -0.02, 0.025] },
  { symbol: "UKOIL", name: "Brent Crude Oil", assetClass: "energies", model: "black76", baseCcy: "OIL", quoteCcy: "USD", contractSize: 10, contractUnit: "bbl", digits: 2, pipSize: 0.01, strikeStep: 0.5, priceScan: 0.1, volScan: 0.08, enabled: true, atm: [0.28, 0.3, 0.31, 0.32, 0.325, 0.33], skew: [-0.01, 0.008, -0.02, 0.025] },
];

export const OPTION_SPEC: Record<string, OptionUnderlyingSpec> = Object.fromEntries(OPTION_UNDERLYINGS.map((u) => [u.symbol, u]));

/** Annual decimals per currency: policy rates, metal lease rates (seed values, approximate). */
export const OPTION_RATES: Record<string, number> = { USD: 0.03625, EUR: 0.02, GBP: 0.0375, JPY: 0.0075, CHF: 0, CAD: 0.0225, AUD: 0.036, NZD: 0.0225, XAU: 0.005, XAG: 0.01 };

/** Pillar tenors in days (ON, 1W, 2W, 1M, 2M, 3M); the skew is scaled down at the short end. */
const TENOR_DAYS = [1, 7, 14, 30, 61, 91];
const SKEW_SCALE = [0.8, 0.9, 0.95, 1, 1, 1];

/** Group defaults (`*` row of group_settings). */
export const OPTION_DEFAULTS = { volSpread: 0.004, minSpreadUsd: 0.5, commissionPerContract: 0.25, commissionCapPct: 10, minContracts: 1, maxContracts: 100, contractStep: 1, noOpenMinutes: 15, closeOnlyMinutes: 1, twapMinutes: 30 };

/* ------------------------------------------------------------------ */
/* Normal distribution (West 2005: double-precision Cody-like CDF)     */
/* ------------------------------------------------------------------ */

export function normPdf(x: number): number {
  return 0.3989422804014327 * Math.exp(-0.5 * x * x);
}

export function normCdf(x: number): number {
  const z = Math.abs(x);
  let c: number;
  if (z > 37) c = 0;
  else {
    const e = Math.exp(-0.5 * z * z);
    if (z < 7.07106781186547) {
      let n = 0.0352624965998911 * z + 0.700383064443688;
      n = n * z + 6.37396220353165;
      n = n * z + 33.912866078383;
      n = n * z + 112.079291497871;
      n = n * z + 221.213596169931;
      n = n * z + 220.206867912376;
      let d = 0.0883883476483184 * z + 1.75566716318264;
      d = d * z + 16.064177579207;
      d = d * z + 86.7807322029461;
      d = d * z + 296.564248779674;
      d = d * z + 637.333633378831;
      d = d * z + 793.826512519948;
      d = d * z + 440.413735824752;
      c = (e * n) / d;
    } else {
      let b = z + 0.65;
      b = z + 4 / b;
      b = z + 3 / b;
      b = z + 2 / b;
      b = z + 1 / b;
      c = e / b / 2.506628274631;
    }
  }
  return x > 0 ? 1 - c : c;
}

/* ------------------------------------------------------------------ */
/* Generalized BSM with cost of carry (crates/optmath/src/bsm.rs)      */
/* ------------------------------------------------------------------ */

export interface Greeks {
  price: number;
  delta: number;
  gamma: number;
  vega: number;
  /** -dV/dT per year */
  theta: number;
}

const sign = (k: OptionRight) => (k === "call" ? 1 : -1);

/** Price of a European option: `s` spot (forward for b = 0), `k` strike, `t` years, `r` rate, `b` carry, `sigma` vol. */
export function bsmPrice(kind: OptionRight, s: number, k: number, t: number, r: number, b: number, sigma: number): number {
  if (!(s > 0 && k > 0 && t >= 0 && sigma >= 0)) return NaN;
  const w = sign(kind);
  const carry = Math.exp((b - r) * t);
  const df = Math.exp(-r * t);
  if (t === 0 || sigma === 0) return Math.max(0, w * (s * carry - k * df));
  const v = sigma * Math.sqrt(t);
  const d1 = (Math.log(s / k) + (b + 0.5 * sigma * sigma) * t) / v;
  const d2 = d1 - v;
  return w * (s * carry * normCdf(w * d1) - k * df * normCdf(w * d2));
}

export function bsmGreeks(kind: OptionRight, s: number, k: number, t: number, r: number, b: number, sigma: number): Greeks {
  const w = sign(kind);
  const carry = Math.exp((b - r) * t);
  const df = Math.exp(-r * t);
  if (!(s > 0 && k > 0) || t <= 0 || sigma <= 0) {
    const intrinsic = w * (s * carry - k * df);
    return { price: Math.max(0, intrinsic), delta: intrinsic > 0 ? w * carry : 0, gamma: 0, vega: 0, theta: 0 };
  }
  const sq = Math.sqrt(t);
  const v = sigma * sq;
  const d1 = (Math.log(s / k) + (b + 0.5 * sigma * sigma) * t) / v;
  const d2 = d1 - v;
  const nd1 = normCdf(w * d1);
  const nd2 = normCdf(w * d2);
  const pdf1 = normPdf(d1);
  const fwdPv = s * carry;
  const strikePv = k * df;
  return {
    price: w * (fwdPv * nd1 - strikePv * nd2),
    delta: w * carry * nd1,
    gamma: (carry * pdf1) / (s * v),
    vega: fwdPv * pdf1 * sq,
    theta: (-fwdPv * pdf1 * sigma) / (2 * sq) - w * (b - r) * fwdPv * nd1 - w * r * strikePv * nd2,
  };
}

/** Carry of an underlying: GK `b = r_quote − r_base`, BS the same with the metal lease rate, Black-76 `b = 0`. */
export function carryOf(spec: Pick<OptionUnderlyingSpec, "model" | "baseCcy" | "quoteCcy">): { r: number; b: number } {
  const r = OPTION_RATES[spec.quoteCcy] ?? OPTION_RATES.USD!;
  if (spec.model === "black76") return { r, b: 0 };
  return { r, b: r - (OPTION_RATES[spec.baseCcy] ?? 0) };
}

/* ------------------------------------------------------------------ */
/* Smile + term structure                                              */
/* ------------------------------------------------------------------ */

export interface SmileQuotes {
  atm: number;
  rr25: number;
  bf25: number;
}

/** ATM / RR25 / BF25 at `days`: ATM interpolated in total variance, the skew linearly; flat beyond the pillars. */
export function quotesAt(spec: OptionUnderlyingSpec, days: number): SmileQuotes {
  const d = Math.max(days, 1 / 24);
  const pts = TENOR_DAYS.map((td, i) => ({ td, atm: spec.atm[i]!, rr: spec.skew[0] * SKEW_SCALE[i]!, bf: spec.skew[1] * SKEW_SCALE[i]! }));
  if (d <= pts[0]!.td) return { atm: pts[0]!.atm, rr25: pts[0]!.rr, bf25: pts[0]!.bf };
  const last = pts[pts.length - 1]!;
  if (d >= last.td) return { atm: last.atm, rr25: last.rr, bf25: last.bf };
  let i = 1;
  while (pts[i]!.td < d) i++;
  const a = pts[i - 1]!;
  const b = pts[i]!;
  const k = (d - a.td) / (b.td - a.td);
  const va = a.atm * a.atm * a.td;
  const vb = b.atm * b.atm * b.td;
  return { atm: Math.sqrt((va + (vb - va) * k) / d), rr25: a.rr + (b.rr - a.rr) * k, bf25: a.bf + (b.bf - a.bf) * k };
}

/** Vol at a call delta (Malz): σ(Δ) = ATM − 2·RR·(Δ − ½) + 16·BF·(Δ − ½)². */
export function smileAtDelta(q: SmileQuotes, callDelta: number): number {
  const x = Math.min(0.99, Math.max(0.01, callDelta)) - 0.5;
  return Math.max(0.01, q.atm - 2 * q.rr25 * x + 16 * q.bf25 * x * x);
}

/* ------------------------------------------------------------------ */
/* Pricing context                                                     */
/* ------------------------------------------------------------------ */

const YEAR_MS = 365 * 86_400_000;
const DAY_MS = 86_400_000;
const WEEKEND_WEIGHT = 0.15;
const AVG_WEIGHT = (5 + 2 * WEEKEND_WEIGHT) / 7;

/**
 * Business-time years to the cut: weekend hours (UTC Saturday and Sunday) count 15 %, normalised so a full week
 * equals a calendar week. Walks whole UTC days (a few hundred steps at most), so pricing a candle history is cheap.
 */
export function volYears(nowMs: number, cutMs: number): number {
  if (cutMs <= nowMs) return 0;
  let hours = 0;
  let t = nowMs;
  while (t < cutMs) {
    const end = Math.min(cutMs, (Math.floor(t / DAY_MS) + 1) * DAY_MS);
    const day = new Date(t).getUTCDay();
    hours += ((end - t) / 3_600_000) * (day === 0 || day === 6 ? WEEKEND_WEIGHT : 1);
    t = end;
  }
  return (hours / 24 / AVG_WEIGHT) / 365;
}

export interface PricingContext {
  spec: OptionUnderlyingSpec;
  spot: number;
  tCal: number;
  tVol: number;
  /** same clock, one calendar day later (theta) */
  tCal1d: number;
  tVol1d: number;
  r: number;
  b: number;
  quotes: SmileQuotes;
  usdPerQuote: number;
  /** usdPerQuote × contractSize: premium per unit → USD per contract */
  usdPerUnit: number;
}

export function pricingContext(spec: OptionUnderlyingSpec, spot: number, cutAtMs: number, nowMs: number, usdPerQuote: number): PricingContext {
  const { r, b } = carryOf(spec);
  const tCal = Math.max(0, (cutAtMs - nowMs) / YEAR_MS);
  const tVol = volYears(nowMs, cutAtMs);
  const later = nowMs + 86_400_000;
  return {
    spec,
    spot,
    tCal,
    tVol,
    tCal1d: Math.max(0, (cutAtMs - later) / YEAR_MS),
    tVol1d: volYears(later, cutAtMs),
    r,
    b,
    quotes: quotesAt(spec, (cutAtMs - nowMs) / 86_400_000),
    usdPerQuote,
    usdPerUnit: usdPerQuote * spec.contractSize,
  };
}

/** The effective vol on the calendar clock for a business-time vol. */
export const effectiveVol = (sigma: number, tVol: number, tCal: number) => (tCal <= 0 || tVol <= 0 ? 0 : sigma * Math.sqrt(tVol / tCal));

/** Smile vol at a strike: a fixed point on the call delta (three iterations are plenty). */
export function volAtStrike(ctx: PricingContext, k: number): number {
  let sigma = ctx.quotes.atm;
  if (ctx.tVol <= 0) return sigma;
  for (let i = 0; i < 3; i++) {
    const v = sigma * Math.sqrt(ctx.tVol);
    const d1 = (Math.log(ctx.spot / k) + (ctx.b + 0.5 * sigma * sigma) * ctx.tVol) / v;
    sigma = smileAtDelta(ctx.quotes, Math.exp((ctx.b - ctx.r) * ctx.tVol) * normCdf(d1));
  }
  return sigma;
}

/** ATM strike: the forward. */
export const forwardOf = (ctx: Pick<PricingContext, "spot" | "b" | "tCal">) => ctx.spot * Math.exp(ctx.b * ctx.tCal);

/** Model value per unit of a leg at spot `s`, `tCal` years before the cut, with vol `sigma` (business-time adjusted). */
export function legValue(kind: OptionRight, s: number, k: number, tCal: number, tVol: number, r: number, b: number, sigma: number): number {
  if (tCal <= 0 || tVol <= 0) return Math.max(0, sign(kind) * (s - k));
  return bsmPrice(kind, s, k, tCal, r, b, effectiveVol(sigma, tVol, tCal));
}

/* ------------------------------------------------------------------ */
/* Quotes and chains in the service's shape                            */
/* ------------------------------------------------------------------ */

const roundTo = (x: number, d: number) => {
  if (!Number.isFinite(x)) return 0;
  const p = 10 ** d;
  return Math.round(x * p) / p;
};
const sigRound = (x: number, digits: number) => {
  if (x === 0 || !Number.isFinite(x)) return 0;
  const mag = Math.floor(Math.log10(Math.abs(x)));
  return roundTo(x, Math.min(12, Math.max(0, digits - 1 - mag)));
};

export function quoteSeries(ctx: PricingContext, kind: OptionRight, k: number, code: string, state: OptionTradeState, group = { volSpread: OPTION_DEFAULTS.volSpread, minSpreadUsd: OPTION_DEFAULTS.minSpreadUsd }): OptionQuote {
  const { spec } = ctx;
  const sig = volAtStrike(ctx, k);
  const alive = ctx.tVol > 0 && ctx.tCal > 0;
  const intrinsic = Math.max(0, sign(kind) * (ctx.spot - k));
  const mark = alive ? bsmPrice(kind, ctx.spot, k, ctx.tCal, ctx.r, ctx.b, effectiveVol(sig, ctx.tVol, ctx.tCal)) : intrinsic;
  const usd = ctx.usdPerUnit;
  const minUnit = usd > 0 ? group.minSpreadUsd / usd : 0;
  let bid = mark;
  let ask = mark;
  let ivBid = sig;
  let ivAsk = sig;
  if (alive) {
    const kf = Math.sqrt(ctx.tVol / ctx.tCal);
    ivBid = Math.max(0.001, 0.25 * sig, sig - group.volSpread);
    ivAsk = sig + group.volSpread;
    bid = bsmPrice(kind, ctx.spot, k, ctx.tCal, ctx.r, ctx.b, ivBid * kf);
    ask = bsmPrice(kind, ctx.spot, k, ctx.tCal, ctx.r, ctx.b, ivAsk * kf);
    if (ask - bid < minUnit) {
      bid = mark - 0.5 * minUnit;
      ask = mark + 0.5 * minUnit;
    }
  }
  if (bid < 0) {
    bid = 0;
    ask = Math.max(ask, minUnit);
  }
  let delta: number;
  let gamma = 0;
  let vega = 0;
  let probItm: number;
  if (alive) {
    const kf = Math.sqrt(ctx.tVol / ctx.tCal);
    const se = sig * kf;
    const g = bsmGreeks(kind, ctx.spot, k, ctx.tCal, ctx.r, ctx.b, se);
    const d2 = (Math.log(ctx.spot / k) + (ctx.b - 0.5 * se * se) * ctx.tCal) / (se * Math.sqrt(ctx.tCal));
    delta = g.delta;
    gamma = g.gamma * ctx.spot * 0.01;
    vega = g.vega * kf * 0.01 * usd;
    probItm = normCdf(sign(kind) * d2);
  } else {
    delta = intrinsic > 0 ? sign(kind) : 0;
    probItm = intrinsic > 0 ? 1 : 0;
  }
  const tomorrow = legValue(kind, ctx.spot, k, ctx.tCal1d, ctx.tVol1d, ctx.r, ctx.b, sig);
  const pd = spec.digits + 2;
  return {
    code,
    bid: roundTo(bid, pd),
    ask: roundTo(ask, pd),
    mark: roundTo(mark, pd),
    bidUsd: roundTo(bid * usd, 2),
    askUsd: roundTo(ask * usd, 2),
    markUsd: roundTo(mark * usd, 2),
    markPips: roundTo(mark / spec.pipSize, 1),
    iv: roundTo(sig, 5),
    ivBid: roundTo(ivBid, 5),
    ivAsk: roundTo(ivAsk, 5),
    delta: roundTo(delta, 4),
    gamma: sigRound(gamma, 4),
    vega: roundTo(vega, 2),
    theta: roundTo((tomorrow - mark) * usd, 2),
    probItm: roundTo(probItm, 4),
    breakeven: roundTo(kind === "call" ? k + ask : k - ask, spec.digits),
    state,
  };
}

/* ------------------------------------------------------------------ */
/* Series codes, strikes, expiries                                     */
/* ------------------------------------------------------------------ */

/** Decimals of a strike step (0.0025 → 4, 0.5 → 1, 25 → 0). */
export function stepDecimals(step: number): number {
  for (let d = 0; d <= 8; d++) if (Math.abs(Math.round(step * 10 ** d) - step * 10 ** d) < 1e-9) return d;
  return 8;
}

export const strikeLabel = (strike: number, step: number) => strike.toFixed(stepDecimals(step));

/** `EURUSD-20261009-1.1650-C` */
export function seriesCode(symbol: string, date: string, strike: number, right: OptionRight, step: number): string {
  return `${symbol}-${date.replace(/-/g, "")}-${strikeLabel(strike, step)}-${right === "call" ? "C" : "P"}`;
}

/** `EURUSD-20261009-1.1650-C` → parts (null for anything else). */
export function parseSeriesCode(code: string): { underlying: string; date: string; strike: number; strikeLabel: string; right: OptionRight } | null {
  const m = /^([A-Z0-9]{3,12})-(\d{4})(\d{2})(\d{2})-([0-9]+(?:\.[0-9]+)?)-([CP])$/.exec(code);
  if (!m) return null;
  return { underlying: m[1]!, date: `${m[2]}-${m[3]}-${m[4]}`, strike: Number(m[5]), strikeLabel: m[5]!, right: m[6] === "C" ? "call" : "put" };
}

/** New York UTC offset in minutes at a UTC instant (US DST: 2nd Sunday of March 07:00 UTC → 1st Sunday of November 06:00 UTC). */
export function newYorkOffset(ms: number): number {
  const y = new Date(ms).getUTCFullYear();
  const nthSunday = (month: number, n: number) => {
    const d = new Date(Date.UTC(y, month, 1));
    const first = (7 - d.getUTCDay()) % 7;
    return Date.UTC(y, month, 1 + first + (n - 1) * 7);
  };
  const start = nthSunday(2, 2) + 7 * 3_600_000;
  const end = nthSunday(10, 1) + 6 * 3_600_000;
  return ms >= start && ms < end ? -240 : -300;
}

/** 10:00 New York on `date` (YYYY-MM-DD) as a UTC instant. */
export function cutInstant(date: string, hh = 10, mm = 0): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  return guess - newYorkOffset(guess + 5 * 3_600_000) * 60_000;
}

const iso = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const ymd = (ms: number) => {
  const d = new Date(ms);
  return iso(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

/** Open expiries (daily: next 5 business days, weekly: next 4 Fridays, monthly: next 3 last Fridays), soonest first. */
export function mockExpiries(symbol: string, nowMs: number): OptionExpiry[] {
  const out = new Map<string, Set<ExpiryKind>>();
  const add = (date: string, kind: ExpiryKind) => {
    if (cutInstant(date) <= nowMs) return false;
    (out.get(date) ?? out.set(date, new Set()).get(date)!).add(kind);
    return true;
  };
  const day0 = Date.UTC(new Date(nowMs).getUTCFullYear(), new Date(nowMs).getUTCMonth(), new Date(nowMs).getUTCDate());
  for (let i = 0, n = 0; n < 5 && i < 20; i++) {
    const t = day0 + i * 86_400_000;
    const wd = new Date(t).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    if (add(ymd(t), "daily")) n++;
  }
  for (let i = 0, n = 0; n < 4 && i < 60; i++) {
    const t = day0 + i * 86_400_000;
    if (new Date(t).getUTCDay() === 5 && add(ymd(t), "weekly")) n++;
  }
  const now = new Date(nowMs);
  for (let i = 0, n = 0; n < 3 && i < 6; i++) {
    const y = now.getUTCFullYear() + Math.floor((now.getUTCMonth() + i) / 12);
    const m = (now.getUTCMonth() + i) % 12;
    const last = new Date(Date.UTC(y, m + 1, 0));
    const back = (last.getUTCDay() - 5 + 7) % 7;
    if (add(iso(y, m, last.getUTCDate() - back), "monthly")) n++;
  }
  const order: ExpiryKind[] = ["daily", "weekly", "monthly"];
  return [...out.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, kinds], i) => {
      const cut = cutInstant(date);
      return {
        id: 1000 + hashSymbol(symbol) * 100 + i,
        date,
        kinds: order.filter((k) => kinds.has(k)),
        cutAt: new Date(cut).toISOString(),
        twapStart: new Date(cut - OPTION_DEFAULTS.twapMinutes * 60_000).toISOString(),
        status: "listed",
        state: tradeState(cut, nowMs),
        series: 0,
        secondsToCut: Math.round((cut - nowMs) / 1000),
      };
    });
}

function hashSymbol(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 97;
  return h;
}

export function tradeState(cutMs: number, nowMs: number): OptionTradeState {
  const left = cutMs - nowMs;
  if (left <= OPTION_DEFAULTS.closeOnlyMinutes * 60_000) return "closed";
  if (left <= OPTION_DEFAULTS.noOpenMinutes * 60_000) return "close_only";
  return "open";
}

/** Strike ladder around a centre: ATM ± max(10, ~2.5σ√t) steps, at most 40 per side. */
export function strikeLadder(spec: OptionUnderlyingSpec, centre: number, atmVol: number, years: number): number[] {
  const step = spec.strikeStep;
  const atm = Math.round(centre / step) * step;
  const n = Math.min(40, Math.max(10, Math.ceil((2.5 * atmVol * Math.sqrt(Math.max(years, 1 / 365)) * centre) / step)));
  const out: number[] = [];
  const d = stepDecimals(step);
  for (let i = -n; i <= n; i++) {
    const k = +(atm + i * step).toFixed(d);
    if (k > 0) out.push(k);
  }
  return out;
}

/** The demo listing keeps its strikes (like the service: strikes are never removed), centred where it first priced. */
const ladders = new Map<string, number[]>();

export interface MockChainInput {
  symbol: string;
  expiry: OptionExpiry;
  spot: { bid: number; ask: number };
  nowMs: number;
  /** USD per unit of the quote currency (1 for USD; 1 / USDJPY for JPY …) */
  usdPerQuote: number;
  version?: number;
}

/** A full chain in the service's shape (services/options/src/pricing.rs `chain`). */
export function mockChain(inp: MockChainInput): OptionChain {
  const spec = OPTION_SPEC[inp.symbol]!;
  const cut = Date.parse(inp.expiry.cutAt);
  const mid = (inp.spot.bid + inp.spot.ask) / 2;
  const ctx = pricingContext(spec, mid, cut, inp.nowMs, inp.usdPerQuote);
  const key = `${inp.symbol}|${inp.expiry.date}`;
  let ladder = ladders.get(key);
  if (!ladder) {
    ladder = strikeLadder(spec, mid, ctx.quotes.atm, ctx.tCal);
    ladders.set(key, ladder);
  }
  // spot drifted towards an edge: extend (never remove) like the service's listing job
  const step = spec.strikeStep;
  const d = stepDecimals(step);
  while (ladder.length && mid > ladder[ladder.length - 4]!) ladder.push(+(ladder[ladder.length - 1]! + step).toFixed(d));
  while (ladder.length && mid < ladder[3]! && ladder[0]! - step > 0) ladder.unshift(+(ladder[0]! - step).toFixed(d));
  const expState = tradeState(cut, inp.nowMs);
  const rows: OptionChainRow[] = ladder.map((k) => ({
    strike: k,
    strikeLabel: strikeLabel(k, step),
    call: quoteSeries(ctx, "call", k, seriesCode(spec.symbol, inp.expiry.date, k, "call", step), expState),
    put: quoteSeries(ctx, "put", k, seriesCode(spec.symbol, inp.expiry.date, k, "put", step), expState),
  }));
  return {
    underlying: spec.symbol,
    name: spec.name,
    model: spec.model,
    expiry: inp.expiry.date,
    kinds: inp.expiry.kinds,
    cutAt: inp.expiry.cutAt,
    cut: { time: "10:00", zone: "America/New_York" },
    twapStart: inp.expiry.twapStart,
    status: "listed",
    state: expState,
    contractSize: spec.contractSize,
    contractUnit: spec.contractUnit,
    quoteCcy: spec.quoteCcy,
    digits: spec.digits,
    pipSize: spec.pipSize,
    group: "*",
    volSpread: OPTION_DEFAULTS.volSpread,
    minSpreadUsd: OPTION_DEFAULTS.minSpreadUsd,
    commission: { perContract: OPTION_DEFAULTS.commissionPerContract, capPct: OPTION_DEFAULTS.commissionCapPct },
    spot: { bid: inp.spot.bid, ask: inp.spot.ask, mid, t: inp.nowMs, ageMs: 0 },
    fixing: null,
    version: inp.version ?? 1,
    atmStrike: roundTo(forwardOf(ctx), spec.digits),
    rows,
  };
}

/** The underlying list in the service's shape (`GET /v1/options/underlyings`). */
export function mockUnderlyings(nowMs: number): OptionUnderlying[] {
  return OPTION_UNDERLYINGS.filter((u) => u.enabled).map((u) => {
    const next = mockExpiries(u.symbol, nowMs)[0];
    return {
      symbol: u.symbol,
      name: u.name,
      assetClass: u.assetClass,
      model: u.model,
      baseCcy: u.baseCcy,
      quoteCcy: u.quoteCcy,
      contractSize: u.contractSize,
      contractUnit: u.contractUnit,
      digits: u.digits,
      pipSize: u.pipSize,
      strikeStep: u.strikeStep,
      cut: { time: "10:00", zone: "America/New_York" },
      twapMinutes: OPTION_DEFAULTS.twapMinutes,
      noOpenMinutes: OPTION_DEFAULTS.noOpenMinutes,
      closeOnlyMinutes: OPTION_DEFAULTS.closeOnlyMinutes,
      minContracts: OPTION_DEFAULTS.minContracts,
      maxContracts: OPTION_DEFAULTS.maxContracts,
      contractStep: OPTION_DEFAULTS.contractStep,
      barriers: true,
      expiryKinds: ["daily", "weekly", "monthly"],
      nextExpiry: next ? { date: next.date, cutAt: next.cutAt } : null,
      atmVol: quotesAt(u, 7).atm,
      realizedVol: +(u.atm[3] * 0.94).toFixed(4),
      premiumTick: defaultPremiumTick(u),
      marketBandPct: BOOK_DEFAULTS.marketBandPct,
      limitBandPct: BOOK_DEFAULTS.limitBandPct,
      bandMinTicks: BOOK_DEFAULTS.bandMinTicks,
      rfqQuoteTtlSecs: BOOK_DEFAULTS.rfqQuoteTtlSecs,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Premium candles (`GET /v1/options/candles`)                         */
/* ------------------------------------------------------------------ */

/** One bar of an option's premium: `t` unix seconds (bar open, UTC), o/h/l/c USD per contract, `u` underlying close. */
export interface PremiumCandle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  u: number;
}

/**
 * `GET /v1/options/candles?series=&tf=&limit=&to=` (tf in minutes: 1, 5, 15, 30, 60, 240, 1440; services/options
 * README "Premium candles"). `usdPerUnit` is the USD value of one unit of the quote currency: premium per unit of
 * the underlying = c / (contractSize × usdPerUnit).
 */
export interface OptionCandles {
  series: string;
  underlying: string;
  right: OptionRight;
  strike: number;
  expiryAt: string;
  expiryTs?: number;
  status?: string;
  tf: number;
  contractSize: number;
  usdPerUnit: number;
  unit: "usd_per_contract";
  /** earliest bar time the window allows (unix s) */
  from?: number;
  candles: PremiumCandle[];
}

/** Model premium per unit of the underlying at `spot`, `atMs` (the smile and the vol clock of that moment). */
export function premiumAt(spec: OptionUnderlyingSpec, right: OptionRight, strike: number, spot: number, atMs: number, cutMs: number): number {
  if (atMs >= cutMs) return Math.max(0, sign(right) * (spot - strike));
  const { r, b } = carryOf(spec);
  const tCal = (cutMs - atMs) / YEAR_MS;
  const tVol = volYears(atMs, cutMs);
  const ctx: PricingContext = { spec, spot, tCal, tVol, tCal1d: 0, tVol1d: 0, r, b, quotes: quotesAt(spec, (cutMs - atMs) / DAY_MS), usdPerQuote: 1, usdPerUnit: spec.contractSize };
  return legValue(right, spot, strike, tCal, tVol, r, b, volAtStrike(ctx, strike));
}

export interface MockPremiumInput {
  /** series code, `EURUSD-20261009-1.1650-C` */
  code: string;
  tfMinutes: number;
  /** underlying bars, oldest first: `t` unix seconds (bar open, UTC) */
  bars: { t: number; o: number; h: number; l: number; c: number }[];
  /** USD per unit of the quote currency (1 for USD; 1 / USDJPY for JPY …) */
  usdPerQuote: number;
  /** the series is listed this long before its cut (default 35 days): no bars before that */
  listedDays?: number;
}

/**
 * Demo builds: an option's premium history priced bar by bar from the underlying's candles with the same GK / BS /
 * Black-76 maths as the chain (smile and business-time vol clock at each bar's own time to the cut), so the chart
 * moves with the underlying and visibly decays towards the expiry. Like the service: `o` at the bar open, `c` at its
 * close; the high side is valued at the open and the low side at the close over the underlying's extremes (a put is
 * worth most at the underlying's low), which brackets the premium inside the bar because time value only melts.
 */
export function mockPremiumCandles(inp: MockPremiumInput): OptionCandles | null {
  const p = parseSeriesCode(inp.code);
  const spec = p ? OPTION_SPEC[p.underlying] : undefined;
  if (!p || !spec) return null;
  const cut = cutInstant(p.date);
  const step = inp.tfMinutes * 60_000;
  const from = cut - (inp.listedDays ?? 35) * DAY_MS;
  const usd = inp.usdPerQuote * spec.contractSize;
  const at = (s: number, ms: number) => roundTo(premiumAt(spec, p.right, p.strike, s, ms, cut) * usd, 2);
  const out: PremiumCandle[] = [];
  for (const b of inp.bars) {
    const t0 = b.t * 1000;
    if (t0 >= cut) break;
    if (t0 + step <= from || !(b.o > 0 && b.c > 0)) continue;
    const t1 = Math.min(t0 + step, cut);
    const o = at(b.o, t0);
    const c = at(b.c, t1);
    const hi = Math.max(at(b.h, t0), at(b.l, t0));
    const lo = Math.min(at(b.h, t1), at(b.l, t1));
    out.push({ t: b.t, o, h: Math.max(o, c, hi), l: Math.min(o, c, lo), c, u: b.c });
  }
  return {
    series: inp.code,
    underlying: p.underlying,
    right: p.right,
    strike: p.strike,
    expiryAt: new Date(cut).toISOString(),
    expiryTs: Math.floor(cut / 1000),
    status: "listed",
    tf: inp.tfMinutes,
    contractSize: spec.contractSize,
    usdPerUnit: roundTo(inp.usdPerQuote, 10),
    unit: "usd_per_contract",
    candles: out,
  };
}

/** USD per unit of a quote currency from a mid-price lookup (USD 1; JPY / CAD / CHF via the USD pair). */
export function usdPerQuoteCcy(ccy: string, mid: (symbol: string) => number | undefined): number {
  if (ccy === "USD") return 1;
  const usdX = mid(`USD${ccy}`);
  if (usdX && usdX > 0) return 1 / usdX;
  const xUsd = mid(`${ccy}USD`);
  return xUsd && xUsd > 0 ? xUsd : 1;
}

/* ------------------------------------------------------------------ */
/* Scenario margin (SPAN-like, services/options README step 6)         */
/* ------------------------------------------------------------------ */

export interface MarginLeg {
  right: OptionRight;
  strike: number;
  /** + long, − short (contracts) */
  qty: number;
  iv: number;
}

/**
 * Worst loss of a set of legs on one underlying over a 16-scenario grid (spot ±⅓, ±⅔, ±1 × priceScan, vol ±volScan,
 * plus two extreme moves covered at 35 %), one business day ahead. Long-only books have no margin.
 */
export function scenarioMargin(ctx: PricingContext, legs: MarginLeg[]): number {
  if (!legs.some((l) => l.qty < 0)) return 0;
  const { spec } = ctx;
  const t1 = Math.max(0, ctx.tCal - 1 / 365);
  const v1 = Math.max(0, ctx.tVol - 1 / 365);
  const value = (s: number, dv: number, tc: number, tv: number) => legs.reduce((sum, l) => sum + l.qty * legValue(l.right, s, l.strike, tc, tv, ctx.r, ctx.b, Math.max(0.005, l.iv + dv)), 0);
  const base = value(ctx.spot, 0, ctx.tCal, ctx.tVol);
  let worst = 0;
  for (const m of [0, 1 / 3, -1 / 3, 2 / 3, -2 / 3, 1, -1]) {
    for (const dv of [spec.volScan, -spec.volScan]) {
      const loss = base - value(ctx.spot * (1 + m * spec.priceScan), dv, t1, v1);
      worst = Math.max(worst, loss);
    }
  }
  for (const m of [3, -3]) worst = Math.max(worst, 0.35 * (base - value(ctx.spot * (1 + m * spec.priceScan), 0, t1, v1)));
  return worst * ctx.usdPerUnit;
}

/* ------------------------------------------------------------------ */
/* Order book: defaults and the demo matching simulator                */
/* ------------------------------------------------------------------ */

/** §2 defaults of the per-underlying book fields and the client fee schedule (maker rebate, taker fee). */
export const BOOK_DEFAULTS = { marketBandPct: 10, limitBandPct: 50, bandMinTicks: 5, rfqQuoteTtlSecs: 5, makerFeePerContract: -0.05, takerFeePerContract: 0.25, feeCapPct: 10 };

/** Premium tick (quote currency per unit): FX pip / 10 (EURUSD 0.00001 = $0.10 per contract), XAU 0.01, JPY 0.001, oil 0.001. */
export function defaultPremiumTick(spec: Pick<OptionUnderlyingSpec, "symbol" | "assetClass" | "pipSize">): number {
  if (spec.symbol === "XAUUSD") return 0.01;
  if (spec.assetClass === "energies") return 0.001;
  if (spec.assetClass === "metals") return 0.001;
  return +(spec.pipSize / 10).toPrecision(6);
}

/** Decimals of a tick (0.00001 → 5). */
export const tickDecimals = (tick: number) => stepDecimals(tick);

export type SimSide = "buy" | "sell";
export type SimTif = "gtc" | "ioc" | "fok" | "gtd";

/** A resting or incoming order of the simulator; prices are whole ticks. */
export interface SimOrder {
  id: string;
  series: string;
  owner: string;
  side: SimSide;
  px: number;
  qty: number;
  left: number;
  prio: number;
  tif: SimTif;
  postOnly: boolean;
  /** the market maker's ladder (ephemeral, re-quoted) */
  mm: boolean;
  at: number;
  expireAt?: number;
}

export interface SimTrade {
  id: string;
  series: string;
  /** ticks: the resting order's price */
  px: number;
  qty: number;
  takerSide: SimSide;
  maker: string;
  taker: string;
  makerOrder: string;
  takerOrder: string;
  makerMm: boolean;
  at: number;
  kind: "book" | "combo" | "liquidation";
}

export interface SimSubmit {
  series: string;
  owner: string;
  side: SimSide;
  /** limit price in ticks; null = marketable up to `px` given by the caller's band */
  px: number;
  qty: number;
  tif: SimTif;
  postOnly?: boolean;
  /** reduce-only: the most that may fill (the net position in the series) */
  maxFill?: number;
  expireAt?: number;
  /** stop-out close (prints as a liquidation) */
  liquidation?: boolean;
}

export interface SimResult {
  status: "working" | "filled" | "partially_filled" | "cancelled" | "rejected";
  reason?: string;
  order: SimOrder;
  trades: SimTrade[];
}

interface SimSeries {
  bids: SimOrder[];
  asks: SimOrder[];
  last: { px: number; qty: number; at: number } | null;
  /** reference for the day's change: the first trade, else the theo when the series was first quoted */
  ref: number;
  vol: number;
  oi: number;
  /** signature of the MM's last ladder (requote only when it moved enough) */
  mmSig: string;
  mmAt: number;
}

/**
 * Demo builds only: price-time priority matching over one book per series, FIFO per level, trades at the resting
 * price, self-trade prevention by owner (the incoming remainder is cancelled, the resting order kept), post-only,
 * IOC / FOK, reduce-only clipping, and a market-maker ladder quoted from the model under the same rules (post-only,
 * ephemeral, never takes; requoted only when the price moved at least max(1 tick, ¼ of the half-spread) or the size
 * changed). Deterministic given the inputs; the caller supplies the clock.
 */
export class BookSim {
  private books = new Map<string, SimSeries>();
  private byId = new Map<string, SimOrder>();
  private tape: SimTrade[] = [];
  private seq = 0;
  private ids = 0;
  /** every trade, as it prints (the demo account applies its own fills) */
  onTrade: ((t: SimTrade) => void) | null = null;

  constructor(private prefix = "9") {}

  private book(code: string): SimSeries {
    let b = this.books.get(code);
    if (!b) {
      b = { bids: [], asks: [], last: null, ref: 0, vol: 0, oi: 0, mmSig: "", mmAt: 0 };
      this.books.set(code, b);
    }
    return b;
  }

  has(code: string) {
    return this.books.has(code);
  }

  nextId() {
    this.ids += 1 + (this.ids % 3);
    return `${this.prefix}${String(4_200_000 + this.ids)}`;
  }

  private insert(o: SimOrder) {
    const b = this.book(o.series);
    const list = o.side === "buy" ? b.bids : b.asks;
    const better = (a: SimOrder) => (o.side === "buy" ? a.px > o.px : a.px < o.px) || (a.px === o.px && a.prio < o.prio);
    let i = 0;
    while (i < list.length && better(list[i]!)) i++;
    list.splice(i, 0, o);
    this.byId.set(o.id, o);
  }

  private remove(o: SimOrder) {
    const b = this.books.get(o.series);
    if (!b) return;
    const list = o.side === "buy" ? b.bids : b.asks;
    const i = list.indexOf(o);
    if (i >= 0) list.splice(i, 1);
    this.byId.delete(o.id);
  }

  /** Seeds open interest, the day's reference and a few resting orders of other clients (deterministic per series). */
  seed(code: string, theoTicks: number, oi: number, rand: () => number, now: number) {
    const b = this.book(code);
    if (b.ref) return;
    b.ref = Math.max(1, theoTicks);
    b.oi = Math.max(0, Math.round(oi));
    b.vol = Math.round(oi * 0.12 * rand());
    const n = Math.floor(rand() * 3);
    for (let i = 0; i < n; i++) {
      const side: SimSide = rand() < 0.5 ? "buy" : "sell";
      const off = 2 + Math.floor(rand() * 8);
      const px = side === "buy" ? theoTicks - off * Math.max(1, Math.round(theoTicks * 0.01)) : theoTicks + off * Math.max(1, Math.round(theoTicks * 0.01));
      if (px < 1) continue;
      const qty = 1 + Math.floor(rand() * 12);
      this.insert({ id: this.nextId(), series: code, owner: `client-${Math.floor(rand() * 900 + 100)}`, side, px, qty, left: qty, prio: ++this.seq, tif: "gtc", postOnly: false, mm: false, at: now - Math.floor(rand() * 3_600_000) });
    }
    if (b.vol > 0) {
      // the day so far: a few earlier prints around the theo (the tape and the last trade agree)
      const n = Math.min(8, 1 + Math.floor(rand() * 6));
      let at = now - 3_600_000 * (1 + rand() * 4);
      for (let i = 0; i < n; i++) {
        at += Math.floor(rand() * 1_500_000);
        if (at >= now) break;
        const px = Math.max(1, Math.round(theoTicks * (1 + (rand() - 0.5) * 0.08)));
        const qty = 1 + Math.floor(rand() * 5);
        const takerSide: SimSide = rand() < 0.5 ? "buy" : "sell";
        this.tape.push({ id: `${this.prefix}${String(8_100_000 + ++this.seq)}`, series: code, px, qty, takerSide, maker: "mm", taker: "flow", makerOrder: "", takerOrder: "", makerMm: true, at, kind: "book" });
        b.last = { px, qty, at };
      }
      this.tape.sort((x, y) => x.at - y.at);
      if (this.tape.length > 600) this.tape.splice(0, this.tape.length - 600);
    }
  }

  /**
   * The market maker's ladder from the model: `bid` / `ask` in ticks (the model at σ ∓ s), `levels` deep, `size`
   * contracts at the top growing deeper. Post-only: a level that would cross another participant's order is moved
   * one tick inside it. A bid under 1 tick is not quoted.
   */
  quoteMm(code: string, bid: number, ask: number, size: number, now: number, levels = 3) {
    const b = this.book(code);
    const half = Math.max(1, (ask - bid) / 2);
    const prev = b.mmSig ? b.mmSig.split("|").map(Number) : null;
    const moved = !prev || Math.abs(prev[0]! - bid) >= Math.max(1, 0.25 * half) || Math.abs(prev[1]! - ask) >= Math.max(1, 0.25 * half);
    const filled = [...b.bids, ...b.asks].some((o) => o.mm && o.left < o.qty);
    if (!moved && !filled && now - b.mmAt < 5_000) return;
    for (const o of [...b.bids, ...b.asks]) if (o.mm) this.remove(o);
    const bestOtherAsk = b.asks.find((o) => !o.mm)?.px;
    const bestOtherBid = b.bids.find((o) => !o.mm)?.px;
    const step = Math.max(1, Math.round(half / 2));
    for (let i = 0; i < levels; i++) {
      const qty = Math.max(1, Math.round(size * (1 + i)));
      let pb = bid - i * step;
      if (bestOtherAsk !== undefined && pb >= bestOtherAsk) pb = bestOtherAsk - 1;
      if (pb >= 1) this.insert({ id: this.nextId(), series: code, owner: "mm", side: "buy", px: pb, qty, left: qty, prio: ++this.seq, tif: "gtc", postOnly: true, mm: true, at: now });
      let pa = ask + i * step;
      if (bestOtherBid !== undefined && pa <= bestOtherBid) pa = bestOtherBid + 1;
      this.insert({ id: this.nextId(), series: code, owner: "mm", side: "sell", px: pa, qty, left: qty, prio: ++this.seq, tif: "gtc", postOnly: true, mm: true, at: now });
    }
    b.mmSig = `${bid}|${ask}`;
    b.mmAt = now;
    if (!b.ref) b.ref = Math.max(1, Math.round((bid + ask) / 2));
  }

  /** The market maker withdraws (cutoff, stale spot, market closed). */
  pullMm(code: string) {
    const b = this.books.get(code);
    if (!b) return;
    for (const o of [...b.bids, ...b.asks]) if (o.mm) this.remove(o);
    b.mmSig = "";
  }

  /** Available contracts at prices no worse than `px` for a taker on `side` (FOK check), excluding `owner`'s own orders. */
  private available(code: string, side: SimSide, px: number, owner: string): number {
    const b = this.book(code);
    let n = 0;
    for (const o of side === "buy" ? b.asks : b.bids) {
      if (side === "buy" ? o.px > px : o.px < px) break;
      if (o.owner === owner) break; // self-trade prevention stops the match here
      n += o.left;
    }
    return n;
  }

  submit(req: SimSubmit, now: number): SimResult {
    const b = this.book(req.series);
    const order: SimOrder = { id: this.nextId(), series: req.series, owner: req.owner, side: req.side, px: req.px, qty: req.qty, left: req.qty, prio: ++this.seq, tif: req.tif, postOnly: !!req.postOnly, mm: req.owner === "mm", at: now, expireAt: req.expireAt };
    const reject = (reason: string): SimResult => ({ status: "rejected", reason, order: { ...order, left: 0 }, trades: [] });
    if (!(req.qty > 0)) return reject("invalid_qty");
    if (!(req.px >= 1)) return reject("price_out_of_band");
    const opp = req.side === "buy" ? b.asks : b.bids;
    const crosses = (o: SimOrder) => (req.side === "buy" ? o.px <= req.px : o.px >= req.px);
    if (req.postOnly && opp[0] && crosses(opp[0])) return reject("would_take");
    let cap = req.qty;
    if (req.maxFill !== undefined) {
      cap = Math.min(cap, Math.max(0, req.maxFill));
      if (cap <= 0) return reject("reduce_only");
    }
    if (req.tif === "fok" && this.available(req.series, req.side, req.px, req.owner) < cap) return { status: "cancelled", reason: "fok_not_filled", order: { ...order, left: 0 }, trades: [] };
    const trades: SimTrade[] = [];
    let want = cap;
    let stp = false;
    while (want > 0 && opp[0] && crosses(opp[0])) {
      const m = opp[0];
      if (m.owner === req.owner) {
        stp = true;
        break;
      }
      const q = Math.min(want, m.left);
      m.left -= q;
      want -= q;
      const t: SimTrade = { id: `${this.prefix}${String(8_100_000 + ++this.seq)}`, series: req.series, px: m.px, qty: q, takerSide: req.side, maker: m.owner, taker: req.owner, makerOrder: m.id, takerOrder: order.id, makerMm: m.mm, at: now, kind: req.liquidation ? "liquidation" : "book" };
      trades.push(t);
      if (m.left <= 0) this.remove(m);
    }
    order.left = want;
    for (const t of trades) this.print(t, !!req.maxFill);
    const filled = cap - want;
    // reduce-only clipped the order: the part above the position is cancelled
    const rest = req.tif === "gtc" || req.tif === "gtd" ? want : 0;
    if (rest > 0 && !stp) {
      order.left = rest;
      this.insert(order);
      return { status: filled > 0 ? "partially_filled" : "working", order, trades };
    }
    order.left = 0;
    if (filled >= req.qty) return { status: "filled", order, trades };
    return { status: filled > 0 ? "partially_filled" : "cancelled", reason: stp ? "self_trade" : req.maxFill !== undefined && filled >= cap ? "reduce_only" : req.tif === "ioc" ? "ioc_remainder" : undefined, order, trades };
  }

  private print(t: SimTrade, reducing: boolean) {
    const b = this.book(t.series);
    b.last = { px: t.px, qty: t.qty, at: t.at };
    if (!b.ref) b.ref = t.px;
    b.vol += t.qty;
    b.oi = reducing ? Math.max(0, b.oi - t.qty) : b.oi + t.qty;
    this.tape.push(t);
    if (this.tape.length > 600) this.tape.splice(0, this.tape.length - 600);
    this.onTrade?.(t);
  }

  /** One print of a combo fill (RFQ): legs never touch the outright books. */
  printCombo(t: Omit<SimTrade, "id">) {
    const full: SimTrade = { ...t, id: `${this.prefix}${String(8_100_000 + ++this.seq)}` };
    this.print(full, false);
    return full;
  }

  cancel(id: string): SimOrder | null {
    const o = this.byId.get(id);
    if (!o) return null;
    this.remove(o);
    return o;
  }

  /** Amend: a smaller quantity keeps the time priority; a new price or a bigger quantity re-queues the order. */
  amend(id: string, patch: { px?: number; qty?: number }, now: number): SimResult | null {
    const o = this.byId.get(id);
    if (!o) return null;
    const filled = o.qty - o.left;
    const qty = patch.qty ?? o.qty;
    if (qty <= filled) {
      this.remove(o);
      return { status: "cancelled", reason: "amend_below_filled", order: { ...o, left: 0 }, trades: [] };
    }
    const px = patch.px ?? o.px;
    if (px === o.px && qty <= o.qty) {
      o.left = qty - filled;
      o.qty = qty;
      return { status: "working", order: o, trades: [] };
    }
    this.remove(o);
    const r = this.submit({ series: o.series, owner: o.owner, side: o.side, px, qty: qty - filled, tif: o.tif, postOnly: o.postOnly, expireAt: o.expireAt }, now);
    // keep the order id stable for the client
    if (r.order.left > 0) {
      this.byId.delete(r.order.id);
      r.order.id = o.id;
      r.order.qty = qty;
      this.byId.set(o.id, r.order);
    } else r.order.id = o.id;
    return r;
  }

  /**
   * Puts a stored order back after a reload (demo persistence): rests it when it wouldn't cross, else returns false
   * (the caller cancels it, like the engine's session-reset cancel of orders that became marketable).
   */
  restore(o: Omit<SimOrder, "prio" | "mm">, now: number): boolean {
    const b = this.book(o.series);
    const opp = o.side === "buy" ? b.asks[0] : b.bids[0];
    if (opp && (o.side === "buy" ? opp.px <= o.px : opp.px >= o.px)) return false;
    if (o.expireAt !== undefined && o.expireAt <= now) return false;
    this.insert({ ...o, prio: ++this.seq, mm: false });
    return true;
  }

  /** Orders of one owner (resting). */
  ordersOf(owner: string): SimOrder[] {
    const out: SimOrder[] = [];
    for (const o of this.byId.values()) if (o.owner === owner) out.push(o);
    return out;
  }

  /** Cancels resting orders whose GTD time passed; returns them. */
  expire(now: number): SimOrder[] {
    const out: SimOrder[] = [];
    for (const o of [...this.byId.values()]) if (o.expireAt !== undefined && o.expireAt <= now) {
      this.remove(o);
      out.push(o);
    }
    return out;
  }

  top(code: string): { bid: number | null; bidQty: number | null; ask: number | null; askQty: number | null } {
    const b = this.books.get(code);
    const lvl = (list: SimOrder[] | undefined) => {
      if (!list?.[0]) return { px: null, qty: null };
      const px = list[0].px;
      let qty = 0;
      for (const o of list) {
        if (o.px !== px) break;
        qty += o.left;
      }
      return { px, qty };
    };
    const bb = lvl(b?.bids);
    const aa = lvl(b?.asks);
    return { bid: bb.px, bidQty: bb.qty, ask: aa.px, askQty: aa.qty };
  }

  /** `levels` price levels each side: price (ticks), contracts, orders; `mine` = contracts of `owner` at the level. */
  depth(code: string, levels = 10, owner?: string): { bids: { px: number; qty: number; orders: number; mine: number }[]; asks: { px: number; qty: number; orders: number; mine: number }[] } {
    const b = this.books.get(code);
    const agg = (list: SimOrder[]) => {
      const out: { px: number; qty: number; orders: number; mine: number }[] = [];
      for (const o of list) {
        const last = out[out.length - 1];
        if (last && last.px === o.px) {
          last.qty += o.left;
          last.orders++;
          if (owner && o.owner === owner) last.mine += o.left;
        } else {
          if (out.length >= levels) break;
          out.push({ px: o.px, qty: o.left, orders: 1, mine: owner && o.owner === owner ? o.left : 0 });
        }
      }
      return out;
    };
    return { bids: agg(b?.bids ?? []), asks: agg(b?.asks ?? []) };
  }

  stats(code: string): { last: number | null; lastQty: number | null; lastAt: number | null; volume: number; oi: number; change: number | null } {
    const b = this.books.get(code);
    if (!b) return { last: null, lastQty: null, lastAt: null, volume: 0, oi: 0, change: null };
    // a change against a reference of a few ticks says nothing (a 1-tick wing option "+400 %"): none
    return { last: b.last?.px ?? null, lastQty: b.last?.qty ?? null, lastAt: b.last?.at ?? null, volume: b.vol, oi: b.oi, change: b.last && b.ref >= 20 ? (b.last.px - b.ref) / b.ref : null };
  }

  /** The latest prints of a series (or of every series with `code` = null), newest first. */
  trades(code: string | null, limit = 50): SimTrade[] {
    const out: SimTrade[] = [];
    for (let i = this.tape.length - 1; i >= 0 && out.length < limit; i--) if (code === null || this.tape[i]!.series === code) out.push(this.tape[i]!);
    return out;
  }
}

/** Mark (§6): the model mid clamped inside the best bid / ask; one side only: max(model, bid) or min(model, ask). */
export function clampMark(model: number, bid: number | null, ask: number | null): number {
  if (bid !== null && ask !== null && ask >= bid) return Math.min(ask, Math.max(bid, model));
  if (bid !== null) return Math.max(model, bid);
  if (ask !== null) return Math.min(model, ask);
  return model;
}
