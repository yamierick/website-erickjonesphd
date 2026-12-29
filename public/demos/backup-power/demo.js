// Backup power screen: filters, map of facilities over county and tract outlines, detail card and sortable list.
// Data: facilities.json and base.json (NCTCOG, default) or facilities_texas.json and base_texas.json (all of Texas, loaded when
// picked); all built from the backup power screen's web files.
import { SVI_CLASSES, sviClass, TOP_QUARTER, SORTS, filterFacilities, sortFacilities, summarize, num, usd, costRange,
  ozoneArea, VIEWS, DEFAULTS, parseState, serializeState } from "./model.js";

const $ = (s) => document.querySelector(s);
const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let D, B, KINDS, byId, counties, state, shown = 25, raf = 0, urlTimer = null, dots = new Map();
const cache = {}, FILES = { "": ["./facilities.json", "./base.json"], tx: ["./facilities_texas.json", "./base_texas.json"] };
const TX = () => state.view === "tx";
/** Beside every Texas dollar figure (DFW GIS chat): which REopt runs the cost ratios come from. */
const SCOPE = "cost ratios from REopt runs on facilities in each Texas climate zone";
const approx = (f) => (f.ap ? "approximate: " : "");

const cls = (f) => { const c = sviClass(f.v); return c < 0 ? "sna" : "s" + c; };
const svi = (f) => (f.v == null ? "no data" : `${f.v}th percentile`);

function readout(rows) {
  $("#readout").innerHTML = rows.map(([k, v, s]) => `<div><dt>${k}</dt><dd>${v}${s ? `<small>${s}</small>` : ""}</dd></div>`).join("");
}

function syncControls() {
  $("#view").value = state.view; $("#kind").value = state.kind; $("#county").value = state.county; $("#top").checked = state.top; $("#sort").value = state.sort;
}

function render() {
  syncControls();
  const list = sortFacilities(filterFacilities(D.facilities, { ...state, q: $("#q").value }), state.sort);
  const s = summarize(list, KINDS.length);
  const where = state.county ? `${state.county} County` : TX() ? "all of Texas" : "the 16 NCTCOG counties";
  readout([
    ["Facilities shown", num(s.n), state.kind === "" ? where : `${KINDS[Number(state.kind)].toLowerCase()}, ${where}`],
    ["In the most vulnerable quarter of tracts", num(s.top), `SVI ${TOP_QUARTER}th percentile or higher`],
    ["With a screening cost", num(s.priced), s.priced ? `total ${usd(s.costLow)}–${usd(s.costHigh)}${TX() ? `; ${SCOPE}` : ""}` : "kinds not calibrated yet"],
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
    ["Outage history", f.oh == null ? "no data" : `${approx(f)}${f.oh} hours a year; longest ${num(f.ol)} hours <small>(${esc(f.co)} County, not the facility's own; 2018–2025${
      f.ap ? "; outage reports exceed the county's customers, so readings are capped at the county total" : ""})</small>`],
    ["Critical load", (f.kw == null ? "not estimated" : `${num(f.kw)} kW <small>(estimated: half of peak, capped at 2.5 MW)</small>`) + sn],
    ["Backup power cost", (f.lo != null ? `${costRange(f)} <small>(${f.cm != null ? `midpoint ${usd(f.cm)}; ` : ""}screening estimate, not a quote${TX() ? `; ${SCOPE}` : ""})</small>`
      : "not estimated") + sn],
    ["Program grant, at most", f.gm == null ? "–" : `${usd(f.gm)} <small>(${f.hi == null
      ? "$500 per kW of critical load; the cost is not estimated yet" : `lesser of $500 per kW of critical load and the cost${TX() ? `; ${SCOPE}` : ""}`})</small>`],
    ["NOx in 48 hours", f.nox == null ? "–" : `about ${f.nox} kg <small>(at the federal limit for gas engines of 130 hp or more; smaller units may emit more)</small>`
      + (f.oz ? ` <small>· in ${ozoneArea(f.co) ? "the " + ozoneArea(f.co) : "an"} ozone nonattainment area (EPA Green Book)</small>` : "")],
  ];
  box.innerHTML = `<h3>${esc(f.nm)}</h3><p class="sub">${esc(KINDS[f.k])} · ${esc(f.ci ? f.ci + ", " : "")}${esc(f.co)} County`
    + ` <button type="button" class="reset" id="clear">Clear</button></p>`
    + `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>`;
  $("#clear").addEventListener("click", () => update({ id: "" }));
}

function table(list) {
  $("#list-head").textContent = `${num(list.length)} facilities, sorted by ${SORTS[state.sort].label.toLowerCase()}`
    + (TX() ? `; costs use ${SCOPE}` : "") + (TX() && (state.sort === "oh" || state.sort === "ol") ? "; approximate (≈) county readings listed after measured ones" : "");
  const rows = list.slice(0, shown).map((f) => `<tr data-id="${esc(f.id)}" tabindex="0" class="${f.id === state.id ? "sel" : ""}">`
    + `<td class="nm">${esc(f.nm)}<small>${esc(KINDS[f.k])} · ${esc(f.ci || f.co)}</small></td>`
    + `<td class="n"><span class="sw ${cls(f)}"></span>${f.v ?? "–"}</td>`
    + `<td class="n">${f.oh == null ? "–" : (f.ap ? "≈" : "") + f.oh}</td><td class="n">${f.ol == null ? "–" : (f.ap ? "≈" : "") + num(f.ol)}</td>`
    + `<td class="n">${f.kw == null ? "–" : num(f.kw)}</td>`
    + `<td class="n">${f.lo == null ? "–" : `${usd(f.lo)}–${usd(f.hi)}`}</td></tr>`).join("");
  $("#list").innerHTML = `<thead><tr><th>Facility</th><th class="n">SVI</th><th class="n">Outage h/yr</th><th class="n">Longest (h)</th>`
    + `<th class="n">Critical load (kW)</th><th class="n">Screening cost</th></tr></thead><tbody>${rows}</tbody>`;
  $("#more").hidden = list.length <= shown;
}

function update(patch) {
  if ("view" in patch && patch.view !== state.view) { switchView(patch); return; }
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
  const g = $("#base"), pts = $("#pts");
  g.replaceChildren(); pts.replaceChildren(); dots = new Map();
  $("#map-title").textContent = TX() ? "Critical facilities in Texas, coloured by social vulnerability"
    : "Critical facilities in the 16 NCTCOG counties, coloured by social vulnerability";
  for (const t of B.tracts || []) { const c = sviClass(t.v); g.appendChild(el("path", { d: t.d, class: "tract " + (c < 0 ? "sna" : "s" + c) })); }
  for (const c of B.counties) {
    const path = el("path", { d: c.d, class: "county" });
    g.appendChild(path);
    if (TX()) continue;  // 254 names would bury the map; the county list names them
    const bb = path.getBBox();
    g.appendChild(el("text", { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2, "text-anchor": "middle", class: "clabel" }, c.name));
  }
  for (const f of D.facilities) {
    const c = el("circle", { cx: f.x, cy: f.y, r: TX() ? 4 : 5, class: cls(f), "data-id": f.id });
    c.appendChild(el("title", {}, `${f.nm} (${KINDS[f.k]}), SVI ${f.v ?? "no data"}`));
    pts.appendChild(c); dots.set(f.id, c);
  }
  $("#legend").innerHTML = SVI_CLASSES.map((c, i) => `<li><span class="sw s${i}"></span>SVI ${c.label}</li>`).join("")
    + `<li><span class="sw sna"></span>No SVI data</li>`;
  $("#shade-note").textContent = TX() ? "Dots show the facility's census tract on the CDC/ATSDR Social Vulnerability Index (percentile); "
    + "at state scale the tracts are not shaded. Each dot is a facility." : "Shading and dots both show the census tract on the CDC/ATSDR "
    + "Social Vulnerability Index (percentile). Each dot is a facility.";
  document.querySelectorAll("[data-view]").forEach((e) => (e.hidden = e.dataset.view !== state.view));
}

const CAL_KINDS = { hospital: "Hospitals", dialysis: "Dialysis centers", fire_ems: "Fire or EMS stations", nursing_home: "Nursing homes",
  police: "Police stations", senior_housing: "HUD senior housing", shelter: "Emergency shelters" };
const ZONES = { "2A": "Houston", "2B": "Laredo", "3A": "Dallas", "3B": "El Paso", "4B": "Amarillo" };

/** Cost ratios for the view on screen: NCTCOG has one row per kind; Texas has one per kind and climate zone, shown as a grid. */
function calibTable() {
  const cal = D.meta.calibration, mid = (c) => `${c.ratio_p25.toFixed(2)}–${c.ratio_p75.toFixed(2)}`;
  const name = (k) => `<td>${esc(CAL_KINDS[k] || k)}</td>`;
  if (!cal.some((c) => c.climate_zone)) {
    $("#calib").innerHTML = `<thead><tr><th>Kind</th><th class="n">Facilities run</th><th class="n">Median ratio</th><th class="n">Middle half</th></tr></thead><tbody>`
      + cal.map((c) => `<tr>${name(c.kind)}<td class="n">${c.n}</td><td class="n">${c.ratio_median.toFixed(2)}</td><td class="n">${mid(c)}</td></tr>`).join("") + `</tbody>`;
    return;
  }
  const zones = Object.keys(ZONES), at = new Map(cal.map((c) => [c.kind + c.climate_zone, c]));
  $("#calib").innerHTML = `<thead><tr><th>Kind</th>${zones.map((z) => `<th class="n">${z} (${ZONES[z]})</th>`).join("")}</tr></thead><tbody>`
    + [...new Set(cal.map((c) => c.kind))].map((k) => `<tr>${name(k)}${zones.map((z) => {
      const c = at.get(k + z);
      return `<td class="n">${c ? `${c.ratio_median.toFixed(2)}<br><small>${mid(c)}<br>${c.n} runs${c.basis === "pooled" ? ", pooled" : ""}</small>` : "–"}</td>`;
    }).join("")}</tr>`).join("") + `</tbody>`;
}

/** Load a view's two files once; later switches reuse them. */
async function load(view) {
  if (cache[view]) return cache[view];
  const get = (f) => fetch(f).then((r) => { if (!r.ok) throw new Error(f); return r.json(); });
  const [d, b] = await Promise.all(FILES[view].map(get));
  return (cache[view] = { d, b });
}

/** Point the page at one view's data: county list, ids, base map. */
function useView(v) {
  D = v.d; B = v.b; KINDS = D.kinds;
  byId = new Map(D.facilities.map((f) => [f.id, f]));
  counties = [...new Set(D.facilities.map((f) => f.co))].sort();
  $("#county").innerHTML = `<option value="">All ${counties.length} counties</option>` + counties.map((c) => `<option>${esc(c)}</option>`).join("");
  calibTable();
}

async function switchView(patch) {
  const view = patch.view, sel = $("#view");
  sel.disabled = true; $("#view-status").textContent = view === "tx" ? "Loading all of Texas (about 12,200 facilities)…" : "";
  try { useView(await load(view)); }
  catch { sel.value = state.view; sel.disabled = false; $("#view-status").textContent = "That view did not load. Try again."; return; }
  sel.disabled = false; $("#view-status").textContent = "";
  // Kind, sort and the vulnerable-quarter filter carry over; a county or facility from the other view does not.
  const county = counties.includes(patch.county ?? state.county) ? (patch.county ?? state.county) : "";
  state = { ...state, ...patch, county, id: byId.has(patch.id ?? state.id) ? (patch.id ?? state.id) : "" };
  shown = 25; drawBase();
  update({});
}

async function main() {
  const view = new URLSearchParams(location.search).get("view") === "tx" ? "tx" : "";
  try { useView(await load(view)); }
  catch { $("#loading").textContent = "The facilities did not load. Reload the page to try again."; return; }
  $("#view").innerHTML = Object.entries(VIEWS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("");
  $("#kind").innerHTML = `<option value="">All kinds</option>` + KINDS.map((k, i) => `<option value="${i}">${esc(k)}</option>`).join("");
  $("#sort").innerHTML = Object.entries(SORTS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join("");
  state = parseState(location.search, new Set(counties), new Set(byId.keys()), KINDS.length);
  drawBase();
  $("#loading").remove();
  $("#view").addEventListener("change", (e) => update({ view: e.target.value }));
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
  document.querySelectorAll(".js-reset").forEach((b) => b.addEventListener("click", () => { $("#q").value = ""; update({ ...DEFAULTS, view: state.view }); }));
  document.querySelectorAll(".js-share").forEach((b) => b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(location.origin + location.pathname + serializeState(state)); b.textContent = "Link copied"; }
    catch { b.textContent = "Copy failed"; }
    setTimeout(() => (b.textContent = "Copy link"), 1500);
  }));
  render();
}
main();
