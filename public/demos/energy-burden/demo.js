// Energy burden screen: map, readout and "where to start" list. Static: one JSON file, no requests elsewhere.
import { METRICS, METRIC_KEYS, VIEWS, classOf, summarize, inView, counties, topCounties,
  parseState, serializeState, DEFAULTS, pct, num, usd, about } from "./model.js";

const $ = (s) => document.querySelector(s);
const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};

/** Census tract number as people write it: 48113020800 -> "208", 48113009304 -> "93.04". */
const tractNo = (id) => String(+id.slice(5, 9)) + (id.slice(9) !== "00" ? "." + id.slice(9) : "");

let DATA = null, TR = [], byId = new Map(), paths = [], state = { ...DEFAULTS };
const svg = $("#map");

// Colour class for a tract: six steps for burden, five for the others (skipping the lightest).
function fillFor(t) {
  const m = METRICS[state.show];
  const k = classOf(state.show, t[m.key]);
  if (k < 0) return "var(--nodata)";
  const step = m.breaks.length === 5 ? k : k + 1;
  return `var(--${m.ramp === "warm" ? "w" : "c"}${step})`;
}

function viewBoxFor() {
  const [x, y, w, h] = DATA.viewBox;
  if (state.county) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    TR.forEach((t, i) => {
      if (t.c !== state.county) return;
      const b = paths[i].getBBox();
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height);
    });
    if (x0 < Infinity) return pad([x0, y0, x1 - x0, y1 - y0]);
  }
  if (state.view === "nctcog") return pad(DATA.nctcogBox);
  return [x, y, w, h];
}
function pad([x, y, w, h]) {
  const p = Math.max(w, h) * 0.06;
  return [x - p, y - p, w + 2 * p, h + 2 * p].map((v) => Math.round(v));
}

function drawMap() {
  const vis = new Set(inView(TR, state.view, state.county).map((t) => t.id));
  TR.forEach((t, i) => {
    const p = paths[i];
    p.setAttribute("fill", fillFor(t));
    p.classList.toggle("dim", !vis.has(t.id));
  });
  const vb = viewBoxFor();
  svg.setAttribute("viewBox", vb.join(" "));
  svg.classList.toggle("zoomed", vb[2] < DATA.viewBox[2] * 0.6);
  $("#lihtc-layer").style.display = state.lihtc ? "" : "none";
  const sel = $("#sel-layer");
  sel.replaceChildren();
  if (state.tract && byId.has(state.tract)) sel.appendChild(el("path", { d: byId.get(state.tract).d, class: "selp" }));
  $("#map-title").textContent = `${METRICS[state.show].label}, by census tract, ${state.county ? state.county + " County" : VIEWS[state.view]}`;
}

function drawLegend() {
  const m = METRICS[state.show];
  const off = m.breaks.length === 5 ? 0 : 1;
  const sw = m.legend.map((lab, k) => `<span><i class="sw" style="background:var(--${m.ramp === "warm" ? "w" : "c"}${k + off})"></i>${lab}</span>`).join("");
  $("#legend").innerHTML = `<strong>${m.short}:</strong> ${sw}<span><i class="sw" style="background:var(--nodata)"></i>no data</span>`
    + (state.lihtc ? `<span><i class="sw lihtc"></i>has tax-credit apartments</span>` : "");
}

function readout(dl, rows) {
  dl.innerHTML = rows.map(([k, v, s]) => `<div><dt>${k}</dt><dd>${v}${s ? `<small>${s}</small>` : ""}</dd></div>`).join("");
}

function drawReadout() {
  const ts = inView(TR, state.view, state.county);
  const s = summarize(ts);
  const where = state.county ? `${state.county} County` : state.view === "nctcog" ? "North Texas (16 counties)" : "Texas";
  $("#area-name").textContent = where;
  readout($("#area"), [
    ["Low-income households", num(s.lowIncome), `of ${num(s.households)} households`],
    ["Average share of income on home energy", pct(s.burden), "for low-income households"],
    ["Spending more than 6%", num(s.above6), s.above6Share != null ? `${Math.round(100 * s.above6Share)}% of low-income households` : ""],
    ["Weatherizing would save", s.weatherize != null ? usd(s.weatherize) + " a year" : "no data", "per low-income home, on average"],
    ["A heat pump would save", s.heatpump != null ? usd(s.heatpump) + " a year" : "no data", "per low-income home, on average"],
    ["Tax-credit apartment properties", num(s.taxCredit), "HUD's list"],
  ]);
  const t = state.tract && byId.get(state.tract);
  const box = $("#tract-box");
  box.hidden = !t;
  if (t) {
    $("#tract-name").textContent = `Census tract ${tractNo(t.id)}, ${t.c} County`;
    readout($("#tract"), [
      ["Low-income households", num(t.li), `of ${num(t.hh)} households`],
      ["Share of income on home energy", pct(t.eb), "low-income households, average"],
      ["Spending more than 6%", num(t.a6), t.li ? `${Math.round(100 * t.a6 / t.li)}% of low-income households` : ""],
      ["Weatherizing would save", t.wx != null ? usd(t.wx) + " a year" : "no data", "per low-income home"],
      ["A heat pump would save", t.hp != null ? usd(t.hp) + " a year" : "no data", "per low-income home"],
      ["Tax-credit apartment properties", num(t.tc), ""],
    ]);
    $("#tract-geoid").textContent = `Tract ID ${t.id}`;
  }
  // Prose line under the map.
  const top = state.county ? [] : topCounties(ts, 5).map((c) => c.name);
  $("#area-line").textContent = state.county
    ? `${where}: about ${about(s.above6)} low-income households spend more than 6% of their income on home energy.`
    : `${where}: about ${about(s.above6)} low-income households spend more than 6% of their income on home energy. The most live in ${top.slice(0, -1).join(", ")} and ${top.at(-1)} counties.`;
}

function drawList() {
  const ts = inView(TR, state.view, state.county).filter((t) => t.a6 > 0).sort((a, b) => b.a6 - a.a6).slice(0, 10);
  $("#list-where").textContent = state.county ? `${state.county} County` : state.view === "nctcog" ? "North Texas" : "Texas";
  $("#list").innerHTML = `<thead><tr><th scope="col">Tract</th><th scope="col">County</th><th scope="col" class="n">Spending &gt;6%</th>`
    + `<th scope="col" class="n">Share of income</th><th scope="col" class="n">Weatherizing saves</th><th scope="col" class="n">Tax-credit properties</th></tr></thead><tbody>`
    + ts.map((t) => `<tr class="${t.id === state.tract ? "on" : ""}"><td><button type="button" data-t="${t.id}">${tractNo(t.id)}</button></td><td>${t.c}</td>`
      + `<td class="n">${num(t.a6)}</td><td class="n">${pct(t.eb)}</td><td class="n">${t.wx != null ? usd(t.wx) : "–"}</td><td class="n">${num(t.tc)}</td></tr>`).join("")
    + `</tbody>`;
}

function render() {
  document.querySelectorAll("#view button").forEach((b) => b.classList.toggle("on", !state.county && b.dataset.v === state.view));
  document.querySelectorAll("#show button").forEach((b) => b.classList.toggle("on", b.dataset.v === state.show));
  $("#county").value = state.county;
  $("#lihtc").checked = state.lihtc;
  drawMap(); drawLegend(); drawReadout(); drawList();
}

let urlTimer = null;
function writeUrl() {
  clearTimeout(urlTimer);
  urlTimer = setTimeout(() => history.replaceState(null, "", location.pathname + serializeState(state) + location.hash), 150);
}
const set = (patch) => { Object.assign(state, patch); render(); writeUrl(); };

function wire() {
  $("#view").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) set({ view: b.dataset.v, county: "", tract: "" }); });
  $("#show").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) set({ show: b.dataset.v }); });
  $("#county").addEventListener("change", (e) => {
    const c = e.target.value;
    const keep = state.tract && byId.get(state.tract)?.c === c;
    set({ county: c, tract: keep ? state.tract : "" });
  });
  $("#lihtc").addEventListener("change", (e) => set({ lihtc: e.target.checked }));
  $("#tracts").addEventListener("click", (e) => { const i = e.target.dataset?.i; if (i != null) set({ tract: TR[+i].id }); });
  $("#list").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-t]"); if (!b) return;
    const t = byId.get(b.dataset.t);
    set({ tract: t.id, county: t.c });
    $("#map-wrap").scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
  $("#clear-tract").addEventListener("click", () => set({ tract: "" }));
  document.querySelectorAll(".js-reset").forEach((b) => b.addEventListener("click", () => set({ ...DEFAULTS })));
  document.querySelectorAll(".js-share").forEach((b) => b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(location.origin + location.pathname + serializeState(state)); b.textContent = "Link copied"; }
    catch { b.textContent = "Copy failed"; }
    setTimeout(() => (b.textContent = "Copy link"), 1500);
  }));
}

fetch(new URL("./tracts.json", import.meta.url)).then((r) => r.json()).then((g) => {
  DATA = g; TR = g.tracts;
  TR.forEach((t) => byId.set(t.id, t));
  svg.setAttribute("viewBox", g.viewBox.join(" "));
  const gT = $("#tracts"), gL = $("#lihtc-layer");
  const frag = document.createDocumentFragment(), fragL = document.createDocumentFragment();
  TR.forEach((t, i) => {
    const p = el("path", { d: t.d, "data-i": i });
    paths.push(p); frag.appendChild(p);
    if (t.tc > 0) fragL.appendChild(el("path", { d: t.d }));
  });
  gT.appendChild(frag); gL.appendChild(fragL);
  const cs = counties(TR);
  $("#county").insertAdjacentHTML("beforeend", cs.map((c) => `<option value="${c.name}">${c.name}</option>`).join(""));
  state = parseState(location.search, new Set(cs.map((c) => c.name)), new Set(TR.map((t) => t.id)));
  $("#loading").remove();
  wire(); render();
}).catch(() => { $("#loading").textContent = "The map data did not load. Reload the page to try again."; });
