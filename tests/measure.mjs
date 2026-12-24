// SPDX-License-Identifier: MIT
// Prints what IFC-Ausmaß measures in a file, for tests/crosscheck.py.
import { load } from "./load.mjs";
const model = await load(process.argv[2]);
console.log(JSON.stringify(model.elements.map(({ guid, kind, label, name, grossArea, otherSide, netArea, grossVolume, netVolume, openings, notes }) => ({ guid, kind, label, name, grossArea, otherSide, netArea, grossVolume, netVolume,
  special: notes.some((n) => n.code === "curved" || n.code === "open-body"), openings: openings.map(({ area, volume, baked, niche }) => ({ area, volume, baked, niche })) }))));
