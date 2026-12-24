// SPDX-License-Identifier: MIT
import test from "node:test";
import assert from "node:assert/strict";
import { RULES, compare, defaultRule, measureLine, measurePosition, round } from "../src/rules.js";

const hole = (area, more = {}) => ({ area, volume: area * 0.25, reveal: 4, niche: false, ...more });
const wall = (openings, more = {}) => ({ kind: "wall", grossArea: 30, grossVolume: 7.5, length: 10, openings, ...more });

test("Die Grenze selbst gilt noch als hohl für voll", () => {
  const e = wall([hole(0.5), hole(0.5 + 1e-7), hole(0.51)]);
  const line = measureLine(e, { rule: "a05" });
  assert.equal(line.kept.length, 2); assert.equal(line.off, 0.51); assert.equal(line.value, 29.49);
  assert.equal(measureLine(wall([hole(4), hole(4.01)]), { rule: "a40" }).value, 25.99);
});
test("Eigene Grenze", () => {
  assert.equal(measureLine(wall([hole(2.5), hole(2.6)]), { rule: "custom", limit: 2.5 }).value, 27.4);
  assert.equal(measureLine(wall([hole(2.5)]), { rule: "custom", limit: "" }).value, 27.5);
});
test("Beton: 0,10 m³ je Aussparung", () => {
  const line = measureLine(wall([hole(0.4), hole(0.44)]), { rule: "v010" });
  assert.equal(line.off, 0.11); assert.equal(line.value, 7.39);
});
test("Nischen mindern die Fläche nicht, aber das Volumen", () => {
  const e = wall([hole(1, { niche: true, volume: 0.12 })]);
  assert.equal(measureLine(e, { rule: "net" }).value, 30);
  assert.equal(measureLine(e, { rule: "v010" }).value, 7.38);
});
test("Leibungen, Länge, Stück", () => {
  const e = wall([hole(1), hole(2, { reveal: 5.555 }), hole(1, { niche: true })]);
  assert.equal(measureLine(e, { rule: "reveal" }).value, 9.56);
  assert.equal(measureLine(e, { rule: "length" }).value, 10);
  assert.equal(measureLine(e, { rule: "count" }).value, 1);
});
test("Verschieden große Wandseiten", () => {
  const e = wall([hole(1)], { otherSide: 28 }), value = (sides) => measureLine(e, { rule: "a05", sides }).value;
  assert.deepEqual([value(undefined), value("small"), value("both")], [29, 27, 56]);
  assert.deepEqual(compare({ rule: "a40", sides: "both" }, [e]), { gross: 58, net: 56 });
});
test("Was nicht messbar ist, wird gezählt und nicht geschätzt", () => {
  const { sum, problems } = measurePosition({ rule: "v010" }, [wall([]), wall([], { grossVolume: null })]);
  assert.equal(sum, 7.5); assert.equal(problems, 1);
});
test("Mehr Abzug als Fläche gibt nie eine negative Menge", () => assert.equal(measureLine(wall([hole(40)]), { rule: "net" }).value, 0));
test("Runden", () => { assert.equal(round(1.005), 1.01); assert.equal(round(-1.005), -1.01); assert.equal(round(2.675), 2.68); });
test("Vorschläge", () => {
  assert.equal(defaultRule({ kind: "wall", material: "Stahlbeton C25/30", typeName: "" }), "v010");
  assert.equal(defaultRule({ kind: "wall", material: "Porenbeton", typeName: "" }), "a05");
  for (const id of Object.keys(RULES)) assert.ok(RULES[id].label && RULES[id].unit);
});
