// SPDX-License-Identifier: MIT
import { Viewer } from "./viewer.js";
import { drawSheet } from "./sketch.js";
import { RULES, RULES_FOR, SIDES, compare, measureLine, measurePosition, round } from "./rules.js";
import { approach, doubleNumbers, fmt, numberProblems, onlv, reason, ruleText, workbook } from "./export.js";
import { groupElements, groupTitle, newPosition, suggest } from "./project.js";
import { isZip, ifcFromZip } from "./unzip.js";

/* global EMBED, VERSION */
const $ = (id) => document.getElementById(id);
const state = { model: null, fileName: "", groups: [], byKey: new Map(), positions: [], tab: "positions", position: null, element: null, pending: null };
let viewer = null, worker = null, run = 0;

// Names from the file only ever become text, never markup.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "class") node.className = v;
    else if (k in node && k !== "list") node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false && c !== ""));
  return node;
}

function say(text, good = false) {
  const box = $("message");
  box.hidden = !text; box.textContent = text || ""; box.classList.toggle("good", good);
}

/* ---------- reading ---------- */

const unpack = async (base64) => {
  const raw = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("gzip"))).blob();
};
let engine = null;
async function startWorker() {
  if (!("DecompressionStream" in window)) throw new Error("Dieser Browser ist zu alt. Bitte Edge, Chrome, Firefox oder Safari aktualisieren.");
  engine ??= Promise.all([unpack(EMBED.worker), unpack(EMBED.wasm)]).then(([code, wasm]) => ({
    code: URL.createObjectURL(new Blob([code], { type: "text/javascript" })), wasm: new Blob([wasm], { type: "application/wasm" }) }));
  const { code, wasm } = await engine;
  worker?.terminate();
  worker = new Worker(code);
  return wasm;
}

function screen(name) { for (const id of ["start", "busy", "work"]) $(id).hidden = id !== name; $("tools").hidden = name !== "work"; }

async function openIfc(bytes, fileName) {
  say("");
  const mine = ++run;
  const before = state.model ? "work" : "start";
  $("busy-text").textContent = "Datei wird gelesen"; $("busy-bar").value = 0;
  screen("busy");
  const fail = (text) => { screen(before); say(`${fileName}: ${text}`); };
  try {
    if (isZip(bytes)) bytes = await ifcFromZip(bytes);
    const wasm = await startWorker();
    if (mine !== run) return;
    worker.onerror = (e) => fail(e.message || "Der Rechenteil ist abgestürzt.");
    worker.onmessage = ({ data }) => {
      if (data.type === "progress") { $("busy-text").textContent = data.text; $("busy-bar").value = data.share; }
      else if (data.type === "error") fail(data.text);
      else {
        worker.terminate(); worker = null;
        if (!data.model.elements.length) return fail("Das Modell enthält keine Bauteile mit Geometrie. Prüf beim Export, ob die Bauteile sichtbar waren und der Filter „Gesamtes Projekt“ gewählt ist.");
        showModel(data.model, fileName);
      }
    };
    worker.postMessage({ bytes, wasm }, [bytes]);
  } catch (error) { fail(error.message); }
}

function showModel(model, fileName) {
  const kept = state.pending || (state.model && state.touched ? state.positions : null);
  Object.assign(state, { model, fileName, position: null, element: null, pending: null, touched: false, unsaved: false });
  state.groups = groupElements(model.elements);
  state.byKey = new Map(state.groups.map((g) => [g.key, g]));
  state.positions = suggest(state.groups);
  $("file").textContent = [model.project, fileName].filter(Boolean).join(", ");
  document.title = `${fileName} – IFC-Ausmaß`;
  screen("work");
  try { viewer ??= new Viewer($("view"), pick); viewer.resize(); viewer.load(model.elements); }
  catch {
    if (!$("no-webgl")) $("view").append(el("p", { class: "hint", id: "no-webgl" }, "Die 3D-Ansicht braucht WebGL. Die Mengen funktionieren auch ohne."));
    viewer = null;
  }
  if (kept) usePositions(kept);
  const alarm = model.notes.filter((n) => n.serious).map((n) => n.text).join(" ");
  if (alarm) say(alarm);
  selectTab("positions");
  select(state.positions[0] || null);
}

/** Puts saved positions onto this model. Groups are found by type, material and thickness. */
function usePositions(saved) {
  const missing = [];
  const list = saved.map((p) => {
    const groups = p.groups.filter((k) => state.byKey.has(k));
    if (groups.length < p.groups.length) missing.push(p.nr);
    return { ...p, groups };
  });
  const used = new Set(list.flatMap((p) => p.groups)), fresh = state.groups.filter((g) => g.kind !== "other" && !used.has(g.key));
  state.positions = list; state.touched = true; state.unsaved = true;
  const parts = [`${list.length} ${list.length === 1 ? "Position" : "Positionen"} übernommen.`];
  if (missing.length) parts.push(`Bei ${missing.length > 8 ? `${missing.slice(0, 8).join(", ")} und ${missing.length - 8} weiteren` : missing.join(", ")} fehlen Bauteile, die es in diesem Modell nicht mehr gibt.`);
  if (fresh.length) parts.push(`${fresh.length} ${fresh.length === 1 ? "Bauteilgruppe hat" : "Bauteilgruppen haben"} noch keine Position (Reiter „Bauteile“).`);
  say(parts.join(" "), !missing.length && !fresh.length);
}

async function openFiles(files) {
  const all = [...files], saved = all.find((f) => /\.json$/i.test(f.name)), ifc = all.find((f) => /\.ifc(zip)?$/i.test(f.name)) || all.find((f) => f !== saved);
  if (saved) {
    try {
      const data = JSON.parse(await saved.text());
      if (data.format !== "ifc-ausmass" || !Array.isArray(data.positions)) throw 0;
      const positions = data.positions.map((p) => ({ id: `s${Math.random()}`, nr: String(p.nr ?? ""), title: String(p.title ?? ""), groups: (Array.isArray(p.groups) ? p.groups : []).map(String),
        rule: Object.hasOwn(RULES, p.rule) ? p.rule : "net", limit: Number.isFinite(p.limit) ? p.limit : 2.5, sides: Object.hasOwn(SIDES, p.sides) ? p.sides : "large" }));
      if (ifc) state.pending = positions;
      else if (state.model) { usePositions(positions); selectTab("positions"); select(state.positions[0] || null); }
      else { state.pending = positions; say("Positionen gelesen. Öffne jetzt die IFC-Datei dazu.", true); }
    } catch { say(`${saved.name} ist keine Positionsdatei von IFC-Ausmaß.`); return; }
  }
  if (ifc) openIfc(await ifc.arrayBuffer(), ifc.name);
}

/* ---------- lists ---------- */

const elementsOf = (p) => p.groups.flatMap((k) => state.byKey.get(k)?.elements || []);
const firm = (text) => text.replace(/(\d) (cm|m²|m³)/g, "$1\u00a0$2"); // number and unit stay on one line
const digits = (rule) => (RULES[rule].basis === "count" ? 0 : 2);

function selectTab(tab) {
  state.tab = tab;
  for (const t of ["positions", "groups", "notes"]) $(`tab-${t}`).setAttribute("aria-selected", t === tab);
  renderList();
}

function renderList() {
  const list = $("list"), top = list.scrollTop;
  const notes = [...state.model.notes.map((n) => ({ n })), ...state.model.elements.flatMap((e) => e.notes.map((n) => ({ n, e })))];
  const used = new Set(state.positions.flatMap((p) => p.groups));
  const open = state.groups.filter((g) => !used.has(g.key)).length;
  $("tab-positions").textContent = `Positionen (${state.positions.length})`;
  $("tab-groups").textContent = open ? `Bauteile (${open} offen)` : "Bauteile";
  $("tab-notes").textContent = `Hinweise (${notes.length + state.model.skipped.length})`;
  list.replaceChildren();
  if (state.tab === "positions") {
    if (!state.positions.length) list.append(el("p", {}, "Noch keine Position. Im Reiter „Bauteile“ legst du eine an."));
    for (const p of [...state.positions].sort((a, b) => a.nr.localeCompare(b.nr))) {
      const elements = elementsOf(p), { sum, problems } = measurePosition(p, elements);
      list.append(el("button", { class: "item", "aria-current": p === state.position, onclick: () => select(p) },
        el("span", { class: "name" }, firm(`${p.nr}  ${p.title}`)), el("span", { class: "amount" }, `${fmt(sum, digits(p.rule))} ${RULES[p.rule].unit}`),
        el("span", { class: "sub" }, `${firm(ruleText(p))}, ${elements.length} ${elements.length === 1 ? "Bauteil" : "Bauteile"}`),
        problems ? el("span", { class: "sub bad" }, `${problems} nicht messbar`) : null));
    }
  } else if (state.tab === "groups") {
    for (const g of state.groups) {
      const positions = state.positions.filter((p) => p.groups.includes(g.key));
      list.append(el("div", { class: "item" }, el("span", { class: "name" }, firm(groupTitle(g))),
        RULES_FOR[g.kind] || g.kind === "other" ? el("button", { class: "btn small add", onclick: () => addPosition(g) }, "Position anlegen") : null,
        el("span", { class: `sub${positions.length ? "" : " bad"}` }, `${g.elements.length} ${g.elements.length === 1 ? "Bauteil" : "Bauteile"}, ${positions.length ? positions.map((p) => p.nr).join(", ") : "in keiner Position"}`)));
    }
  } else {
    if (!notes.length && !state.model.skipped.length) list.append(el("p", {}, "Keine Auffälligkeiten gefunden."));
    for (const s of state.model.skipped) list.append(el("div", { class: "item" }, el("span", { class: "name" }, `${s.items.length} × ${s.label}: ${s.why}, nicht gemessen`)));
    notes.sort((a, b) => (b.n.serious ? 1 : 0) - (a.n.serious ? 1 : 0));
    for (const { n, e } of notes.slice(0, 500)) list.append(el(e ? "button" : "div", { class: "item", onclick: e && (() => pick(e)) },
      el("span", { class: `name${n.serious ? " serious" : ""}` }, e ? `${e.label} ${e.name}` : "Datei"), el("span", { class: "sub" }, n.text)));
    if (notes.length > 500) list.append(el("p", {}, `${notes.length - 500} weitere Hinweise stehen im Excel-Export.`));
  }
  list.scrollTop = top;
}

function addPosition(group) {
  const p = newPosition(state.positions, { ...group, kind: RULES_FOR[group.kind] ? group.kind : "body" });
  state.positions.push(p); state.touched = true; state.unsaved = true;
  selectTab("positions"); select(p);
}

/* ---------- one position ---------- */

function select(position, element = null) {
  state.position = position;
  state.element = element || (position && elementsOf(position).find((e) => e.openings.length)) || (position && elementsOf(position)[0]) || null;
  renderList(); renderDetail(); renderView();
  $("list").querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
}

function pick(element) {
  if (!element) { viewer?.show(null, [], null); return; }
  const key = state.groups.find((g) => g.elements.includes(element))?.key;
  const position = state.position?.groups.includes(key) ? state.position : state.positions.find((p) => p.groups.includes(key));
  if (position) { if (state.tab !== "notes") state.tab = "positions"; select(position, element); }
  else { state.position = null; state.element = element; renderList(); renderDetail(); viewer?.show(new Set([element]), [], element); }
}

const treat = (line, o) => (o.niche && RULES[state.position?.rule]?.basis === "area" ? "niche" : line.deducted.includes(o) ? "cut" : "kept");

function renderView() {
  if (!viewer) return;
  const p = state.position;
  if (!p) return viewer.show(null, [], null);
  const elements = elementsOf(p), holes = [];
  if (["area", "volume"].includes(RULES[p.rule].basis)) for (const e of elements) {
    const line = measureLine(e, p);
    for (const o of e.openings) holes.push({ kind: treat(line, o) === "cut" ? "cut" : "kept", tris: o.tris });
  }
  viewer.show(new Set(elements), holes, state.element);
}

function change(patch) {
  Object.assign(state.position, patch); state.touched = true; state.unsaved = true;
  renderList(); renderDetail(); renderView();
}

function renderDetail() {
  const box = $("detail"), p = state.position, top = box.scrollTop;
  box.replaceChildren();
  if (!p) {
    if (state.element) box.append(el("p", { class: "hint" }, "Dieses Bauteil ist in keiner Position."), panel(state.element, null));
    else box.append(el("p", { class: "hint" }, "Wähl links eine Position oder klick ein Bauteil im Modell an."));
    return;
  }
  const elements = elementsOf(p), rule = RULES[p.rule], { lines, sum } = measurePosition(p, elements), other = compare(p, elements);
  const kinds = [...new Set(p.groups.map((k) => state.byKey.get(k)?.kind))].filter(Boolean);
  // Without any building part the kind is unknown: offer every rule, the saved one must stay visible.
  const allowed = kinds.length ? RULES_FOR[kinds[0]] || RULES_FOR.body : Object.keys(RULES);
  const input = (label, node, cls = "") => el("label", { class: `field ${cls}` }, label, node);
  const taken = state.positions.some((q) => q !== p && q.nr === p.nr);
  box.append(...[el("div", { class: "fields" },
    input("Nummer", el("input", { value: p.nr, size: 9, pattern: "\\d\\d\\.\\d\\d\\.\\d\\d", placeholder: "08.01.01", onchange: (e) => change({ nr: e.target.value.trim() }) })),
    input("Bezeichnung", el("input", { value: p.title, onchange: (e) => change({ title: e.target.value }) }), "wide"),
    input("Regel", el("select", { onchange: (e) => change({ rule: e.target.value, limit: RULES[e.target.value].custom ? p.limit ?? 2.5 : null }) },
      allowed.map((id) => el("option", { value: id, selected: id === p.rule }, RULES[id].label)))),
    rule.custom ? input("Grenze m²", el("input", { type: "number", min: 0, step: 0.1, value: p.limit, style: "width:84px", onchange: (e) => change({ limit: Math.max(0, Number(e.target.value) || 0) }) })) : null,
    rule.basis === "area" && kinds[0] === "wall" ? input("Wandseite", el("select", { onchange: (e) => change({ sides: e.target.value }) }, Object.entries(SIDES).map(([id, label]) => el("option", { value: id, selected: id === p.sides }, label)))) : null,
    el("button", { class: "btn quiet", onclick: () => { state.positions = state.positions.filter((q) => q !== p); state.touched = true; state.unsaved = true; select(state.positions[0] || null); } }, "Position löschen")),
  el("p", { class: "hint" }, rule.hint),
  taken || !/^\d\d\.\d\d\.\d\d$/.test(p.nr) ? el("p", { class: "hint flag" }, taken ? "Diese Nummer gibt es schon." : "Die Nummer braucht die Form 08.01.01.") : null,
  el("div", { class: "totals" }, el("span", { class: "main" }, fmt(sum, digits(p.rule)), el("small", {}, ` ${rule.unit}`)),
    other ? el("span", { class: "other" }, `Brutto ${fmt(other.gross)}, netto ${fmt(other.net)}`) : null)].filter(Boolean));

  const area = rule.basis === "area", both = area || rule.basis === "volume", shown = lines.slice(0, 400);
  const rows = shown.map((line) => {
    const e = line.element, serious = line.problem || e.notes.some((n) => n.serious);
    return el("tr", { "aria-selected": e === state.element, tabIndex: 0, onclick: () => choose(e), onkeydown: (k) => { if (k.key === "Enter") choose(e); } },
      el("td", {}, e.longName ? `${e.name} ${e.longName}` : e.name || "Ohne Namen", serious ? el("span", { class: "flag" }, line.problem ? ` ${line.problem}` : " prüfen") : null), el("td", {}, e.storey),
      el("td", { class: "n" }, approach(e, rule.basis, p.sides)), both ? el("td", { class: "n" }, fmt(line.gross, area ? 2 : 3)) : null,
      both ? el("td", { class: "n" }, line.off ? `−${fmt(line.off, area ? 2 : 3)}` : "") : null, el("td", { class: "n" }, fmt(line.value, rule.basis === "count" ? 0 : area || rule.basis !== "volume" ? 2 : 3)));
  });
  const table = el("div", {}, el("div", { class: "scroll" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", {}, "Bauteil"), el("th", {}, "Geschoß"), el("th", { class: "n" }, "Ansatz"),
    both ? el("th", { class: "n" }, "Brutto") : null, both ? el("th", { class: "n" }, "Abzug") : null, el("th", { class: "n" }, rule.unit))), el("tbody", {}, rows))),
  lines.length > shown.length ? el("p", { class: "hint" }, `${lines.length - shown.length} weitere Bauteile stehen im Excel-Export. Die Summe enthält alle.`) : null, groupChooser(p, kinds[0]));
  const line = lines.find((l) => l.element === state.element);
  box.append(el("div", { class: "split" }, table, state.element && panel(state.element, line)));
  box.scrollTop = top;
}

function choose(element) {
  const again = element === state.element;
  const typing = document.activeElement?.tagName === "TR";
  state.element = element; renderDetail(); renderView();
  if (typing) $("detail").querySelector('tr[aria-selected="true"]')?.focus({ preventScroll: true });
  if (again) viewer?.focus([element]);
}

function groupChooser(p, kind) {
  const same = state.groups.filter((g) => !kind || g.kind === kind);
  if (kind && same.length < 2 && p.groups.length) return null;
  return el("details", { open: state.chooser || !kind, ontoggle: (e) => { state.chooser = e.target.open; } }, el("summary", {}, "Welche Bauteile gehören zu dieser Position?"),
    same.map((g) => el("label", {}, el("input", { type: "checkbox", checked: p.groups.includes(g.key), onchange: (e) => change({ groups: e.target.checked ? [...p.groups, g.key] : p.groups.filter((k) => k !== g.key) }) }), ` ${groupTitle(g)} (${g.elements.length})`)));
}

function panel(e, line) {
  const p = state.position, basis = p && RULES[p.rule].basis, both = basis === "area" || basis === "volume", unit = basis === "volume" ? "m³" : "m²", d = basis === "volume" ? 3 : 2;
  const formula = line && both && line.value !== null ? `${line.off ? `${fmt(line.gross, d)} − ${fmt(line.off, d)} = ` : ""}${fmt(line.value, d)} ${unit}` : null;
  return el("div", { class: "panel" }, el("h3", {}, e.name || e.label), el("p", { class: "meta" }, [e.label, e.material, e.thickness ? `${fmt(e.thickness * 100, 1)} cm` : "", e.storey].filter(Boolean).join(", ")),
    e.face ? drawSheet(e, (o) => (line && both ? treat(line, o) : o.niche ? "niche" : "cut")) : null, formula ? el("p", { class: "sum" }, formula) : null,
    e.otherSide && basis === "area" ? el("p", { class: "meta" }, `Die Wandseiten sind verschieden groß: ${fmt(e.grossArea)} und ${fmt(e.otherSide)} m².`) : null,
    line && e.openings.length ? el("table", {}, el("tbody", {}, e.openings.map((o) => el("tr", {}, el("td", {}, o.name), el("td", { class: "n" }, o.rect ? `${fmt(o.width)} × ${fmt(o.height)}` : `${fmt(o.area)} m²`),
      el("td", {}, both ? (o.niche && basis === "area" ? "Nische" : line.deducted.includes(o) ? "Abzug" : "hohl für voll") : basis === "reveal" ? `${fmt(o.reveal)} m` : ""), el("td", {}, both ? reason(o, line, p) : ""))))) : null,
    e.notes.length ? el("ul", {}, e.notes.map((n) => el("li", { class: n.serious ? "flag" : "" }, n.text))) : null);
}

/* ---------- saving ---------- */

function download(content, name, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  el("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
const base = () => state.fileName.replace(/\.ifc(zip)?$/i, "");
/** A position without building parts exports as 0. Say so instead of staying silent. */
const emptyWarning = () => {
  const empty = state.positions.filter((p) => !elementsOf(p).length).map((p) => p.nr);
  return empty.length ? `Exportiert. Achtung, ohne Bauteile und daher mit Menge 0: ${empty.join(", ")}.` : "";
};
const job = () => ({ model: state.model, fileName: state.fileName, positions: [...state.positions].sort((a, b) => a.nr.localeCompare(b.nr)), elementsOf, version: VERSION });
$("export-xlsx").onclick = () => {
  if (!state.positions.length) return say("Es gibt noch keine Position zum Exportieren.");
  const problems = doubleNumbers(state.positions);
  if (problems.length) return say(`Excel-Export geht noch nicht: ${problems.join(" ")}`);
  try {
    download(workbook(job()), `${base()}_Ausmass.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    say(emptyWarning());
  } catch (error) { say(`Excel-Export fehlgeschlagen: ${error.message}`); }
};
$("export-onlv").onclick = () => {
  const problems = numberProblems(state.positions);
  if (problems.length) return say(`ONLV-Export geht noch nicht: ${problems.join(" ")}`);
  try { download(onlv(job()), `${base()}.onlv`, "application/xml"); say(emptyWarning()); } catch (error) { say(error.message); }
};
$("save").onclick = () => { state.unsaved = false; download(JSON.stringify({ format: "ifc-ausmass", version: 1, positions: state.positions.map(({ nr, title, groups, rule, limit, sides }) => ({ nr, title, groups, rule, limit, sides })) }, null, 2), `${base()}_Positionen.json`, "application/json"); };

/* ---------- start page ---------- */

const demoWall = (() => {
  const rect = (x, y, w, h) => [[x, y, x + w, y, x + w, y + h], [x, y, x + w, y + h, x, y + h]];
  const hole = (name, x, y, w, h) => ({ name, area: w * h, volume: 0, box: [x, y, x + w, y + h], rect: true, niche: false, outline: rect(x, y, w, h) });
  return { name: "Beispielwand", kind: "wall", grossArea: 28, grossVolume: 7, face: { box: [0, 0, 10, 2.8], tris: rect(0, 0, 10, 2.8) },
    openings: [hole("Terrassentür", 1, 0, 3, 2.2), hole("Fenster", 5, .9, 1.2, 1.4), hole("Fenster", 7.5, .9, 1.2, 1.4), hole("Lüftung", 9.3, 2.2, .4, .4)] };
})();
function demo(rule) {
  const line = measureLine(demoWall, { rule });
  $("demo-sheet").replaceChildren(drawSheet(demoWall, (o) => (line.deducted.includes(o) ? "cut" : "kept"), 640, 300));
  for (const b of document.querySelectorAll(".demo-values button")) { b.setAttribute("aria-checked", b.dataset.rule === rule); b.tabIndex = b.dataset.rule === rule ? 0 : -1; }
}
document.querySelectorAll(".demo-values button").forEach((b, i, all) => {
  b.querySelector("b").textContent = fmt(measureLine(demoWall, { rule: b.dataset.rule }).value);
  b.onclick = () => demo(b.dataset.rule);
  b.onkeydown = (e) => { const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (step) { e.preventDefault(); const next = all[(i + step + all.length) % all.length]; next.click(); next.focus(); } };
});
demo("a05");

$("open").onclick = $("open-start").onclick = () => $("picker").click();
$("picker").onchange = (e) => { openFiles(e.target.files); e.target.value = ""; };
$("example").onclick = async () => openIfc(await (await unpack(EMBED.example)).arrayBuffer(), "musterhaus.ifc");
for (const t of ["positions", "groups", "notes"]) $(`tab-${t}`).onclick = () => selectTab(t);
$("home").onclick = () => viewer?.home();
// Only files: dragging selected text must not cover the window.
addEventListener("dragover", (e) => { if (!e.dataTransfer.types.includes("Files")) return; e.preventDefault(); document.body.classList.add("dragging"); });
addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("dragging"); });
addEventListener("drop", (e) => { e.preventDefault(); document.body.classList.remove("dragging"); if (e.dataTransfer.files.length) openFiles(e.dataTransfer.files); });
addEventListener("beforeunload", (e) => { if (state.unsaved) e.preventDefault(); });
