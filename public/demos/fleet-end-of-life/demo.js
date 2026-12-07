// Power plant end-of-life forecast: controls, readout, stacked bar charts and year tables.
// Plants and batteries: fleet.json. Transformers (estimated): transformers.json.
import { GROUPS, ZONES, CASES, TCLASSES, aggregate, aggregateTransformers, cumulative, summarize, areas, mw, pct, about, areaName,
  DEFAULTS, parseState, serializeState } from "./model.js";

const $ = (s) => document.querySelector(s);
const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let data, tdata, state, known, raf = 0, urlTimer = null;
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
  transformers();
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
  const caseLabel = { early: "shorter", central: "middle-case", late: "longer" }[state.case] + " lifetimes";
  trReadout([
    ["Distribution transformers, 2026–2050", est(tot.distribution), `estimated, ${caseLabel}, ${areaName(state.area)}`],
    ["Average per year", est(tot.distribution / a.years.length), "distribution, estimated"],
    ["At power plants, 2026–2050", est(plant), `estimated: ${est(tot.plant_padmount)} pad-mount, ${est(tot.plant_power)} step-up and main`],
  ]);
  const what = run ? "Running total of" : "Estimated";
  const when = run ? "reaching end of life, 2026–2050" : "reaching end of life each year, 2026–2050";
  bars($("#tr-dist"), a.years, [{ cls: "t-distribution", v: ser(a.n.distribution) }], {
    unit: "Count", fmt: (v) => "about " + est(v), small: true,
    title: `${what} distribution transformers ${when}${run ? " (estimated)" : ""}, ${areaName(state.area)}`,
  });
  bars($("#tr-plant"), a.years, [{ cls: "t-plant_power", v: ser(a.n.plant_power) }, { cls: "t-plant_padmount", v: ser(a.n.plant_padmount) }], {
    unit: "Count", fmt: (v) => "about " + est(v), small: true,
    title: `${what} power plant transformers ${when}${run ? " (estimated)" : ""}, ${areaName(state.area)}`,
  });
  $("#tr-dist-head").textContent = `${run ? "Running total of distribution transformers" : "Distribution transformers reaching end of life each year"} (estimated)`;
  $("#tr-plant-head").textContent = `${run ? "Running total of power plant transformers" : "Power plant transformers reaching end of life each year"} (estimated)`;
  const yi = state.year ? a.years.indexOf(state.year) : -1;
  $("#tr-head").textContent = yi >= 0 ? `${state.year} and 2026–2050, by kind (estimated)` : "2026–2050, by kind (estimated)";
  const rows = TCLASSES.map((k) => `<tr><td><span class="sw t-${k.key}"></span>${esc(k.label)}</td>`
    + (yi >= 0 ? `<td class="n">${est(a.n[k.key][yi])}</td>` : "")
    + `<td class="n">${est(tot[k.key])}</td><td class="n">${est(sumArr(a.mva[k.key]))}</td></tr>`).join("");
  $("#tr-table").innerHTML = `<thead><tr><th>Kind</th>${yi >= 0 ? `<th class="n">${state.year} (count)</th>` : ""}<th class="n">2026–2050 (count)</th>`
    + `<th class="n">2026–2050 (MVA)</th></tr></thead><tbody>${rows}</tbody>`;
  $("#tr-note").textContent = tot.distribution === 0 && plant > 0
    ? `No distribution transformers are counted for ${areaName(state.area)}: its homes and businesses are served outside ERCOT (Southwest Power Pool); only its power plants connect to ERCOT.`
    : "";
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
  [data, tdata] = await Promise.all([get("./fleet.json"), get("./transformers.json").catch(() => null)]);
  if (!tdata) $("#tr-error").hidden = false;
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
  for (const id of ["#chart", "#tr-dist", "#tr-plant"]) {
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
