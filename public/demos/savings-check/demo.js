// Savings check: sliders, readout and the estimate chart. All math is in model.js and runs in the browser.
import { runPilot, opts, DEFAULTS, LIMITS, parseState, serializeState } from "./model.js";

const $ = (s) => document.querySelector(s);
const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};
const f1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
const sg = (v) => (Math.abs(v) < 0.05 ? "" : v > 0 ? "+" : "\u2212") + f1(Math.abs(v));

let state = parseState(location.search);
const SLIDERS = ["saving", "homes", "shift", "noise"];
const LABEL = { saving: (v) => f1(v) + "%", homes: (v) => String(v), shift: (v) => sg(v) + "%", noise: (v) => f1(v) + "%" };

function readout(rows) {
  $("#readout").innerHTML = rows.map(([k, v, s]) => `<div><dt>${k}</dt><dd>${v}${s ? `<small>${s}</small>` : ""}</dd></div>`).join("");
}

function syncControls() {
  for (const k of SLIDERS) { $("#" + k).value = state[k]; $("#" + k + "-out").textContent = LABEL[k](state[k]); }
  document.querySelectorAll("#try button").forEach((b) => b.classList.toggle("on", serializeState({ ...state, seed: DEFAULTS.seed }) === b.dataset.q && state.seed === DEFAULTS.seed));
}

function render() {
  syncControls();
  const r = runPilot(opts(state));
  const b = r.baselineOnly, d = r.withComparison, truth = state.saving;
  const covers = (x) => x.lo <= truth && truth <= x.hi;
  readout([
    ["Before vs after", f1(b.mean) + "%", `95% range ${f1(b.lo)} to ${f1(b.hi)}%; ${covers(b) ? "includes" : "misses"} the true ${f1(truth)}%`],
    ["Against comparison homes", f1(d.mean) + "%", `95% range ${f1(d.lo)} to ${f1(d.hi)}%; ${covers(d) ? "includes" : "misses"} the true ${f1(truth)}%`],
    ["Baseline models that pass", `${r.fitPass} of ${r.homes.length}`, `fit checks: CV(RMSE) ≤ ${LIMITS.cv * 100}%, bias ≤ ${LIMITS.nmbe * 100}%`],
  ]);
  const n = state.homes;
  $("#line").textContent = r.flag
    ? `The comparison homes, which got no upgrade, changed by ${sg(r.comparison.mean)}% on their own. Before-vs-after counts that change as part of the saving; `
      + `comparing with them removes it. When the two answers differ by more than 3 points, report the comparison-home result.`
    : `With no change hitting every home, both methods land near the true saving. The comparison homes moved by ${sg(r.comparison.mean)}%.`;
  $("#flag").hidden = !r.flag;
  drawChart(r, truth);
  $("#fsu-note").textContent = `Savings uncertainty (the Guideline 14 test that the saving stands out from a home's normal ups and downs, at most ${LIMITS.fsu * 100}%): `
    + `${r.fsuPass} of ${n} upgraded homes pass.`;
}

function drawChart(r, truth) {
  const svg = $("#chart");
  svg.replaceChildren(el("title", { id: "chart-title" }, "Measured savings by method, with the true saving"));
  const narrow = svg.getBoundingClientRect().width < 500;
  const W = narrow ? 420 : 720, H = 250, L = narrow ? 120 : 190, R = 16, T = 26, B = 36;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const all = r.homes.map((h) => h.pct).concat([truth, r.baselineOnly.lo, r.withComparison.hi, 0]);
  const lo = Math.floor(Math.min(...all) / 5) * 5, hi = Math.ceil(Math.max(...all) / 5) * 5;
  const x = (v) => L + (v - lo) / (hi - lo) * (W - L - R);
  const rows = [
    { label: narrow ? "Before vs after" : "Before vs after (upgraded homes)", est: r.baselineOnly, dots: r.homes.filter((h) => h.arm === "treated"), cls: "est-b" },
    { label: narrow ? "With comparison" : "Against comparison homes", est: r.withComparison, dots: null, cls: "est-d" },
    { label: narrow ? "Comparison homes" : "Comparison homes (no upgrade)", est: r.comparison, dots: r.homes.filter((h) => h.arm === "comparison"), cls: "est-c" },
  ];
  const rowY = (i) => T + 26 + i * ((H - T - B - 52) / 2);
  const step = (hi - lo) > 40 ? 10 : 5;
  for (let v = lo; v <= hi; v += step) {
    svg.appendChild(el("line", { x1: x(v), x2: x(v), y1: T, y2: H - B, class: v === 0 ? "zero" : "grid" }));
    svg.appendChild(el("text", { x: x(v), y: H - B + 16, "text-anchor": "middle" }, (v < 0 ? "\u2212" + -v : v) + "%"));
  }
  svg.appendChild(el("text", { x: (L + W - R) / 2, y: H - 4, "text-anchor": "middle", class: "muted" }, "Measured change in energy use (saving is positive)"));
  svg.appendChild(el("line", { x1: x(truth), x2: x(truth), y1: T - 6, y2: H - B, class: "truth" }));
  svg.appendChild(el("text", { x: x(truth), y: T - 10, "text-anchor": "middle", class: "strong" }, `True saving ${f1(truth)}%`));
  rows.forEach((row, i) => {
    const y = rowY(i);
    svg.appendChild(el("text", { x: L - 10, y: y + 4, "text-anchor": "end" }, row.label));
    if (row.dots) row.dots.forEach((h, j) => svg.appendChild(el("circle", { cx: x(h.pct), cy: y + ((j % 5) - 2) * 3, r: 2.6, class: "dot " + row.cls })));
    svg.appendChild(el("line", { x1: x(row.est.lo), x2: x(row.est.hi), y1: y, y2: y, class: "ci " + row.cls }));
    for (const v of [row.est.lo, row.est.hi]) svg.appendChild(el("line", { x1: x(v), x2: x(v), y1: y - 6, y2: y + 6, class: "ci " + row.cls }));
    svg.appendChild(el("circle", { cx: x(row.est.mean), cy: y, r: 6, class: "est " + row.cls }));
  });
}

let urlTimer = null, raf = 0;
function update(patch) {
  Object.assign(state, patch);
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(render);
  clearTimeout(urlTimer);
  urlTimer = setTimeout(() => history.replaceState(null, "", location.pathname + serializeState(state) + location.hash), 200);
}

for (const k of SLIDERS) $("#" + k).addEventListener("input", (e) => update({ [k]: Number(e.target.value) }));
$("#reroll").addEventListener("click", () => update({ seed: 1 + Math.floor(Math.random() * 999998) }));
$("#try").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) update(parseState(b.dataset.q)); });
document.querySelectorAll(".js-reset").forEach((b) => b.addEventListener("click", () => update({ ...DEFAULTS })));
document.querySelectorAll(".js-share").forEach((b) => b.addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(location.origin + location.pathname + serializeState(state)); b.textContent = "Link copied"; }
  catch { b.textContent = "Copy failed"; }
  setTimeout(() => (b.textContent = "Copy link"), 1500);
}));
window.addEventListener("resize", () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(render); });
render();
