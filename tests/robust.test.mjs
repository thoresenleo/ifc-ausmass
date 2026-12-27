// SPDX-License-Identifier: MIT
// Broken or unusual input: nothing may crash or turn a sum into "not a number".
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { fixture, load, webifc } from "./load.mjs";
import { finiteTriangles, groupElements, measureModel } from "../src/measure.js";
import { suggest } from "../src/project.js";
import { measurePosition } from "../src/rules.js";
import { doubleNumbers, workbook } from "../src/export.js";
import { ifcFromZip, isZip } from "../src/unzip.js";

const house = () => readFileSync(fixture("musterhaus.ifc"));
const empty = { notes: [], skipped: [], elements: [] };

test("Kaputte Platzierung: keine ungültige Zahl in den Summen", async () => {
  const original = readFileSync(fixture("musterhaus_2x3_mm.ifc"), "latin1");
  const text = original.replace("#657=IFCDIRECTION((0.,1.,0.));", "");
  assert.notEqual(text, original);
  const model = measureModel(await webifc(), new Uint8Array(Buffer.from(text, "latin1")));
  const groups = groupElements(model.elements);
  for (const p of suggest(groups)) {
    const { sum } = measurePosition(p, groups.filter((g) => p.groups.includes(g.key)).flatMap((g) => g.elements));
    assert.ok(Number.isFinite(sum), p.title);
  }
});

test("Dreiecke ohne gültige Ecken fallen weg", () => {
  const good = [0, 0, 0, 1, 0, 0, 0, 1, 0], bad = [0, 0, NaN, 1, 0, 0, 0, 1, 0];
  assert.deepEqual([...finiteTriangles(Float64Array.from([...good, ...bad]))], good);
});

test("Ein Bauteil mit Fehler hält die anderen nicht auf", async () => {
  const api = await webifc(), whole = await load(fixture("musterhaus.ifc"));
  let calls = 0;
  const failing = new Proxy(api, { get: (target, key) => (key === "GetGeometry" ? (...args) => {
    if (++calls === 1) throw new Error("kaputtes Bauteil");
    return target.GetGeometry(...args);
  } : typeof target[key] === "function" ? target[key].bind(target) : target[key]) });
  const model = measureModel(failing, new Uint8Array(house()));
  assert.equal(model.elements.length, whole.elements.length - 1);
  assert.ok(model.notes.some((n) => n.code === "failed" && n.serious));
  assert.ok(model.skipped.some((s) => s.why === "Fehler beim Messen"));
});

test("Excel: doppelte oder leere Nummern werden abgelehnt", async () => {
  assert.deepEqual(doubleNumbers([{ nr: "08.01.01" }, { nr: "08.01.02" }]), []);
  assert.equal(doubleNumbers([{ nr: "a" }, { nr: "A" }]).length, 1);
  assert.equal(doubleNumbers([{ nr: "" }]).length, 1);
  const positions = [{ nr: "1", groups: [] }, { nr: "1", groups: [] }];
  assert.throws(() => workbook({ model: empty, positions, elementsOf: () => [] }), /mehrmals/);
});


/** A ZIP as other programs write it, with one entry. */
function zipOf(name, data, method) {
  const body = method === 8 ? deflateRawSync(data) : data, file = Buffer.from(name);
  const local = Buffer.alloc(30), entry = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(method, 8); local.writeUInt32LE(body.length, 18); local.writeUInt16LE(file.length, 26);
  entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(method, 10); entry.writeUInt32LE(body.length, 20); entry.writeUInt16LE(file.length, 28);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + file.length, 12); end.writeUInt32LE(30 + file.length + body.length, 16);
  return new Uint8Array(Buffer.concat([local, file, body, entry, file, end])).buffer;
}

test("ifcZIP wird entpackt", async () => {
  for (const method of [0, 8]) {
    const zip = zipOf("Haus.ifc", house(), method);
    assert.ok(isZip(zip));
    assert.ok(Buffer.from(await ifcFromZip(zip)).equals(house()), `Verfahren ${method}`);
  }
  assert.ok(!isZip(new Uint8Array(house()).buffer));
  await assert.rejects(ifcFromZip(zipOf("lies.txt", Buffer.from("x"), 8)), /keine \.ifc/);
  await assert.rejects(ifcFromZip(zipOf("Haus.ifc", house(), 8).slice(0, 200)), /beschädigt/);
});
