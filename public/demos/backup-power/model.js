// Backup power screen: pure functions over facilities.json (the 16 NCTCOG counties, the default view) and facilities_texas.json
// (all 254 counties, loaded when picked). One record per critical facility.
// Data: SEAR Lab backup power screen (DFW GIS chat). Short keys are listed in the builder's convert.py.

/** Map colour classes: the facility's census tract on the CDC/ATSDR Social Vulnerability Index (percentile, 0–100). */
export const SVI_CLASSES = [
  { max: 25, label: "0–25 (least vulnerable quarter)" },
  { max: 50, label: "25–50" },
  { max: 75, label: "50–75" },
  { max: 100.01, label: "75–100 (most vulnerable quarter)" },
];
export const sviClass = (v) => (v == null ? -1 : SVI_CLASSES.findIndex((c) => v < c.max));
/** "Most vulnerable quarter of tracts": SVI percentile of 75 or more, as the source flags it (mq) from unrounded values. */
export const TOP_QUARTER = 75;

export const SORTS = {
  v: { label: "Social vulnerability (highest first)", key: (f) => f.v },
  ol: { label: "Longest outage in the county", key: (f) => f.ol },
  oh: { label: "Outage hours a year in the county", key: (f) => f.oh },
  kw: { label: "Critical load (largest first)", key: (f) => f.kw },
};

/** Facilities matching the filters. s: {kind: "" or kind index as string, county, top, q (name search)}. */
export function filterFacilities(list, s) {
  const k = s.kind === "" ? -1 : Number(s.kind), q = (s.q || "").trim().toLowerCase();
  return list.filter((f) => (k < 0 || f.k === k) && (!s.county || f.co === s.county) && (!s.top || f.mq === 1)
    && (!q || f.nm.toLowerCase().includes(q) || (f.ci || "").toLowerCase().includes(q)));
}

/** Sorted copy: largest first on one column, unknowns last, then by name. No composite score.
 *  On the outage columns, approximate county readings (ap: capped at the county's customer total) come after measured ones,
 *  so they are never at the top of the list (DFW GIS chat, 2026-12-07). */
export function sortFacilities(list, sort) {
  const key = (SORTS[sort] || SORTS.v).key, outage = sort === "oh" || sort === "ol";
  const tier = (f, x) => (x == null ? 2 : outage && f.ap ? 1 : 0);
  return [...list].sort((a, b) => {
    const x = key(a), y = key(b), ta = tier(a, x), tb = tier(b, y);
    if (ta !== tb) return ta - tb;
    if (ta === 2) return a.nm.localeCompare(b.nm);
    return y - x || a.nm.localeCompare(b.nm);
  });
}

/** Ozone nonattainment areas by county (EPA Green Book, current to 30 November 2026; the record's oz flag says whether). */
const OZONE = { "Dallas–Fort Worth": ["Collin", "Dallas", "Denton", "Ellis", "Johnson", "Kaufman", "Parker", "Rockwall", "Tarrant", "Wise"],
  "Houston–Galveston–Brazoria": ["Brazoria", "Chambers", "Fort Bend", "Galveston", "Harris", "Liberty", "Montgomery", "Waller"],
  "San Antonio": ["Bexar"], "El Paso": ["El Paso"] };
export const ozoneArea = (county) => Object.keys(OZONE).find((a) => OZONE[a].includes(county)) || null;

/** Counts and sums for a set of facilities. Dollar sums cover only facilities with an estimate. */
export function summarize(list, nKinds = 8) {
  const byKind = new Array(nKinds).fill(0);
  let top = 0, priced = 0, lo = 0, hi = 0, grant = 0, load = 0;
  for (const f of list) {
    byKind[f.k]++;
    if (f.mq === 1) top++;
    if (f.lo != null && f.hi != null) { priced++; lo += f.lo; hi += f.hi; }
    if (f.gm != null) grant += f.gm;
    if (f.kw != null) load++;
  }
  return { n: list.length, byKind, top, priced, costLow: lo, costHigh: hi, grantMax: grant, withLoad: load };
}

// ---- formatting
export const num = (v) => Math.round(v).toLocaleString("en-US");
/** Dollars: "$959,000", "$1.13 million", "$412 million", "$1.22 billion". Trailing zeros are trimmed only after a decimal point
 *  (the old one-line rule turned $1,190 million into "$119 million"). */
const trim = (x) => x.replace(/\.0+$|(\.\d*?)0+$/, "$1");
export function usd(v) {
  if (v == null) return "–";
  if (v >= 1e9) return "$" + trim((v / 1e9).toFixed(2)) + " billion";
  if (v >= 1e6) return "$" + (v >= 1e8 ? String(Math.round(v / 1e6)) : trim((v / 1e6).toFixed(2))) + " million";
  return "$" + (Math.round(v / 1000) * 1000).toLocaleString("en-US");
}
export const costRange = (f) => (f.lo == null || f.hi == null ? "cost not estimated yet" : `${usd(f.lo)}–${usd(f.hi)}`);
export const load = (f) => (f.kw == null ? "not estimated" : `${num(f.kw)} kW`);

// ---- URL state
/** view: "" = the 16 NCTCOG counties (default), "tx" = all of Texas. */
export const VIEWS = { "": "North Central Texas (16 NCTCOG counties)", tx: "All of Texas (254 counties)" };
export const DEFAULTS = { view: "", kind: "", county: "", top: false, sort: "v", id: "" };
export function parseState(search, counties, ids, nKinds = 8) {
  const p = new URLSearchParams(search), s = { ...DEFAULTS };
  if (p.get("view") === "tx") s.view = "tx";
  const k = p.get("kind");
  if (k != null && /^\d+$/.test(k) && Number(k) < nKinds) s.kind = k;
  const c = p.get("county");
  if (c && (!counties || counties.has(c))) s.county = c;
  if (p.get("top") === "1") s.top = true;
  if (p.get("sort") in SORTS) s.sort = p.get("sort");
  const id = p.get("id");
  if (id && /^[a-z_]+:[\w.-]+$/i.test(id) && (!ids || ids.has(id))) s.id = id;
  return s;
}
export function serializeState(s) {
  const p = new URLSearchParams();
  for (const k of Object.keys(DEFAULTS)) {
    if (s[k] === DEFAULTS[k]) continue;
    p.set(k, typeof s[k] === "boolean" ? (s[k] ? "1" : "0") : String(s[k]));
  }
  const q = p.toString();
  return q ? "?" + q : "";
}
