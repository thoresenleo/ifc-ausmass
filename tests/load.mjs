// SPDX-License-Identifier: MIT
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { measureModel } from "../src/measure.js";

const WebIFC = createRequire(import.meta.url)("web-ifc");
let api;
export const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
export async function webifc() {
  if (!api) { api = new WebIFC.IfcAPI(); await api.Init(); api.SetLogLevel(WebIFC.LogLevel.LOG_LEVEL_OFF); }
  return api;
}
export const load = async (path) => measureModel(await webifc(), new Uint8Array(readFileSync(path)));
