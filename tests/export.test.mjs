// SPDX-License-Identifier: MIT
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fixture, load } from "./load.mjs";
import { onlv, workbook } from "../src/export.js";
import { groupElements, suggest } from "../src/project.js";

async function job(file = "musterhaus.ifc") {
  const model = await load(fixture(file)), groups = groupElements(model.elements), positions = suggest(groups);
  return { model, fileName: file, positions, version: "test", now: new Date(2026, 0, 2, 3, 4, 5), elementsOf: (p) => groups.filter((g) => p.groups.includes(g.key)).flatMap((g) => g.elements) };
}

test("Vorschlag deckt alles ab, was eine Klasse hat", async () => {
  const j = await job(), used = new Set(j.positions.flatMap(j.elementsOf));
  assert.deepEqual(j.model.elements.filter((e) => !used.has(e)).map((e) => e.kind), ["other"]);
  assert.equal(new Set(j.positions.map((p) => p.nr)).size, j.positions.length);
});
test("ONLV enthält Menge, Einheit und Rechenregel", async () => {
  const j = await job(), xml = onlv(j);
  assert.match(xml, /<lvmenge>103\.14<\/lvmenge>/);
  assert.match(xml, /Öffnungen bis 0,5 m² hohl für voll/);
  assert.match(xml, /<erstelltam>2026-01-02T03:04:05<\/erstelltam>/);
});
test("ONLV: Sonderzeichen und falsche Nummern", async () => {
  const j = await job();
  j.positions[0].title = "Wand <A> & \"B\"\u0001";
  assert.match(onlv(j), /Wand &lt;A&gt; &amp;/);
  j.positions[1].nr = j.positions[0].nr;
  assert.throws(() => onlv(j), /mehrmals/);
  j.positions[1].nr = "8.1.1";
  assert.throws(() => onlv(j), /Form 08\.01\.01/);
});
test("Arbeitsmappe ist ein ZIP mit allen Blättern", async () => {
  const bytes = workbook(await job()), text = Buffer.from(bytes).toString("latin1");
  assert.equal(text.slice(0, 2), "PK");
  for (let i = 1; i <= 6; i++) assert.ok(text.includes(`xl/worksheets/sheet${i}.xml`));
});
// The official schema may not be redistributed. Set A2063_VALIDATE to a command that takes the file name.
test("ONLV gegen das Schema der ÖNORM A 2063", { skip: !process.env.A2063_VALIDATE }, async () => {
  const file = join(mkdtempSync(join(tmpdir(), "ausmass-")), "test.onlv");
  writeFileSync(file, onlv(await job()));
  execFileSync(`${process.env.A2063_VALIDATE} "${file}"`, { shell: true, stdio: "pipe" });
});
