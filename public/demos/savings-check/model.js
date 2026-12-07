// Savings check: simulate an energy-upgrade pilot with made-up homes, then measure its saving two ways.
// Method from the lab's bldg-energy-savings-verify package v0.4.0 (2026-12-07): per-home degree-day baselines,
// ASHRAE Guideline 14-style fit checks, and a comparison-group (difference-in-differences) estimate.
// All homes are synthetic. Pure functions, no libraries.

// ---- random numbers (seeded, so a link reproduces the same homes)
export function rng(seed) {
  let a = seed >>> 0;
  const u = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare = null;
  const normal = () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let x, y, r;
    do { x = 2 * u() - 1; y = 2 * u() - 1; r = x * x + y * y; } while (r === 0 || r >= 1);
    const f = Math.sqrt(-2 * Math.log(r) / r);
    spare = y * f;
    return x * f;
  };
  return { u, normal, uniform: (lo, hi) => lo + (hi - lo) * u() };
}

// ---- Student t distribution
export function logGamma(x) {
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  x -= 1;
  let a = c[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}
function betacf(a, b, x) {
  const MAXIT = 300, EPS = 3e-16, FPMIN = 1e-300;
  let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}
/** Regularized incomplete beta I_x(a, b). */
export function ibeta(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
}
/** Student t CDF with (possibly non-integer) df. */
export function tCDF(t, df) {
  const p = 0.5 * ibeta(df / (df + t * t), df / 2, 0.5);
  return t >= 0 ? 1 - p : p;
}
/** Student t quantile by bisection. */
export function tQuantile(p, df) {
  let lo = -1e3, hi = 1e3;
  for (let i = 0; i < 200 && hi - lo > 1e-12; i++) {
    const mid = (lo + hi) / 2;
    if (tCDF(mid, df) < p) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// ---- small helpers
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const variance = (a) => { const m = mean(a); return a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1); };

/** Least squares for y = X b (X given as columns). Returns coefficients, or null if singular. */
function ols(cols, y) {
  const k = cols.length, n = y.length;
  const A = Array.from({ length: k }, () => new Array(k + 1).fill(0));
  for (let i = 0; i < k; i++) {
    for (let j = i; j < k; j++) { let s = 0; for (let r = 0; r < n; r++) s += cols[i][r] * cols[j][r]; A[i][j] = A[j][i] = s; }
    let s = 0; for (let r = 0; r < n; r++) s += cols[i][r] * y[r]; A[i][k] = s;
  }
  for (let c = 0; c < k; c++) {
    let p = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-9) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < k; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let j = c; j <= k; j++) A[r][j] -= f * A[c][j]; }
  }
  return A.map((row, i) => row[k] / A[i][i]);
}

// ---- degree-day baseline
export const BALANCE = [50, 55, 60, 65, 70, 75];

/**
 * Best degree-day model for one home's baseline days: y = a + b·CDD + c·HDD and its three reduced forms,
 * over balance points th <= tc. Negative slopes are rejected; the highest adjusted R² wins.
 * Returns { tc, th, form, coef: [a, b?, c?], k, adjR2, predict(T) }.
 */
export function fitBaseline(T, y) {
  const n = y.length, my = mean(y);
  const sst = y.reduce((s, v) => s + (v - my) ** 2, 0);
  const ones = new Array(n).fill(1);
  let best = null;
  const consider = (tc, th, form, cols, coef) => {
    if (!coef) return;
    const k = cols.length;
    let sse = 0;
    for (let r = 0; r < n; r++) { let p = 0; for (let j = 0; j < k; j++) p += coef[j] * cols[j][r]; sse += (y[r] - p) ** 2; }
    const adj = 1 - (sse / (n - k)) / (sst / (n - 1));
    if (!best || adj > best.adjR2 + 1e-12) best = { tc, th, form, coef, k, adjR2: adj };
  };
  for (const tc of BALANCE) for (const th of BALANCE) {
    if (th > tc) continue;
    const cdd = T.map((t) => Math.max(t - tc, 0)), hdd = T.map((t) => Math.max(th - t, 0));
    const both = ols([ones, cdd, hdd], y);
    if (both && both[1] >= 0 && both[2] >= 0) consider(tc, th, "both", [ones, cdd, hdd], both);
    const c1 = ols([ones, cdd], y);
    if (c1 && c1[1] >= 0) consider(tc, null, "cooling", [ones, cdd], c1);
    const h1 = ols([ones, hdd], y);
    if (h1 && h1[1] >= 0) consider(null, th, "heating", [ones, hdd], h1);
  }
  consider(null, null, "flat", [ones], [my]);
  const b = best;
  b.predict = (t) => {
    let p = b.coef[0], j = 1;
    if (b.form === "both" || b.form === "cooling") p += b.coef[j++] * Math.max(t - b.tc, 0);
    if (b.form === "both" || b.form === "heating") p += b.coef[j++] * Math.max(b.th - t, 0);
    return p;
  };
  return b;
}

// ---- fit checks (ASHRAE Guideline 14 style; the thresholds are program choices)
export const LIMITS = { cv: 0.25, nmbe: 0.005, fsu: 0.5 };
export function cvrmse(o, p, k) { const n = o.length; let s = 0; for (let i = 0; i < n; i++) s += (o[i] - p[i]) ** 2; return Math.sqrt(s / (n - k)) / mean(o); }
export function nmbe(o, p, k) { const n = o.length; let s = 0; for (let i = 0; i < n; i++) s += o[i] - p[i]; return s / ((n - k) * mean(o)); }
export function lag1(r) {
  const m = mean(r);
  let num = 0, den = 0;
  for (let i = 0; i < r.length; i++) { den += (r[i] - m) ** 2; if (i) num += (r[i] - m) * (r[i - 1] - m); }
  return num / den;
}
export const effectiveN = (n, rho) => Math.max(2, n * (1 - rho) / (1 + rho));
/** Fractional savings uncertainty at 68% confidence. */
export function fsu(cv, n, rho, m, F) {
  const np = effectiveN(n, rho);
  const t = tQuantile(0.84, np - 1);
  return 1.26 * t * cv * Math.sqrt((n / np) * (1 + 2 / n) * (1 / m)) / F;
}

// ---- program results
/** Mean with a 95% CI and a two-sided p-value against zero. */
export function oneSample(x) {
  const n = x.length, m = mean(x), se = Math.sqrt(variance(x) / n);
  const tc = tQuantile(0.975, n - 1), tstat = m / se;
  return { mean: m, lo: m - tc * se, hi: m + tc * se, se, p: 2 * (1 - tCDF(Math.abs(tstat), n - 1)) };
}
/** Difference in differences: mean(treated) − mean(comparison), Welch SE and df. */
export function did(tr, co) {
  const vt = variance(tr), vc = variance(co), nt = tr.length, nc = co.length;
  const se = Math.sqrt(vt / nt + vc / nc);
  const df = (vt / nt + vc / nc) ** 2 / ((vt / nt) ** 2 / (nt - 1) + (vc / nc) ** 2 / (nc - 1));
  const d = mean(tr) - mean(co), tc = tQuantile(0.975, df);
  return { mean: d, se, df, lo: d - tc * se, hi: d + tc * se, p: 2 * (1 - tCDF(Math.abs(d / se), df)) };
}
export const FLAG_POINTS = 3;

// ---- the simulated pilot
const DAY = 86400000;
const ymd = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
export const DATES = { installStart: "2024-09-01", installEnd: "2024-09-30", shift: "2025-01-01" };

/** One shared weather series (daily mean °F) for every day from the baseline start to the reporting end. */
export function weather(R, days, start) {
  const T = [];
  let u = 0;
  for (let d = 0; d < days; d++) {
    const t = new Date(start + d * DAY);
    const doy = Math.round((t - Date.UTC(t.getUTCFullYear(), 0, 0)) / DAY);
    u = 0.7 * u + 4 * R.normal();
    T.push(66 + 19 * Math.sin(2 * Math.PI * (doy - 110) / 365.25) + u);
  }
  return T;
}

/**
 * Simulate the pilot and measure it. o: { saving, homes, shift, noise, seed } with saving, shift, noise as fractions.
 * Baseline: the 365 days before installStart. Reporting: the 365 days after installEnd. Install days are missing.
 */
export function runPilot(o) {
  const R = rng(o.seed);
  const s0 = ymd(DATES.installStart), e0 = ymd(DATES.installEnd), sh = ymd(DATES.shift);
  const start = s0 - 365 * DAY, end = e0 + 365 * DAY;
  const days = Math.round((end - start) / DAY) + 1;
  const T = weather(R, days, start);
  const base = [], rep = [];
  for (let d = 0; d < days; d++) {
    const t = start + d * DAY;
    if (t < s0) base.push(d); else if (t > e0) rep.push(d);
  }
  const homes = [];
  for (const arm of ["treated", "comparison"]) for (let h = 0; h < o.homes; h++) {
    const b = R.uniform(9, 20), cs = R.uniform(0.5, 1.3), hs = R.uniform(0.2, 1.1);
    const L = T.map((t) => b + cs * Math.max(t - 70, 0) + hs * Math.max(55 - t, 0));
    const sd = o.noise * mean(L) * Math.sqrt(1 - 0.25);
    let e = 0;
    const obs = L.map((l, d) => {
      e = 0.5 * e + sd * R.normal();
      let v = l + e;
      const t = start + d * DAY;
      if (arm === "treated" && t > e0) v *= 1 - o.saving;
      if (t >= sh) v *= 1 + o.shift;
      return v;
    });
    const bT = base.map((d) => T[d]), bY = base.map((d) => obs[d]);
    const fit = fitBaseline(bT, bY);
    const bP = bT.map(fit.predict);
    const cv = cvrmse(bY, bP, fit.k), nm = nmbe(bY, bP, fit.k), rho = lag1(bY.map((v, i) => v - bP[i]));
    let sp = 0, so = 0;
    for (const d of rep) { sp += fit.predict(T[d]); so += obs[d]; }
    const pct = 100 * (sp - so) / sp;
    const F = pct / 100;
    homes.push({ arm, pct, cv, nmbe: nm, rho, fit,
      fsu: F > 0 ? fsu(cv, bY.length, rho, rep.length, F) : Infinity,
      passFit: cv <= LIMITS.cv && Math.abs(nm) <= LIMITS.nmbe });
  }
  const tr = homes.filter((h) => h.arm === "treated").map((h) => h.pct);
  const co = homes.filter((h) => h.arm === "comparison").map((h) => h.pct);
  const baselineOnly = oneSample(tr), withComparison = did(tr, co), comparison = oneSample(co);
  return { homes, baselineOnly, withComparison, comparison,
    flag: Math.abs(withComparison.mean - baselineOnly.mean) > FLAG_POINTS,
    fitPass: homes.filter((h) => h.passFit).length,
    fsuPass: homes.filter((h) => h.arm === "treated" && h.fsu <= LIMITS.fsu).length };
}

// ---- URL state
export const DEFAULTS = { saving: 10, homes: 15, shift: 6, noise: 10, seed: 1 };
export const RANGES = { saving: [0, 25, 0.5], homes: [3, 40, 1], shift: [-10, 10, 0.5], noise: [5, 20, 0.5], seed: [1, 999999, 1] };
export function parseState(search) {
  const p = new URLSearchParams(search);
  const s = { ...DEFAULTS };
  for (const [k, [lo, hi, step]] of Object.entries(RANGES)) {
    const v = Number(p.get(k));
    if (p.has(k) && Number.isFinite(v) && v >= lo && v <= hi) s[k] = Math.round(v / step) * step;
  }
  return s;
}
export function serializeState(s) {
  const p = new URLSearchParams();
  for (const k of Object.keys(DEFAULTS)) if (s[k] !== DEFAULTS[k]) p.set(k, String(s[k]));
  const q = p.toString();
  return q ? "?" + q : "";
}
export const opts = (s) => ({ saving: s.saving / 100, homes: s.homes, shift: s.shift / 100, noise: s.noise / 100, seed: s.seed });
