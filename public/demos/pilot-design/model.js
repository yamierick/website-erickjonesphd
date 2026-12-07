// Pilot design kit: sample size and power for an energy-upgrade pilot. Pure functions, no libraries.
// Method (from the lab's bldg-energy-upgrade-pilots package, 2026-12-07): the outcome is each site's change in
// energy use as a percent of its own baseline. Power uses the noncentral t distribution, integrated over the
// chi-square of the variance estimate, not the normal approximation, which overstates power at pilot sizes.

const SQRT2 = Math.SQRT2;

/** Standard normal CDF via erfc (Numerical Recipes erfcc, |error| < 1.2e-7). */
export function Phi(x) {
  const z = Math.abs(x) / SQRT2;
  const t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806
    + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? 1 - r / 2 : r / 2;
}

/** log Gamma (Lanczos, g = 7). */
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

const INTERVALS = 2000;

/**
 * P(T' > c) + (twoSided ? P(T' < -c) : 0) for T' ~ noncentral t(df, delta).
 * Integrates over V ~ chi-square(df) with the substitution v = u^2, which removes the df = 1 singularity at 0.
 */
export function tailNCT(c, df, delta, twoSided) {
  const vMax = df + 12 * Math.sqrt(2 * df) + 20;
  const uMax = Math.sqrt(vMax);
  const h = uMax / INTERVALS;
  const logK = Math.log(2) - (df / 2) * Math.log(2) - logGamma(df / 2);  // density of u = sqrt(v): 2u f(u^2)
  const sdf = Math.sqrt(df);
  let s = 0;
  for (let i = 0; i <= INTERVALS; i++) {
    const u = i * h;
    const dens = u === 0 ? (df === 1 ? Math.exp(logK) : 0) : Math.exp(logK + (df - 1) * Math.log(u) - u * u / 2);
    if (dens === 0) continue;
    const q = c * u / sdf;
    let g = Phi(delta - q);
    if (twoSided) g += Phi(-q - delta);
    const w = i === 0 || i === INTERVALS ? 1 : i % 2 ? 4 : 2;
    s += w * g * dens;
  }
  return s * h / 3;
}

const critCache = new Map();
/** t critical value: P(|T| > c) = alpha (two-sided) or P(T > c) = alpha (one-sided). */
export function tCrit(df, alpha, twoSided) {
  const key = `${df}|${alpha}|${twoSided}`;
  if (critCache.has(key)) return critCache.get(key);
  const target = twoSided ? alpha / 2 : alpha;
  let lo = 0, hi = 1000;
  for (let i = 0; i < 60 && hi - lo > 1e-9; i++) {
    const mid = (lo + hi) / 2;
    if (tailNCT(mid, df, 0, false) > target) lo = mid; else hi = mid;
  }
  const c = (lo + hi) / 2;
  critCache.set(key, c);
  return c;
}

/** Degrees of freedom and noncentrality for n finishing upgraded sites. */
export function design(o, n, E = o.E) {
  if (o.design === "two") {
    const nc = Math.ceil(o.r * n);
    return { df: n + nc - 2, delta: E / (o.SD * Math.sqrt(1 / n + 1 / nc)), nc };
  }
  return { df: n - 1, delta: (E / o.SD) * Math.sqrt(n), nc: 0 };
}

/** Power to detect saving E with n finishing upgraded sites. */
export function power(o, n, E = o.E) {
  const { df, delta } = design(o, n, E);
  if (df < 1) return 0;
  const twoSided = o.sided !== "one";
  return tailNCT(tCrit(df, o.alpha, twoSided), df, delta, twoSided);
}

/** Enrolment needed so that n sites finish, given the dropout share. */
export function enroll(n, attrition) { return Math.ceil(n / (1 - attrition) - 1e-9); }

/** Smallest n >= 2 with power >= P, and what that means for comparison sites and enrolment. */
export function sitesNeeded(o, nMax = 2000) {
  for (let n = 2; n <= nMax; n++) {
    const pw = power(o, n);
    if (pw >= o.P) {
      const nc = o.design === "two" ? Math.ceil(o.r * n) : 0;
      const en = enroll(n, o.attrition), ec = nc ? enroll(nc, o.attrition) : 0;
      return { n, nc, power: pw, enroll: en, enrollComparison: ec, enrollTotal: en + ec };
    }
  }
  return null;
}

/** Smallest saving (percent) that n finishing sites detect with power P: bisection on E. */
export function smallestDetectable(o, n) {
  let lo = 1e-6, hi = Math.max(1, o.SD);
  while (power(o, n, hi) < o.P && hi < 1e4) hi *= 2;
  for (let i = 0; i < 60 && hi - lo > 1e-7; i++) {
    const mid = (lo + hi) / 2;
    if (power(o, n, mid) >= o.P) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

// ---- inputs and URL state
export const ATTRITION = [
  { v: 0, label: "None" }, { v: 1 / 10, label: "1 in 10" }, { v: 1 / 7, label: "1 in 7" },
  { v: 1 / 5, label: "1 in 5" }, { v: 1 / 4, label: "1 in 4" }, { v: 1 / 3, label: "1 in 3" },
];
export const DEFAULTS = { mode: "need", E: 10, SD: 10.6, att: 2, P: 0.8, alpha: 0.05, sided: "two", design: "one", r: 1, n: 6 };
export const LIMITS = { E: [1, 30], SD: [2, 30], n: [2, 200] };

/** The options object the math functions take. */
export const opts = (s) => ({ E: s.E, SD: s.SD, attrition: ATTRITION[s.att].v, P: s.P, alpha: s.alpha, sided: s.sided, design: s.design, r: s.r });

export function parseState(search) {
  const p = new URLSearchParams(search);
  const s = { ...DEFAULTS };
  const num = (k, lo, hi, step) => {
    const v = Number(p.get(k));
    if (p.has(k) && Number.isFinite(v) && v >= lo && v <= hi) s[k] = Math.round(v / step) * step;
  };
  if (["need", "detect"].includes(p.get("mode"))) s.mode = p.get("mode");
  num("E", ...LIMITS.E, 0.5);
  num("SD", ...LIMITS.SD, 0.1);
  num("n", ...LIMITS.n, 1);
  const att = Number(p.get("att"));
  if (p.has("att") && Number.isInteger(att) && att >= 0 && att < ATTRITION.length) s.att = att;
  if (["0.7", "0.8", "0.9"].includes(p.get("P"))) s.P = Number(p.get("P"));
  if (["0.05", "0.1"].includes(p.get("alpha"))) s.alpha = Number(p.get("alpha"));
  if (p.get("sided") === "one") s.sided = "one";
  if (p.get("design") === "two") s.design = "two";
  if (["1", "2", "3"].includes(p.get("r"))) s.r = Number(p.get("r"));
  s.SD = Math.round(s.SD * 10) / 10;
  return s;
}

export function serializeState(s) {
  const p = new URLSearchParams();
  for (const k of Object.keys(DEFAULTS)) if (s[k] !== DEFAULTS[k]) p.set(k, String(s[k]));
  const q = p.toString();
  return q ? "?" + q : "";
}
