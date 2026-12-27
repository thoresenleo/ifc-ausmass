// SPDX-License-Identifier: MIT
// Reads an IFC model and measures every element from its geometry.
//
// Idea: the model is opened twice. Once as it is (net bodies), once with all IfcRelVoidsElement
// records blanked out (gross bodies). Each opening is then measured on its own, clipped to the
// gross body. Gross minus openings must give net, which checks every single element.

import { StepFile } from "./step.js";
import {
  areaVectors, directions, dot, extent, flatArea, flatBox, isClosed, largestUprightFace, overlap, planeAxes,
  silhouette, tightBox, volume,
} from "./geom.js";

const KINDS = {
  IFCWALL: "wall", IFCWALLSTANDARDCASE: "wall", IFCWALLELEMENTEDCASE: "wall",
  IFCSLAB: "slab", IFCSLABSTANDARDCASE: "slab", IFCSLABELEMENTEDCASE: "slab", IFCROOF: "slab", IFCCOVERING: "slab",
  IFCCOLUMN: "linear", IFCCOLUMNSTANDARDCASE: "linear", IFCBEAM: "linear", IFCBEAMSTANDARDCASE: "linear",
  IFCMEMBER: "linear", IFCMEMBERSTANDARDCASE: "linear", IFCPILE: "linear",
  IFCFOOTING: "body", IFCSTAIRFLIGHT: "body", IFCRAMPFLIGHT: "body", IFCSTAIR: "body", IFCRAMP: "body",
  IFCDOOR: "piece", IFCDOORSTANDARDCASE: "piece", IFCWINDOW: "piece", IFCWINDOWSTANDARDCASE: "piece",
  IFCSPACE: "space",
};
const NAMES = {
  IFCWALL: "Wand", IFCWALLSTANDARDCASE: "Wand", IFCWALLELEMENTEDCASE: "Wand", IFCSLAB: "Decke/Platte",
  IFCSLABSTANDARDCASE: "Decke/Platte", IFCSLABELEMENTEDCASE: "Decke/Platte", IFCROOF: "Dach", IFCCOVERING: "Belag/Bekleidung",
  IFCCOLUMN: "Stütze", IFCCOLUMNSTANDARDCASE: "Stütze", IFCBEAM: "Träger", IFCBEAMSTANDARDCASE: "Träger",
  IFCMEMBER: "Stab", IFCMEMBERSTANDARDCASE: "Stab", IFCPILE: "Pfahl", IFCFOOTING: "Fundament", IFCSTAIRFLIGHT: "Treppenlauf",
  IFCSTAIR: "Treppe", IFCRAMP: "Rampe", IFCRAMPFLIGHT: "Rampenlauf", IFCDOOR: "Tür", IFCDOORSTANDARDCASE: "Tür",
  IFCWINDOW: "Fenster", IFCWINDOWSTANDARDCASE: "Fenster", IFCSPACE: "Raum",
  IFCBUILDINGELEMENTPROXY: "Bauteil ohne Klasse", IFCCURTAINWALL: "Vorhangfassade", IFCRAILING: "Geländer", IFCPLATE: "Platte/Paneel",
  IFCFURNISHINGELEMENT: "Einrichtung", IFCFURNITURE: "Einrichtung", IFCBUILDINGELEMENTPART: "Schicht", IFCCHIMNEY: "Kamin",
  IFCREINFORCINGBAR: "Bewehrung", IFCREINFORCINGMESH: "Bewehrung", IFCGEOGRAPHICELEMENT: "Gelände", IFCSHADINGDEVICE: "Sonnenschutz",
};
/** IFCFLOWTERMINAL has no German name here: show the class itself. */
const labelOf = (type) => NAMES[type] || type.replace(/^IFC/, "Ifc ").toLowerCase().replace(/^i/, "I");
const SPATIAL = new Set(["IFCPROJECT", "IFCSITE", "IFCBUILDING", "IFCBUILDINGSTOREY", "IFCFACILITY", "IFCFACILITYPART",
  "IFCSPATIALZONE", "IFCBRIDGE", "IFCBRIDGEPART", "IFCROAD", "IFCROADPART", "IFCRAILWAY", "IFCRAILWAYPART"]);
const OPENINGS = new Set(["IFCOPENINGELEMENT", "IFCOPENINGSTANDARDCASE", "IFCVOIDINGFEATURE"]);
// Things without a quantity in the construction sense.
const SILENT = new Set(["IFCANNOTATION", "IFCGRID", "IFCVIRTUALELEMENT", "IFCOPENINGELEMENT", "IFCOPENINGSTANDARDCASE"]);

const refs = (value) => (Array.isArray(value) ? value : [value]).filter((v) => v?.ref).map((v) => v.ref);
const plain = (value) => (value && typeof value === "object" ? value.enum ?? value.args?.[0] ?? null : value);

/** Everything around the elements: names, storeys, types, materials, quantities. */
export function readRelations(step) {
  const push = (map, key, value) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };
  const r = { voids: new Map(), hostOf: new Map(), fills: new Map(), filled: new Set(), parentOf: new Map(), children: new Map(),
    container: new Map(), typeOf: new Map(), materialOf: new Map(), sets: new Map() };
  for (const id of step.ids("IFCRELVOIDSELEMENT")) {
    const a = step.args(id), host = a[4]?.ref, op = a[5]?.ref;
    if (host && op) { push(r.voids, host, op); r.hostOf.set(op, host); }
  }
  for (const id of step.ids("IFCRELFILLSELEMENT")) {
    const a = step.args(id);
    if (a[4]?.ref && a[5]?.ref) { push(r.fills, a[4].ref, a[5].ref); r.filled.add(a[5].ref); }
  }
  for (const id of step.ids("IFCRELAGGREGATES", "IFCRELNESTS")) {
    const a = step.args(id);
    for (const child of refs(a[5])) { r.parentOf.set(child, a[4]?.ref); push(r.children, a[4]?.ref, child); }
  }
  for (const id of step.ids("IFCRELCONTAINEDINSPATIALSTRUCTURE")) {
    const a = step.args(id);
    for (const e of refs(a[4])) r.container.set(e, a[5]?.ref);
  }
  for (const id of step.ids("IFCRELDEFINESBYTYPE")) { const a = step.args(id); for (const e of refs(a[4])) r.typeOf.set(e, a[5]?.ref); }
  for (const id of step.ids("IFCRELASSOCIATESMATERIAL")) { const a = step.args(id); for (const e of refs(a[4])) r.materialOf.set(e, a[5]?.ref); }
  for (const id of step.ids("IFCRELDEFINESBYPROPERTIES")) {
    const a = step.args(id);
    for (const e of refs(a[4])) for (const s of refs(a[5]?.args ?? a[5])) push(r.sets, e, s);
  }
  return r;
}

const PREFIX = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 100, DECA: 10, DECI: 0.1, CENTI: 0.01, MILLI: 1e-3, MICRO: 1e-6 };

/** Factors from file units to m, m², m³. */
export function readUnits(step) {
  const units = { length: 1, area: 1, volume: 1 }, power = { LENGTHUNIT: 1, AREAUNIT: 2, VOLUMEUNIT: 3 };
  const key = { LENGTHUNIT: "length", AREAUNIT: "area", VOLUMEUNIT: "volume" };
  const factor = (id) => {
    const a = step.args(id), type = step.type(id);
    if (type === "IFCSIUNIT") return (PREFIX[a[2]?.enum] || 1) ** (power[a[1]?.enum] || 1);
    if (type === "IFCCONVERSIONBASEDUNIT" || type === "IFCCONVERSIONBASEDUNITWITHOFFSET") {
      const measure = step.args(a[3]?.ref);
      return Number(plain(measure[0])) * factor(measure[1]?.ref) || 1;
    }
    return 1;
  };
  for (const id of step.ids("IFCUNITASSIGNMENT")) for (const u of refs(step.args(id)[0])) {
    const name = key[step.args(u)[1]?.enum];
    if (name) units[name] = factor(u);
  }
  return units;
}

function materialText(step, id, units, depth = 0) {
  if (!id || depth > 4) return { name: "", layers: [] };
  const a = step.args(id), type = step.type(id);
  const list = (ids, pick) => {
    const layers = ids.map(pick).filter((l) => l.name);
    return { name: [...new Set(layers.map((l) => l.name))].join(" + "), layers };
  };
  const nested = (x) => materialText(step, x, units, depth + 1);
  switch (type) {
    case "IFCMATERIAL": return { name: a[0] || "", layers: [] };
    case "IFCMATERIALLAYERSETUSAGE": case "IFCMATERIALPROFILESETUSAGE": case "IFCMATERIALPROFILESETUSAGETAPERING": return nested(a[0]?.ref);
    case "IFCMATERIALLAYERSET": return list(refs(a[0]), (l) => {
      const layer = step.args(l);
      return { name: nested(layer[0]?.ref).name, thickness: Number(plain(layer[1])) * units.length || 0 };
    });
    case "IFCMATERIALLIST": return list(refs(a[0]), nested);
    case "IFCMATERIALCONSTITUENTSET": return list(refs(a[2]), (c) => nested(step.args(c)[2]?.ref));
    case "IFCMATERIALPROFILESET": return list(refs(a[2]), (p) => nested(step.args(p)[2]?.ref));
    default: return { name: "", layers: [] };
  }
}

/** Quantities the exporting program wrote into the file, in metres. */
function readQuantities(step, ids, units) {
  const out = {};
  for (const id of ids || []) {
    if (step.type(id) !== "IFCELEMENTQUANTITY") continue;
    for (const q of refs(step.args(id)[5])) {
      const a = step.args(q), unit = { IFCQUANTITYAREA: units.area, IFCQUANTITYVOLUME: units.volume, IFCQUANTITYLENGTH: units.length }[step.type(q)];
      if (unit && a[0] && typeof a[3] === "number") out[a[0]] ??= a[3] * unit;
    }
  }
  return out;
}

/** Without the triangles that have a corner which is no number (damaged placements). */
export function finiteTriangles(tris) {
  if (tris.every(Number.isFinite)) return tris;
  const out = [];
  for (let i = 0; i < tris.length; i += 9) {
    const t = tris.subarray(i, i + 9);
    if (t.every(Number.isFinite)) out.push(...t);
  }
  return Float64Array.from(out);
}

/** World triangles of one product: metres, Z up. */
function readBody(api, model, id) {
  let flat;
  try { flat = api.GetFlatMesh(model, id); } catch { return null; }
  const chunks = [];
  let size = 0, colour = null;
  for (let i = 0; i < flat.geometries.size(); i++) {
    const placed = flat.geometries.get(i), m = placed.flatTransformation;
    const geometry = api.GetGeometry(model, placed.geometryExpressID);
    const v = api.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize());
    const index = api.GetIndexArray(geometry.GetIndexData(), geometry.GetIndexDataSize());
    const out = new Float64Array(index.length * 3);
    for (let k = 0; k < index.length; k++) {
      const p = index[k] * 6, x = v[p], y = v[p + 1], z = v[p + 2];
      // web-ifc turns the model to Y up; turn it back.
      out[3 * k] = m[0] * x + m[4] * y + m[8] * z + m[12];
      out[3 * k + 1] = -(m[2] * x + m[6] * y + m[10] * z + m[14]);
      out[3 * k + 2] = m[1] * x + m[5] * y + m[9] * z + m[13];
    }
    geometry.delete?.();
    const clean = finiteTriangles(out);
    if (clean.length) { chunks.push(clean); size += clean.length; }
    colour ??= [placed.color.x, placed.color.y, placed.color.z, placed.color.w];
  }
  flat.delete?.();
  if (!size) return null;
  const tris = new Float64Array(size);
  let at = 0;
  for (const c of chunks) { tris.set(c, at); at += c.length; }
  return { tris, colour, bodies: chunks.length };
}

const near = (a, b, relative, absolute) => Math.abs(a - b) <= Math.max(relative * Math.max(Math.abs(a), Math.abs(b)), absolute);

/** Opening bodies often stick far out of the wall. For the 3D view they end just outside it. */
function trimmed(tris, normal, low, high) {
  const out = Float64Array.from(tris);
  for (let i = 0; i < out.length; i += 3) {
    const d = out[i] * normal[0] + out[i + 1] * normal[1] + out[i + 2] * normal[2], move = Math.min(high, Math.max(low, d)) - d;
    out[i] += move * normal[0]; out[i + 1] += move * normal[1]; out[i + 2] += move * normal[2];
  }
  return out;
}

/** Measures openings on the plane of their element. */
function measureOpenings(element, bodies, plane, notes) {
  const { normal, axes, gross, net, depth, floor, ceiling } = plane;
  const found = [];
  // Edges that lie on the rim of a wall have no reveal.
  const rim = (a, b) => Math.abs(a - b) < 0.005;
  const revealOf = ([x1, y1, x2, y2]) => 2 * (y2 - y1) + (x2 - x1) * (element.kind === "wall" ? 2 - rim(y1, floor) - rim(y2, ceiling) : 2);
  for (const { id, name, tris, recess, fill } of bodies) {
    if (!tris) { notes.push({ code: "opening-empty", text: `Öffnung „${name}“ hat keine Geometrie und wird nicht berücksichtigt.` }); continue; }
    const outline = silhouette(tris, normal, axes), full = flatArea(outline);
    if (full < 1e-6) continue;
    let { area, box } = overlap(outline, gross), baked = false;
    if (area < 0.01 * full) {
      // The hole may already be part of the exported body.
      const b = flatBox(outline), g = flatBox(gross);
      const inside = Math.min(b[2], g[2]) - Math.max(b[0], g[0]) > 0.5 * (b[2] - b[0]) && Math.min(b[3], g[3]) - Math.max(b[1], g[1]) > 0.5 * (b[3] - b[1]);
      const [lo, hi] = extent(tris, normal);
      if (!inside || hi < plane.near || lo > plane.far) {
        notes.push({ code: "opening-outside", text: `Öffnung „${name}“ liegt neben dem Bauteil und wird nicht berücksichtigt.` });
        continue;
      }
      baked = true; area = full; box = b;
    }
    const [lo, hi] = extent(tris, normal);
    const through = Math.max(0, Math.min(hi, plane.far) - Math.max(lo, plane.near));
    const covered = net && !baked ? overlap(outline, net).area / area : 0;
    const niche = recess && covered > 0.5 || covered > 0.95;
    const width = box[2] - box[0], height = box[3] - box[1];
    found.push({ ids: [id], name, fill, area, width, height, rect: near(width * height, area, 0.005, 0.002), niche, baked, clipped: !baked && !near(area, full, 0.01, 0.002),
      reveal: revealOf(box), box, volume: area * Math.min(through, depth), outline, tris: [trimmed(tris, normal, plane.near - 0.01, plane.far + 0.01)] });
  }
  // Openings that overlap (window and roller shutter box) are one hole in the wall.
  for (let i = 0; i < found.length; i++) {
    for (let j = i + 1; j < found.length; j++) {
      const a = found[i], b = found[j];
      if (a.niche !== b.niche) continue;
      const shared = overlap(a.outline, b.outline).area;
      if (shared < 0.01 * Math.min(a.area, b.area)) continue;
      const depthOf = Math.max(a.volume / a.area, b.volume / b.area);
      const area = Math.max(a.area, b.area, a.area + b.area - shared);
      notes.push({ code: "opening-merged", text: `Öffnungen „${a.name}“ und „${b.name}“ überlappen und zählen als eine Öffnung.` });
      const box = [Math.min(a.box[0], b.box[0]), Math.min(a.box[1], b.box[1]), Math.max(a.box[2], b.box[2]), Math.max(a.box[3], b.box[3])];
      found[i] = { ...a, ids: [...a.ids, ...b.ids], name: `${a.name} + ${b.name}`, fill: a.fill || b.fill, area, rect: false, box,
        width: box[2] - box[0], height: box[3] - box[1], reveal: revealOf(box), volume: area * depthOf, outline: [...a.outline, ...b.outline], tris: [...a.tris, ...b.tris], merged: true };
      found.splice(j, 1);
      j = i;
    }
  }
  return found;
}

function measureElement(element, net, gross, openings) {
  const notes = element.notes, tris = gross.tris, vectors = areaVectors(tris);
  const closed = isClosed(tris, vectors);
  element.grossVolume = closed ? volume(tris) : null;
  element.netVolume = isClosed(net.tris) ? volume(net.tris) : null;
  if (!closed) notes.push({ code: "open-body", text: "Der Körper ist nicht geschlossen. Das Volumen ist nicht messbar." });
  element.openings = [];
  if (element.kind === "linear") {
    const { sizes, axes } = tightBox(tris, vectors);
    // Columns are measured along their height, beams along their largest side.
    const upright = /COLUMN|PILE/.test(element.type);
    element.length = upright ? sizes[axes.reduce((b, a, i) => (Math.abs(a[2]) > Math.abs(axes[b][2]) ? i : b), 0)] : Math.max(...sizes);
    element.grossVolume = element.netVolume;
    return;
  }
  if (element.kind === "space") {
    const flat = silhouette(tris, [0, 0, 1], undefined, vectors);
    element.grossArea = element.netArea = flatArea(flat);
    const [lo, hi] = extent(tris, [0, 0, 1]);
    element.height = hi - lo;
    return;
  }
  if (element.kind === "body") { element.grossVolume = element.netVolume; return; }

  const wall = element.kind === "wall";
  const groups = directions(vectors, wall ? (n) => Math.abs(n[2]) < 0.2 : undefined);
  if (!groups.length) { notes.push({ code: "no-face", text: "Keine Ansichtsfläche gefunden." }); return; }
  let normal = groups[0].normal;
  if (!wall && normal[2] < 0) normal = normal.map((c) => -c);
  const axes = planeAxes(normal), flatGross = silhouette(tris, normal, axes, vectors);
  const flatNet = silhouette(net.tris, normal, axes);
  const [nearSide, farSide] = extent(tris, normal), box = flatBox(flatGross);
  element.thickness = farSide - nearSide;
  element.length = box[2] - box[0];
  element.height = box[3] - box[1];
  let grossArea = flatArea(flatGross), curved = false, slopes = false, otherSide = null, ends = 0;
  if (wall) {
    const face = largestUprightFace(tris, vectors);
    if (face.curved) {
      curved = true;
      grossArea = face.area;
      if (face.other > 0.5 * face.area) otherSide = face.other;
      element.length = grossArea / element.height;
      element.thickness = closed ? element.grossVolume / grossArea : null;
      notes.push({ code: "curved", text: "Gekrümmte Wand: Fläche als Abwicklung der größeren Seite. Bitte prüfen." });
    } else {
      // Mitred corners: the inner side of a wall is shorter than the outer one.
      let front = 0, back = 0;
      for (let i = 0; i < vectors.length; i += 3) {
        const v = [vectors[i], vectors[i + 1], vectors[i + 2]], a = Math.hypot(...v), d = dot(v, normal);
        if (d > 0.9994 * a) front += a; else if (-d > 0.9994 * a) back += a;
      }
      otherSide = Math.min(front, back);
      // Seen from the front, a slanted end of the wall looks like part of its face. It is not.
      const side = Math.max(front, back);
      if (closed && side > 0.8 * grossArea && side < grossArea) { ends = grossArea - side; grossArea = side; }
    }
  } else {
    // Hipped roofs and folded plates: add up every upper face in its own plane.
    // The rim of a sloped slab also looks up a little; it stands square to a thin body.
    const thin = farSide - nearSide < 1;
    let up = 0;
    for (let i = 0; i < vectors.length; i += 3) {
      const v = [vectors[i], vectors[i + 1], vectors[i + 2]], a = Math.hypot(...v);
      if (a > 1e-10 && v[2] / a > 0.17 && !(thin && Math.abs(dot(v, normal)) < 0.05 * a)) up += a;
    }
    if (normal[2] > 0.17 && up > grossArea * 1.01) {
      slopes = true;
      grossArea = up;
      element.thickness = closed ? element.grossVolume / up : null;
      notes.push({ code: "slopes", text: "Mehrere Neigungen: Fläche als Summe der Oberseiten. Bitte prüfen." });
    }
  }
  const depth = element.thickness ?? farSide - nearSide;
  if (curved || slopes) {
    // Every opening gets its own plane.
    for (const o of openings) {
      if (!o.tris) continue;
      const own = directions(areaVectors(o.tris), wall ? (n) => Math.abs(n[2]) < 0.2 : (n) => Math.abs(n[2]) > 0.17)[0];
      if (!own) continue;
      const ax = planeAxes(own.normal), outline = silhouette(o.tris, own.normal, ax), b = flatBox(outline), area = flatArea(outline);
      element.openings.push({ ids: [o.id], name: o.name, fill: o.fill, area, width: b[2] - b[0], height: b[3] - b[1], rect: near((b[2] - b[0]) * (b[3] - b[1]), area, 0.005, 0.002),
        niche: !!o.recess, reveal: 2 * (b[2] - b[0] + b[3] - b[1]), volume: area * depth, tris: [o.tris] });
    }
    if (element.openings.length) notes.push({ code: "flat-opening", text: "Öffnungen sind mit ihrer ebenen Fläche angesetzt." });
  } else {
    element.openings = measureOpenings(element, openings, { normal, axes, gross: flatGross, net: flatNet, depth, near: nearSide, far: farSide, floor: box[1], ceiling: box[3] }, notes);
    const baked = element.openings.filter((o) => o.baked);
    if (baked.length) {
      const holes = baked.reduce((s, o) => s + (o.niche ? 0 : o.area), 0);
      grossArea += holes;
      if (otherSide) otherSide += holes;
      if (closed) element.grossVolume += baked.reduce((s, o) => s + o.volume, 0);
      notes.push({ code: "baked", text: "Öffnungen sind schon aus dem Körper ausgeschnitten. Die Bruttofläche ist daraus zurückgerechnet." });
    }
    element.face = { tris: flatGross, box };
    const netArea = flatArea(flatNet) - ends, off = element.openings.reduce((s, o) => s + (o.niche ? 0 : o.area), 0);
    element.netArea = netArea;
    if (element.cut && !near(grossArea - off, netArea, 0.01, 0.02)) {
      notes.push({ code: "mismatch", serious: true, text: `Brutto minus Öffnungen ergibt ${(grossArea - off).toFixed(2).replace(".", ",")} m², der Körper hat aber ${netArea.toFixed(2).replace(".", ",")} m². Bitte dieses Bauteil von Hand prüfen.` });
    }
  }
  element.grossArea = grossArea;
  // Only worth mentioning when the two sides really differ.
  if (otherSide && !near(otherSide, grossArea, 0.002, 0.01) && otherSide < grossArea) element.otherSide = otherSide;
  element.netArea ??= grossArea - element.openings.reduce((s, o) => s + (o.niche ? 0 : o.area), 0);
  element.rect = !curved && !slopes && near(element.length * element.height, grossArea, 0.002, 0.005);
  for (const o of element.openings) if (o.clipped) notes.push({ code: "opening-clipped", text: `Öffnung „${o.name}“ ragt über das Bauteil hinaus. Gezählt wird nur der Teil im Bauteil.` });
}

/** Compares with the quantities written by the exporting program. */
function checkQuantities(element, q) {
  const say = (code, text) => element.notes.push({ code, text });
  const fmt = (v) => v.toFixed(2).replace(".", ",");
  const slab = element.kind === "slab";
  const gross = slab ? q.GrossArea : q.GrossSideArea, net = slab ? q.NetArea : q.NetSideArea;
  if (element.kind !== "wall" && !slab) return;
  const off = element.grossArea - element.netArea;
  // Some programs write one side of a mitred wall, Archicad the mean of both.
  const shorter = element.otherSide ? element.grossArea - element.otherSide : 0;
  const fits = (value, own) => [own, own - shorter / 2, own - shorter].some((v) => near(value, v, 0.02, 0.05));
  if (gross !== undefined && off > 0.05 && near(gross, element.netArea, 0.005, 0.01) && !near(gross, element.grossArea, 0.005, 0.01)) {
    say("qto-gross-is-net", `Im IFC steht als Bruttofläche ${fmt(gross)} m². Das ist die Nettofläche. Richtig sind ${fmt(element.grossArea)} m².`);
  } else if (gross !== undefined && !fits(gross, element.grossArea)) {
    say("qto-gross", `Bruttofläche im IFC: ${fmt(gross)} m², gemessen: ${fmt(element.grossArea)} m².`);
  }
  if (net !== undefined && !fits(net, element.netArea)) {
    say("qto-net", `Nettofläche im IFC: ${fmt(net)} m², gemessen: ${fmt(element.netArea)} m².`);
  }
}

/**
 * @param api an initialised web-ifc IfcAPI
 * @param bytes Uint8Array of the .ifc file
 */
export function measureModel(api, bytes, progress = () => {}) {
  progress("Datei wird gelesen", 0);
  const step = new StepFile(bytes), rel = readRelations(step), units = readUnits(step);
  const model = { schema: step.schema, project: "", program: "", storeys: [], elements: [], notes: [], skipped: [] };
  const project = step.ids("IFCPROJECT")[0];
  if (project) model.project = step.args(project)[2] || step.args(project)[5] || "";
  const app = step.ids("IFCAPPLICATION")[0];
  if (app) model.program = [step.args(app)[2], step.args(app)[1]].filter(Boolean).join(" ");
  if (step.truncated) model.notes.push({ code: "truncated", serious: true, text: "Die Datei ist unvollständig (das Ende fehlt). Es können Bauteile fehlen." });

  const storeyOf = (id) => {
    for (let at = id, n = 0; at && n < 20; n++) {
      if (step.type(at) === "IFCBUILDINGSTOREY") return at;
      at = rel.container.get(at) ?? rel.parentOf.get(at) ?? rel.hostOf.get(at);
    }
    return null;
  };
  const storeyName = (id) => (id ? step.args(id)[2] || step.args(id)[7] || "Geschoß ohne Namen" : "Ohne Geschoß");
  model.storeys = step.ids("IFCBUILDINGSTOREY")
    .map((id) => ({ name: storeyName(id), z: Number(plain(step.args(id)[9])) * units.length || 0 })).sort((a, b) => a.z - b.z).map((s) => s.name);

  // Every product that is placed somewhere, plus known elements that nobody placed.
  const ids = new Set([...rel.container.keys(), ...rel.parentOf.keys(), ...rel.filled, ...Object.keys(KINDS).flatMap((t) => step.ids(t))]);
  const wanted = [...ids].filter((id) => {
    const type = step.type(id);
    return type && !SPATIAL.has(type) && !SILENT.has(type) && !OPENINGS.has(type) && step.args(id)[6]?.ref;
  }).sort((a, b) => a - b);
  // A layered element can come as a whole, as parts, or both. The whole counts; parts only without it.
  const wantedSet = new Set(wanted);
  if (!rel.voids.size && wanted.some((id) => KINDS[step.type(id)] === "piece")) {
    model.notes.push({ code: "no-openings", serious: true, text: "Diese Datei enthält Fenster oder Türen, aber keine Öffnungen. Ohne sie lässt sich nicht zwischen „hohl für voll“ und Abzug unterscheiden, und alle Löcher gelten als abgezogen. Das passiert zum Beispiel beim Export als „Reference View“. Exportier das Modell neu, in Archicad etwa mit „Allgemeiner Übersetzer IFC4“." });
  }
  const wholeAbove = (id) => { for (let p = rel.parentOf.get(id), n = 0; p && n < 20; p = rel.parentOf.get(p), n++) if (wantedSet.has(p)) return p; return null; };
  let parts = 0;
  const list = wanted.filter((id) => { if (step.type(id) !== "IFCSPACE" && wholeAbove(id)) { parts++; return false; } return true; });
  if (parts) model.notes.push({ code: "parts", text: `${parts} Teilkörper (zum Beispiel Wandschichten) gehören zu Bauteilen, die schon als Ganzes gemessen sind. Sie zählen nicht extra.` });

  const settings = { COORDINATE_TO_ORIGIN: false, CIRCLE_SEGMENTS: 32 };
  progress("Geometrie wird aufgebaut", 0.05);
  const netModel = api.OpenModel(bytes, settings);
  if (netModel < 0) throw new Error("Das Modell kann nicht geöffnet werden.");
  const hasVoids = rel.voids.size > 0;
  const grossModel = hasVoids ? api.OpenModel(step.without("IFCRELVOIDSELEMENT"), settings) : netModel;
  const seen = new Map(), skipped = new Map(), failed = [];
  try {
    const measureOne = (id) => {
      const a = step.args(id), type = step.type(id);
      const parent = rel.parentOf.get(id), parentKind = KINDS[step.type(parent)];
      const kind = KINDS[type] || (type === "IFCBUILDINGELEMENTPART" && (parentKind === "wall" || parentKind === "slab") ? parentKind : "other");
      const net = readBody(api, netModel, id);
      if (!net) { skipped.set(type, [...(skipped.get(type) || []), { id, guid: a[0], name: a[2] || "", why: "keine Geometrie" }]); return; }
      const typeId = rel.typeOf.get(id);
      const material = materialText(step, rel.materialOf.get(id) ?? rel.materialOf.get(typeId), units);
      const element = {
        id, guid: a[0] || "", type, kind, label: labelOf(type),
        name: a[2] || a[4] || "", longName: type === "IFCSPACE" ? a[7] || "" : "", parent: parentKind ? step.args(parent)[2] || "" : "",
        typeName: (typeId && step.args(typeId)[2]) || a[4] || "", material: material.name, layers: material.layers, storey: storeyName(storeyOf(id)),
        grossArea: null, netArea: null, otherSide: null, grossVolume: null, netVolume: null, length: null, height: null, thickness: null,
        openings: [], notes: [], colour: net.colour, tris: net.tris,
      };
      const voids = [...(rel.voids.get(id) || []), ...(type === "IFCBUILDINGELEMENTPART" ? rel.voids.get(parent) || [] : [])];
      // web-ifc cuts the openings of the element itself, not those of its parent.
      element.cut = !!rel.voids.get(id) && type !== "IFCBUILDINGELEMENTPART";
      if (kind === "piece") {
        element.height = Number(plain(a[8])) * units.length || null;
        element.length = Number(plain(a[9])) * units.length || null;
        if (!element.height || !element.length) {
          const hole = [...rel.fills].find(([, f]) => f.includes(id))?.[0], body = hole && readBody(api, netModel, hole);
          const box = body && tightBox(body.tris);
          if (box) {
            const up = box.axes.reduce((b, x, i) => (Math.abs(x[2]) > Math.abs(box.axes[b][2]) ? i : b), 0);
            element.height = box.sizes[up]; element.length = Math.max(...box.sizes.filter((_, i) => i !== up));
          }
        }
        element.grossArea = element.netArea = element.height && element.length ? element.height * element.length : null;
        if (!rel.filled.has(id)) element.notes.push({ code: "unhosted", text: "Sitzt in keiner Öffnung. Falls in der Wand ein Loch ist, wird es nicht erkannt." });
      } else if (kind === "other") {
        element.netVolume = element.grossVolume = isClosed(net.tris) ? volume(net.tris) : null;
      } else {
        const gross = voids.length && hasVoids ? readBody(api, grossModel, id) || net : net;
        const holes = voids.map((v) => {
          const o = step.args(v), body = readBody(api, netModel, v), fill = rel.fills.get(v)?.[0];
          return { id: v, name: o[2] || `#${v}`, tris: body?.tris, recess: o[8]?.enum === "RECESS" || /^recess$/i.test(o[4] || ""), fill: fill ? NAMES[step.type(fill)] || "Einbau" : "" };
        });
        measureElement(element, net, gross, holes);
        checkQuantities(element, readQuantities(step, rel.sets.get(id), units));
      }
      if (element.storey === "Ohne Geschoß") element.notes.push({ code: "no-storey", text: "Keinem Geschoß zugeordnet." });
      // The same body twice in the same place
      if (kind !== "space") {
        const box = [0, 1, 2].map((k) => { const d = [0, 0, 0]; d[k] = 1; return extent(net.tris, d); }).flat().map((x) => Math.round(x * 200)).join();
        const twin = seen.get(type + box);
        if (twin) element.notes.push({ code: "duplicate", serious: true, text: `Liegt genau auf „${twin.name || twin.guid}“ (${twin.guid}). Wahrscheinlich doppelt modelliert.` });
        else seen.set(type + box, element);
      }
      model.elements.push(element);
    };
    list.forEach((id, index) => {
      if (index % 25 === 0) progress("Bauteile werden gemessen", 0.1 + 0.9 * index / list.length);
      try { measureOne(id); } catch (error) {
        // Out of memory is a problem of the whole file, not of this element.
        if (/memory|allocation|out of bounds|string length|abort/i.test(String(error?.message))) throw error;
        const a = step.args(id);
        failed.push({ id, type: step.type(id), guid: a[0] || "", name: a[2] || "", why: String(error?.message || error) });
      }
    });
  } finally {
    if (grossModel !== netModel) api.CloseModel(grossModel);
    api.CloseModel(netModel);
  }
  if (model.elements.length > 1 && model.elements.every((e) => e.notes.some((n) => n.code === "no-storey"))) {
    // One sentence for the file instead of the same one for every element
    for (const e of model.elements) e.notes = e.notes.filter((n) => n.code !== "no-storey");
    model.notes.push({ code: "no-storey", text: "Kein Bauteil ist einem Geschoß zugeordnet." });
  }
  for (const [type, items] of skipped) model.skipped.push({ type, label: labelOf(type), why: "keine Geometrie", items });
  for (const item of failed) model.skipped.push({ type: item.type, label: labelOf(item.type), why: "Fehler beim Messen", items: [item] });
  if (failed.length) model.notes.push({ code: "failed", serious: true, text: `${failed.length} ${failed.length === 1 ? "Bauteil konnte" : "Bauteile konnten"} nicht gemessen werden und ${failed.length === 1 ? "fehlt" : "fehlen"} in den Mengen. Siehe „Hinweise“.` });
  progress("Fertig", 1);
  return model;
}

/** Same kind, type, material and thickness belong together. */
export function groupElements(elements) {
  const groups = new Map(), order = ["wall", "slab", "linear", "body", "piece", "space", "other"];
  for (const e of elements) {
    const cm = e.thickness && (e.kind === "wall" || e.kind === "slab") ? Math.round(e.thickness * 1000) / 10 : null;
    const size = e.kind === "piece" && e.length && e.height ? `${Math.round(e.length * 100)}/${Math.round(e.height * 100)}` : "";
    const typeName = e.kind === "space" ? "" : e.typeName;
    const key = [e.label, typeName, e.material, cm, size].join("|");
    let g = groups.get(key);
    if (!g) groups.set(key, g = { key, kind: e.kind, label: e.label, typeName, material: e.material, thickness: cm, size, elements: [] });
    g.elements.push(e);
  }
  return [...groups.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.label.localeCompare(b.label, "de") || a.material.localeCompare(b.material, "de") || (a.thickness || 0) - (b.thickness || 0));
}

export function groupTitle(g) {
  const cm = g.thickness ? `${String(g.thickness).replace(".", ",")} cm` : "";
  return [g.label, g.size, g.typeName, g.material !== g.typeName ? g.material : "", cm].filter(Boolean).join(", ");
}
