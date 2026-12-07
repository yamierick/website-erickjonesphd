// Pilot design kit: controls, readout and chart. All math is in model.js and runs in the browser.
import { power, sitesNeeded, smallestDetectable, enroll, design, ATTRITION, DEFAULTS, LIMITS, opts,
  parseState, serializeState } from "./model.js";

const $ = (s) => document.querySelector(s);
const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};
const pc = (v, d = 0) => (100 * v).toFixed(d) + "%";
const fx = (v) => (Math.round(v * 10) / 10).toString();
/** "a" or "an" before a spoken percent: an 8%, an 11%, an 18%, a 10%. */
const an = (v) => (/^(8|11|18)(\D|$)/.test(fx(v)) ? "an" : "a");
const inTen = (p) => `about ${Math.round(p * 10)} times in 10`;

let state = parseState(location.search);

function readout(rows) {
  $("#readout").innerHTML = rows.map(([k, v, s]) => `<div><dt>${k}</dt><dd>${v}${s ? `<small>${s}</small>` : ""}</dd></div>`).join("");
}

function syncControls() {
  document.querySelectorAll("#mode button").forEach((b) => b.classList.toggle("on", b.dataset.v === state.mode));
  document.querySelectorAll("#design button").forEach((b) => b.classList.toggle("on", b.dataset.v === state.design));
  $("#E").value = state.E; $("#E-out").textContent = fx(state.E) + "%";
  $("#SD").value = state.SD; $("#SD-out").textContent = fx(state.SD) + "%";
  $("#n").value = state.n; $("#n-out").textContent = state.n;
  $("#att").value = state.att; $("#P").value = state.P; $("#alpha").value = state.alpha; $("#sided").value = state.sided; $("#r").value = state.r;
  $("#n-row").style.display = state.mode === "detect" ? "" : "none";
  $("#E-label").textContent = state.mode === "detect" ? "Saving to check (%)" : "Saving you hope to detect (%)";
  $("#r-row").style.display = state.design === "two" ? "" : "none";
  document.querySelectorAll("#try button").forEach((b) => b.classList.toggle("on", serializeState(state) === b.dataset.q));
}

function render() {
  syncControls();
  const o = opts(state);
  const att = ATTRITION[state.att];
  const dropNote = att.v ? `if ${att.label.toLowerCase()} drop out` : "with no dropouts";
  const two = state.design === "two";
  if (state.mode === "need") {
    const s = sitesNeeded(o);
    if (!s) { readout([["Sites that must finish", "more than 2,000", "try a larger saving or a smaller spread"]]); $("#line").textContent = ""; drawChart(o, null); return; }
    readout([
      ["Sites that must finish", two ? `${s.n} + ${s.nc}` : String(s.n), two ? "upgraded + comparison" : "upgraded sites"],
      ["Sites to enroll", two ? `${s.enroll} + ${s.enrollComparison} = ${s.enrollTotal}` : String(s.enroll), dropNote],
      ["Chance of catching the saving", pc(s.power), `you asked for at least ${pc(state.P)}`],
    ]);
    $("#line").textContent = `To catch ${an(state.E)} ${fx(state.E)}% saving ${inTen(state.P)}, ${two ? `${s.n} upgraded sites and ${s.nc} comparison sites` : `${s.n} upgraded sites`} must finish the study. `
      + `Enroll ${two ? s.enrollTotal : s.enroll} to allow for dropouts.`;
    drawChart(o, s.n);
  } else {
    const n = state.n;
    const mde = smallestDetectable(o, n);
    const pw = power(o, n);
    const nc = design(o, n).nc;
    readout([
      ["Smallest saving these sites can reliably detect", fx(mde) + "%", `caught ${inTen(state.P)}`],
      [`Chance of catching ${an(state.E)} ${fx(state.E)}% saving`, pc(pw), pw < 0.5 ? "less than even odds" : ""],
      ["Sites to enroll", two ? `${enroll(n, att.v)} + ${enroll(nc, att.v)}` : String(enroll(n, att.v)), dropNote],
    ]);
    $("#line").textContent = `With ${two ? `${n} upgraded and ${nc} comparison sites` : `${n} sites`} finishing, a saving is caught ${inTen(state.P)} only if it is about ${fx(mde)}% or more. `
      + `${an(state.E) === "an" ? "An" : "A"} ${fx(state.E)}% saving would be caught ${pw < 0.95 ? `only ${pc(pw)} of the time` : "almost every time"}.`;
    drawChart(o, n);
  }
}

// Chart: chance of catching the saving against the number of upgraded sites that finish.
function drawChart(o, mark) {
  const svg = $("#chart");
  svg.replaceChildren(el("title", { id: "chart-title" }));
  const narrow = svg.getBoundingClientRect().width < 500;
  const W = narrow ? 420 : 720, H = narrow ? 300 : 320, L = 46, R = 16, T = 16, B = 44;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const xMax = Math.min(LIMITS.n[1], Math.max(30, Math.ceil((mark || 10) * 1.8 / 10) * 10));
  const x = (n) => L + ((n - 2) / (xMax - 2)) * (W - L - R);
  const y = (p) => T + (1 - p) * (H - T - B);
  for (const p of [0, 0.25, 0.5, 0.75, 1]) {
    svg.appendChild(el("line", { x1: L, x2: W - R, y1: y(p), y2: y(p), class: "grid" }));
    svg.appendChild(el("text", { x: L - 6, y: y(p) + 4, "text-anchor": "end" }, pc(p)));
  }
  const step = Math.max(1, Math.ceil((xMax - 2) / 60));
  const ticks = xMax <= 40 ? 5 : xMax <= 100 ? 10 : 25;
  for (let n = 0; n <= xMax; n += ticks) if (n >= 2 || n === 0) {
    const nn = Math.max(2, n);
    svg.appendChild(el("text", { x: x(nn), y: H - B + 16, "text-anchor": "middle" }, String(nn)));
  }
  svg.appendChild(el("text", { x: (L + W - R) / 2, y: H - 8, "text-anchor": "middle" }, "Upgraded sites that finish the study"));
  // target line
  svg.appendChild(el("line", { x1: L, x2: W - R, y1: y(state.P), y2: y(state.P), class: "target" }));
  svg.appendChild(el("text", { x: W - R, y: y(state.P) - 5, "text-anchor": "end", class: "strong" }, `Target: ${pc(state.P)}`));
  let d = "";
  for (let n = 2; n <= xMax; n += step) d += (d ? " L " : "M ") + x(n).toFixed(1) + " " + y(power(o, n)).toFixed(1);
  svg.appendChild(el("path", { d, class: "curve" }));
  // the 2024 pilot's size
  svg.appendChild(el("line", { x1: x(6), x2: x(6), y1: T, y2: H - B, class: "pilot" }));
  svg.appendChild(el("text", { x: x(6) + 4, y: T + 10, "text-anchor": "start" }, "2024 pilot: 6"));
  if (mark) {
    const p = power(o, mark);
    svg.appendChild(el("circle", { cx: x(mark), cy: y(p), r: 5.5, class: "dot" }));
    svg.appendChild(el("text", { x: x(mark) + (x(mark) > W - 120 ? -8 : 8), y: y(p) + 16, "text-anchor": x(mark) > W - 120 ? "end" : "start", class: "strong" }, `${mark} sites: ${pc(p)}`));
  }
  $("#chart-title").textContent = `Chance of catching ${an(state.E)} ${fx(state.E)}% saving, by number of upgraded sites that finish`;
}

let urlTimer = null, raf = 0;
function update(patch) {
  Object.assign(state, patch);
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(render);
  clearTimeout(urlTimer);
  urlTimer = setTimeout(() => history.replaceState(null, "", location.pathname + serializeState(state) + location.hash), 200);
}

$("#mode").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) update({ mode: b.dataset.v }); });
$("#design").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) update({ design: b.dataset.v }); });
$("#E").addEventListener("input", (e) => update({ E: Number(e.target.value) }));
$("#SD").addEventListener("input", (e) => update({ SD: Number(e.target.value) }));
$("#n").addEventListener("input", (e) => update({ n: Number(e.target.value) }));
$("#att").addEventListener("change", (e) => update({ att: Number(e.target.value) }));
$("#P").addEventListener("change", (e) => update({ P: Number(e.target.value) }));
$("#alpha").addEventListener("change", (e) => update({ alpha: Number(e.target.value) }));
$("#sided").addEventListener("change", (e) => update({ sided: e.target.value }));
$("#r").addEventListener("change", (e) => update({ r: Number(e.target.value) }));
$("#try").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) update(parseState(b.dataset.q)); });
document.querySelectorAll(".js-reset").forEach((b) => b.addEventListener("click", () => update({ ...DEFAULTS })));
document.querySelectorAll(".js-share").forEach((b) => b.addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(location.origin + location.pathname + serializeState(state)); b.textContent = "Link copied"; }
  catch { b.textContent = "Copy failed"; }
  setTimeout(() => (b.textContent = "Copy link"), 1500);
}));
window.addEventListener("resize", () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(render); });
render();
