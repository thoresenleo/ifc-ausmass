// SPDX-License-Identifier: MIT
// Plain geometry on triangle lists: Float64Array with 9 numbers per triangle, metres, Z up.

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a) => { const l = Math.hypot(...a); return l ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };

/** Area vectors (normal times area) of all triangles. */
export function areaVectors(tris) {
  const out = new Float64Array(tris.length / 3);
  for (let i = 0, o = 0; i < tris.length; i += 9, o += 3) {
    const ax = tris[i + 3] - tris[i], ay = tris[i + 4] - tris[i + 1], az = tris[i + 5] - tris[i + 2];
    const bx = tris[i + 6] - tris[i], by = tris[i + 7] - tris[i + 1], bz = tris[i + 8] - tris[i + 2];
    out[o] = (ay * bz - az * by) / 2; out[o + 1] = (az * bx - ax * bz) / 2; out[o + 2] = (ax * by - ay * bx) / 2;
  }
  return out;
}

export function volume(tris) {
  // Relative to the first corner: keeps the numbers small.
  const [ox, oy, oz] = tris;
  let v = 0;
  for (let i = 0; i < tris.length; i += 9) {
    const a = [tris[i] - ox, tris[i + 1] - oy, tris[i + 2] - oz];
    const b = [tris[i + 3] - ox, tris[i + 4] - oy, tris[i + 5] - oz];
    const c = [tris[i + 6] - ox, tris[i + 7] - oy, tris[i + 8] - oz];
    v += dot(a, cross(b, c));
  }
  return Math.abs(v / 6);
}

/** A closed surface has area vectors that cancel out. */
export function isClosed(tris, vectors = areaVectors(tris)) {
  let x = 0, y = 0, z = 0, total = 0;
  for (let i = 0; i < vectors.length; i += 3) {
    x += vectors[i]; y += vectors[i + 1]; z += vectors[i + 2];
    total += Math.hypot(vectors[i], vectors[i + 1], vectors[i + 2]);
  }
  return total > 0 && Math.hypot(x, y, z) < 1e-3 * total;
}

export function extent(tris, dir) {
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < tris.length; i += 3) {
    const d = tris[i] * dir[0] + tris[i + 1] * dir[1] + tris[i + 2] * dir[2];
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return [min, max];
}

/** Groups of parallel faces, largest first. Opposite sides count together. */
export function directions(vectors, accept = () => true, tolerance = 0.9994) { // about 2 degrees
  const groups = [];
  for (let i = 0; i < vectors.length; i += 3) {
    const v = [vectors[i], vectors[i + 1], vectors[i + 2]];
    const area = Math.hypot(...v);
    if (area < 1e-10) continue;
    const n = [v[0] / area, v[1] / area, v[2] / area];
    if (!accept(n)) continue;
    let group = groups.find((g) => Math.abs(dot(g.normal, n)) > tolerance);
    if (!group) { group = { normal: n, area: 0, sum: [0, 0, 0] }; groups.push(group); }
    const sign = dot(group.normal, n) < 0 ? -1 : 1;
    group.area += area;
    group.sum = group.sum.map((s, k) => s + sign * v[k]);
  }
  for (const g of groups) g.normal = unit(g.sum);
  return groups.sort((a, b) => b.area - a.area);
}

/** Axes in the plane: u is horizontal, v points up (or away) */
export function planeAxes(normal) {
  const u = Math.abs(normal[2]) > 0.999999 ? [1, 0, 0] : unit(cross([0, 0, 1], normal));
  return [u, unit(cross(normal, u))];
}

/** Projected triangles that face the direction, as [x1,y1,x2,y2,x3,y3] in counter-clockwise order. */
export function silhouette(tris, normal, [u, v] = planeAxes(normal), vectors = areaVectors(tris)) {
  const out = [];
  for (let i = 0, o = 0; i < tris.length; i += 9, o += 3) {
    if (vectors[o] * normal[0] + vectors[o + 1] * normal[1] + vectors[o + 2] * normal[2] < 1e-9) continue;
    const t = new Array(6);
    for (let k = 0; k < 3; k++) {
      const x = tris[i + 3 * k], y = tris[i + 3 * k + 1], z = tris[i + 3 * k + 2];
      t[2 * k] = x * u[0] + y * u[1] + z * u[2];
      t[2 * k + 1] = x * v[0] + y * v[1] + z * v[2];
    }
    out.push(t);
  }
  return out;
}

const triArea = (t) => ((t[2] - t[0]) * (t[5] - t[1]) - (t[4] - t[0]) * (t[3] - t[1])) / 2;
export const flatArea = (list) => list.reduce((sum, t) => sum + triArea(t), 0);

export function flatBox(list) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const t of list) for (let k = 0; k < 6; k += 2) {
    box[0] = Math.min(box[0], t[k]); box[1] = Math.min(box[1], t[k + 1]);
    box[2] = Math.max(box[2], t[k]); box[3] = Math.max(box[3], t[k + 1]);
  }
  return box;
}

/** Common part of two triangles (Sutherland–Hodgman) as a point list. */
function clipTriangle(a, b) {
  let poly = [a[0], a[1], a[2], a[3], a[4], a[5]];
  for (let e = 0; e < 6 && poly.length; e += 2) {
    const x1 = b[e], y1 = b[e + 1], x2 = b[(e + 2) % 6], y2 = b[(e + 3) % 6];
    const side = (x, y) => (x2 - x1) * (y - y1) - (y2 - y1) * (x - x1);
    const next = [];
    for (let i = 0; i < poly.length; i += 2) {
      const px = poly[i], py = poly[i + 1], qx = poly[(i + 2) % poly.length], qy = poly[(i + 3) % poly.length];
      const dp = side(px, py), dq = side(qx, qy);
      if (dp >= 0) next.push(px, py);
      if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) {
        const s = dp / (dp - dq);
        next.push(px + s * (qx - px), py + s * (qy - py));
      }
    }
    poly = next;
  }
  return poly;
}

/** Common area of two flat triangle lists, and the box around it. */
export function overlap(listA, listB) {
  let area = 0;
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  const boxesB = listB.map((t) => flatBox([t]));
  for (const a of listA) {
    const ba = flatBox([a]);
    for (let j = 0; j < listB.length; j++) {
      const bb = boxesB[j];
      if (ba[0] >= bb[2] || bb[0] >= ba[2] || ba[1] >= bb[3] || bb[1] >= ba[3]) continue;
      const poly = clipTriangle(a, listB[j]);
      let twice = 0;
      for (let i = 0; i < poly.length; i += 2) {
        const k = (i + 2) % poly.length;
        twice += poly[i] * poly[k + 1] - poly[k] * poly[i + 1];
      }
      if (twice < 1e-9) continue;
      area += twice / 2;
      for (let i = 0; i < poly.length; i += 2) {
        box[0] = Math.min(box[0], poly[i]); box[1] = Math.min(box[1], poly[i + 1]);
        box[2] = Math.max(box[2], poly[i]); box[3] = Math.max(box[3], poly[i + 1]);
      }
    }
  }
  return { area, box };
}

/**
 * Largest smooth face of the upright surfaces. A curved wall gives one long bent face.
 * Returns its area and whether it bends.
 */
export function largestUprightFace(tris, vectors = areaVectors(tris)) {
  const count = tris.length / 9, parent = new Int32Array(count).fill(-1);
  const normals = [];
  for (let t = 0; t < count; t++) {
    const v = [vectors[3 * t], vectors[3 * t + 1], vectors[3 * t + 2]], area = Math.hypot(...v);
    normals.push(area > 1e-10 && Math.abs(v[2] / area) < 0.2 ? { area, n: v.map((c) => c / area) } : null);
    if (normals[t]) parent[t] = t;
  }
  const root = (t) => { while (parent[t] !== t) t = parent[t] = parent[parent[t]]; return t; };
  const edges = new Map(), key = (i) => `${Math.round(tris[i] * 5e3)},${Math.round(tris[i + 1] * 5e3)},${Math.round(tris[i + 2] * 5e3)}`;
  for (let t = 0; t < count; t++) {
    if (!normals[t]) continue;
    const k = [key(9 * t), key(9 * t + 3), key(9 * t + 6)];
    for (let e = 0; e < 3; e++) {
      const a = k[e], b = k[(e + 1) % 3], id = a < b ? a + "|" + b : b + "|" + a;
      const other = edges.get(id);
      if (other === undefined) edges.set(id, t);
      else if (dot(normals[t].n, normals[other].n) > 0.866) parent[root(t)] = root(other); // 30 degrees
    }
  }
  const faces = new Map();
  for (let t = 0; t < count; t++) {
    if (!normals[t]) continue;
    const r = root(t);
    let face = faces.get(r);
    if (!face) faces.set(r, face = { area: 0, first: normals[t].n, bend: 1 });
    face.area += normals[t].area;
    face.bend = Math.min(face.bend, dot(face.first, normals[t].n));
  }
  const [best, second] = [...faces.values()].sort((a, b) => b.area - a.area);
  return best ? { area: best.area, other: second?.area ?? 0, curved: best.bend < 0.985 } : { area: 0, other: 0, curved: false }; // 10 degrees
}

/** Side lengths of the smallest box around a body whose sides follow its faces. */
export function tightBox(tris, vectors = areaVectors(tris)) {
  const groups = directions(vectors).slice(0, 12);
  let best = null;
  for (let i = 0; i < groups.length; i++) {
    for (let j = 0; j < groups.length; j++) {
      const a = groups[i].normal, b0 = groups[j].normal;
      if (i === j || Math.abs(dot(a, b0)) > 0.02) continue;
      const c = unit(cross(a, b0)), axes = [a, unit(cross(c, a)), c];
      const sizes = axes.map((d) => { const [lo, hi] = extent(tris, d); return hi - lo; });
      const vol = sizes[0] * sizes[1] * sizes[2];
      if (!best || vol < best.vol * 0.9999) best = { vol, sizes, axes };
    }
  }
  if (best) return best;
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const sizes = axes.map((d) => { const [lo, hi] = extent(tris, d); return hi - lo; });
  return { vol: sizes[0] * sizes[1] * sizes[2], sizes, axes };
}
