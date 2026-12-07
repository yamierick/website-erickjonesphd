// Power plant end-of-life forecast: controls, readout, stacked bar chart and year table. All data is in fleet.json.
import { GROUPS, ZONES, CASES, aggregate, cumulative, summarize, areas, mw, pct, about, areaName,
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

let data, state, known, raf = 0, urlTimer = null;

function readout(rows) {
  $("#readout").innerHTML = rows.map(([k, v, s]) => `<div><dt>${k}</dt><dd>${v}${s ? `<small>${s}</small>` : ""}</dd></div>`).join("");
}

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
}

function drawChart(agg) {
  const svg = $("#chart");
  svg.replaceChildren(el("title", { id: "chart-title" }));
  const narrow = svg.getBoundingClientRect().width < 500;
  const W = narrow ? 420 : 720, H = narrow ? 300 : 330, L = narrow ? 52 : 60, R = 10, T = 14, B = 34;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const n = agg.years.length;
  const series = Object.fromEntries(GROUPS.map((g) => [g.key, state.view === "total" ? cumulative(agg.by[g.key]) : agg.by[g.key]]));
  const tot = state.view === "total" ? cumulative(agg.total) : agg.total;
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
  svg.appendChild(el("text", { x: 4, y: T - 2, "text-anchor": "start", class: "axis-unit" }, "MW"));
  for (let i = 0; i < n; i++) {
    const g = el("g", { class: "bar" + (agg.years[i] === state.year ? " sel" : ""), "data-y": agg.years[i], tabindex: 0, role: "button",
      "aria-label": `${agg.years[i]}: ${mw(tot[i])}` });
    let base = 0;
    for (const grp of GROUPS) {
      const v = series[grp.key][i];
      if (v <= 0) continue;
      g.appendChild(el("rect", { x: x(i) + bw * 0.12, width: bw * 0.76, y: y(base + v), height: Math.max(0, y(base) - y(base + v)), class: "g-" + grp.key }));
      base += v;
    }
    g.appendChild(el("rect", { x: x(i), width: bw, y: T, height: H - T - B, class: "hit" }));
    g.appendChild(el("title", {}, `${agg.years[i]}: ${mw(tot[i])}`));
    svg.appendChild(g);
    if (agg.years[i] % 5 === 0 || i === 0) svg.appendChild(el("text", { x: x(i) + bw / 2, y: H - B + 16, "text-anchor": "middle" }, String(agg.years[i])));
  }
  $("#chart-title").textContent = state.view === "total"
    ? `Running total of MW reaching end of life, 2026–2050, ${areaName(state.area)}`
    : `MW reaching end of life each year, 2026–2050, ${areaName(state.area)}`;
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
  data = await (await fetch("./fleet.json")).json();
  const a = areas(data);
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
  $("#chart").addEventListener("click", pick);
  $("#chart").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(e); } });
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
