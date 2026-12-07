// Power plant end-of-life forecast: pure functions over fleet.json (one MW series per case, zone, county, technology).
// Data: SEAR Lab fleet end-of-life model v0.1 (preliminary), from EIA-860 (2025) and published lifetimes.

/** Technology groups, in stacking order (bottom first). */
export const GROUPS = [
  { key: "gas", label: "Gas", techs: ["CCGT", "OCGT", "gas_steam", "gas_engine"] },
  { key: "coal", label: "Coal", techs: ["coal"] },
  { key: "nuclear", label: "Nuclear", techs: ["nuclear"] },
  { key: "wind", label: "Wind", techs: ["onwind"] },
  { key: "solar", label: "Solar", techs: ["solar"] },
  { key: "battery", label: "Batteries", techs: ["battery"] },
  { key: "other", label: "Other (incl. flywheels)", techs: ["oil", "hydro", "biomass", "other"] },
];
const GROUP_OF = Object.fromEntries(GROUPS.flatMap((g) => g.techs.map((t) => [t, g.key])));
export const groupOf = (tech) => GROUP_OF[tech] || "other";

export const ZONES = {
  COAST: "Coast", EAST: "East", FWEST: "Far West", NCENT: "North Central", NORTH: "North", SCENT: "South Central",
  SOUTH: "South", WEST: "West", PANHANDLE: "Panhandle (ERCOT-connected)", SE_TEXAS: "Southeast Texas", TX: "Unassigned zone",
};
export const CASES = [
  { key: "early", label: "Shorter lives" },
  { key: "central", label: "Middle" },
  { key: "late", label: "Longer lives" },
];

/** Does a data row fall in the chosen area? area: "" (all), "z:<ZONE>" or "c:<County>". */
export function inArea(row, area) {
  if (!area) return true;
  const [k, v] = [area.slice(0, 1), area.slice(2)];
  return k === "z" ? row.z === v : k === "c" ? row.c === v : false;
}

/** MW per year by technology group, and the total, for a case and area. */
export function aggregate(data, caseKey, area) {
  const n = data.years.length;
  const by = Object.fromEntries(GROUPS.map((g) => [g.key, new Array(n).fill(0)]));
  const mwh = new Array(n).fill(0);
  data.rows.forEach((row, i) => {
    if (!inArea(row, area)) return;
    const s = data.mw[caseKey][i], g = by[groupOf(row.t)];
    for (let y = 0; y < n; y++) g[y] += s[y];
    const e = data.mwh[caseKey][String(i)];
    if (e) for (let y = 0; y < n; y++) mwh[y] += e[y];
  });
  const total = new Array(n).fill(0);
  for (const g of GROUPS) for (let y = 0; y < n; y++) total[y] += by[g.key][y];
  return { years: data.years, by, total, mwh };
}

export const cumulative = (arr) => { let s = 0; return arr.map((v) => (s += v)); };
const sum = (a) => a.reduce((s, v) => s + v, 0);

/** Headline numbers for an aggregate. */
export function summarize(agg) {
  const total = sum(agg.total);
  let peak = 0;
  agg.total.forEach((v, i) => { if (v > agg.total[peak]) peak = i; });
  const shares = GROUPS.map((g) => ({ key: g.key, label: g.label, mw: sum(agg.by[g.key]) }))
    .map((s) => ({ ...s, share: total ? s.mw / total : 0 })).sort((a, b) => b.mw - a.mw);
  return {
    total, perYear: total / agg.years.length, peakYear: agg.years[peak], peakMW: agg.total[peak],
    shares, storageMWh: sum(agg.mwh),
  };
}

// ---- transformers (estimated): transformers.json, one count and one MVA series per (class, zone, county) row
export const TCLASSES = [
  { key: "distribution", label: "Distribution", long: "Distribution transformers (on poles and pads, serving customers)" },
  { key: "plant_padmount", label: "Pad-mount, in wind, solar and battery plants", long: "Pad-mount transformers inside wind, solar and battery plants" },
  { key: "plant_power", label: "Step-up and main, at power plants", long: "Step-up and main power transformers at power plants" },
];

/** Estimated transformers per year (count and MVA) by class, for a case and area. */
export function aggregateTransformers(tdata, caseKey, area) {
  const len = tdata.years.length;
  const n = Object.fromEntries(TCLASSES.map((k) => [k.key, new Array(len).fill(0)]));
  const mva = Object.fromEntries(TCLASSES.map((k) => [k.key, new Array(len).fill(0)]));
  tdata.rows.forEach((row, i) => {
    if (!inArea(row, area)) return;
    const a = tdata.n[caseKey][i], b = tdata.mva[caseKey][i];
    for (let y = 0; y < len; y++) { n[row.k][y] += a[y]; mva[row.k][y] += b[y]; }
  });
  return { years: tdata.years, n, mva };
}

/** Areas that have any data: zones (in ZONES order) and counties (A to Z), over one or more data files. */
export function areas(...files) {
  const rows = files.filter(Boolean).flatMap((d) => d.rows);
  const z = new Set(rows.map((r) => r.z)), c = new Set(rows.filter((r) => r.z !== "TX").map((r) => r.c).filter(Boolean));  // TX rows: county names EIA-860 left unmatched
  return { zones: Object.keys(ZONES).filter((k) => z.has(k)), counties: [...c].sort((a, b) => a.localeCompare(b)) };
}

// ---- formatting
export const mw = (v) => Math.round(v).toLocaleString("en-US") + " MW";
export const pct = (v) => Math.round(100 * v) + "%";
/** "about 110,000" style rounding for prose. */
export function about(v) {
  const step = v >= 50000 ? 10000 : v >= 5000 ? 1000 : v >= 1000 ? 100 : v >= 100 ? 10 : 1;
  return (Math.round(v / step) * step).toLocaleString("en-US");
}
export const areaName = (area) => !area ? "all of ERCOT" : area.startsWith("z:") ? `the ${ZONES[area.slice(2)] || area.slice(2)} weather zone` : `${area.slice(2)} County`;

// ---- URL state
export const DEFAULTS = { case: "central", area: "", view: "year", year: 0 };
export function parseState(search, known) {
  const p = new URLSearchParams(search);
  const s = { ...DEFAULTS };
  if (CASES.some((c) => c.key === p.get("case"))) s.case = p.get("case");
  const a = p.get("area");
  if (a && (!known || known.has(a))) s.area = a;
  if (p.get("view") === "total") s.view = "total";
  const y = Number(p.get("year"));
  if (Number.isInteger(y) && y >= 2026 && y <= 2050) s.year = y;
  return s;
}
export function serializeState(s) {
  const p = new URLSearchParams();
  for (const k of Object.keys(DEFAULTS)) if (s[k] !== DEFAULTS[k]) p.set(k, String(s[k]));
  const q = p.toString();
  return q ? "?" + q : "";
}
