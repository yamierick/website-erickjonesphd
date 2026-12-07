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
export const DEFAULTS = { fips: "48113", housing: "single_family_detached", fuel: "Natural Gas", measure: "weatherization", gas: "" };
export function parseState(search, known) {
  const p = new URLSearchParams(search), s = { ...DEFAULTS };
  for (const k of ["fips", "housing", "fuel", "measure"]) { const v = p.get(k); if (v && (!known || known[k].has(v))) s[k] = v; }
  if (["dallas", "midtex"].includes(p.get("gas"))) s.gas = p.get("gas");
  return s;
}
export function serializeState(s) {
  const p = new URLSearchParams();
  for (const k of Object.keys(DEFAULTS)) if (s[k] !== DEFAULTS[k]) p.set(k, s[k]);
  const q = p.toString();
  return q ? "?" + q : "";
}
/** Atmos rate area to suggest: the City of Dallas rate for Dallas County, otherwise the other Mid-Tex cities' rate. */
export const suggestedGasArea = (fips) => (fips === "48113" ? "dallas" : "midtex");
