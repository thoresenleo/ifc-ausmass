// SPDX-License-Identifier: MIT
// All expected numbers are worked out by hand from the dimensions in fixtures/make_fixtures.py.
import test from "node:test";
import assert from "node:assert/strict";
import { fixture, load } from "./load.mjs";
import { measureLine } from "../src/rules.js";

const close = (a, b, eps = 0.0005) => assert.ok(Math.abs(a - b) < eps, `${a} statt ${b}`);
const codes = (e) => e.notes.map((n) => n.code);

for (const file of ["musterhaus.ifc", "musterhaus_2x3_mm.ifc"]) test(`Musterhaus: ${file}`, async () => {
  const model = await load(fixture(file)), get = (name) => model.elements.find((e) => e.name === name);
  const south = get("AW Süd");
  close(south.grossArea, 28); close(south.netArea, 17.88); close(south.grossVolume, 7);
  assert.equal(south.openings.length, 4);
  assert.equal(south.storey, "EG");
  const value = (rule, extra) => measureLine(south, { rule, ...extra }).value;
  assert.equal(value("gross"), 28); assert.equal(value("a40"), 21.4); assert.equal(value("a05"), 18.04); assert.equal(value("net"), 17.88);
  assert.equal(value("a05", { sides: "both" }), 36.08);
  assert.equal(value("a05", { sides: "small" }), 18.04);
  close(get("Giebel West").grossArea, 20);
  assert.ok(codes(get("AW Nord")).includes("qto-gross-is-net"));
  const roof = model.elements.find((e) => /Brettsperrholz/.test(e.material));
  close(roof.grossArea, 50, 0.005);
});

test("Grenzfälle", async () => {
  const model = await load(fixture("grenzfaelle.ifc")), get = (name) => model.elements.find((e) => e.name === name);
  close(get("Gekrümmt").grossArea, 19.556, 0.01);
  assert.ok(get("Gekrümmt").otherSide < get("Gekrümmt").grossArea);
  close(get("Schräg im Grundriss").grossArea, 18); close(get("Schräg im Grundriss").netArea, 16.2);
  assert.equal(get("Überlappend").openings.length, 1);
  assert.ok(codes(get("Überlappend")).includes("opening-merged"));
  assert.ok(codes(get("Ragt hinaus")).includes("opening-clipped"));
  assert.ok(model.elements.some((e) => codes(e).includes("duplicate")));
});

test("Archicad: Löcher schon im Körper, Gehrung, schräges Wandende", async () => {
  const model = await load(fixture("gehrung.ifc")), get = (name) => model.elements.find((e) => e.name === name);
  const mitred = get("Gehrung"); // plan: 6 m outside, 5 m inside, 0.5 m thick, 3 m high, window 1 x 1 cut out of the body
  close(mitred.grossArea, 18); close(mitred.otherSide, 15); close(mitred.netArea, 17);
  assert.ok(codes(mitred).includes("baked"));
  assert.equal(measureLine(mitred, { rule: "a05", sides: "large" }).value, 17);
  assert.equal(measureLine(mitred, { rule: "a05", sides: "small" }).value, 14);
  assert.equal(measureLine(mitred, { rule: "a05", sides: "both" }).value, 31);
  assert.equal(measureLine(mitred, { rule: "a40", sides: "both" }).value, 33);
  assert.ok(!codes(mitred).some((c) => c.startsWith("qto")), "der Mittelwert beider Seiten ist kein Fehler");
  const skewed = get("Schräges Ende"); // parallelogram: both faces 5 x 3 m, the slanted ends do not count
  close(skewed.grossArea, 15); assert.equal(skewed.otherSide, null);
  assert.ok(!codes(skewed).includes("mismatch"));
});

test("Fenster ohne Öffnungen werden gemeldet", async () => {
  const model = await load(fixture("ohne_oeffnungen.ifc"));
  assert.ok(model.notes.some((n) => n.code === "no-openings" && n.serious));
  assert.ok(model.notes.some((n) => n.code === "no-storey"), "ein Hinweis für die Datei statt einer je Bauteil");
  assert.ok(model.elements.every((e) => !codes(e).includes("no-storey")));
});
