// SPDX-License-Identifier: MIT
// Turns measured elements into billing quantities.
//
// The limits are facts taken from public secondary sources (see docs/regeln.md). They are defaults,
// not a copy of the standard: the contract and the current edition of the standard decide.

export const RULES = {
  a05: { label: "Fläche, Öffnungen bis 0,5 m² hohl für voll", basis: "area", limit: 0.5, unit: "m²",
    hint: "Mauerwerk und Betonflächen. Auch Putz, WDVS und Trockenbau, wenn Leibungen eigene Positionen haben." },
  a40: { label: "Fläche, Öffnungen bis 4,0 m² hohl für voll", basis: "area", limit: 4, unit: "m²",
    hint: "Putz, WDVS und Trockenbau, wenn Leibungen und Randausbildungen keine eigenen Positionen haben." },
  custom: { label: "Fläche, eigene Grenze", basis: "area", limit: 2.5, unit: "m²", custom: true,
    hint: "Für andere Normen oder Verträge. Trag die vereinbarte Grenze ein." },
  net: { label: "Fläche, alle Öffnungen abziehen (netto)", basis: "area", limit: 0, unit: "m²",
    hint: "Die Nettofläche des Modells." },
  gross: { label: "Fläche, nichts abziehen (brutto)", basis: "area", limit: Infinity, unit: "m²",
    hint: "Die Bruttofläche des Modells." },
  v010: { label: "Volumen, Aussparungen bis 0,10 m³ hohl für voll", basis: "volume", limit: 0.1, unit: "m³",
    hint: "Beton und Stahlbeton nach Raummaß." },
  vnet: { label: "Volumen, netto", basis: "volume", limit: 0, unit: "m³", hint: "Das Nettovolumen des Modells." },
  reveal: { label: "Leibungen, Länge", basis: "reveal", unit: "m",
    hint: "Umfang der Öffnungen. Bei Türen ohne Schwelle. Öffnungen bis 0,01 m² zählen nicht." },
  length: { label: "Länge", basis: "length", unit: "m", hint: "Größte Länge des Bauteils." },
  count: { label: "Stück", basis: "count", unit: "Stk", hint: "Anzahl der Bauteile." },
};

export const RULES_FOR = {
  wall: ["a05", "a40", "custom", "net", "gross", "v010", "vnet", "reveal", "length", "count"],
  slab: ["a05", "a40", "custom", "net", "gross", "v010", "vnet", "count"],
  linear: ["vnet", "length", "count"],
  body: ["vnet", "count"],
  piece: ["count", "net"],
  space: ["net", "vnet", "count"],
};

const isConcrete = (text) => /beton|concrete|\bstb\b|c\s?\d\d\s?\/\s?\d\d/i.test(text) && !/porenbeton|leichtbeton|betonstein|aerated/i.test(text);

export function defaultRule(group) {
  const text = `${group.material} ${group.typeName}`;
  if (group.kind === "wall") return isConcrete(text) ? "v010" : "a05";
  if (group.kind === "slab") return isConcrete(text) ? "v010" : "a05";
  if (group.kind === "linear") return isConcrete(text) ? "vnet" : "length";
  if (group.kind === "piece") return "count";
  if (group.kind === "space") return "net";
  return "vnet";
}

// "bis 0,5 m²" includes 0.5 itself, so a tenth of a square centimetre of noise must not matter.
const EPS = 1e-5;
export const round = (value, digits = 2) => {
  const f = 10 ** digits;
  return Math.round((value + Number.EPSILON * Math.sign(value)) * f + 1e-7 * Math.sign(value)) / f;
};

/** Which faces of a wall count. Mitred walls are shorter on the inside than on the outside. */
export const SIDES = { large: "größere Seite", small: "kleinere Seite", both: "beide Seiten" };

/** One line of the measurement sheet. */
export function measureLine(element, { rule: id, limit, sides = "large" }) {
  const rule = RULES[id];
  const line = { element, gross: null, off: 0, deducted: [], kept: [], count: 1, value: null, problem: null };
  if (rule.basis === "count") { line.value = line.gross = 1; return line; }
  if (rule.basis === "length") {
    line.gross = element.length ?? null;
    line.value = line.gross === null ? null : round(line.gross);
  } else if (rule.basis === "reveal") {
    line.kept = element.openings.filter((o) => !o.niche && o.area > 0.01 + EPS);
    line.value = line.gross = round(line.kept.reduce((s, o) => s + round(o.reveal), 0));
  } else {
    const area = rule.basis === "area", max = rule.custom ? Math.max(0, Number(limit) || 0) : rule.limit;
    const total = area ? element.grossArea : element.grossVolume;
    if (total === null || total === undefined) { line.problem = area ? "Fläche nicht messbar" : "Volumen nicht messbar"; return line; }
    for (const opening of element.openings) {
      const size = area ? (opening.niche ? 0 : opening.area) : opening.volume;
      // Niches never reduce the face of a wall.
      if (size <= max + EPS) line.kept.push(opening); else line.deducted.push(opening);
    }
    // Rounded parts, so that the sheet can be checked with a pocket calculator.
    const digits = area ? 2 : 3;
    const other = area ? element.otherSide ?? total : total;
    line.count = area && sides === "both" ? 2 : 1;
    line.gross = !area || sides === "large" ? round(total, digits) : sides === "small" ? round(other, digits) : round(round(total, digits) + round(other, digits), digits);
    line.off = round(line.count * line.deducted.reduce((s, o) => s + round(area ? o.area : o.volume, digits), 0), digits);
    line.value = round(Math.max(0, line.gross - line.off), digits);
  }
  if (line.value === null) line.problem = "Nicht messbar";
  return line;
}

export function measurePosition(position, elements) {
  const lines = elements.map((e) => measureLine(e, position));
  const sum = round(lines.reduce((s, l) => s + (l.value ?? 0), 0));
  return { lines, sum, problems: lines.filter((l) => l.problem).length };
}

/** What the same elements give when nothing or everything is deducted. Only for areas and volumes. */
export function compare(position, elements) {
  const { basis } = RULES[position.rule];
  if (basis !== "area" && basis !== "volume") return null;
  const lines = measurePosition({ ...position, rule: basis === "area" ? "net" : "vnet" }, elements);
  return { gross: round(lines.lines.reduce((s, l) => s + (l.gross ?? 0), 0)), net: lines.sum };
}
