// Power plant end-of-life forecast: pure functions over fleet.json (one MW series per case, zone, county, technology),
// transformers.json (estimated), repower.json (wind repowering) and tonnes.json (materials, by weather zone).
// Data: SEAR Lab end-of-life model (preliminary), from EIA-860 (2025), observed retirement ages and published sources.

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
  OUT_OF_STATE: "Outside Texas (Kiamichi gas plant, Oklahoma)",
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
  { key: "substation", label: "Transmission substation (ERCOT-wide only)", long: "Transmission substation transformers, 69 kV and up" },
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
  // TX: county names EIA-860 left unmatched; OUT_OF_STATE: one Oklahoma county. Both stay out of the county list.
  const c = new Set(rows.filter((r) => r.z !== "TX" && r.z !== "OUT_OF_STATE").map((r) => r.c).filter(Boolean));
  const z = new Set(rows.map((r) => r.z));
  return { zones: Object.keys(ZONES).filter((k) => z.has(k)), counties: [...c].sort((a, b) => a.localeCompare(b)) };
}

/** Wind repowering (new blades, hubs and nacelles on old towers): MW and turbines per year, for a case and area. */
export function aggregateRepower(rdata, caseKey, area) {
  const len = rdata.years.length, mw = new Array(len).fill(0), turbines = new Array(len).fill(0);
  rdata.rows.forEach((row, i) => {
    if (!inArea(row, area)) return;
    for (let y = 0; y < len; y++) { mw[y] += rdata.mw[caseKey][i][y]; turbines[y] += rdata.turbines[caseKey][i][y]; }
  });
  return { years: rdata.years, mw, turbines };
}

export const MATERIALS = {
  concrete: "Concrete", steel: "Steel", glass: "Glass", blade_composite: "Blade composite (glass fibre and resin)",
  electrical_steel: "Electrical steel", cast_iron: "Cast iron", aluminium: "Aluminum", mineral_oil: "Transformer oil",
  plastics: "Plastics", copper: "Copper", battery_cells: "Battery cells", enclosure_and_bos: "Battery enclosures and other parts",
  silicon: "Silicon", paper_pressboard: "Paper and pressboard (transformer insulation)", chromium: "Chromium", nickel: "Nickel",
  lead: "Lead", neodymium: "Neodymium", silver: "Silver", dysprosium: "Dysprosium", cobalt: "Cobalt", graphite: "Graphite",
  lithium: "Lithium", manganese: "Manganese", molybdenum: "Molybdenum",
  steel_and_alloys: "Steel and alloys (simple-cycle gas turbines)", steel_and_cast_iron: "Steel and cast iron (gas engines)",
  container_shell_and_wood: "Battery containers (shell and wood)", stainless_steel: "Stainless steel (battery enclosures)",
  electronics: "Electronics (battery enclosures)", gypsum_board: "Gypsum board (battery enclosures)",
  busbars_al_cu: "Busbars, aluminum and copper (battery enclosures)", cables: "Cables (battery enclosures)",
  coolant: "Coolant (battery enclosures)", other: "Other (battery enclosures)", battery_modules: "EV battery pack modules",
};
export const materialName = (m) => MATERIALS[m] || m.replace(/_/g, " ");

/** Tonnes by material for a case and a weather zone ("" = all of ERCOT). Rows `within` another material (cell minerals
 *  within battery_cells) are returned apart in `within` and are never part of `materials`. Each entry: {m, low, t, high}
 *  as 25-year series. Sorted by 2026–2050 central tonnes, largest first. */
export function aggregateTonnes(tdata, caseKey, zone) {
  const len = tdata.years.length, acc = { main: {}, within: {} };
  tdata.rows.forEach((row, i) => {
    if (zone ? row.z !== zone : row.z === EV_ZONE) return;  // "" = all of ERCOT, which leaves out the statewide EV packs
    const box = row.w ? acc.within : acc.main;
    const e = (box[row.m] ||= { m: row.m, low: new Array(len).fill(0), t: new Array(len).fill(0), high: new Array(len).fill(0) });
    for (let y = 0; y < len; y++) { e.low[y] += tdata.low[caseKey][i][y]; e.t[y] += tdata.t[caseKey][i][y]; e.high[y] += tdata.high[caseKey][i][y]; }
  });
  const tot = (e) => e.t.reduce((s, v) => s + v, 0);
  const sorted = (o) => Object.values(o).sort((a, b) => tot(b) - tot(a));
  return { years: tdata.years, materials: sorted(acc.main), within: sorted(acc.within) };
}

/** Tonnes rows with this zone are Texas EV battery packs: statewide, not ERCOT, never on the zone list or in ERCOT's tonnes. */
export const EV_ZONE = "TEXAS";

/** Texas light-duty EV battery packs (statewide, ev.json): retired GWh and vehicles per year by drivetrain, GWh still in
 *  service, retired GWh by chemistry, and ERCOT grid battery GWh for scale. */
export function aggregateEV(edata, caseKey) {
  const len = edata.years.length, tot = new Array(len).fill(0), veh = new Array(len).fill(0);
  for (const d of edata.drives) for (let y = 0; y < len; y++) { tot[y] += edata.gwh[caseKey][d][y]; veh[y] += edata.n[caseKey][d][y]; }
  return { years: edata.years, by: edata.gwh[caseKey], n: edata.n[caseKey], total: tot, vehicles: veh,
    inService: edata.in_service_gwh[caseKey], inServiceN: edata.in_service_n[caseKey], chem: edata.chem_gwh[caseKey], grid: edata.grid_gwh[caseKey] };
}

/** The weather zone tonnes can show for an area: tonnes are by zone, so a county shows all of ERCOT. */
export const tonnesZone = (area) => (area.startsWith("z:") ? area.slice(2) : "");

// ---- formatting
export const mw = (v) => Math.round(v).toLocaleString("en-US") + " MW";
export const pct = (v) => Math.round(100 * v) + "%";
/** "about 129,000" style rounding for prose: thousands from 10,000 up, hundreds from 1,000. */
export function about(v) {
  const step = v >= 10000 ? 1000 : v >= 1000 ? 100 : v >= 100 ? 10 : 1;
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
