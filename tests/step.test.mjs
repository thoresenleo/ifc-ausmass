// SPDX-License-Identifier: MIT
import test from "node:test";
import assert from "node:assert/strict";
import { StepFile, decodeString } from "../src/step.js";

const file = (data, end = "ENDSEC;\nEND-ISO-10303-21;\n") => new TextEncoder().encode(`ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n${data}\n${end}`);

test("Texte mit Umlauten", () => {
  assert.equal(decodeString("Gescho\\X\\DF"), "Geschoß");
  assert.equal(decodeString("\\X2\\00D6\\X0\\ffnung"), "Öffnung");
});
test("Strichpunkt, Klammer und Hochkomma im Text", () => {
  const step = new StepFile(file("#1=IFCWALL('a',$,'x;)''#2=IFCDOOR(',$);\n#2 = IFCSLAB ('b',$,'y',$);"));
  assert.equal(step.args(1)[2], "x;)'#2=IFCDOOR(");
  assert.deepEqual(step.ids("IFCSLAB"), [2]); assert.deepEqual(step.ids("IFCDOOR"), []);
});
test("Abgeschnittene Datei", () => assert.equal(new StepFile(file("#1=IFCWALL('a',$,'x',$);\n#2=IFCWA", "")).truncated, true));
test("Fremde Dateien werden verständlich abgelehnt", () => {
  for (const text of ["PK\u0003\u0004abc", "<?xml version='1.0'?><ifcXML/>", "hallo", ""]) assert.throws(() => new StepFile(new TextEncoder().encode(text)), /./);
});
