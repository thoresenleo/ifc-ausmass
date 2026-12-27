// SPDX-License-Identifier: MIT
// The measurement as a workbook and as ONLV (ÖNORM A 2063, edition 2021).

import { RULES, SIDES, compare, measurePosition, round } from "./rules.js";
import { makeXlsx } from "./xlsx.js";

export const fmt = (value, digits = 2) => (value === null || value === undefined || !Number.isFinite(value) ? "–" :
  value.toLocaleString("de-AT", { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: true }).replace(/\u00a0|\u202f/g, "\u202f"));

export function ruleText(position) {
  const rule = RULES[position.rule];
  const label = rule.custom ? `Fläche, Öffnungen bis ${String(position.limit).replace(".", ",")} m² hohl für voll` : rule.label;
  return rule.basis === "area" && position.sides && position.sides !== "large" ? `${label}, ${SIDES[position.sides]}` : label;
}

/** How the gross value comes about, in a form a person can check. */
export function approach(element, basis, sides = "large") {
  if (basis === "count") return "1";
  if (basis === "length") return `Länge ${fmt(element.length)}`;
  if (basis === "reveal") return "Summe der Öffnungsumfänge";
  if (basis === "area" && sides !== "large" && element.otherSide) return sides === "small" ? "aus der Geometrie" : `${fmt(element.grossArea)} + ${fmt(element.otherSide)}`;
  if (basis === "area") return element.rect || (element.kind === "piece" && element.length) ? `${sides === "both" ? "2 × " : ""}${fmt(element.length)} × ${fmt(element.height)}` : "aus der Geometrie";
  return element.rect && element.thickness ? `${fmt(element.length)} × ${fmt(element.height)} × ${fmt(element.thickness, 3)}` : "aus der Geometrie";
}

export function reason(opening, line, position) {
  const { basis, limit: fixed, custom } = RULES[position.rule], limit = custom ? position.limit : fixed;
  if (basis === "reveal") return "Leibungslänge";
  if (basis === "area" && opening.niche) return "Nische, kein Durchbruch";
  const unit = basis === "area" ? "m²" : "m³", text = Number.isFinite(limit) ? `${String(limit).replace(".", ",")} ${unit}` : "";
  if (line.deducted.includes(opening)) return limit > 0 ? `größer als ${text}` : "netto: alles abziehen";
  return text ? `bis ${text}` : "brutto: nichts abziehen";
}

export function workbook({ model, fileName, positions, elementsOf, version, now = new Date() }) {
  const double = doubleNumbers(positions);
  if (double.length) throw new Error(double.join(" "));
  const measured = positions.map((p) => ({ p, rule: RULES[p.rule], elements: elementsOf(p) })).map((m) => ({ ...m, ...measurePosition(m.p, m.elements), other: compare(m.p, m.elements) }));
  const lines = [], openings = [];
  for (const { p, rule, lines: list } of measured) for (const line of list) {
    const no = lines.length + 1, e = line.element, area = rule.basis === "area", reveal = rule.basis === "reveal";
    for (const [group, deducted] of [[line.deducted, true], [line.kept, false]]) for (const o of group) {
      openings.push([no, p.nr, e.storey, e.name, o.name, o.fill || "", round(o.width), round(o.height), round(o.area), round(o.volume, 3), round(o.reveal),
        reveal ? "Leibung" : deducted ? "Abzug" : "hohl für voll", reason(o, line, p), o.rect ? "" : "keine Rechtecköffnung: Fläche aus der Geometrie"]);
    }
    const r = no + 1, column = area ? "I" : "J", digits = rule.basis === "volume" ? 3 : 2;
    lines.push([no, p.nr, p.title, e.storey, e.name, approach(e, rule.basis, p.sides), line.gross,
      line.deducted.length ? { f: `SUMIFS(Öffnungen!$${column}$2:$${column}$@,Öffnungen!$A$2:$A$@,A${r},Öffnungen!$L$2:$L$@,"Abzug")*I${r}`, v: line.off } : 0,
      line.count, line.value === null ? null : { f: `ROUND(MAX(0,G${r}-H${r}),${digits})`, v: line.value }, rule.unit, line.kept.length || null,
      [line.problem, ...e.notes.map((n) => n.text)].filter(Boolean).join(" "), e.guid]);
  }
  const end = Math.max(2, lines.length + 1);
  for (const line of lines) if (line[7]?.f) line[7].f = line[7].f.replaceAll("@", openings.length + 1);
  const notes = [...model.notes.map((n) => ["Datei", "", "", n.text, ""]),
    ...model.skipped.map((s) => ["Nicht gemessen", s.label, "", `${s.items.length} × nicht gemessen: ${s.why} (${s.type})`, s.items.map((i) => i.guid).slice(0, 50).join(" ")]),
    ...model.elements.flatMap((e) => e.notes.map((n) => [n.serious ? "Wichtig" : "Hinweis", `${e.label} ${e.name}`, e.storey, n.text, e.guid]))];
  const used = new Set(measured.flatMap((m) => m.elements));
  const unused = model.elements.filter((e) => !used.has(e));
  return makeXlsx([
    { name: "Positionen", columns: [{ title: "Nummer", width: 11 }, { title: "Bezeichnung", width: 52, style: "wrap" }, { title: "Menge", width: 13, style: "sum" }, { title: "Einheit", width: 8 },
      { title: "Bauteile", width: 9, style: "int" }, { title: "Regel", width: 48, style: "wrap" }, { title: "Zum Vergleich: brutto", width: 14, style: "m2" }, { title: "Zum Vergleich: netto", width: 14, style: "m2" }, { title: "Nicht messbar", width: 10, style: "int" }],
    rows: measured.map(({ p, rule, elements, sum, other, problems }, i) => [p.nr, p.title, { f: `ROUND(SUMPRODUCT(--(Aufmaß!$B$2:$B$${end}=A${i + 2}),Aufmaß!$J$2:$J$${end}),2)`, v: sum }, rule.unit, elements.length, ruleText(p), other?.gross ?? null, other?.net ?? null, problems || null]) },
    { name: "Aufmaß", filter: true, columns: [{ title: "Zeile", width: 7, style: "int" }, { title: "Position", width: 10 }, { title: "Bezeichnung", width: 34, style: "wrap" }, { title: "Geschoß", width: 14 }, { title: "Bauteil", width: 26 }, { title: "Ansatz (m)", width: 22 },
      { title: "Brutto", width: 11, style: "m3" }, { title: "Abzug", width: 10, style: "m3" }, { title: "Seiten", width: 7, style: "int" }, { title: "Menge", width: 11, style: "sum3" }, { title: "Einheit", width: 8 }, { title: "Hohl für voll (Stk)", width: 10, style: "int" }, { title: "Hinweise", width: 50, style: "wrap" }, { title: "GUID", width: 26 }],
    rows: lines },
    { name: "Öffnungen", filter: true, columns: [{ title: "Aufmaß-Zeile", width: 9, style: "int" }, { title: "Position", width: 10 }, { title: "Geschoß", width: 14 }, { title: "Bauteil", width: 26 }, { title: "Öffnung", width: 28 }, { title: "Einbau", width: 10 }, { title: "Breite", width: 9, style: "m2" }, { title: "Höhe", width: 9, style: "m2" },
      { title: "Fläche m²", width: 10, style: "m2" }, { title: "Volumen m³", width: 11, style: "m3" }, { title: "Leibung m", width: 10, style: "m2" }, { title: "Behandlung", width: 14 }, { title: "Grund", width: 24 }, { title: "Hinweis", width: 34, style: "wrap" }],
    rows: openings },
    { name: "Prüfhinweise", filter: true, columns: [{ title: "Art", width: 15 }, { title: "Bauteil", width: 32 }, { title: "Geschoß", width: 14 }, { title: "Hinweis", width: 100, style: "wrap" }, { title: "GUID", width: 26 }], rows: notes },
    { name: "Ohne Position", filter: true, columns: [{ title: "Art", width: 22 }, { title: "Bauteil", width: 32 }, { title: "Geschoß", width: 14 }, { title: "Material", width: 34 }, { title: "GUID", width: 26 }],
      rows: unused.map((e) => [e.label, e.name, e.storey, e.material, e.guid]) },
    { name: "Info", columns: [{ title: "Angabe", width: 24 }, { title: "Wert", width: 110, style: "wrap" }], rows: [
      ["Projekt", model.project], ["Datei", fileName], ["Erstellt mit", model.program], ["IFC-Schema", model.schema], ["Aufmaß erstellt", now.toLocaleString("de-AT")], ["Programm", `IFC-Ausmaß ${version}`],
      ["Messung", "Alle Maße kommen aus der Geometrie des Modells, nicht aus den mitgelieferten Mengen. Rohbaumaße in Metern."],
      ["Rechenweg", "Jede Zeile im Blatt Aufmaß: Brutto − Abzug. Die Abzüge stehen einzeln im Blatt Öffnungen und zählen je Wandseite einmal. Die Mengen sind Formeln und rechnen mit, wenn du etwas änderst."],
      ["Gewähr", "Ohne Gewähr. Es gelten der Vertrag und die gültige Ausgabe der Norm. IFC-Ausmaß ist kein Produkt von Austrian Standards."]] },
  ]);
}

const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const tag = (name, ...content) => `<${name}>${content.join("")}</${name}>`;
const text = (name, value) => tag(name, esc(value));
const cut = (s, n) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);

export const LG = { "07": "Beton- und Stahlbetonarbeiten", "08": "Mauerarbeiten", 10: "Putz", 39: "Trockenbauarbeiten", 44: "Wärmedämmverbundsysteme", 36: "Holzbau", 90: "Weitere Leistungen aus dem Modell" };
export const POSITION_NUMBER = /^\d\d\.\d\d\.\d\d$/;

export function numberProblems(positions) {
  const seen = new Set(), out = [];
  for (const p of positions) {
    if (!POSITION_NUMBER.test(p.nr)) out.push(`„${p.nr || "(leer)"}“ hat nicht die Form 08.01.01.`);
    else if (seen.has(p.nr)) out.push(`Die Nummer ${p.nr} kommt mehrmals vor.`);
    seen.add(p.nr);
  }
  return out;
}

/** The workbook adds up each position by its number, so no number may be empty or used twice. */
export function doubleNumbers(positions) {
  const seen = new Set(), out = new Set();
  for (const p of positions) {
    const key = String(p.nr).toLowerCase();
    if (!key) out.add("Eine Position hat keine Nummer.");
    else if (seen.has(key)) out.add(`Die Nummer ${p.nr} kommt mehrmals vor.`);
    seen.add(key);
  }
  return [...out];
}

/** Draft bill of quantities with freely worded positions and without prices. */
export function onlv({ model, fileName, positions, elementsOf, version, now = new Date() }) {
  const problems = numberProblems(positions);
  if (!positions.length) problems.push("Es gibt noch keine Position.");
  if (problems.length) throw new Error(problems.join(" "));
  const tree = new Map();
  for (const p of [...positions].sort((a, b) => a.nr.localeCompare(b.nr))) {
    const [lg, ulg, nr] = p.nr.split(".");
    if (!tree.has(lg)) tree.set(lg, new Map());
    const groups = tree.get(lg);
    if (!groups.has(ulg)) groups.set(ulg, []);
    const elements = elementsOf(p), { sum, problems: open } = measurePosition(p, elements);
    const memo = tag("p", esc(p.title)) + tag("p", esc(`Mengenermittlung: ${ruleText(p)}. ${elements.length} ${elements.length === 1 ? "Bauteil" : "Bauteile"} aus ${fileName}.`)) +
      (open ? tag("p", esc(`Achtung: ${open} Bauteile waren nicht messbar und fehlen in der Menge.`)) : "");
    groups.get(ulg).push(`<grundtextnr nr="${nr}"><ungeteilteposition mfv="">` + tag("pos-eigenschaften", text("stichwort", cut(p.title.trim() || "Ohne Bezeichnung", 60)), tag("langtext", memo), text("einheit", RULES[p.rule].unit),
      tag("pzzv", "<normalposition/>"), text("leistungsteil", "1"), text("lvmenge", sum.toFixed(2)), "<nichtangeboten/>") + "</ungeteilteposition></grundtextnr>");
  }
  const lgs = [...tree].map(([lg, groups]) => `<lg nr="${lg}">${tag("lg-eigenschaften", text("ueberschrift", LG[lg] || `Leistungsgruppe ${lg}`))}${tag("ulg-liste",
    ...[...groups].map(([ulg, list]) => `<ulg nr="${ulg}">${tag("ulg-eigenschaften", text("ueberschrift", "Aus dem Modell"))}${tag("positionen", ...list)}</ulg>`))}</lg>`);
  const pad = (n) => String(n).padStart(2, "0"), day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const project = cut((model.project || fileName).trim() || "Ohne Namen", 60), firm = tag("firma", text("name", "Bitte eintragen"));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<onlv xmlns="http://www.oenorm.at/schema/A2063/2021-03-01">` +
    tag("metadaten", text("erstelltam", `${day}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`), text("dateiname", `${fileName.replace(/\.ifc$/i, "")}.onlv`), text("programmsystem", "IFC-Ausmaß"), text("programmversion", version)) +
    tag("leistungsteiltabelle", `<leistungsteil nr="1">${text("bezeichnung", "Leistung")}${tag("definition", "<festpreise/>")}</leistungsteil>`) +
    tag("zugelassenenachlaesse", "<aufsummen/>", tag("hierarchiestufen", "<auflvsumme/>")) +
    tag("entwurfs-lv", tag("kenndaten", text("lvcode", "MODELL"), text("vorhaben", project), text("lvbezeichnung", "Mengen aus dem Modell"), tag("auftraggeber", firm), text("bearbeitungsstand", day), tag("preisanteilmodell", "<preisanteile/>"), text("wkz", "EUR")),
      tag("gliederung-lg", text("preiserstellungsverfahren", "Preisangebotsverfahren"),
        tag("lb", text("bezeichnung", "Frei formuliert"), tag("herausgeber", firm), text("lbkennung", "FREI"), text("versionsnummer", "1"), text("versionsdatum", day), text("status", "freigegeben")),
        "<svb/>", tag("lg-liste", ...lgs))) + "</onlv>\n";
}
