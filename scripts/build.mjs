// SPDX-License-Identifier: MIT
// Puts everything into one HTML file that runs without a server and without the internet.
import { build } from "esbuild";
import { gzipSync } from "node:zlib";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url)), read = (p) => readFileSync(root + p);
const { version } = JSON.parse(read("package.json"));
const pack = (bytes) => gzipSync(bytes, { level: 9 }).toString("base64");
const bundle = async (entry) => (await build({ entryPoints: [root + entry], bundle: true, write: false, minify: true, format: "iife", platform: "browser", target: "es2022",
  legalComments: "none", define: { VERSION: JSON.stringify(version) }, external: ["module", "fs", "path", "worker_threads", "crypto", "url"] })).outputFiles[0].text;

const [worker, ui] = await Promise.all([bundle("src/worker.js"), bundle("src/ui.js")]);
const data = { worker: pack(worker), wasm: pack(read("node_modules/web-ifc/web-ifc.wasm")), example: pack(read("tests/fixtures/musterhaus.ifc")) };
const inline = (code) => code.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
// Function replacements: "$" in the code must stay as it is.
const html = read("src/app.html").toString("utf8").replace("/*CSS*/", () => read("src/app.css").toString("utf8"))
  .replace("/*DATA*/", () => `const EMBED = ${JSON.stringify(data)};`).replace("/*UI*/", () => inline(ui));
// The licence of three.js has to travel with the file.
const page = html.replace("https://github.com/mrdoob/three.js).", () => `https://github.com/mrdoob/three.js):\n\n${read("node_modules/three/LICENSE").toString("utf8").trim()}`);
writeFileSync(root + "ifc-ausmass.html", page);
writeFileSync(root + "docs/index.html", page); // GitHub Pages
console.log(`ifc-ausmass.html ${(html.length / 1048576).toFixed(2)} MB (worker ${(data.worker.length / 1024) | 0} kB, wasm ${(data.wasm.length / 1024) | 0} kB, page ${(ui.length / 1024) | 0} kB)`);
