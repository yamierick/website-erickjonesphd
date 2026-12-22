// Energy burden screen: pure functions (no DOM), tested in the builder repo.
// Data: tracts.json, one record per Texas census tract (fields listed in its "fields" block).

/** The four map measures. breaks are the upper bounds of every class but the last. */
export const METRICS = {
  burden: {
    label: "Share of income spent on home energy",
    short: "Energy burden",
    key: "eb", ramp: "warm",
    breaks: [0.04, 0.06, 0.08, 0.10, 0.12],
    fmt: (v) => pct(v),
    legend: ["under 4%", "4–6%", "6–8%", "8–10%", "10–12%", "12% or more"],
  },
  above6: {
    label: "Low-income households spending more than 6%",
    short: "Households above 6%",
    key: "a6", ramp: "warm",
    breaks: [100, 200, 400, 600],
    fmt: (v) => num(v),
    legend: ["under 100", "100–199", "200–399", "400–599", "600 or more"],
  },
  weatherize: {
    label: "Yearly savings from weatherizing a low-income home",
    short: "Weatherization savings",
    key: "wx", ramp: "cool",
    breaks: [200, 300, 400, 500],
    fmt: (v) => usd(v),
    legend: ["under $200", "$200–299", "$300–399", "$400–499", "$500 or more"],
  },
  heatpump: {
    label: "Yearly savings from a heat pump in a low-income home",
    short: "Heat pump savings",
    key: "hp", ramp: "cool",
    breaks: [200, 300, 400, 500],
    fmt: (v) => usd(v),
    legend: ["under $200", "$200–299", "$300–399", "$400–499", "$500 or more"],
  },
  transport: {
    label: "Transportation cost for a modelled family at 80% of area median income",
    short: "Transportation, family at 80% AMI",
    key: "tf", ramp: "warm", transport: true,
    breaks: [0.20, 0.25, 0.30, 0.35],
    fmt: (v) => pct(v),
    legend: ["under 20%", "20–25%", "25–30%", "30–35%", "35% or more"],
  },
  transportSP: {
    label: "Transportation cost for a modelled single parent at 50% of area median income",
    short: "Transportation, single parent at 50% AMI",
    key: "ts", ramp: "warm", transport: true,
    breaks: [0.30, 0.35, 0.40, 0.45],
    fmt: (v) => pct(v),
    legend: ["under 30%", "30–35%", "35–40%", "40–45%", "45% or more"],
  },
  homePlus: {
    label: "Home energy burden of low-income households (2022) + transportation share for a modelled family at 80% of area median income",
    short: "Home + transportation",
    key: "ht", ramp: "warm", transport: true,
    breaks: [0.25, 0.30, 0.35, 0.40],
    fmt: (v) => pct(v),
    legend: ["under 25%", "25–30%", "30–35%", "35–40%", "40% or more"],
  },
};
export const METRIC_KEYS = Object.keys(METRICS);
export const VIEWS = { texas: "All of Texas", nctcog: "North Texas (16 counties)" };

/** Class index of a value for a metric, or -1 when the tract has no value. */
export function classOf(metric, v) {
  if (v == null) return -1;
  const b = METRICS[metric].breaks;
  let i = 0;
  while (i < b.length && v >= b[i]) i++;
  return i;
}

/** Totals for a set of tracts. Energy burden is total spending over total income of low-income households (sum
 *  of ec over sum of ic), the source's one definition for tracts, neighborhoods, counties and regions. Savings are
 *  weighted by low-income households; the modelled transportation shares by all households (as the source's headline
 *  figures are). Home + transportation is that burden plus the transportation share weighted by low-income households. */
export function summarize(tracts) {
  let hh = 0, li = 0, a6 = 0, tc = 0, ebW = 0, ebN = 0, wxW = 0, wxN = 0, hpW = 0, hpN = 0;
  let tfW = 0, tfN = 0, tsW = 0, tsN = 0, tkW = 0, tkN = 0, ltW = 0, ltN = 0;
  for (const t of tracts) {
    hh += t.hh; li += t.li; a6 += t.a6; tc += t.tc;
    ebW += t.ec; ebN += t.ic;
    if (t.wx != null) { wxW += t.wx * t.li; wxN += t.li; }
    if (t.hp != null) { hpW += t.hp * t.li; hpN += t.li; }
    if (t.tf != null) { tfW += t.tf * t.hh; tfN += t.hh; }
    if (t.ts != null) { tsW += t.ts * t.hh; tsN += t.hh; }
    if (t.tk != null) { tkW += t.tk * t.hh; tkN += t.hh; }
    if (t.ht != null) { ltW += t.tf * t.li; ltN += t.li; }
  }
  return {
    tracts: tracts.length, households: hh, lowIncome: li, above6: a6, taxCredit: tc,
    burden: ebN ? ebW / ebN : null,
    weatherize: wxN ? wxW / wxN : null,
    heatpump: hpN ? hpW / hpN : null,
    above6Share: li ? a6 / li : null,
    transport: tfN ? tfW / tfN : null, transportSP: tsN ? tsW / tsN : null,
    transportCost: tkN ? tkW / tkN : null, homePlus: ltN && ebN ? ebW / ebN + ltW / ltN : null,
  };
}

/** Which tracts a view covers: all of Texas, NCTCOG, or one county. */
export function inView(tracts, view, county) {
  if (county) return tracts.filter((t) => t.c === county);
  if (view === "nctcog") return tracts.filter((t) => t.n === 1);
  return tracts;
}

/** Counties sorted by name, with their low-income households above 6%. */
export function counties(tracts) {
  const m = new Map();
  for (const t of tracts) m.set(t.c, (m.get(t.c) || 0) + t.a6);
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, above6]) => ({ name, above6 }));
}

/** Counties with the most low-income households above 6%. */
export function topCounties(tracts, k = 5) {
  return counties(tracts).sort((a, b) => b.above6 - a.above6).slice(0, k);
}

/** Block-group housing measures (ACS 2020–2024 5-year, 10 Dallas–Fort Worth core counties), plus apartment complexes
 *  from the Tarrant, Dallas and Johnson appraisal districts. Block groups carry no energy burden of their own (DOE LEAD is by tract). */
const SHARE5 = ["under 20%", "20–40%", "40–60%", "60–80%", "80% or more"];
export const BG_METRICS = {
  rs: { label: "Households that rent", short: "Renters", kind: "share", breaks: [0.2, 0.4, 0.6, 0.8], legend: SHARE5 },
  a5: { label: "Homes in buildings with 5 or more units", short: "Homes in 5+ unit buildings", kind: "share", breaks: [0.2, 0.4, 0.6, 0.8], legend: SHARE5 },
  b8: { label: "Homes built before 1980", short: "Built before 1980", kind: "share", breaks: [0.2, 0.4, 0.6, 0.8], legend: SHARE5 },
  eh: { label: "Homes heated with electricity", short: "Electric heat", kind: "share", breaks: [0.2, 0.4, 0.6, 0.8], legend: SHARE5 },
  pv: { label: "People below 200% of the poverty line", short: "Below 200% of poverty", kind: "share", breaks: [0.1, 0.2, 0.3, 0.4],
    legend: ["under 10%", "10–20%", "20–30%", "30–40%", "40% or more"] },
  mi: { label: "Median household income", short: "Median income", kind: "usd", breaks: [50000, 75000, 100000, 150000],
    legend: ["under $50,000", "$50,000–74,999", "$75,000–99,999", "$100,000–149,999", "$150,000 or more"] },
  ap: { label: "Apartment complexes (Tarrant, Dallas and Johnson appraisal districts)", short: "Apartment complexes", kind: "count", breaks: [1, 2, 4, 7],
    legend: ["none", "1", "2–3", "4–6", "7 or more"] },
};
export const BG_KEYS = Object.keys(BG_METRICS);

/** A block group's value for a measure. status: "ok", "caution" (show with a marker), "withheld" (too uncertain at this
 *  scale; never shown as zero), "nodata", or "notcovered" (apartments outside Tarrant, Dallas and Johnson counties: not covered yet, not zero). */
export function bgValue(b, k) {
  if (k === "ap") {
    if (!b.ap) return { v: null, moe: null, status: "notcovered" };
    return { v: b.ap[0], moe: null, status: b.ap[0] == null ? "nodata" : "ok" };
  }
  const [v, moe, r] = b[k];
  if (r === 0) return { v: null, moe: null, status: "withheld" };
  if (v == null) return { v: null, moe: null, status: "nodata" };
  return { v, moe, status: r === 1 ? "caution" : "ok" };
}

/** Colour class (0–4) of a block group for a measure, or -1 when there is no value to colour. */
export function bgClass(k, b) {
  const { v } = bgValue(b, k);
  if (v == null) return -1;
  const br = BG_METRICS[k].breaks;
  let i = 0;
  while (i < br.length && v >= br[i]) i++;
  return i;
}

/** A measure's value with its 90% margin: "15.5% ± 12.8 points", "$127,920 ± $30,760", "3". */
export function bgFmt(k, v, moe) {
  if (v == null) return "no data";
  const kind = BG_METRICS[k].kind;
  if (kind === "share") return pct(v) + (moe != null ? ` ± ${(100 * moe).toFixed(1)} points` : "");
  if (kind === "usd") return usd(v) + (moe != null ? ` ± ${usd(moe)}` : "");
  return num(v);
}

// ---- URL state: ?view=texas|nctcog&show=burden|above6|weatherize|heatpump&county=Name&tract=GEOID&lihtc=1
//      &nb=1 (neighborhood areas) &prop=<tax-credit property id> &area=<neighborhood area id> &place=<search label>
//      &bg=1 (block groups) &bgm=<block-group measure> &bgid=<block group GEOID>
// prop, area and place are checked against their layers after those load.
export const DEFAULTS = { view: "texas", show: "burden", county: "", tract: "", lihtc: false, nb: false, prop: "", area: "", place: "", bg: false, bgm: "rs", bgid: "" };

export function parseState(search, countyNames = null, tractIds = null) {
  const p = new URLSearchParams(search);
  const s = { ...DEFAULTS };
  if (p.get("view") in VIEWS) s.view = p.get("view");
  if (p.get("show") in METRICS) s.show = p.get("show");
  const c = p.get("county") || "";
  if (c && (!countyNames || countyNames.has(c))) s.county = c;
  const t = p.get("tract") || "";
  if (/^48\d{9}$/.test(t) && (!tractIds || tractIds.has(t))) s.tract = t;
  s.lihtc = p.get("lihtc") === "1";
  s.nb = p.get("nb") === "1";
  const pr = p.get("prop") || "";
  if (/^[A-Za-z0-9-]{3,24}$/.test(pr)) { s.prop = pr; s.lihtc = true; }
  const ar = p.get("area") || "";
  if (/^[a-z_]+:\d+$/.test(ar)) { s.area = ar; s.nb = true; }
  const pl = p.get("place") || "";
  if (pl && pl.length <= 80) s.place = pl;
  s.bg = p.get("bg") === "1";
  if (BG_KEYS.includes(p.get("bgm"))) s.bgm = p.get("bgm");
  const bi = p.get("bgid") || "";
  if (/^48\d{10}$/.test(bi)) { s.bgid = bi; s.bg = true; }
  return s;
}

export function serializeState(s) {
  const p = new URLSearchParams();
  if (s.view !== DEFAULTS.view) p.set("view", s.view);
  if (s.show !== DEFAULTS.show) p.set("show", s.show);
  if (s.county) p.set("county", s.county);
  if (s.tract) p.set("tract", s.tract);
  if (s.lihtc) p.set("lihtc", "1");
  if (s.nb) p.set("nb", "1");
  if (s.prop) p.set("prop", s.prop);
  if (s.area) p.set("area", s.area);
  if (s.place) p.set("place", s.place);
  if (s.bg) p.set("bg", "1");
  if (s.bgm !== DEFAULTS.bgm) p.set("bgm", s.bgm);
  if (s.bgid) p.set("bgid", s.bgid);
  const q = p.toString();
  return q ? "?" + q : "";
}

// ---- formatting
export function pct(v, d = 1) { return v == null ? "no data" : (100 * v).toFixed(d) + "%"; }
export function num(v) { return v == null ? "no data" : Math.round(v).toLocaleString("en-US"); }
export function usd(v) { return v == null ? "no data" : "$" + Math.round(v).toLocaleString("en-US"); }
/** Round a large count for prose: 4,168,807 -> "4.2 million"; 472,564 -> "473,000". */
export function about(v) {
  if (v >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, "") + " million";
  if (v >= 1e4) return (Math.round(v / 1000) * 1000).toLocaleString("en-US");
  return Math.round(v).toLocaleString("en-US");
}
