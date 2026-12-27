// SPDX-License-Identifier: MIT
// Takes the IFC file out of an .ifcZIP. Only what such a file needs: stored or deflated, no ZIP64, no password.

export const isZip = (buffer) => {
  const b = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
  return b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4;
};

const broken = "Die gepackte Datei ist beschädigt. Bitte entpacken und die .ifc-Datei öffnen.";

/** @param buffer ArrayBuffer of the ZIP. @returns ArrayBuffer of the first .ifc inside. */
export async function ifcFromZip(buffer) {
  const view = new DataView(buffer), size = buffer.byteLength, names = new TextDecoder();
  // The list of contents sits at the end of the file, before an optional comment.
  let end = size - 22;
  while (end >= 0 && end > size - 22 - 65536 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new Error(broken);
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (at + 46 > size || view.getUint32(at, true) !== 0x02014b50) throw new Error(broken);
    const flags = view.getUint16(at + 8, true), method = view.getUint16(at + 10, true), packed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true), local = view.getUint32(at + 42, true);
    const name = names.decode(new Uint8Array(buffer, at + 46, nameLength));
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (!/\.ifc$/i.test(name) || name.startsWith("__MACOSX/")) continue;
    if (flags & 1) throw new Error("Die gepackte Datei ist mit einem Passwort geschützt. Bitte entpacken und die .ifc-Datei öffnen.");
    if ((method !== 0 && method !== 8) || packed === 0xffffffff || local + 30 > size) throw new Error(broken);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (start + packed > size) throw new Error(broken);
    const data = buffer.slice(start, start + packed);
    if (method === 0) return data;
    try {
      return await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer();
    } catch { throw new Error(broken); }
  }
  throw new Error("In der gepackten Datei liegt keine .ifc-Datei.");
}
