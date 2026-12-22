// Energy burden screen: map, readout and "where to start" list. Static: JSON files on this site, no requests elsewhere.
// tracts.json loads first; props.json (tax-credit properties), areas.json (DFW neighborhoods) and places.json (search)
// load only when their layer or the search box is first used; blockgroups.json (10 DFW counties) when its layer is switched on.
import { METRICS, METRIC_KEYS, VIEWS, classOf, summarize, inView, counties, topCounties,
  parseState, serializeState, DEFAULTS, pct, num, usd, about, BG_METRICS, bgValue, bgClass, bgFmt } from "./model.js";

const $ = (s) => document.querySelector(s);
const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** Census tract number as people write it: 48113020800 -> "208", 48113009304 -> "93.04". */
const tractNo = (id) => String(+id.slice(5, 9)) + (id.slice(9) !== "00" ? "." + id.slice(9) : "");

let DATA = null, TR = [], byId = new Map(), paths = [], state = { ...DEFAULTS };
let PROPS = null, propById = new Map(), AREAS = null, areaById = new Map(), areaPaths = new Map(), PLACES = null, placeByLabel = new Map();
let BG = null, bgById = new Map(), bgPaths = new Map(), bgDrawn = "";
/** Block group as people say it: 480850301011 -> "Block group 1, census tract 301.01". */
const CAD = { Tarrant: "Tarrant Appraisal District", Dallas: "Dallas Central Appraisal District", Johnson: "Johnson Central Appraisal District" };
const bgName = (id) => `Block group ${id.slice(11)}, census tract ${tractNo(id.slice(0, 11))}`;
const svg = $("#map");
const cache = {};
const load = (name) => (cache[name] ??= fetch(new URL(`./${name}.json`, import.meta.url)).then((r) => r.json()));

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
  if (state.place && placeByLabel.has(state.place)) {
    const [bx, by, bw, bh] = placeByLabel.get(state.place).b;
    const m = Math.max(bw, bh, 24);
    return pad([bx + bw / 2 - m / 2, by + bh / 2 - m / 2, m, m]);
  }
  if (state.county) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    TR.forEach((t, i) => {
      if (t.c !== state.county) return;
      const b = paths[i].getBBox();
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height);
    });
    if (x0 < Infinity) return pad([x0, y0, x1 - x0, y1 - y0]);
  }
  if (state.area && areaPaths.has(state.area)) {
    const b = areaPaths.get(state.area).getBBox();
    const m = Math.max(b.width / 10, b.height / 10, 30);
    return pad([b.x / 10 + b.width / 20 - m, b.y / 10 + b.height / 20 - m, 2 * m, 2 * m]);
  }
  if (state.bgid && bgPaths.has(state.bgid)) {
    const b = bgPaths.get(state.bgid).getBBox();
    const m = Math.max(b.width / 10, b.height / 10, 20);
    return pad([b.x / 10 + b.width / 20 - m, b.y / 10 + b.height / 20 - m, 2 * m, 2 * m]);
  }
  if (state.view === "nctcog") return pad(DATA.nctcogBox);
  return [x, y, w, h];
}
function pad([x, y, w, h]) {
  const p = Math.max(w, h) * 0.06;
  return [x - p, y - p, w + 2 * p, h + 2 * p].map((v) => Math.round(v * 10) / 10);
}

function drawMap() {
  const vis = new Set(inView(TR, state.view, state.county).map((t) => t.id));
  TR.forEach((t, i) => {
    const p = paths[i];
    p.setAttribute("fill", fillFor(t));
    p.classList.toggle("dim", !state.place && !vis.has(t.id));
  });
  const vb = viewBoxFor();
  svg.setAttribute("viewBox", vb.join(" "));
  svg.classList.toggle("zoomed", vb[2] < DATA.viewBox[2] * 0.6);
  // tax-credit properties: dots sized to the view
  const gP = $("#props-layer");
  gP.style.display = state.lihtc && PROPS ? "" : "none";
  if (state.lihtc && PROPS) {
    const r = Math.max(vb[2] / 260, 0.6);
    for (const c of gP.children) { c.setAttribute("r", c.dataset.id === state.prop ? r * 1.9 : r); c.classList.toggle("on", c.dataset.id === state.prop); }
  }
  // neighborhood areas
  const gA = $("#areas-layer");
  gA.style.display = state.nb && AREAS ? "" : "none";
  svg.classList.toggle("nb-on", state.nb && !!AREAS);
  for (const [id, p] of areaPaths) p.classList.toggle("on", id === state.area);
  // block groups: coloured by a housing measure, never by burden (they have none of their own)
  const gB = $("#bg-layer");
  gB.style.display = state.bg && BG ? "" : "none";
  if (state.bg && BG) {
    if (bgDrawn !== state.bgm) {
      const cau = [];
      for (const b of BG.bgs) {
        const x = bgValue(b, state.bgm), k = bgClass(state.bgm, b);
        const p = bgPaths.get(b.id);
        p.setAttribute("fill", x.status === "withheld" ? "url(#hatch)" : k < 0 ? "var(--nodata)" : `var(--c${k + 1})`);
        p.firstChild.textContent = `${bgName(b.id)}: ${x.status === "withheld" ? "too uncertain at this scale" : x.status === "notcovered" ? "not covered yet"
          : bgFmt(state.bgm, x.v)}${x.status === "caution" ? " (use with caution)" : ""}`;
        if (x.status === "caution") cau.push(el("path", { d: b.d, class: "cau" }));
      }
      $("#bg-caution").replaceChildren(...cau);
      bgDrawn = state.bgm;
    }
    // hatch and dots about 6 px on screen at any zoom (the layer is drawn at 10x inside scale(0.1))
    const k = Math.round(100 * 10 * vb[2] / (svg.clientWidth || 700)) / 100;
    $("#hatch").setAttribute("patternTransform", `rotate(45) scale(${k})`);
    $("#dots").setAttribute("patternTransform", `scale(${k})`);
  }
  const sel = $("#sel-layer");
  sel.replaceChildren();
  if (state.tract && byId.has(state.tract)) sel.appendChild(el("path", { d: byId.get(state.tract).d, class: "selp" }));
  if (state.bg && state.bgid && bgById.has(state.bgid)) sel.appendChild(el("path", { d: bgById.get(state.bgid).d, class: "selp", transform: "scale(0.1)" }));
  const where = state.place || (state.county ? state.county + " County" : VIEWS[state.view]);
  $("#map-title").textContent = state.bg
    ? `${BG_METRICS[state.bgm].label}, by block group (10 Dallas–Fort Worth counties); elsewhere ${METRICS[state.show].label.toLowerCase()}, by census tract, ${where}`
    : `${METRICS[state.show].label}, by census tract, ${where}`;
}

function drawLegend() {
  const m = METRICS[state.show];
  const off = m.breaks.length === 5 ? 0 : 1;
  const sw = m.legend.map((lab, k) => `<span><i class="sw" style="background:var(--${m.ramp === "warm" ? "w" : "c"}${k + off})"></i>${lab}</span>`).join("");
  $("#legend").innerHTML = `<strong>${m.short}:</strong> ${sw}<span><i class="sw" style="background:var(--nodata)"></i>no data</span>`
    + (state.lihtc ? `<span><i class="sw dot"></i>tax-credit apartment property</span>` : "")
    + (state.nb ? `<span><i class="sw nbsw"></i>neighborhood association area</span>` : "");
  $("#nb-credit").hidden = !state.nb;
  const bl = $("#bg-legend");
  bl.hidden = !state.bg;
  if (state.bg) {
    const b = BG_METRICS[state.bgm];
    bl.innerHTML = `<strong>Block groups, ${b.short.toLowerCase()}:</strong> `
      + b.legend.map((lab, k) => `<span><i class="sw" style="background:var(--c${k + 1})"></i>${lab}</span>`).join("")
      + (state.bgm === "ap" ? `<span><i class="sw" style="background:var(--nodata)"></i>not covered yet (outside Tarrant, Dallas and Johnson counties)</span>`
        : `<span><i class="sw hatchsw"></i>too uncertain at this scale</span><span><i class="sw dotsw"></i>use with caution</span>`
          + `<span><i class="sw" style="background:var(--nodata)"></i>no data</span>`);
  }
  $("#bg-credit").hidden = !state.bg;
  $("#bg-credit-ap").hidden = !(state.bg && state.bgm === "ap");
}

/** Extra rows while a transportation measure is shown (o: tract, area or summary with tf/ts/tk/ht or long names). */
function transportRows(o) {
  if (!METRICS[state.show].transport) return [];
  const tf = o.tf ?? o.transport, ts = o.ts ?? o.transportSP, tk = o.tk ?? o.transportCost, ht = o.ht ?? o.homePlus;
  return [
    ["Transportation, family at 80% AMI", pct(tf), tk != null ? `about ${usd(Math.round(tk / 100) * 100)} a year (modelled)` : "modelled"],
    ["Transportation, single parent at 50% AMI", pct(ts), "modelled"],
    ["Home + transportation", pct(ht), "low-income home energy (2022) + family at 80% AMI"],
  ];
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
    ["Share of income on home energy", pct(s.burden), "low-income households: total spending over total income"],
    ["Spending more than 6%", num(s.above6), s.above6Share != null ? `${Math.round(100 * s.above6Share)}% of low-income households` : ""],
    ["Weatherizing would save", s.weatherize != null ? usd(s.weatherize) + " a year" : "no data", "per low-income home, on average"],
    ["A heat pump would save", s.heatpump != null ? usd(s.heatpump) + " a year" : "no data", "per low-income home, on average"],
    ["Tax-credit apartment properties", num(s.taxCredit), "HUD's list"],
    ...transportRows(s),
  ]);
  const t = state.tract && byId.get(state.tract);
  $("#tract-box").hidden = !t;
  if (t) {
    $("#tract-name").textContent = `Census tract ${tractNo(t.id)}, ${t.c} County`;
    readout($("#tract"), [
      ["Low-income households", num(t.li), `of ${num(t.hh)} households`],
      ["Share of income on home energy", pct(t.eb), "low-income households, average"],
      ["Spending more than 6%", num(t.a6), t.li ? `${Math.round(100 * t.a6 / t.li)}% of low-income households` : ""],
      ["Weatherizing would save", t.wx != null ? usd(t.wx) + " a year" : "no data", "per low-income home"],
      ["A heat pump would save", t.hp != null ? usd(t.hp) + " a year" : "no data", "per low-income home"],
      ["Tax-credit apartment properties", num(t.tc), ""],
      ...transportRows(t),
    ]);
    $("#tract-geoid").textContent = `Tract ID ${t.id}`;
  }
  // tax-credit property card
  const pr = state.prop && propById.get(state.prop);
  $("#prop-box").hidden = !pr;
  if (pr) {
    $("#prop-name").textContent = `${pr.nm}, ${pr.city}`;
    readout($("#prop"), [
      ["Apartments", num(pr.u), `${num(pr.lu)} for low-income households${pr.sr ? "; for seniors" : ""}`],
      ["In service since", pr.yr ? String(pr.yr) : "not listed", "HUD's list"],
      ["Share of income on home energy", pct(pr.eb), "in this neighborhood, low-income households"],
      ["Weatherizing would save", pr.wx != null ? usd(pr.wx) + " a year" : "no data", "in this neighborhood, per low-income home"],
      ["A heat pump would save", pr.hp != null ? usd(pr.hp) + " a year" : "no data", "in this neighborhood, per low-income home"],
    ]);
    $("#prop-note").textContent = `"In this neighborhood" means census tract ${tractNo(pr.t)}, ${pr.c} County, where the property sits; `
      + `those figures are for the tract's low-income households, not this building. The apartments and year are the property's own.`;
  }
  // neighborhood area card
  const a = state.area && areaById.get(state.area);
  $("#nb-box").hidden = !a;
  if (a) {
    $("#nb-name").textContent = `${a.nm}, ${a.city}`;
    if (a.hh == null) {
      readout($("#nb"), [["Homes", "No homes in this area", "2020 census"]]);
      $("#nb-note").textContent = "";
    } else {
      readout($("#nb"), [
        ["Low-income households", num(a.li), `of ${num(a.hh)} households`],
        ["Share of income on home energy", pct(a.eb), `low-income households; all households ${pct(a.ba)}`],
        ["Spending more than 6%", num(a.a6), a.li ? `${Math.round(100 * a.a6 / a.li)}% of low-income households` : ""],
        ["Weatherizing would save", a.wx != null ? usd(a.wx) + " a year" : "no data", "per low-income home"],
        ["A heat pump would save", a.hp != null ? usd(a.hp) + " a year" : "no data", "per low-income home"],
        ...transportRows(a),
      ]);
      $("#nb-note").textContent = a.st
        ? `These figures are for census tract ${tractNo(a.st)}, which contains this neighborhood.`
        : `Estimated from the ${a.nt} census tracts this area overlaps, split by where its homes are (2020 census blocks).`;
    }
  }
  // block group card: housing measures are the block group's own; burden and savings are its tract's
  const b = state.bgid && bgById.get(state.bgid);
  $("#bg-box").hidden = !b;
  if (b) {
    $("#bg-name").textContent = `${bgName(b.id)}, ${b.c} County`;
    const row = (k) => {
      const x = bgValue(b, k);
      const v = x.status === "withheld" ? "too uncertain at this scale" : bgFmt(k, x.v, x.moe);
      return [BG_METRICS[k].label, v, x.status === "caution" ? "use with caution (wide margin)" : x.status === "withheld" ? "margin too wide to show" : "ACS 2020–2024"];
    };
    const tf = BG.tracts[b.id.slice(0, 11)] || [null, null, null, null];
    const ap = b.ap
      ? [["Apartment complexes", num(b.ap[0]), `${num(b.ap[1])} built before 1980${b.ap[3] ? `; median year built ${b.ap[3]}` : ""}; ${CAD[b.c]}`],
         b.ap[5] != null ? ["Apartment homes", num(b.ap[5]), `in complexes that list a unit count; ${CAD[b.c]}`]
           : ["Apartment homes", "not listed", b.c === "Dallas" ? `no unit count listed here by the ${CAD[b.c]}` : `not listed by the ${CAD[b.c]}`],
         ["Duplex-to-fourplex properties", num(b.ap[4]), CAD[b.c]]]
      : [["Apartment complexes", "not covered yet (outside Tarrant, Dallas and Johnson counties)", ""]];
    readout($("#bg"), [
      ["Households", b.hh != null ? num(b.hh) + (b.hm != null ? ` ± ${num(b.hm)}` : "") : "no data", "ACS 2020–2024"],
      ...["rs", "a5", "b8", "eh", "pv", "mi"].map(row),
      ...ap,
      ["Share of income on home energy", pct(tf[1]), `tract figure, low-income households; all households ${pct(tf[0])}`],
      ["Weatherizing would save", tf[2] != null ? usd(tf[2]) + " a year" : "no data", "tract figure, per low-income home"],
      ["A heat pump would save", tf[3] != null ? usd(tf[3]) + " a year" : "no data", "tract figure, per low-income home"],
    ]);
    $("#bg-note").textContent = `Block groups show housing characteristics; energy burden is estimated by tract (DOE LEAD) and shown as the tract's `
      + `(census tract ${tractNo(b.id.slice(0, 11))}). Block group ID ${b.id}.`;
  }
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
  document.querySelectorAll("#view button").forEach((b) => b.classList.toggle("on", !state.county && !state.place && b.dataset.v === state.view));
  document.querySelectorAll("#show button, #show-t button").forEach((b) => b.classList.toggle("on", b.dataset.v === state.show));
  $("#county").value = state.county;
  $("#lihtc").checked = state.lihtc;
  $("#nbcheck").checked = state.nb;
  $("#bgcheck").checked = state.bg;
  $("#bgm").value = state.bgm;
  $("#bgm").disabled = !state.bg;
  $("#place").value = state.place;
  $("#clear-place").hidden = !state.place;
  drawMap(); drawLegend(); drawReadout(); drawList();
}

let urlTimer = null;
function writeUrl() {
  clearTimeout(urlTimer);
  urlTimer = setTimeout(() => history.replaceState(null, "", location.pathname + serializeState(state) + location.hash), 150);
}
const set = (patch) => { Object.assign(state, patch); render(); writeUrl(); ensureLayers().then(() => { render(); writeUrl(); }); };

// ---- lazy layers
function ensureLayers() {
  const jobs = [];
  if (state.lihtc && !PROPS) jobs.push(load("props").then((d) => {
    if (PROPS) return;
    PROPS = d.props;
    const frag = document.createDocumentFragment();
    for (const p of PROPS) { propById.set(p.id, p); frag.appendChild(el("circle", { cx: p.x, cy: p.y, r: 4, "data-id": p.id, class: "prop" })); }
    $("#props-layer").appendChild(frag);
  }));
  if (state.nb && !AREAS) jobs.push(load("areas").then((d) => {
    if (AREAS) return;
    AREAS = d.areas;
    const frag = document.createDocumentFragment();
    for (const a of AREAS) {
      areaById.set(a.id, a);
      const p = el("path", { d: a.d, "data-id": a.id, class: "nb" });
      p.appendChild(el("title", {}, `${a.nm}, ${a.city}`));
      areaPaths.set(a.id, p); frag.appendChild(p);
    }
    $("#areas-layer").appendChild(frag);
  }));
  if (state.bg && !BG) jobs.push(load("blockgroups").then((d) => {
    if (BG) return;
    BG = d;
    const frag = document.createDocumentFragment();
    for (const b of BG.bgs) {
      bgById.set(b.id, b);
      const p = el("path", { d: b.d, "data-id": b.id, class: "bg" });
      p.appendChild(el("title", {}, bgName(b.id)));
      bgPaths.set(b.id, p); frag.appendChild(p);
    }
    $("#bg-layer").insertBefore(frag, $("#bg-caution"));
  }));
  if (state.place && !PLACES) jobs.push(loadPlaces());
  return Promise.all(jobs).then(() => {
    if (state.prop && PROPS && !propById.has(state.prop)) state.prop = "";
    if (state.area && AREAS && !areaById.has(state.area)) state.area = "";
    if (state.bgid && BG && !bgById.has(state.bgid)) state.bgid = "";
    if (state.place && PLACES && !placeByLabel.has(state.place)) state.place = "";
  }).catch(() => { $("#layer-error").hidden = false; });
}
function loadPlaces() {
  return load("places").then((d) => {
    if (PLACES) return;
    PLACES = d.places;
    for (const p of PLACES) placeByLabel.set(p.l, p);
    $("#places").innerHTML = PLACES.map((p) => `<option value="${esc(p.l)}"></option>`).join("");
  });
}

function wire() {
  $("#view").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) set({ view: b.dataset.v, county: "", tract: "", place: "" }); });
  for (const id of ["#show", "#show-t"]) $(id).addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) set({ show: b.dataset.v }); });
  $("#county").addEventListener("change", (e) => {
    const c = e.target.value;
    const keep = state.tract && byId.get(state.tract)?.c === c;
    set({ county: c, tract: keep ? state.tract : "", place: "" });
  });
  $("#lihtc").addEventListener("change", (e) => set({ lihtc: e.target.checked, prop: e.target.checked ? state.prop : "" }));
  $("#nbcheck").addEventListener("change", (e) => set({ nb: e.target.checked, area: e.target.checked ? state.area : "" }));
  // Switching block groups on from the statewide view moves to North Texas, where the 10 counties are.
  $("#bgcheck").addEventListener("change", (e) => set(e.target.checked
    ? { bg: true, view: state.county || state.place ? state.view : "nctcog" } : { bg: false, bgid: "" }));
  $("#bgm").addEventListener("change", (e) => set({ bgm: e.target.value }));
  $("#place").addEventListener("focus", () => { loadPlaces(); }, { once: true });
  $("#place").addEventListener("change", (e) => {
    const v = e.target.value.trim();
    loadPlaces().then(() => {
      const lc = v.toLowerCase();
      const hit = placeByLabel.get(v) || PLACES.find((p) => p.l.toLowerCase() === lc || p.l.toLowerCase() === "zip " + lc);
      if (hit) set({ place: hit.l, county: "" });
      else if (!v) set({ place: "" });
    });
  });
  $("#clear-place").addEventListener("click", () => set({ place: "" }));
  svg.addEventListener("click", (e) => {
    const c = e.target.closest("circle.prop");
    if (c) return set({ prop: c.dataset.id, area: "", tract: "", bgid: "" });
    const a = e.target.closest("path.nb");
    if (a) return set({ area: a.dataset.id, prop: "", tract: "", bgid: "" });
    const g = e.target.closest("path.bg");
    if (g) return set({ bgid: g.dataset.id, prop: "", area: "", tract: "" });
    const i = e.target.dataset?.i;
    if (i != null) set({ tract: TR[+i].id, prop: "", area: "", bgid: "" });
  });
  $("#list").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-t]"); if (!b) return;
    const t = byId.get(b.dataset.t);
    set({ tract: t.id, county: t.c, place: "", prop: "", area: "" });
    $("#map-wrap").scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
  $("#clear-tract").addEventListener("click", () => set({ tract: "" }));
  $("#clear-prop").addEventListener("click", () => set({ prop: "" }));
  $("#clear-nb").addEventListener("click", () => set({ area: "" }));
  $("#clear-bg").addEventListener("click", () => set({ bgid: "" }));
  document.querySelectorAll(".js-reset").forEach((b) => b.addEventListener("click", () => set({ ...DEFAULTS })));
  document.querySelectorAll(".js-share").forEach((b) => b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(location.origin + location.pathname + serializeState(state)); b.textContent = "Link copied"; }
    catch { b.textContent = "Copy failed"; }
    setTimeout(() => (b.textContent = "Copy link"), 1500);
  }));
}

load("tracts").then((g) => {
  DATA = g; TR = g.tracts;
  TR.forEach((t) => byId.set(t.id, t));
  svg.setAttribute("viewBox", g.viewBox.join(" "));
  const gT = $("#tracts");
  const frag = document.createDocumentFragment();
  TR.forEach((t, i) => {
    const p = el("path", { d: t.d, "data-i": i });
    paths.push(p); frag.appendChild(p);
  });
  gT.appendChild(frag);
  const cs = counties(TR);
  $("#county").insertAdjacentHTML("beforeend", cs.map((c) => `<option value="${c.name}">${c.name}</option>`).join(""));
  state = parseState(location.search, new Set(cs.map((c) => c.name)), new Set(TR.map((t) => t.id)));
  $("#loading").remove();
  wire(); render();
  ensureLayers().then(render);
}).catch(() => { $("#loading").textContent = "The map data did not load. Reload the page to try again."; });
