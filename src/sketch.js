// SPDX-License-Identifier: MIT
// The measurement sheet: one element seen from the front, with dimension chains as on a building plan.
import { fmt } from "./export.js";

const NS = "http://www.w3.org/2000/svg";
const node = (name, attributes = {}, text) => {
  const n = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attributes)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
};

/** Outer edges of a flat triangle list: edges used only once. */
function outline(tris) {
  const edges = new Map(), key = (x, y) => `${Math.round(x * 500)},${Math.round(y * 500)}`;
  for (const t of tris) for (let i = 0; i < 6; i += 2) {
    const j = (i + 2) % 6, a = key(t[i], t[i + 1]), b = key(t[j], t[j + 1]);
    if (a === b) continue;
    const id = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (edges.has(id)) edges.set(id, null); else edges.set(id, [t[i], t[i + 1], t[j], t[j + 1]]);
  }
  return [...edges.values()].filter(Boolean);
}

let serial = 0;
/** state(opening) returns "cut", "kept" or "niche" */
export function drawSheet(element, state, width = 420, height = 250) {
  const { box, tris } = element.face, id = `hatch${++serial}`;
  const left = 46, bottom = 58, top = 14, right = 14;
  const w = box[2] - box[0], h = box[3] - box[1];
  const scale = Math.min((width - left - right) / w, (height - top - bottom) / h);
  const sheetHeight = Math.round(h * scale + top + bottom), shift = (width - left - right - w * scale) / 2;
  const X = (x) => +(left + shift + (x - box[0]) * scale).toFixed(1), Y = (y) => +(top + (box[3] - y) * scale).toFixed(1);
  const svg = node("svg", { viewBox: `0 0 ${width} ${sheetHeight}`, class: "sheet", role: "img", "aria-label": `Ansicht ${element.name} mit ${element.openings.length} Öffnungen` });
  const defs = node("defs"), pattern = node("pattern", { id, width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" });
  pattern.append(node("rect", { width: 6, height: 6, class: "hatch-ground" }), node("line", { x1: 0, y1: 0, x2: 0, y2: 6, class: "hatch-line" }));
  defs.append(pattern); svg.append(defs);
  const path = (list) => list.map((t) => `M${X(t[0])} ${Y(t[1])}L${X(t[2])} ${Y(t[3])}L${X(t[4])} ${Y(t[5])}Z`).join("");
  const rim = (list) => list.map((e) => `M${X(e[0])} ${Y(e[1])}L${X(e[2])} ${Y(e[3])}`).join("");
  svg.append(node("path", { d: path(tris), class: "face" }));

  for (const o of element.openings) {
    if (!o.box) continue;
    const kind = state(o), g = node("g", { class: `hole ${kind}` });
    g.append(node("title", {}, `${o.name}: ${fmt(o.area)} m²`));
    const [x1, y1, x2, y2] = o.box;
    if (o.rect) {
      g.append(node("rect", { x: X(x1), y: Y(y2), width: (x2 - x1) * scale, height: (y2 - y1) * scale, fill: kind === "kept" ? `url(#${id})` : null, class: "hole-area" }));
      if (kind === "cut") g.append(node("path", { d: `M${X(x1)} ${Y(y1)}L${X(x2)} ${Y(y2)}M${X(x1)} ${Y(y2)}L${X(x2)} ${Y(y1)}`, class: "cross" }));
    } else g.append(node("path", { d: path(o.outline), style: kind === "kept" ? `fill:url(#${id})` : "", class: "hole-area" }));
    if ((x2 - x1) * scale > 34 && (y2 - y1) * scale > 18) {
      const cx = (X(x1) + X(x2)) / 2, cy = (Y(y1) + Y(y2)) / 2, label = fmt(o.area);
      g.append(node("rect", { x: cx - label.length * 3.4 - 3, y: cy - 8, width: label.length * 6.8 + 6, height: 16, class: "label-ground" }), node("text", { x: cx, y: cy + 4, class: "area" }, label));
    }
    svg.append(g);
  }
  svg.append(node("path", { d: rim(outline(tris)), class: "rim" }));

  // Dimension chains with 45 degree ticks
  const chain = (points, at, upright) => {
    const g = node("g", { class: "dim" }), [first, last] = [points[0], points.at(-1)];
    const p = (v, d = 0) => (upright ? [at + d, Y(v)] : [X(v), at + d]);
    const line = (a, b, cls) => g.append(node("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: cls || "" }));
    line(p(first), p(last));
    for (const v of points) { const [x, y] = p(v); line([x - 3.5, y + 3.5], [x + 3.5, y - 3.5], "tick"); }
    let below = -Infinity;
    for (let i = 1; i < points.length; i++) {
      const size = points[i] - points[i - 1], room = size * scale, label = fmt(size), wide = label.length * 5.4;
      if (room < wide) {
        // Too narrow to write above the line: below it, as long as the labels there do not touch.
        const x = p((points[i] + points[i - 1]) / 2)[0];
        if (!upright && x - wide / 2 > below) { g.append(node("text", { x, y: at + 13 }, label)); below = x + wide / 2 + 2; }
        continue;
      }
      const [x, y] = p((points[i] + points[i - 1]) / 2);
      g.append(node("text", upright ? { x: x - 5, y, transform: `rotate(-90 ${x - 5} ${y})` } : { x, y: y - 4 }, label));
    }
    svg.append(g);
  };
  const cuts = (values, low, high) => [low, ...values.filter((v) => v > low + 0.01 && v < high - 0.01), high].sort((a, b) => a - b).filter((v, i, all) => !i || v - all[i - 1] > 0.01);
  const base = Y(box[1]), holes = element.openings.filter((o) => o.box);
  if (holes.length) chain(cuts(holes.flatMap((o) => [o.box[0], o.box[2]]), box[0], box[2]), base + 24, false);
  chain([box[0], box[2]], base + (holes.length ? 46 : 24), false);
  chain([box[1], box[3]], left + shift - 18, true);
  return svg;
}
