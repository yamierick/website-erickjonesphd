// Backup power screen: filters, map of facilities over county and tract outlines, detail card and sortable list.
// Data: facilities.json and base.json (both built from the backup power screen's web files).
import { SVI_CLASSES, sviClass, TOP_QUARTER, SORTS, filterFacilities, sortFacilities, summarize, num, usd, costRange,
  DEFAULTS, parseState, serializeState } from "./model.js";

const $ = (s) => document.querySelector(s);
const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let D, B, KINDS, byId, state, shown = 25, raf = 0, urlTimer = null, dots = new Map();

// Kinds whose REopt calibration runs are still to come (DFW GIS chat, 2026-12-07).
const COMING = new Set(["Nursing home", "Police station", "Emergency shelter", "Senior housing (HUD)"]);
const cls = (f) => { const c = sviClass(f.v); return c < 0 ? "sna" : "s" + c; };
const svi = (f) => (f.v == null ? "no data" : `${f.v}th percentile`);

function readout(rows) {
  $("#readout").innerHTML = rows.map(([k, v, s]) => `<div><dt>${k}</dt><dd>${v}${s ? `<small>${s}</small>` : ""}</dd></div>`).join("");
}

function syncControls() {
  $("#kind").value = state.kind; $("#county").value = state.county; $("#top").checked = state.top; $("#sort").value = state.sort;
}

function render() {
  syncControls();
  const list = sortFacilities(filterFacilities(D.facilities, { ...state, q: $("#q").value }), state.sort);
  const s = summarize(list, KINDS.length);
  const where = state.county ? `${state.county} County` : "the 16 NCTCOG counties";
  readout([
    ["Facilities shown", num(s.n), state.kind === "" ? where : `${KINDS[Number(state.kind)].toLowerCase()}, ${where}`],
    ["In the most vulnerable quarter of tracts", num(s.top), `SVI ${TOP_QUARTER}th percentile or higher`],
    ["With a screening cost", num(s.priced), s.priced ? `total ${usd(s.costLow)}–${usd(s.costHigh)}` : "kinds not calibrated yet"],
  ]);
  const on = new Set(list.map((f) => f.id));
  for (const [id, c] of dots) { c.classList.toggle("off", !on.has(id)); c.classList.toggle("sel", id === state.id); }
  const sel = dots.get(state.id);
  if (sel) sel.parentNode.appendChild(sel);  // draw the selected dot on top
  zoom(list);
  card();
  table(list);
}

/** Fit the map to the county picked (or the whole region). */
function zoom(list) {
  const [, , W, H] = B.viewBox;
  if (!state.county) { $("#map").setAttribute("viewBox", `0 0 ${W} ${H}`); return; }
  const pts = D.facilities.filter((f) => f.co === state.county);
  if (!pts.length) return;
  let x0 = Math.min(...pts.map((f) => f.x)), x1 = Math.max(...pts.map((f) => f.x));
  let y0 = Math.min(...pts.map((f) => f.y)), y1 = Math.max(...pts.map((f) => f.y));
  const pad = 40, w = Math.max(x1 - x0 + 2 * pad, 300), h = Math.max(y1 - y0 + 2 * pad, 216);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, r = Math.max(w / W, h / H);
  $("#map").setAttribute("viewBox", `${cx - (r * W) / 2} ${cy - (r * H) / 2} ${r * W} ${r * H}`);
}

function card() {
  const box = $("#card"), f = byId.get(state.id);
  if (!f) { box.hidden = true; return; }
  box.hidden = false;
  const sn = f.sn ? ` <small>(${esc(f.sn)})</small>` : "";
  const rows = [
    ["Size", f.sz ? esc(f.sz) : "unknown"],
    ["Qualifies for the program", f.q ? "Yes, by facility type" : "Only if the city or county designates it"],
    ["Generator on record", f.g === "yes" ? "Yes (FEMA shelter data)" : f.g === "no" ? "No (FEMA shelter data)" : "Unknown"],
    ["Social vulnerability", `${svi(f)} <small>(census tract, CDC/ATSDR SVI 2022)</small>`],
    ["Hazard rating", `${esc(f.h ?? "no data")} <small>(census tract, FEMA National Risk Index)</small>`],
    ["Outage history", f.oh == null ? "no data" : `${f.oh} hours a year; longest ${num(f.ol)} hours <small>(${esc(f.co)} County, not the facility's own; 2018–2025)</small>`],
    ["Critical load", (f.kw == null ? "not estimated" : `${num(f.kw)} kW <small>(estimated: half of peak, capped at 2.5 MW)</small>`) + sn],
    ["Backup power cost", (f.lo != null ? `${costRange(f)} <small>(${f.cm != null ? `midpoint ${usd(f.cm)}; ` : ""}screening estimate, not a quote)</small>`
      : COMING.has(KINDS[f.k]) ? "cost not estimated yet <small>(costs for these facility types are coming)</small>" : "cost not estimated yet") + sn],
    ["Program grant, at most", f.gm == null ? "–" : `${usd(f.gm)} <small>(${f.hi == null
      ? "$500 per kW of critical load; the cost is not estimated yet" : "lesser of $500 per kW of critical load and the cost"})</small>`],
    ["NOx in 48 hours", f.nox == null ? "–" : `up to ${f.nox} kg <small>(upper bound, at the federal limit)</small>`
      + (f.oz ? ` <small>· in the DFW ozone nonattainment area</small>` : "")],
  ];
  box.innerHTML = `<h3>${esc(f.nm)}</h3><p class="sub">${esc(KINDS[f.k])} · ${esc(f.ci ? f.ci + ", " : "")}${esc(f.co)} County`
    + ` <button type="button" class="reset" id="clear">Clear</button></p>`
    + `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>`;
  $("#clear").addEventListener("click", () => update({ id: "" }));
}

function table(list) {
  $("#list-head").textContent = `${num(list.length)} facilities, sorted by ${SORTS[state.sort].label.toLowerCase()}`;
  const rows = list.slice(0, shown).map((f) => `<tr data-id="${esc(f.id)}" tabindex="0" class="${f.id === state.id ? "sel" : ""}">`
    + `<td class="nm">${esc(f.nm)}<small>${esc(KINDS[f.k])} · ${esc(f.ci || f.co)}</small></td>`
    + `<td class="n"><span class="sw ${cls(f)}"></span>${f.v ?? "–"}</td>`
    + `<td class="n">${f.oh ?? "–"}</td><td class="n">${f.ol == null ? "–" : num(f.ol)}</td>`
    + `<td class="n">${f.kw == null ? "–" : num(f.kw)}</td>`
    + `<td class="n">${f.lo == null ? "–" : `${usd(f.lo)}–${usd(f.hi)}`}</td></tr>`).join("");
  $("#list").innerHTML = `<thead><tr><th>Facility</th><th class="n">SVI</th><th class="n">Outage h/yr</th><th class="n">Longest (h)</th>`
    + `<th class="n">Critical load (kW)</th><th class="n">Screening cost</th></tr></thead><tbody>${rows}</tbody>`;
  $("#more").hidden = list.length <= shown;
}

function update(patch) {
  if ("kind" in patch || "county" in patch || "top" in patch || "sort" in patch) shown = 25;
  Object.assign(state, patch);
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(render);
  clearTimeout(urlTimer);
  urlTimer = setTimeout(() => history.replaceState(null, "", location.pathname + serializeState(state) + location.hash), 200);
}

function drawBase() {
  const [, , W, H] = B.viewBox;
  $("#map").setAttribute("viewBox", `0 0 ${W} ${H}`);
  const g = $("#base");
  for (const t of B.tracts || []) { const c = sviClass(t.v); g.appendChild(el("path", { d: t.d, class: "tract " + (c < 0 ? "sna" : "s" + c) })); }
  for (const c of B.counties) {
    const path = el("path", { d: c.d, class: "county" });
    g.appendChild(path);
    const bb = path.getBBox();
    g.appendChild(el("text", { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2, "text-anchor": "middle", class: "clabel" }, c.name));
  }
  const pts = $("#pts");
  for (const f of D.facilities) {
    const c = el("circle", { cx: f.x, cy: f.y, r: 5, class: cls(f), "data-id": f.id });
    c.appendChild(el("title", {}, `${f.nm} (${KINDS[f.k]}), SVI ${f.v ?? "no data"}`));
    pts.appendChild(c); dots.set(f.id, c);
  }
  $("#legend").innerHTML = SVI_CLASSES.map((c, i) => `<li><span class="sw s${i}"></span>SVI ${c.label}</li>`).join("")
    + `<li><span class="sw sna"></span>No SVI data</li>`;
}

async function main() {
  const get = (f) => fetch(f).then((r) => { if (!r.ok) throw new Error(f); return r.json(); });
  try { [D, B] = await Promise.all([get("./facilities.json"), get("./base.json")]); }
  catch { $("#loading").textContent = "The facilities did not load. Reload the page to try again."; return; }
  KINDS = D.kinds;
  byId = new Map(D.facilities.map((f) => [f.id, f]));
  const counties = [...new Set(D.facilities.map((f) => f.co))].sort();
  $("#kind").innerHTML = `<option value="">All kinds</option>` + KINDS.map((k, i) => `<option value="${i}">${esc(k)}</option>`).join("");
  $("#county").innerHTML = `<option value="">All 16 counties</option>` + counties.map((c) => `<option>${esc(c)}</option>`).join("");
  $("#sort").innerHTML = Object.entries(SORTS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join("");
  $("#calib").innerHTML = `<thead><tr><th>Kind</th><th class="n">Facilities run</th><th class="n">Median ratio</th><th class="n">Middle half</th></tr></thead><tbody>`
    + D.meta.calibration.map((c) => `<tr><td>${esc({ hospital: "Hospitals", dialysis: "Dialysis centers", fire_ems: "Fire or EMS stations" }[c.kind] || c.kind)}</td>`
      + `<td class="n">${c.n}</td><td class="n">${c.ratio_median.toFixed(2)}</td><td class="n">${c.ratio_p25.toFixed(2)}–${c.ratio_p75.toFixed(2)}</td></tr>`).join("")
    + `</tbody>`;
  state = parseState(location.search, new Set(counties), new Set(byId.keys()), KINDS.length);
  drawBase();
  $("#loading").remove();
  $("#kind").addEventListener("change", (e) => update({ kind: e.target.value }));
  $("#county").addEventListener("change", (e) => update({ county: e.target.value }));
  $("#top").addEventListener("change", (e) => update({ top: e.target.checked }));
  $("#sort").addEventListener("change", (e) => update({ sort: e.target.value }));
  $("#q").addEventListener("input", () => { shown = 25; update({}); });
  $("#pts").addEventListener("click", (e) => { const c = e.target.closest("circle"); if (c) update({ id: c.dataset.id === state.id ? "" : c.dataset.id }); });
  const pickRow = (e) => { const r = e.target.closest("tr[data-id]"); if (r) { update({ id: r.dataset.id }); $("#card").scrollIntoView({ block: "nearest" }); } };
  $("#list").addEventListener("click", pickRow);
  $("#list").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickRow(e); } });
  $("#more").addEventListener("click", () => { shown += 25; update({}); });
  document.querySelectorAll(".js-reset").forEach((b) => b.addEventListener("click", () => { $("#q").value = ""; update({ ...DEFAULTS }); }));
  document.querySelectorAll(".js-share").forEach((b) => b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(location.origin + location.pathname + serializeState(state)); b.textContent = "Link copied"; }
    catch { b.textContent = "Copy failed"; }
    setTimeout(() => (b.textContent = "Copy link"), 1500);
  }));
  render();
}
main();
