// Home upgrade calculator: pure functions over calculator.json (predicted energy use before and after an upgrade, from NREL
// ResStock 2025 R1, by Texas county, housing type, heating fuel and measure) and tariffs.json (DFW prices, each sourced and dated).

/** Expand calc.json's compact rows into objects with the source's field names. */
export function expand(calc) {
  const H = calc.housing_types.map((h) => h.key), F = calc.fuels.map((f) => f.key), M = calc.measures.map((m) => m.key);
  return calc.annual.map(([c, h, f, m, base_kwh, post_kwh, base_therms, post_therms, n, scope, low]) => ({
    fips: calc.counties[c][0], county: calc.counties[c][1], housing: H[h], fuel: F[f], measure: M[m],
    base_kwh, post_kwh, base_therms, post_therms, n, scope: scope || "county", low_sample: low === 1,
  }));
}
/** Monthly arrays for a row (NCTCOG only), or null. */
export const findMonthly = (calc, r) => calc.monthly[`${r.fips}|${r.housing}|${r.fuel}|${r.measure}`] || null;
/** Where the numbers come from, in words: "1,264 simulated homes in Dallas County" or the climate-zone fallback. */
export function basis(r) {
  const where = r.scope === "county" ? `${r.county} County` : r.scope.replace(/^climate zone (\S+) \(county had (\d+)\)$/,
    (_, z, k) => `Texas climate zone ${z} (${r.county} County had only ${k})`);
  return `${num(r.n)} simulated homes in ${where}`;
}

/** The row for one county (FIPS), housing type, heating fuel and measure, or null. */
export function findRow(annual, fips, housing, fuel, measure) {
  return annual.find((r) => r.fips === fips && r.housing === housing && r.fuel === fuel && r.measure === measure) || null;
}

/** Yearly change in use: positive = saved. Electricity in kWh, gas in therms and in billed Ccf. */
export function savings(row, thermsPerCcf) {
  const kwh = row.base_kwh - row.post_kwh, therms = row.base_therms - row.post_therms;
  return { kwh, therms, ccf: therms / thermsPerCcf };
}

// ---- dated tariff table (version 2): every rate is a list of periods with effective_from / effective_to (null = open)
/** Today's date as YYYY-MM-DD, in the reader's time zone. */
export const today = () => new Date().toLocaleDateString("en-CA");
/** The period of a rate in effect on date (YYYY-MM-DD). If none covers it (a monthly rate not yet loaded), the latest period,
 *  marked stale. */
export function periodAt(rate, date) {
  const p = rate.periods.find((x) => (!x.effective_from || x.effective_from <= date) && (!x.effective_to || date <= x.effective_to));
  if (p) return { ...p, stale: false };
  const last = [...rate.periods].sort((a, b) => (a.effective_from || "").localeCompare(b.effective_from || "")).pop();
  return { ...last, stale: true };
}
/** Every rate as one flat record (the rate's fields plus its period on date): what defaultPrices reads. */
export const ratesAt = (tariffs, date) => tariffs.rates.map((r) => ({ ...r, periods: undefined, ...periodAt(r, date) }));
/** What the as-of line says about Oncor and the gas cost on date. A one-month charge (such as December's) is shown as an
 *  add-on to the period before it. */
export function asOfParts(tariffs, date) {
  const rate = (id) => tariffs.rates.find((r) => r.id === id);
  const per = rate("elec_delivery_per_kwh").periods, cur = periodAt(rate("elec_delivery_per_kwh"), date);
  const days = cur.effective_from && cur.effective_to ? (Date.parse(cur.effective_to) - Date.parse(cur.effective_from)) / 864e5 : Infinity;
  const oneMonth = days < 31, i = per.findIndex((p) => p.effective_from === cur.effective_from);
  const shown = oneMonth && i > 0 ? per[i - 1] : cur, next = per.find((p) => p.effective_from && p.effective_from > date);
  const gas = periodAt(rate("gas_cost_per_ccf"), date);
  return { oncorFrom: shown.effective_from, oncorBase: periodAt(rate("elec_delivery_fixed"), date).effective_from,
    oneMonthCharge: oneMonth ? cur.effective_from : null, oncorNext: next ? next.effective_from : null,
    gasMonth: gas.effective_from, gasStale: gas.stale };
}
const dmy = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const my = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
export const fmtDay = dmy, fmtMonth = my;
/** The Oncor and gas-cost parts of the as-of line, in words. */
export function asOfText(parts) {
  const extra = [`base rates ${dmy(parts.oncorBase)}`];
  if (parts.oneMonthCharge) extra.push(`${my(parts.oneMonthCharge).split(" ")[0]} adds a one-month charge`);
  if (parts.oncorNext) extra.push(`the next change is on ${dmy(parts.oncorNext)}`);
  return { oncor: `${dmy(parts.oncorFrom)} (${extra.join("; ")})`,
    gas: `${my(parts.gasMonth)}${parts.gasStale ? " (latest available; refreshed monthly)" : ", refreshed monthly"}` };
}

/** The electricity record marked default: true (EIA Texas average since 2026-12-07, Jones: "EIA average, 16¢"). */
export const defaultElecId = (tariffs) => (tariffs.find((t) => t.default === true && t.unit === "cents/kWh") || { id: "elec_all_in_eia_texas" }).id;
/** Default prices from the tariff records, by id. gasArea: "dallas" or "midtex". */
export function defaultPrices(tariffs, gasArea = "dallas") {
  const v = (id) => tariffs.find((t) => t.id === id).value;
  return {
    planType: "all-in",                            // or "energy-only": then delivery is added to elecRate
    elecRate: v(defaultElecId(tariffs)),           // ¢/kWh: all-in (includes delivery) or, for an energy-only plan, the energy charge
    deliveryPerKwh: v("elec_delivery_per_kwh"),    // ¢/kWh
    deliveryFixed: v("elec_delivery_fixed"),       // $/month, never saved by an upgrade
    gasFixed: v(gasArea === "dallas" ? "gas_fixed_dallas" : "gas_fixed_midtex_cities"),   // $/month
    gasPerCcf: v(gasArea === "dallas" ? "gas_per_ccf_dallas" : "gas_per_ccf_midtex_cities"),
    gasCost: v("gas_cost_per_ccf"),                // $/Ccf
    thermsPerCcf: v("therms_per_ccf"),
    allElectric: false,                            // true only if the home gives up gas service entirely
  };
}

/** The price of one more kWh, in $/kWh. An all-in price already includes delivery. */
export const elecPerKwh = (p) => (p.planType === "energy-only" ? p.elecRate + p.deliveryPerKwh : p.elecRate) / 100;
/** The price of one more Ccf of gas, in $/Ccf (before franchise fees and taxes). */
export const gasPerCcf = (p) => p.gasPerCcf + p.gasCost;

/** Can the home give up gas service? Offered only for a gas-heated home getting a heat pump (the water heater and stove must
 *  go electric too). */
export const canGoAllElectric = (r) => r.fuel === "Natural Gas" && r.measure === "heat_pump";
/** Yearly bill change, positive = saved. total counts energy use only. fixed is the gas fixed charge a home giving up gas
 *  entirely would stop paying: shown apart, never added to total, because after a heat pump the water heater and stove still
 *  burn gas and the electricity replacing it is not modelled (owner's rule, 2026-12-07). The electric fixed charge is never saved. */
export function billChange(row, p) {
  const s = savings(row, p.thermsPerCcf);
  const elec = s.kwh * elecPerKwh(p);
  const gas = s.ccf * gasPerCcf(p);
  const fixed = p.allElectric && canGoAllElectric(row) ? p.gasFixed * 12 : 0;
  return { ...s, elec, gas, fixed, total: elec + gas };
}

// ---- formatting
export const num = (v, d = 0) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
/** "$729 a year saved" style: whole dollars with the sign as words. */
export const usd = (v) => (v < 0 ? "−$" : "$") + num(Math.abs(Math.round(v)));
export const signed = (v, unit, d = 0) => (Math.abs(v) < 0.5 * 10 ** -d ? `no change` : `${v > 0 ? "saves" : "adds"} ${num(Math.abs(v), d)} ${unit}`);

// ---- URL state (prices are not in the URL: they reset to the dated defaults)
export const DEFAULTS = { fips: "48113", housing: "single_family_detached", fuel: "Natural Gas", measure: "weatherization", gas: "",
  solar: "", kw: "6", batt: "0" };
export function parseState(search, known) {
  const p = new URLSearchParams(search), s = { ...DEFAULTS };
  for (const k of ["fips", "housing", "fuel", "measure"]) { const v = p.get(k); if (v && (!known || known[k].has(v))) s[k] = v; }
  if (["dallas", "midtex"].includes(p.get("gas"))) s.gas = p.get("gas");
  if (p.get("solar") === "1") s.solar = "1";
  const kw = Number(p.get("kw"));
  if (p.has("kw") && kw >= 4 && kw <= 10 && Math.round(kw * 2) === kw * 2) s.kw = String(kw);
  if (p.get("batt") === "13.5") s.batt = "13.5";
  return s;
}
export function serializeState(s) {
  const p = new URLSearchParams();
  for (const k of Object.keys(DEFAULTS)) if (s[k] !== DEFAULTS[k]) p.set(k, s[k]);
  const q = p.toString();
  return q ? "?" + q : "";
}
// ---- rooftop solar (NREL PVWatts v8 against ResStock loads; single-family detached homes in the 16 NCTCOG counties)
/** The engine's results for this home after the chosen upgrade at each size it ran (4, 6, 8, 10 kW), or null where solar is
 *  not estimated. */
export function solarCase(solar, fips, housing, fuel, measure, battery) {
  const a = solar && housing === "single_family_detached" && solar.examples[`${fips}|${fuel}|${measure}|${battery}`];
  return a ? a.map(([kw, load, pv, used, exported, gridAfter, share]) => ({ kw, load, pv, used, exported, gridAfter, share })) : null;
}
/** One size's result, or null. */
export const solarExample = (solar, fips, housing, fuel, measure, battery, kw = 6) =>
  (solarCase(solar, fips, housing, fuel, measure, battery) || []).find((x) => x.kw === kw) || null;
/** A system of kw kilowatts (4 to 10). Exact at the sizes the engine ran; in between, output, home use and export are
 *  interpolated linearly between the two nearest sizes, and battery losses are what is left. */
export function solarEstimate(cases, kw) {
  const k = Math.min(Math.max(kw, cases[0].kw), cases[cases.length - 1].kw);
  const hi = cases.find((x) => x.kw >= k), lo = [...cases].reverse().find((x) => x.kw <= k);
  const t = hi.kw === lo.kw ? 0 : (k - lo.kw) / (hi.kw - lo.kw), mix = (f) => lo[f] + (hi[f] - lo[f]) * t;
  const pv = mix("pv"), used = mix("used"), exported = mix("exported");
  return { kw: k, pv, used, exported, lost: Math.max(0, pv - used - exported), load: lo.load, gridAfter: lo.load - used,
    exact: lo.kw === hi.kw, between: [lo.kw, hi.kw] };
}
/** Yearly savings with solar, positive = saved. solar: what the panels save on top of the upgrade (energy no longer bought, plus
 *  any export credit). total: the upgrade and solar together, against the home before either. Savings only: no system cost. */
export function solarBill(row, est, p, creditCents = 0) {
  const price = elecPerKwh(p), credit = est.exported * creditCents / 100;
  const s = savings(row, p.thermsPerCcf);
  const elec = (row.base_kwh - est.gridAfter) * price, gas = s.ccf * gasPerCcf(p);
  return { solar: est.used * price + credit, credit, elec, gas, total: elec + gas + credit };
}

/** Atmos rate area to suggest: the City of Dallas rate for Dallas County, otherwise the other Mid-Tex cities' rate. */
export const suggestedGasArea = (fips) => (fips === "48113" ? "dallas" : "midtex");
