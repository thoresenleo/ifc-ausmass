# SPDX-License-Identifier: MIT
"""Writes the example models. Everything is invented; every size is chosen by hand,
so the tests can compare against numbers worked out on paper.

Needs ifcopenshell 0.8 (FreeCAD ships it):
  "C:/Program Files/FreeCAD 1.1/bin/python.exe" tests/fixtures/make_fixtures.py
"""
import math, os, sys, uuid
import numpy as np
import ifcopenshell, ifcopenshell.guid

HERE = os.path.dirname(os.path.abspath(__file__))


class Model:
    def __init__(self, schema, scale, name):
        # scale: file units per metre (1 = metre, 1000 = millimetre)
        self.f = f = ifcopenshell.file(schema=schema)
        self.schema, self.s, self.n = schema, scale, 0
        # Fixed GUIDs keep the files identical between runs.
        self.space = uuid.uuid5(uuid.NAMESPACE_URL, "ifc-ausmass/" + name)
        self.owner = None
        if schema == "IFC2X3":
            person = f.createIfcPerson(None, "Muster")
            org = f.createIfcOrganization(None, "Muster")
            po = f.createIfcPersonAndOrganization(person, org)
            app = f.createIfcApplication(org, "1", "ifc-ausmass fixtures", "fixtures")
            self.owner = f.createIfcOwnerHistory(po, app, None, "ADDED", None, None, None, 1700000000)
        units = [
            f.createIfcSIUnit(None, "LENGTHUNIT", "MILLI" if scale == 1000 else None, "METRE"),
            f.createIfcSIUnit(None, "AREAUNIT", None, "SQUARE_METRE"),
            f.createIfcSIUnit(None, "VOLUMEUNIT", None, "CUBIC_METRE"),
            f.createIfcSIUnit(None, "PLANEANGLEUNIT", None, "RADIAN"),
        ]
        self.origin = self.axes()
        self.ctx = f.createIfcGeometricRepresentationContext(None, "Model", 3, 1e-5, self.origin, None)
        self.project = f.createIfcProject(self.guid(), self.owner, name, None, None, None, None, [self.ctx],
                                          f.createIfcUnitAssignment(units))
        site = f.createIfcSite(self.guid(), self.owner, "Grundstück", None, None, self.place(None), None, None, "ELEMENT")
        bldg = f.createIfcBuilding(self.guid(), self.owner, "Haus", None, None, self.place(site.ObjectPlacement), None, None, "ELEMENT")
        self.storeys = {}
        self.contents = {}
        for sname, z in (("EG", 0.0), ("OG", 3.0)):
            st = f.createIfcBuildingStorey(self.guid(), self.owner, sname, None, None,
                                           self.place(bldg.ObjectPlacement, (0, 0, z)), None, None, "ELEMENT", z * scale)
            self.storeys[sname] = st
            self.contents[sname] = []
        self.aggregate(self.project, [site]); self.aggregate(site, [bldg]); self.aggregate(bldg, list(self.storeys.values()))
        self.materials, self.types = {}, {}

    def guid(self):
        self.n += 1
        return ifcopenshell.guid.compress(uuid.uuid5(self.space, str(self.n)).hex)

    def pt(self, *c): return self.f.createIfcCartesianPoint([float(x) * self.s for x in c])
    def dir(self, *c): return self.f.createIfcDirection([float(x) for x in c])
    def axes(self, at=(0, 0, 0), z=(0, 0, 1), x=(1, 0, 0)):
        return self.f.createIfcAxis2Placement3D(self.pt(*at), self.dir(*z), self.dir(*x))
    def place(self, rel, at=(0, 0, 0), angle=0.0, z=(0, 0, 1), x=None):
        x = x or (math.cos(angle), math.sin(angle), 0)
        return self.f.createIfcLocalPlacement(rel, self.axes(at, z, x))
    def aggregate(self, parent, kids):
        self.f.createIfcRelAggregates(self.guid(), self.owner, None, None, parent, kids)

    def extrude(self, points, height, at=(0, 0, 0), z=(0, 0, 1), x=(1, 0, 0)):
        f = self.f
        line = f.createIfcPolyline([self.pt(*p) for p in points + points[:1]])
        prof = f.createIfcArbitraryClosedProfileDef("AREA", None, line)
        return f.createIfcExtrudedAreaSolid(prof, self.axes(at, z, x), self.dir(0, 0, 1), height * self.s)

    def shape(self, items, kind="SweptSolid"):
        rep = self.f.createIfcShapeRepresentation(self.ctx, "Body", kind, items)
        return self.f.createIfcProductDefinitionShape(None, None, [rep])

    def make(self, cls, name, placement, shape, **extra):
        e = self.f.create_entity(cls, GlobalId=self.guid(), OwnerHistory=self.owner, Name=name,
                                 ObjectPlacement=placement, Representation=shape)
        for k, v in extra.items():
            if hasattr(e, k): setattr(e, k, v)
        return e

    def material(self, e, name, thickness=None):
        f = self.f
        key = (name, thickness)
        if key not in self.materials:
            m = f.createIfcMaterial(name)
            if thickness:
                layer = f.createIfcMaterialLayer(m, thickness * self.s, None)
                ls = f.createIfcMaterialLayerSet([layer], f"{name} {round(thickness * 100)} cm")
                m = f.createIfcMaterialLayerSetUsage(ls, "AXIS2", "POSITIVE", 0.0)
            self.materials[key] = [m, []]
        self.materials[key][1].append(e)

    def qto(self, e, setname, **vals):
        f, q = self.f, []
        for k, v in vals.items():
            if k.endswith("Area"): q.append(f.create_entity("IfcQuantityArea", Name=k, AreaValue=float(v)))
            elif k.endswith("Volume"): q.append(f.create_entity("IfcQuantityVolume", Name=k, VolumeValue=float(v)))
            else: q.append(f.create_entity("IfcQuantityLength", Name=k, LengthValue=float(v) * self.s))
        eq = f.createIfcElementQuantity(self.guid(), self.owner, setname, None, None, q)
        f.createIfcRelDefinesByProperties(self.guid(), self.owner, None, None, [e], eq)

    def void(self, wall, name, x, z, w, h, depth, y0=-0.1, fill=None, storey="EG", recess=False):
        """Opening in wall coordinates: x along the wall, z up, y through the wall."""
        op = self.make("IfcOpeningElement", name, self.place(wall.ObjectPlacement, (x, y0, z)),
                       self.shape([self.extrude([(0, 0), (w, 0), (w, depth), (0, depth)], h)]),
                       PredefinedType="RECESS" if recess else "OPENING")
        self.f.createIfcRelVoidsElement(self.guid(), self.owner, None, None, wall, op)
        if fill:
            fe = self.make(fill, f"{'Fenster' if fill == 'IfcWindow' else 'Tür'} {round(w*100)}/{round(h*100)}",
                           self.place(op.ObjectPlacement, (0, 0.2, 0)),
                           self.shape([self.extrude([(0, 0), (w, 0), (w, .07), (0, .07)], h)]),
                           OverallWidth=w * self.s, OverallHeight=h * self.s)
            self.f.createIfcRelFillsElement(self.guid(), self.owner, None, None, op, fe)
            self.contents[storey].append(fe)
        return op

    def wall(self, name, L, H, T, at=(0, 0, 0), angle=0.0, storey="EG", mat="Hochlochziegel", cls="IfcWall", shape=None):
        w = self.make(cls, name, self.place(self.storeys[storey].ObjectPlacement, at, angle),
                      shape or self.shape([self.extrude([(0, 0), (L, 0), (L, T), (0, T)], H)]))
        self.material(w, mat, T)
        self.contents[storey].append(w)
        return w

    def save(self, fname):
        f = self.f
        for sname, els in self.contents.items():
            if els: f.createIfcRelContainedInSpatialStructure(self.guid(), self.owner, None, None, els, self.storeys[sname])
        for m, els in self.materials.values():
            f.createIfcRelAssociatesMaterial(self.guid(), self.owner, None, None, els, m)
        f.header.file_name.name = fname
        f.header.file_name.time_stamp = "2026-12-24T12:00:00"
        f.write(os.path.join(HERE, fname))
        print(fname, len(list(f)))


def house(schema, scale, fname):
    m = Model(schema, scale, "Musterhaus (erfunden)")
    f, T = m.f, 0.25
    # 10 x 8 m outside, clear height 2.80
    s = m.wall("AW Süd", 10, 2.8, T, (0, 0, 0))
    m.void(s, "Öffnung Terrasse", 1.0, 0.0, 3.0, 2.2, .5, fill="IfcDoor")      # 6.60  > 4
    m.void(s, "Öffnung Fenster 1", 5.0, 0.9, 1.2, 1.4, .5, fill="IfcWindow")   # 1.68  0.5..4
    m.void(s, "Öffnung Fenster 2", 7.5, 0.9, 1.2, 1.4, .5, fill="IfcWindow")   # 1.68
    m.void(s, "Durchbruch Lüftung", 9.3, 2.2, 0.4, 0.4, .5)                    # 0.16  < 0.5
    m.qto(s, "Qto_WallBaseQuantities", Length=10, Width=T, Height=2.8, GrossSideArea=28, NetSideArea=28 - 10.12,
          GrossVolume=7, NetVolume=(28 - 10.12) * T)
    n = m.wall("AW Nord", 10, 2.8, T, (0, 7.75, 0))
    m.void(n, "Öffnung Haustür", 1.0, 0.0, 1.0, 2.1, .5, fill="IfcDoor")       # 2.10
    m.void(n, "Öffnung WC", 4.0, 1.5, 1.0, 0.5, .5, fill="IfcWindow")          # 0.50  exactly on the limit
    # wrong on purpose: the net area is written into the gross field
    m.qto(n, "Qto_WallBaseQuantities", Length=10, Width=T, Height=2.8, GrossSideArea=28 - 2.6, NetSideArea=28 - 2.6)
    w = m.wall("AW West", 7.5, 2.8, T, (T, .25, 0), math.pi / 2)
    m.void(w, "Öffnung Fenster 3", 2.0, 0.9, 2.0, 1.4, .5, fill="IfcWindow")   # 2.80
    e = m.wall("AW Ost", 7.5, 2.8, T, (10, .25, 0), math.pi / 2)
    m.void(e, "Nische Verteiler", 3.0, 1.0, 0.6, 0.8, .12, y0=0.0, recess=True)
    i = m.wall("IW Stahlbeton", 7.5, 2.8, .2, (6, .25, 0), math.pi / 2, mat="Stahlbeton C25/30")
    m.void(i, "Öffnung Tür", 1.0, 0.0, 0.9, 2.1, .5, fill="IfcDoor")           # 1.89
    m.void(i, "Durchbruch Installation", 5.0, 2.3, 0.5, 0.3, .5)               # 0.15
    d = m.make("IfcSlab", "Decke über EG", m.place(m.storeys["EG"].ObjectPlacement, (0, 0, 2.8)),
               m.shape([m.extrude([(0, 0), (10, 0), (10, 8), (0, 8)], .2)]), PredefinedType="FLOOR")
    m.material(d, "Stahlbeton C25/30", .2); m.contents["EG"].append(d)
    for nm, x, y, a, b in (("Stiegenloch", 2, 3, 2.5, 1.0), ("Schacht", 7, 6, .6, .5)):  # 2.50 / 0.30
        op = m.make("IfcOpeningElement", nm, m.place(d.ObjectPlacement, (x, y, -.1)),
                    m.shape([m.extrude([(0, 0), (a, 0), (a, b), (0, b)], .4)]), PredefinedType="OPENING")
        f.createIfcRelVoidsElement(m.guid(), m.owner, None, None, d, op)
    for k, (x, y) in enumerate(((3, 4), (8, 4))):
        c = m.make("IfcColumn", f"Stütze {k+1}", m.place(m.storeys["EG"].ObjectPlacement, (x, y, 0)),
                   m.shape([m.extrude([(-.15, -.15), (.15, -.15), (.15, .15), (-.15, .15)], 2.8)]))
        m.material(c, "Stahlbeton C25/30"); m.contents["EG"].append(c)
    b = m.make("IfcBeam", "Unterzug", m.place(m.storeys["EG"].ObjectPlacement, (3, 4, 2.4), z=(1, 0, 0), x=(0, 1, 0)),
               m.shape([m.extrude([(-.15, 0), (.15, 0), (.15, .4), (-.15, .4)], 5)]))
    m.material(b, "Stahlbeton C25/30"); m.contents["EG"].append(b)
    sp = m.make("IfcSpace", "1", m.place(m.storeys["EG"].ObjectPlacement, (.25, .25, 0)),
                m.shape([m.extrude([(0, 0), (5.55, 0), (5.55, 7.5), (0, 7.5)], 2.8)]), LongName="Wohnen")
    m.aggregate(m.storeys["EG"], [sp])
    # gable wall upstairs: 8 m wide, 1 m knee, 4 m at the ridge => 8 + 12 = 20 m²
    g = m.make("IfcWall", "Giebel West", m.place(m.storeys["OG"].ObjectPlacement, (0, 0, 0)),
               m.shape([m.extrude([(0, 0), (8, 0), (8, 1), (4, 4), (0, 1)], T, z=(1, 0, 0), x=(0, 1, 0))]))
    m.material(g, "Hochlochziegel", T); m.contents["OG"].append(g)
    # roof plane at 36.87 degrees (3-4-5): 10.0 x 5.0 m
    r = m.make("IfcSlab", "Dachfläche Süd", m.place(m.storeys["OG"].ObjectPlacement, (0, 0, 1), z=(0, -.6, .8), x=(1, 0, 0)),
               m.shape([m.extrude([(0, 0), (10, 0), (10, 5), (0, 5)], .2)]), PredefinedType="ROOF")
    m.material(r, "Brettsperrholz", .2); m.contents["OG"].append(r)
    x = m.make("IfcBuildingElementProxy", "Kamin", m.place(m.storeys["EG"].ObjectPlacement, (9, 7, 0)),
               m.shape([m.extrude([(0, 0), (.5, 0), (.5, .5), (0, .5)], 6)]))
    m.contents["EG"].append(x)
    m.save(fname)


def edge(fname):
    m = Model("IFC4", 1, "Grenzfälle (erfunden)")
    f = m.f
    a = m.wall("Überlappend", 5, 3, .25, (0, 0, 0))
    m.void(a, "Fenster", 1, 1, 2, 1, .5)            # 2.00
    m.void(a, "Rollladenkasten", 0.9, 1.8, 2.2, .5, .5)  # 1.10, overlap 2.0 x 0.2 = 0.40 -> together 2.70
    b = m.wall("Ragt hinaus", 5, 3, .25, (0, 2, 0))
    m.void(b, "Tür unter Wand", 1, -.5, 1, 2.5, .5)  # only 1 x 2.0 lies inside the wall
    c = m.wall("Geteilt", 5, 3, .25, (0, 4, 0))
    m.void(c, "Raumhohe Öffnung", 2, 0, 1, 3, .5)    # splits the wall: gross 15, net 12
    d = m.wall("Schräg im Grundriss", 6, 3, .25, (0, 8, 0), math.radians(30))
    m.void(d, "Fenster schräg", 1, 1, 1.5, 1.2, .5)  # 1.80
    # quarter circle, axis radius 4 m, thickness 0.3: outer face 2*pi*4.15/4*3 = 19.556
    n, ro, ri = 64, 4.15, 3.85
    ring = [(ro * math.cos(t), ro * math.sin(t)) for t in np.linspace(0, math.pi / 2, n + 1)]
    ring += [(ri * math.cos(t), ri * math.sin(t)) for t in np.linspace(math.pi / 2, 0, n + 1)]
    m.wall("Gekrümmt", 0, 0, .3, (20, 0, 0), shape=m.shape([m.extrude(ring, 3)]))
    # the same wall twice in the same place
    m.wall("Doppelt", 4, 3, .25, (0, 14, 0)); m.wall("Doppelt", 4, 3, .25, (0, 14, 0))
    # a layered wall exported as a parent without its own body plus two parts
    p = m.make("IfcWall", "Mehrschichtig", m.place(m.storeys["EG"].ObjectPlacement, (0, 17, 0)), None)
    m.contents["EG"].append(p)
    parts = []
    for nm, y, t, mat in (("Ziegel", 0, .25, "Hochlochziegel"), ("EPS", .25, .16, "EPS-F")):
        q = m.make("IfcBuildingElementPart", nm, m.place(p.ObjectPlacement, (0, y, 0)),
                   m.shape([m.extrude([(0, 0), (4, 0), (4, t), (0, t)], 3)]))
        m.material(q, mat); parts.append(q)
    m.aggregate(p, parts)
    m.save(fname)


def corners(fname):
    """What Archicad really exports: holes already cut out of the body, and corners cut on a slant."""
    m = Model("IFC4", 1, "Gehrungen (erfunden)")
    f = m.f
    p = lambda x, y, z: f.createIfcCartesianPoint((float(x), float(y), float(z)))
    loop = lambda pts: f.createIfcPolyLoop([p(*c) for c in pts])
    def face(pts, hole=None):
        bounds = [f.createIfcFaceOuterBound(loop(pts), True)]
        if hole: bounds.append(f.createIfcFaceBound(loop(hole), True))
        return f.createIfcFace(bounds)
    # plan: 6 m outside (y = 0), 5 m inside (y = 0.5), 3 m high, window 1 x 1 m
    a, b, c, d, h = (0, 0), (6, 0), (5.5, .5), (.5, .5), 3
    side = lambda q, r: face([(*q, 0), (*r, 0), (*r, h), (*q, h)])
    front = [(2, 0, 1), (2, 0, 2), (3, 0, 2), (3, 0, 1)]
    back = [(x, .5, z) for x, _, z in front]
    faces = [face([(*a, 0), (*b, 0), (*b, h), (*a, h)], front), face([(*c, 0), (*d, 0), (*d, h), (*c, h)], back[::-1]), side(b, c), side(d, a),
             face([(*a, 0), (*d, 0), (*c, 0), (*b, 0)]), face([(*a, h), (*b, h), (*c, h), (*d, h)])]
    for i in range(4):
        j = (i + 1) % 4
        faces.append(face([front[j], front[i], back[i], back[j]]))
    w = m.wall("Gehrung", 0, 0, .5, shape=m.shape([f.createIfcFacetedBrep(f.createIfcClosedShell(faces))], "Brep"))
    m.void(w, "Fenster", 2, 1, 1, 1, .5, y0=0)
    # Archicad writes the mean of both sides
    m.qto(w, "Qto_WallBaseQuantities", GrossSideArea=16.5, NetSideArea=15.5)
    # both faces 5 x 3 m, the ends run slanted
    m.wall("Schräges Ende", 0, 0, .5, (0, 4, 0), shape=m.shape([m.extrude([(0, 0), (5, 0), (5.5, .5), (.5, .5)], 3)]))
    m.save(fname)


def no_openings(fname):
    """A window without an opening, and nothing assigned to a storey."""
    m = Model("IFC4", 1, "Ohne Öffnungen (erfunden)")
    m.wall("Wand", 5, 3, .25)
    m.contents["EG"].append(m.make("IfcWindow", "Fenster", m.place(m.storeys["EG"].ObjectPlacement, (1, 0, 1)),
                                   m.shape([m.extrude([(0, 0), (1, 0), (1, .1), (0, .1)], 1)]), OverallWidth=1., OverallHeight=1.))
    m.contents["EG"].clear()
    m.save(fname)


house("IFC4", 1, "musterhaus.ifc")
house("IFC2X3", 1000, "musterhaus_2x3_mm.ifc")
edge("grenzfaelle.ifc")
corners("gehrung.ifc")
no_openings("ohne_oeffnungen.ifc")
