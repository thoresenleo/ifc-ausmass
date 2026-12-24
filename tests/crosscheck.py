# SPDX-License-Identifier: MIT
"""Checks IFC-Ausmaß against a second geometry engine (IfcOpenShell / Open CASCADE).

    node tests/measure.mjs model.ifc > out.json
    python tests/crosscheck.py model.ifc out.json

Needs ifcopenshell, for example the Python that comes with FreeCAD.
"""
import json
import math
import sys

import ifcopenshell
import ifcopenshell.geom

LIMIT = 0.005  # half a percent


def body(product, cut):
    settings = ifcopenshell.geom.settings()
    settings.set("use-world-coords", True)
    settings.set("disable-opening-subtractions", not cut)
    settings.set("mesher-linear-deflection", 0.0005)
    result = ifcopenshell.geom.create_shape(settings, product)  # owns the memory, must stay alive
    shape = result.geometry
    v, f = shape.verts, shape.faces
    return [[v[3 * i:3 * i + 3] for i in f[k:k + 3]] for k in range(0, len(f), 3)]


def vector(t):
    a, b = [t[1][i] - t[0][i] for i in range(3)], [t[2][i] - t[0][i] for i in range(3)]
    return [(a[1] * b[2] - a[2] * b[1]) / 2, (a[2] * b[0] - a[0] * b[2]) / 2, (a[0] * b[1] - a[1] * b[0]) / 2]


def volume(tris):
    o = tris[0][0]
    return abs(sum(sum((t[0][i] - o[i]) * n[i] for i in range(3)) for t in tris for n in [vector(t)]) / 3)


def sides(tris, upright):
    """Largest pair of opposite flat faces: (larger, smaller)."""
    groups = []
    for t in tris:
        n = vector(t)
        a = math.hypot(*n)
        if a < 1e-10 or (upright and abs(n[2]) > 0.2 * a):
            continue
        n = [c / a for c in n]
        for g in groups:
            d = sum(x * y for x, y in zip(g[0], n))
            if abs(d) > 0.9994:
                g[1 if d > 0 else 2] += a
                break
        else:
            groups.append([n, a, 0.0])
    best = max(groups, key=lambda g: g[1] + g[2])
    return max(best[1:]), min(best[1:])


def main(ifc, result):
    model, data = ifcopenshell.open(ifc), json.load(open(result, encoding="utf-8"))
    checks = bad = 0
    for e in data:
        if e["kind"] not in ("wall", "slab", "linear", "body"):
            continue
        product = model.by_guid(e["guid"])
        net, gross = body(product, True), body(product, False)
        baked = sum(o["volume"] for o in e["openings"] if o["baked"])
        pairs = [("Volumen netto", e["netVolume"], volume(net))]
        if e["kind"] in ("wall", "slab"):
            pairs.append(("Volumen brutto", e["grossVolume"] and e["grossVolume"] - baked, volume(gross)))
        if e["kind"] == "wall" and not e["special"]:
            holes = sum(o["area"] for o in e["openings"] if o["baked"] and not o["niche"])
            large, small = sides(gross, True)
            pairs += [("Fläche größere Seite", e["grossArea"] - holes, large), ("Fläche kleinere Seite", (e["otherSide"] or e["grossArea"]) - holes, small)]
        for what, ours, theirs in pairs:
            checks += 1
            if ours is None or abs(ours - theirs) > max(LIMIT * abs(theirs), 0.002):
                bad += 1
                print(f"ABWEICHUNG {e['label']} {e['name']}: {what} {ours} gegen {theirs:.4f}")
    print(f"{checks} Werte verglichen, {bad} Abweichungen")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:3]))
