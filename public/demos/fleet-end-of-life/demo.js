// Power plant end-of-life forecast: controls, readout, stacked bar charts and year tables.
// Plants and batteries: fleet.json. Transformers (estimated): transformers.json. Wind repowering: repower.json.
// Materials (tonnes, by weather zone): tonnes.json. Texas EV battery packs (statewide, not ERCOT): ev.json.
import { GROUPS, ZONES, CASES, TCLASSES, aggregate, aggregateTransformers, aggregateRepower, aggregateTonnes, aggregateEV, EV_ZONE, tonnesZone, materialName,
  cumulative, summarize, areas, mw, pct, about, areaName, DEFAULTS, parseState, serializeState } from "./model.js";

const $ = (s) => document.querySelector(s);
const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let data, tdata, rdata, ndata, edata, state, known, raf = 0, urlTimer = null;
const count = (v) => Math.round(v).toLocaleString("en-US");
// Transformer figures are estimates: round them ("3.9 million", "157,000", "23").
const est = (v) => (v >= 1e6 ? (v / 1e6).toFixed(1) + " million" : v >= 10000 ? (Math.round(v / 1000) * 1000).toLocaleString("en-US") : about(v));
const sumArr = (a) => a.reduce((s, v) => s + v, 0);

const dl = (rows) => rows.map(([k, v, s]) => `<div><dt>${k}</dt><dd>${v}${s ? `<small>${s}</small>` : ""}</dd></div>`).join("");
function readout(rows) { $("#readout").innerHTML = dl(rows); }
function trReadout(rows) { $("#tr-readout").innerHTML = dl(rows); }

function syncControls() {
  document.querySelectorAll("#case button").forEach((b) => b.classList.toggle("on", b.dataset.v === state.case));
  document.querySelectorAll("#view button").forEach((b) => b.classList.toggle("on", b.dataset.v === state.view));
  $("#area").value = state.area;
  document.querySelectorAll("#try button").forEach((b) => b.classList.toggle("on", serializeState(state) === b.dataset.q));
}

function render() {
  syncControls();
  const agg = aggregate(data, state.case, state.area);
  const s = summarize(agg);
  const caseLabel = { early: "shorter", central: "middle-case", late: "longer" }[state.case] + " lifetimes";
  const top = s.shares.filter((x) => x.mw > 0).slice(0, 2);
  readout([
    ["Reaching end of life, 2026–2050", mw(s.total), `${caseLabel}, ${areaName(state.area)}`],
    ["Average per year", mw(s.perYear), `peak ${mw(s.peakMW)} in ${s.peakYear}`],
    ["Largest shares", top.map((x) => `${x.label.replace(/ \(.*\)/, "")} ${pct(x.share)}`).join(", ") || "none", "of the 2026–2050 total"],
  ]);
  $("#line").textContent = s.total
    ? `With ${caseLabel}, about ${about(s.total)} MW in ${areaName(state.area)} reaches the end of its working life between 2026 and 2050, `
      + `about ${about(s.perYear)} MW a year on average.`
    : `No plants or batteries in ${areaName(state.area)} reach end of life in this period.`;
  $("#early-note").style.display = state.case === "early" ? "" : "none";
  drawChart(agg);
  yearTable(agg);
  repowering();
  transformers();
  materials();
  evPanel();
}

/** Stacked bars, one per year. layers: [{cls, v: values}] bottom first; unit: axis label; fmt: tooltip value. */
function bars(svg, years, layers, { unit, fmt, title, small }) {
  svg.replaceChildren(el("title", { id: svg.id + "-title" }, title));
  const narrow = svg.getBoundingClientRect().width < 500;
  const W = narrow ? 420 : 720, H = small ? 220 : (narrow ? 300 : 330), L = narrow ? 58 : 66, R = 10, T = 24, B = 34;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const n = years.length;
  const tot = years.map((_, i) => layers.reduce((s, l) => s + l.v[i], 0));
  const maxV = Math.max(1, ...tot);
  const mag = 10 ** Math.floor(Math.log10(maxV));
  const stepV = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => maxV / s <= 5);
  const yMax = Math.ceil(maxV / stepV) * stepV;
  const bw = (W - L - R) / n;
  const x = (i) => L + i * bw;
  const y = (v) => T + (1 - v / yMax) * (H - T - B);
  for (let v = 0; v <= yMax + 1e-9; v += stepV) {
    svg.appendChild(el("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: "grid" }));
    svg.appendChild(el("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end" }, Math.round(v).toLocaleString("en-US")));
  }
  svg.appendChild(el("text", { x: 4, y: 11, "text-anchor": "start", class: "axis-unit" }, unit));
  for (let i = 0; i < n; i++) {
    const g = el("g", { class: "bar" + (years[i] === state.year ? " sel" : ""), "data-y": years[i], tabindex: 0, role: "button",
      "aria-label": `${years[i]}: ${fmt(tot[i])}` });
    let base = 0;
    for (const l of layers) {
      const v = l.v[i];
      if (v <= 0) continue;
      g.appendChild(el("rect", { x: x(i) + bw * 0.12, width: bw * 0.76, y: y(base + v), height: Math.max(0, y(base) - y(base + v)), class: l.cls }));
      base += v;
    }
    g.appendChild(el("rect", { x: x(i), width: bw, y: T, height: H - T - B, class: "hit" }));
    g.appendChild(el("title", {}, `${years[i]}: ${fmt(tot[i])}`));
    svg.appendChild(g);
    if (years[i] % 5 === 0 || i === 0) svg.appendChild(el("text", { x: x(i) + bw / 2, y: H - B + 16, "text-anchor": "middle" }, String(years[i])));
  }
}

function drawChart(agg) {
  const run = state.view === "total";
  bars($("#chart"), agg.years, GROUPS.map((g) => ({ cls: "g-" + g.key, v: run ? cumulative(agg.by[g.key]) : agg.by[g.key] })), {
    unit: "MW", fmt: mw,
    title: run ? `Running total of MW reaching end of life, 2026–2050, ${areaName(state.area)}`
      : `MW reaching end of life each year, 2026–2050, ${areaName(state.area)}`,
  });
}

/** Transformer section: readout, two charts on their own scales (distribution runs about 100 times the plant classes), table. */
function transformers() {
  const box = $("#tr");
  if (!tdata) { box.hidden = true; return; }
  box.hidden = false;
  const a = aggregateTransformers(tdata, state.case, state.area);
  const run = state.view === "total", ser = (v) => (run ? cumulative(v) : v);
  const tot = Object.fromEntries(TCLASSES.map((k) => [k.key, sumArr(a.n[k.key])]));
  const plant = tot.plant_padmount + tot.plant_power;
  const all = !state.area;  // substation transformers are ERCOT-wide only
  const caseLabel = { early: "shorter", central: "middle-case", late: "longer" }[state.case] + " lifetimes";
  trReadout([
    ["Distribution transformers, 2026–2050", est(tot.distribution), `estimated, ${caseLabel}, ${areaName(state.area)}`],
    ["Average per year", est(tot.distribution / a.years.length), "distribution, estimated"],
    ["At power plants, 2026–2050", est(plant), `estimated: ${est(tot.plant_padmount)} pad-mount, ${est(tot.plant_power)} step-up and main`],
    ["At transmission substations, 2026–2050", all ? est(tot.substation) : "–", all ? "estimated, ERCOT-wide" : "estimated for all of ERCOT only"],
  ]);
  const what = run ? "Running total of" : "Estimated";
  const when = run ? "reaching end of life, 2026–2050" : "reaching end of life each year, 2026–2050";
  bars($("#tr-dist"), a.years, [{ cls: "t-distribution", v: ser(a.n.distribution) }], {
    unit: "Count", fmt: (v) => "about " + est(v), small: true,
    title: `${what} distribution transformers ${when}${run ? " (estimated)" : ""}, ${areaName(state.area)}`,
  });
  bars($("#tr-plant"), a.years, [{ cls: "t-substation", v: ser(a.n.substation) }, { cls: "t-plant_power", v: ser(a.n.plant_power) },
    { cls: "t-plant_padmount", v: ser(a.n.plant_padmount) }], {
    unit: "Count", fmt: (v) => "about " + est(v), small: true,
    title: `${what} substation and power plant transformers ${when}${run ? " (estimated)" : ""}, ${areaName(state.area)}`,
  });
  $("#tr-dist-head").textContent = `${run ? "Running total of distribution transformers" : "Distribution transformers reaching end of life each year"} (estimated)`;
  $("#tr-plant-head").textContent = `${run ? "Running total of substation and power plant transformers" : "Substation and power plant transformers reaching end of life each year"} (estimated)`;
  const yi = state.year ? a.years.indexOf(state.year) : -1;
  $("#tr-head").textContent = yi >= 0 ? `${state.year} and 2026–2050, by kind (estimated)` : "2026–2050, by kind (estimated)";
  const rows = TCLASSES.filter((k) => all || k.key !== "substation").map((k) => `<tr><td><span class="sw t-${k.key}"></span>${esc(k.label)}</td>`
    + (yi >= 0 ? `<td class="n">${est(a.n[k.key][yi])}</td>` : "")
    + `<td class="n">${est(tot[k.key])}</td><td class="n">${est(sumArr(a.mva[k.key]))}</td></tr>`).join("");
  $("#tr-table").innerHTML = `<thead><tr><th>Kind</th>${yi >= 0 ? `<th class="n">${state.year} (count)</th>` : ""}<th class="n">2026–2050 (count)</th>`
    + `<th class="n">2026–2050 (MVA)</th></tr></thead><tbody>${rows}</tbody>`;
  $("#tr-note").textContent = (tot.distribution === 0 && plant > 0
    ? `No distribution transformers are counted for ${areaName(state.area)}: its homes and businesses are served outside ERCOT (Southwest Power Pool); only its power plants connect to ERCOT. `
    : "") + (all ? "" : "Substation transformers are estimated for all of ERCOT only, so they are left out here.");
}

/** Wind repowering line under the plant table: counted apart from retirements (the tower stays; the plant's retirement year is unchanged). */
function repowering() {
  const p = $("#repower-note");
  if (!rdata) { p.textContent = ""; return; }
  const r = aggregateRepower(rdata, state.case, state.area);
  const total = sumArr(r.mw), yi = state.year ? r.years.indexOf(state.year) : -1;
  const yrs = r.years.filter((_, i) => r.mw[i] > 0.005);
  if (total < 0.5) {
    p.textContent = state.case === "late" ? "Wind repowering: none in the longer-lives case." : `Wind repowering: none in ${areaName(state.area)}.`;
    return;
  }
  p.textContent = `Wind repowering, counted apart from the totals above: about ${about(sumArr(r.turbines))} turbines (about ${about(total)} MW)`
    + ` in ${areaName(state.area)} get new blades, hubs and nacelles on their old towers in ${yrs[0]}–${yrs.at(-1)}`
    + (yi >= 0 ? ` (${Math.round(r.mw[yi]).toLocaleString("en-US")} MW in ${state.year})` : "") + ".";
}

const tons = (v) => (v >= 1e6 ? (v / 1e6).toFixed(1) + " million" : v >= 10000 ? (Math.round(v / 1000) * 1000).toLocaleString("en-US") : about(v));
const range = (lo, hi) => (lo >= 1e6 ? `${(lo / 1e6).toFixed(1)}–${(hi / 1e6).toFixed(1)} million` : `${tons(lo)}–${tons(hi)}`);

/** Materials table: tonnes by material, each on its own (no grand total: concrete would swamp it), with low–high range. */
function materials() {
  const box = $("#mat");
  if (!ndata) { box.hidden = true; return; }
  box.hidden = false;
  const zone = tonnesZone(state.area), a = aggregateTonnes(ndata, state.case, zone);
  const yi = state.year ? a.years.indexOf(state.year) : -1;
  const where = zone ? `the ${ZONES[zone] || zone} weather zone` : "all of ERCOT";
  $("#mat-where").textContent = state.area.startsWith("c:")
    ? `Tonnes are by weather zone only, so this shows all of ERCOT, not ${areaName(state.area)}.`
    : `${{ early: "Shorter", central: "Middle-case", late: "Longer" }[state.case]} lifetimes, ${where}.`;
  const row = (e) => `<tr><td>${esc(materialName(e.m))}</td>`
    + (yi >= 0 ? `<td class="n">${tons(e.t[yi])}</td>` : "")
    + `<td class="n">${tons(sumArr(e.t))}</td><td class="n">${range(sumArr(e.low), sumArr(e.high))}</td></tr>`;
  const list = a.materials.filter((e) => sumArr(e.t) >= 0.5);
  $("#mat-table").innerHTML = `<thead><tr><th>Material</th>${yi >= 0 ? `<th class="n">${state.year} (t)</th>` : ""}<th class="n">2026–2050 (t)</th>`
    + `<th class="n">Range (t)</th></tr></thead><tbody>${list.map(row).join("")}</tbody>`;
  const w = a.within.filter((e) => sumArr(e.t) >= 0.5);
  $("#mat-within").textContent = w.length
    ? "Inside the battery cells, already counted in the cells' tonnes: " + w.map((e) => `${materialName(e.m).toLowerCase()} about ${tons(sumArr(e.t))} t`).join(", ") + "."
    : "";
}

// Whole GWh from 10 up, so the panel agrees with the takeaway (355 GWh, 1,265 GWh).
const gwh = (v) => (v >= 10 ? Math.round(v).toLocaleString("en-US") : v.toFixed(1)) + " GWh";
const millions = (v) => (v >= 1e6 ? (v / 1e6).toFixed(1) + " million" : about(v));

/** Texas EV battery packs: statewide, not ERCOT, so the area choice does not apply; the lifetimes case, view and year do. */
function evPanel() {
  const box = $("#ev");
  if (!edata) { box.hidden = true; return; }
  box.hidden = false;
  const a = aggregateEV(edata, state.case), run = state.view === "total", ser = (v) => (run ? cumulative(v) : v);
  const total = sumArr(a.total), yi = state.year ? a.years.indexOf(state.year) : -1;
  const after2040 = sumArr(a.total.slice(a.years.indexOf(2041))) / (total || 1);
  const caseLabel = { early: "shorter", central: "middle-case", late: "longer" }[state.case] + " lifetimes";
  $("#ev-readout").innerHTML = dl([
    ["EV packs reaching end of life, 2026–2050", gwh(total), `about ${millions(sumArr(a.vehicles))} vehicles, ${caseLabel}, all of Texas`],
    [yi >= 0 ? `In ${state.year}` : "After 2040", yi >= 0 ? gwh(a.total[yi]) : pct(after2040),
      yi >= 0 ? `about ${about(a.vehicles[yi])} vehicles` : "of the 2026–2050 total"],
    ["Still on the road in 2050", gwh(a.inService.at(-1)), `about ${millions(a.inServiceN.at(-1))} vehicles`],
  ]);
  bars($("#ev-chart"), a.years, edata.drives.map((d) => ({ cls: "e-" + d, v: ser(a.by[d]) })), {
    unit: "GWh", fmt: gwh, small: true,
    title: `${run ? "Running total of" : ""} Texas EV battery pack GWh reaching end of life${run ? ", 2026–2050" : " each year, 2026–2050"}, all of Texas`.trim(),
  });
  $("#ev-head").textContent = run ? "Running total of EV battery packs reaching end of life, all of Texas (GWh)"
    : "EV battery packs reaching end of life each year, all of Texas (GWh)";
  const t = ndata ? aggregateTonnes(ndata, state.case, EV_ZONE) : null;
  const mod = t && t.materials.find((e) => e.m === "battery_modules");
  const inside = t ? t.within.filter((e) => sumArr(e.t) >= 0.5) : [];
  $("#ev-tonnes").textContent = mod
    ? `By weight: about ${tons(sumArr(mod.t))} tonnes of pack modules${tons(sumArr(mod.low)) === tons(sumArr(mod.high)) ? "" : ` (range ${range(sumArr(mod.low), sumArr(mod.high))})`}, holding about `
      + inside.map((e) => `${tons(sumArr(e.t))} t of ${materialName(e.m).toLowerCase()}`).join(", ") + ". These are not in the ERCOT materials table above."
    : "";
  $("#ev-grid").textContent = `For scale: ERCOT's grid batteries retiring in 2026–2050 come to about ${gwh(sumArr(a.grid))} (ERCOT only; the EV figures above are for all of Texas).`;
}

function yearTable(agg) {
  const yi = state.year ? agg.years.indexOf(state.year) : -1;
  const sums = Object.fromEntries(GROUPS.map((g) => [g.key, agg.by[g.key].reduce((a, b) => a + b, 0)]));
  const all = agg.total.reduce((a, b) => a + b, 0);
  $("#year-head").textContent = yi >= 0 ? `${state.year} and 2026–2050, by technology` : "2026–2050, by technology (tap a bar for one year)";
  $("#year-clear").style.display = yi >= 0 ? "" : "none";
  const rows = GROUPS.filter((g) => sums[g.key] > 0).map((g) => `<tr><td><span class="sw g-${g.key}"></span>${esc(g.label)}</td>`
    + (yi >= 0 ? `<td class="n">${Math.round(agg.by[g.key][yi]).toLocaleString("en-US")}</td>` : "")
    + `<td class="n">${Math.round(sums[g.key]).toLocaleString("en-US")}</td><td class="n">${all ? pct(sums[g.key] / all) : "–"}</td></tr>`).join("");
  const storage = agg.mwh.reduce((a, b) => a + b, 0);
  $("#year-table").innerHTML = `<thead><tr><th>Technology</th>${yi >= 0 ? `<th class="n">${state.year} (MW)</th>` : ""}<th class="n">2026–2050 (MW)</th><th class="n">Share</th></tr></thead>`
    + `<tbody>${rows}<tr class="tot"><td>Total</td>${yi >= 0 ? `<td class="n">${Math.round(agg.total[yi]).toLocaleString("en-US")}</td>` : ""}`
    + `<td class="n">${Math.round(all).toLocaleString("en-US")}</td><td class="n">${all ? "100%" : "–"}</td></tr></tbody>`;
  $("#storage-note").textContent = storage > 0
    ? `Storage energy reaching end of life, 2026–2050: about ${about(storage)} MWh${yi >= 0 ? ` (${Math.round(agg.mwh[yi]).toLocaleString("en-US")} MWh in ${state.year})` : ""}.`
    : "";
}

function update(patch) {
  Object.assign(state, patch);
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(render);
  clearTimeout(urlTimer);
  urlTimer = setTimeout(() => history.replaceState(null, "", location.pathname + serializeState(state) + location.hash), 200);
}

async function main() {
  const get = (f) => fetch(f).then((r) => { if (!r.ok) throw new Error(f); return r.json(); });
  [data, tdata, rdata, ndata] = await Promise.all([get("./fleet.json"), get("./transformers.json").catch(() => null),
    get("./repower.json").catch(() => null), get("./tonnes.json").catch(() => null)]);
  edata = await get("./ev.json").catch(() => null);
  if (!tdata || !rdata || !ndata || !edata) $("#tr-error").hidden = false;
  const a = areas(data, tdata);
  known = new Set([...a.zones.map((z) => "z:" + z), ...a.counties.map((c) => "c:" + c)]);
  $("#area").innerHTML = `<option value="">All of ERCOT</option><optgroup label="Weather zone">`
    + a.zones.map((z) => `<option value="z:${z}">${esc(ZONES[z])}</option>`).join("")
    + `</optgroup><optgroup label="County">` + a.counties.map((c) => `<option value="c:${esc(c)}">${esc(c)}</option>`).join("") + `</optgroup>`;
  state = parseState(location.search, known);
  $("#loading").remove();
  $("#case").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) update({ case: b.dataset.v }); });
  $("#view").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) update({ view: b.dataset.v }); });
  $("#area").addEventListener("change", (e) => update({ area: e.target.value }));
  const pick = (e) => { const g = e.target.closest(".bar"); if (g) update({ year: Number(g.dataset.y) === state.year ? 0 : Number(g.dataset.y) }); };
  for (const id of ["#chart", "#tr-dist", "#tr-plant", "#ev-chart"]) {
    $(id).addEventListener("click", pick);
    $(id).addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(e); } });
  }
  $("#year-clear").addEventListener("click", () => update({ year: 0 }));
  $("#try").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) update(parseState(b.dataset.q, known)); });
  document.querySelectorAll(".js-reset").forEach((b) => b.addEventListener("click", () => update({ ...DEFAULTS })));
  document.querySelectorAll(".js-share").forEach((b) => b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(location.origin + location.pathname + serializeState(state)); b.textContent = "Link copied"; }
    catch { b.textContent = "Copy failed"; }
    setTimeout(() => (b.textContent = "Copy link"), 1500);
  }));
  window.addEventListener("resize", () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(render); });
  render();
}
main();
