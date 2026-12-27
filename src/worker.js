// SPDX-License-Identifier: MIT
// Runs web-ifc and the measuring away from the page, so the window stays usable.
import { IfcAPI, LogLevel } from "web-ifc";
import { measureModel } from "./measure.js";

let api;
self.onmessage = async ({ data }) => {
  try {
    if (!api) {
      const next = new IfcAPI();
      // The URL has to be made here: opened by double click (file://), the page and this worker
      // count as different origins, and Chrome refuses a blob URL that the page created.
      const wasm = URL.createObjectURL(data.wasm);
      await next.Init(() => wasm, true);
      URL.revokeObjectURL(wasm);
      next.SetLogLevel(LogLevel.LOG_LEVEL_OFF);
      api = next;
    }
    const model = measureModel(api, new Uint8Array(data.bytes), (text, share) => self.postMessage({ type: "progress", text, share }));
    // The view needs single precision around a common origin, not world coordinates.
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const e of model.elements) for (let i = 0; i < e.tris.length; i++) {
      const k = i % 3, v = e.tris[i];
      if (v < box[k]) box[k] = v;
      if (v > box[k + 3]) box[k + 3] = v;
    }
    const origin = [(box[0] + box[3]) / 2, (box[1] + box[4]) / 2, box[2]], moved = [];
    const shift = (tris) => { const out = Float32Array.from(tris, (v, i) => v - origin[i % 3]); moved.push(out.buffer); return out; };
    for (const e of model.elements) { e.tris = shift(e.tris); for (const o of e.openings) o.tris = o.tris.map(shift); }
    self.postMessage({ type: "done", model }, moved);
  } catch (error) {
    const memory = /memory|allocation|out of bounds|string length/i.test(String(error?.message));
    self.postMessage({ type: "error", text: memory ? "Das Modell ist zu groß für den Speicher des Browsers. Exportiere es geschoßweise." : String(error?.message || error) });
    api = null;
  }
};
