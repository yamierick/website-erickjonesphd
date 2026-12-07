// Home upgrade calculator: inputs, readout and the monthly charts. All math is in model.js and runs in the browser.
import { today, ratesAt, asOfParts, asOfText, fmtDay, fmtMonth, solarCase, solarEstimate, solarBill, defaultElecId, expand, findRow, findMonthly, basis, defaultPrices, billChange, elecPerKwh, gasPerCcf, canGoAllElectric,
  num, usd, DEFAULTS, parseState, serializeState, suggestedGasArea } from "./model.js";

const $ = (s) => document.querySelector(s);
const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const MONTHS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
const FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

let calc, rows, tariffs, T, known, state, prices, urlTimer, nctcog, solar;

const gasArea = () => state.gas || suggestedGasArea(state.fips);
// Public source names for the tariff records (the records' own source notes are written for the analysts).
const SOURCE = {
  elec_all_in_eia_texas: "Texas residential average price actually paid, delivery included (U.S. EIA)",
  elec_all_in_typical: "What shopping around might get you: median of 90 fixed 12-month plans in the Oncor area on Power to Choose (PUCT), price at 1,000 kWh",
  elec_delivery_per_kwh: "Oncor residential delivery charges, all riders (PUCT monthly report)",
  elec_delivery_fixed: "Oncor residential delivery charges (PUCT monthly report)",
  gas_per_ccf_dallas: "Atmos Energy Mid-Tex tariff, Rate R, City of Dallas",
  gas_per_ccf_midtex_cities: "Atmos Energy Mid-Tex tariff, Rate R, other Mid-Tex cities",
  gas_fixed_dallas: "Atmos Energy Mid-Tex tariff, Rate R, City of Dallas (customer charge plus conservation charge)",
  gas_fixed_midtex_cities: "Atmos Energy Mid-Tex tariff, Rate R, other Mid-Tex cities (customer charge plus conservation charge)",
  gas_cost_per_ccf: "Atmos Energy Mid-Tex gas cost (Rider GCR), residential",
  therms_per_ccf: "U.S. average heat content of delivered natural gas (U.S. EIA), not Atmos's own factor",
};
const cents = (v) => v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 2 }) + "¢";
/** A tariff value in its unit: 13.0¢/kWh, $0.70921 per Ccf, $37.55 a month, 1.037 therms per Ccf. */
const val = (t) => ({ "cents/kWh": () => cents(t.value) + "/kWh", "$/Ccf": () => `$${t.value} per Ccf`, "$/month": () => `$${t.value.toFixed(2)} a month`,
  "therm/Ccf": () => `${t.value} therms per Ccf` }[t.unit] || (() => `${t.value} ${t.unit}`))();
/** "Default 13.0¢/kWh: <source link>, as of 2026-12-07." */
function src(id) {
  const t = T[id];
  // Averages and snapshots are dated by what they cover, not by an effective date.
  const date = id === "gas_cost_per_ccf" ? `for ${fmtMonth(t.effective_from)}${t.stale ? " (latest available; refreshed monthly)" : "; it changes every month"}`
    : id === "elec_all_in_eia_texas" ? "12 months to September 2026"
    : id === "elec_all_in_typical" ? `snapshot of ${fmtDay(t.effective_from)}`
    : id === "therms_per_ccf" ? `${t.effective_from.slice(0, 4)} value`
    : t.effective_from ? `effective ${fmtDay(t.effective_from)}` : `until ${fmtDay(t.effective_to)}`;
  return `Default ${val(t)}: <a href="${esc(t.url)}" rel="noopener">${esc(SOURCE[id])}</a>, ${esc(date)}.`;
}

function syncControls() {
  $("#county").value = state.fips; $("#housing").value = state.housing; $("#measure").value = state.measure;
  document.querySelectorAll("#fuel button").forEach((b) => b.classList.toggle("on", b.dataset.v === state.fuel));
  document.querySelectorAll("#gas button").forEach((b) => b.classList.toggle("on", b.dataset.v === gasArea()));
  document.querySelectorAll("#plan button").forEach((b) => b.classList.toggle("on", b.dataset.v === prices.planType));
  const eo = prices.planType === "energy-only";
  $("#elec-label").textContent = eo ? "Your plan's energy charge (without delivery)" : "Electricity, all-in (includes delivery)";
  $("#delivery-wrap").hidden = !eo;
  for (const [id, k] of [["elec", "elecRate"], ["delivery", "deliveryPerKwh"], ["gasrate", "gasPerCcf"], ["gascost", "gasCost"],
    ["gasfixed", "gasFixed"], ["therms", "thermsPerCcf"]]) if (document.activeElement !== $("#" + id)) $("#" + id).value = prices[k];
  const g = gasArea() === "dallas";
  $("#gasrate-src").innerHTML = src(g ? "gas_per_ccf_dallas" : "gas_per_ccf_midtex_cities");
  $("#gasfixed-src").innerHTML = src(g ? "gas_fixed_dallas" : "gas_fixed_midtex_cities");
  $("#elec-src").innerHTML = eo ? "Enter the energy charge from your plan's Electricity Facts Label; Oncor delivery is added below." : src(prices.elecSource);
}

function readout(items) {
  $("#readout").innerHTML = items.map(([k, v, s, cls]) =>
    `<div${cls ? ` class="${cls}"` : ""}><dt>${k}</dt><dd>${v}${s ? `<small>${s}</small>` : ""}</dd></div>`).join("");
}
const saved = (v, unit, d = 0) => (Math.abs(v) < 0.5 * 10 ** -d ? "no change" : `${v > 0 ? "saves" : "uses"} ${num(Math.abs(v), d)} ${unit}${v < 0 ? " more" : ""}`);
const dollars = (v) => (Math.abs(v) < 0.5 ? "$0" : `${v > 0 ? "saves" : "adds"} ${usd(Math.abs(v))}`);

function render() {
  syncControls();
  const r = findRow(rows, state.fips, state.housing, state.fuel, state.measure);
  const county = calc.counties.find((c) => c[0] === state.fips)[1];
  const can = r && canGoAllElectric(r);
  $("#allelec-wrap").hidden = !can; $("#allelec").checked = can && prices.allElectric;
  $("#gasfixed-wrap").hidden = !(can && prices.allElectric); $("#allelec-line").hidden = true;
  $("#none").hidden = !!r; $("#readout").hidden = !r;
  for (const id of ["#solar-head", "#solar-out", "#solar-note"]) $(id).hidden = true;
  if (!r) {
    const h = calc.housing_types.find((x) => x.key === state.housing).label.toLowerCase();
    const f = calc.fuels.find((x) => x.key === state.fuel).label.toLowerCase();
    $("#none").textContent = `ResStock has no ${h} homes with ${f} in ${county} County, so there is nothing to predict. Try another type of home or heating fuel.`;
    $("#basis").textContent = ""; $("#fixed-note").textContent = ""; $("#monthly").hidden = true; $("#no-monthly").hidden = true;
    return;
  }
  const p = { ...prices, allElectric: can && prices.allElectric };
  const b = billChange(r, p);
  const ePrice = elecPerKwh(p), gPrice = gasPerCcf(p);
  const items = [
    ["Yearly bill", `${dollars(b.total)} a year`, "from the change in electricity and gas use", "total"],
    ["Electricity", saved(b.kwh, "kWh"), `${dollars(b.elec)} at ${cents(Math.round(ePrice * 1e4) / 100)} per kWh`],
  ];
  if (r.base_therms || r.post_therms) items.push(["Gas", Math.abs(b.therms) < 0.5 ? "no change" : `${saved(b.therms, "therms")} (${num(Math.abs(b.ccf))} Ccf)`,
    `${dollars(b.gas)} at $${num(gPrice, 3)} per Ccf`]);
  items.push(["Before → after, a year", `${num(r.base_kwh)} → ${num(r.post_kwh)} kWh`,
    r.base_therms || r.post_therms ? `${num(r.base_therms)} → ${num(r.post_therms)} therms of gas` : "no gas use"]);
  readout(items);
  if (p.allElectric) {
    $("#allelec-line").hidden = false;
    $("#allelec-line").textContent = `If the home also gives up gas entirely, it stops paying the $${num(p.gasFixed, 2)} monthly gas charge `
      + `(up to $${num(b.fixed, 2)} a year). Its water heater and stove would then run on electricity, which isn't counted here, so the real saving is lower.`;
  }
  renderSolar(r, p);
  $("#basis").innerHTML = `Based on ${esc(basis(r))}.` + (r.low_sample ? ' <span class="flag">small sample</span>' : "");
  const dfw = nctcog.has(r.fips);
  $("#fixed-note").textContent = (dfw ? "" : `The prices are Dallas–Fort Worth defaults: enter your own utility's prices for ${r.county} County. `)
    + `Oncor's fixed delivery charge ($${num(T.elec_delivery_fixed.value, 2)} a month) stays on the bill.`
    + (p.allElectric ? "" : " So does the gas fixed charge while the home uses any gas.");
  const m = findMonthly(calc, r);
  $("#monthly").hidden = !m; $("#no-monthly").hidden = !!m;
  if (m) {
    drawMonthly($("#chart-e"), m[0], m[1], "Electricity, kWh a month");
    const hasGas = m[2].some((v) => v) || m[3].some((v) => v);
    $("#chart-g").style.display = hasGas ? "" : "none";
    if (hasGas) drawMonthly($("#chart-g"), m[2], m[3], "Gas, therms a month");
  }
  clearTimeout(urlTimer);
  urlTimer = setTimeout(() => history.replaceState(null, "", location.pathname + serializeState(state) + location.hash), 150);
}

function renderSolar(r, p) {
  const ex = solarCase(solar, r.fips, r.housing, r.fuel, r.measure, state.batt);
  $("#solar-na").hidden = !!ex || !solar; $("#solar-in").hidden = !ex;
  $("#solar").checked = state.solar === "1"; $("#solar-opts").hidden = !(ex && state.solar === "1");
  document.querySelectorAll("#batt button").forEach((b) => b.classList.toggle("on", b.dataset.v === state.batt));
  if (document.activeElement !== $("#kw")) $("#kw").value = state.kw;
  if (document.activeElement !== $("#credit")) $("#credit").value = prices.credit;
  if (!ex || state.solar !== "1") return;
  const est = solarEstimate(ex, Number(state.kw)), sb = solarBill(r, est, p, prices.credit);
  const six = solarEstimate(ex, 6);
  $("#kw-note").textContent = `${solar.counties[r.fips][0]} County: about ${num(solar.counties[r.fips][1])} kWh a year per kW. `
    + (est.exact ? "" : `Interpolated between the ${est.between[0]} and ${est.between[1]} kW results. `)
    + (est.kw > 6 ? `Compared with 6 kW, this system makes ${num(est.pv - six.pv)} kWh more a year but covers only ${num(est.used - six.used)} more at home; the rest is sent to the grid.` : "");
  const rowsS = [
    [`Rooftop solar, ${num(est.kw, est.kw % 1 ? 1 : 0)} kW`, `makes ${num(est.pv)} kWh a year`,
      `${num(est.used)} used at home, ${num(est.exported)} sent to the grid` + (est.lost >= 0.5 ? `, ${num(est.lost)} lost charging and discharging the battery` : "")],
    ["Solar saves", `${dollars(sb.solar)} a year`, `on top of the upgrade` + (prices.credit > 0 ? `, including ${usd(sb.credit)} credit for power sent to the grid` : ", with no credit for power sent to the grid")],
    ["Upgrade plus solar", `${dollars(sb.total)} a year`, `${num(r.base_kwh)} → ${num(est.gridAfter)} kWh bought a year` + (r.base_therms || r.post_therms ? ", gas saving included" : ""), "total"],
  ];
  $("#solar-out").innerHTML = rowsS.map(([k, v, s, cls]) => `<div${cls ? ` class="${cls}"` : ""}><dt>${k}</dt><dd>${v}<small>${s}</small></dd></div>`).join("");
  $("#solar-note").textContent = `${solar.caveat} Savings only: the cost of the panels${state.batt !== "0" ? " and battery" : ""} is not included.`;
  for (const id of ["#solar-head", "#solar-out", "#solar-note"]) $(id).hidden = false;
}

function drawMonthly(svg, before, after, title) {
  const keep = svg.querySelector("title");
  svg.replaceChildren(keep);
  const narrow = svg.getBoundingClientRect().width < 460;
  const W = narrow ? 360 : 560, H = 170, L = 44, R = 8, T0 = 22, B = 20;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const max = Math.max(...before, ...after, 1);
  const step = [1, 2, 5].map((s) => s * 10 ** Math.floor(Math.log10(max / 3))).find((s) => max / s <= 4) || 10 ** Math.ceil(Math.log10(max / 3));
  const top = Math.ceil(max / step) * step;
  const y = (v) => T0 + (1 - v / top) * (H - T0 - B), cw = (W - L - R) / 12, bw = cw * 0.36;
  svg.append(el("text", { x: 0, y: 12, class: "ttl" }, title));
  for (let v = 0; v <= top + 1e-9; v += step) {
    svg.append(el("line", { x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    svg.append(el("text", { x: L - 4, y: y(v) + 4, "text-anchor": "end" }, num(v)));
  }
  MONTHS.forEach((mo, i) => {
    const x = L + i * cw + cw * 0.12;
    for (const [v, dx, cls] of [[before[i], 0, "before"], [after[i], bw, "after"]]) {
      const bar = el("rect", { x: x + dx, y: y(v), width: bw, height: Math.max(0, y(0) - y(v)), class: cls });
      bar.append(el("title", {}, `${FULL[i]}: ${num(v)} ${cls === "before" ? "before" : "after the upgrade"}`));
      svg.append(bar);
    }
    svg.append(el("text", { x: L + i * cw + cw / 2, y: H - 6, "text-anchor": "middle" }, mo));
  });
}

function set(next) {
  for (const k of ["fips", "housing", "fuel", "measure"]) if (!known[k].has(next[k])) return;
  if (next.fips !== state.fips && !next.gasPinned) { next.gas = ""; prices = { ...prices, ...gasDefaults(suggestedGasArea(next.fips)) }; }
  delete next.gasPinned;
  state = next; render();
}
const gasDefaults = (area) => { const d = defaultPrices(tariffs, area); return { gasFixed: d.gasFixed, gasPerCcf: d.gasPerCcf }; };
const freshPrices = () => ({ ...defaultPrices(tariffs, gasArea()), elecSource: defaultElecId(tariffs), credit: 0 });

function init() {
  const fill = (sel, opts) => { $(sel).innerHTML = opts.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join(""); };
  fill("#county", calc.counties.map(([f, n]) => [f, n]));
  fill("#housing", calc.housing_types.map((h) => [h.key, h.label]));
  fill("#measure", calc.measures.map((m) => [m.key, m.label]));
  $("#fuel").innerHTML = calc.fuels.map((f) => `<button type="button" data-v="${esc(f.key)}">${esc(f.label)}</button>`).join("");
  known = { fips: new Set(calc.counties.map((c) => c[0])), housing: new Set(calc.housing_types.map((h) => h.key)),
    fuel: new Set(calc.fuels.map((f) => f.key)), measure: new Set(calc.measures.map((m) => m.key)) };
  state = parseState(location.search, known);
  prices = freshPrices();
  $("#delivery-src").innerHTML = src("elec_delivery_per_kwh");
  $("#gascost-src").innerHTML = src("gas_cost_per_ccf");
  $("#therms-src").innerHTML = src("therms_per_ccf");
  $("#compiled").textContent = `Prices compiled ${tariffs_compiled}.`;
  document.querySelectorAll("[data-elec]").forEach((b) => {
    const t = T[b.dataset.elec];
    b.textContent = `${b.dataset.elec === "elec_all_in_typical" ? "What shopping around might get you" : "Texas average paid"} (${cents(t.value)})`;
    b.addEventListener("click", () => { prices = { ...prices, planType: "all-in", elecRate: t.value, elecSource: b.dataset.elec }; render(); });
  });

  $("#county").addEventListener("change", (e) => set({ ...state, fips: e.target.value }));
  $("#housing").addEventListener("change", (e) => set({ ...state, housing: e.target.value }));
  $("#measure").addEventListener("change", (e) => set({ ...state, measure: e.target.value }));
  $("#fuel").addEventListener("click", (e) => { const v = e.target.closest("button")?.dataset.v; if (v) set({ ...state, fuel: v }); });
  $("#gas").addEventListener("click", (e) => {
    const v = e.target.closest("button")?.dataset.v; if (!v) return;
    prices = { ...prices, ...gasDefaults(v) };
    set({ ...state, gas: v === suggestedGasArea(state.fips) ? "" : v, gasPinned: true });
  });
  $("#plan").addEventListener("click", (e) => {
    const v = e.target.closest("button")?.dataset.v; if (!v || v === prices.planType) return;
    // An all-in price is not an energy charge: switching clears the rate to the matching default (the user enters their own).
    const d = defaultPrices(tariffs, gasArea());
    prices = { ...prices, planType: v, elecRate: v === "energy-only" ? Math.round((d.elecRate - d.deliveryPerKwh) * 100) / 100 : d.elecRate,
      elecSource: defaultElecId(tariffs) };
    render();
  });
  $("#allelec").addEventListener("change", (e) => { prices = { ...prices, allElectric: e.target.checked }; render(); });
  $("#solar").addEventListener("change", (e) => set({ ...state, solar: e.target.checked ? "1" : "" }));
  $("#batt").addEventListener("click", (e) => { const v = e.target.closest("button")?.dataset.v; if (v) set({ ...state, batt: v }); });
  $("#kw").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    if (v >= 4 && v <= 10 && Math.round(v * 2) === v * 2) set({ ...state, kw: String(v) });
  });
  $("#credit").addEventListener("input", (e) => {
    const v = parseFloat(e.target.value); if (Number.isFinite(v) && v >= 0 && v <= 50) { prices = { ...prices, credit: v }; render(); }
  });
  for (const [id, k] of [["elec", "elecRate"], ["delivery", "deliveryPerKwh"], ["gasrate", "gasPerCcf"], ["gascost", "gasCost"],
    ["gasfixed", "gasFixed"], ["therms", "thermsPerCcf"]]) {
    $("#" + id).addEventListener("input", (e) => {
      const v = parseFloat(e.target.value);
      if (Number.isFinite(v) && v >= 0 && (k !== "thermsPerCcf" || v > 0.5)) { prices = { ...prices, [k]: v }; if (k === "elecRate") prices.elecSource = "custom"; render(); }
    });
  }
  document.querySelectorAll(".js-reset").forEach((b) => b.addEventListener("click", () => { state = { ...DEFAULTS }; prices = freshPrices(); render(); }));
  document.querySelectorAll(".js-share").forEach((b) => b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(location.origin + location.pathname + serializeState(state)); b.textContent = "Link copied"; }
    catch { b.textContent = "Copy the address bar"; }
    setTimeout(() => (b.textContent = "Copy link"), 2000);
  }));
  let rt; addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(render, 150); });
  $("#loading").remove();
  render();
}

let tariffs_compiled = "";
Promise.all([...["calc.json", "tariffs.json"].map((f) => fetch(f).then((r) => { if (!r.ok) throw new Error(f); return r.json(); })),
  fetch("solar.json").then((r) => (r.ok ? r.json() : null)).catch(() => null)])
  .then(([c, t, s]) => {
    solar = s;
    calc = c; rows = expand(c); nctcog = new Set(Object.keys(c.monthly).map((k) => k.split("|")[0])); const day = today(); tariffs = ratesAt(t, day); tariffs_compiled = t.compiled;
    const a = asOfText(asOfParts(t, day)); $("#asof-oncor").textContent = a.oncor; $("#asof-gas").textContent = a.gas;
    T = Object.fromEntries(tariffs.map((x) => [x.id, x]));
    init();
  })
  .catch(() => { $("#loading").textContent = "The calculator's data did not load. Reload the page to try again."; });
