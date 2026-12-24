// SPDX-License-Identifier: MIT
// Reads the attributes of an IFC (STEP) file. The geometry comes from web-ifc; everything else
// only needs the plain records, so a small reader is enough and keeps byte offsets.

const isDigit = (c) => c >= 48 && c <= 57;

export function decodeString(raw) {
  if (raw.indexOf("\\") < 0) return latinOrUtf8(raw.replaceAll("''", "'"));
  return latinOrUtf8(raw.replaceAll("''", "'")
    .replace(/\\X2\\([0-9A-Fa-f]*)\\X0\\/g, (_, hex) => (hex.match(/.{4}/g) || []).map((h) => String.fromCharCode(parseInt(h, 16))).join(""))
    .replace(/\\X4\\([0-9A-Fa-f]*)\\X0\\/g, (_, hex) => (hex.match(/.{8}/g) || []).map((h) => {
      const code = parseInt(h, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
    }).join(""))
    .replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\S\\(.)/g, (_, c) => String.fromCharCode(c.charCodeAt(0) + 128))
    .replace(/\\P[A-I]\\/g, "")
    .replaceAll("\\\\", "\\"));
}

// Some programs write UTF-8 straight into the file, which the standard does not allow.
function latinOrUtf8(text) {
  if (!/[\u00c2-\u00f4][\u0080-\u00bf]/.test(text) || /[^\u0000-\u00ff]/.test(text)) return text;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(text, (c) => c.charCodeAt(0)));
  } catch { return text; }
}

/** One value: number, string, {ref}, {enum}, null ($ and *), array, or {type, args} for typed values. */
function parseArgs(text, at) {
  const list = [];
  let i = at + 1; // behind "("
  for (;;) {
    const c = text.charCodeAt(i);
    if (c === 41) return [list, i + 1];
    if (c === 44 || c <= 32) { i++; continue; }
    if (c === 47 && text[i + 1] === "*") { i = text.indexOf("*/", i) + 2; continue; }
    if (c === 39) {
      let end = i + 1;
      for (;;) {
        end = text.indexOf("'", end);
        if (end < 0) throw new Error("Unvollständiger Text in der IFC-Datei");
        if (text.charCodeAt(end + 1) === 39) { end += 2; continue; }
        break;
      }
      list.push(decodeString(text.slice(i + 1, end))); i = end + 1;
    } else if (c === 35) {
      let end = i + 1;
      while (isDigit(text.charCodeAt(end))) end++;
      list.push({ ref: +text.slice(i + 1, end) }); i = end;
    } else if (c === 36 || c === 42) { list.push(null); i++; }
    else if (c === 40) { const [inner, next] = parseArgs(text, i); list.push(inner); i = next; }
    else if (c === 46) {
      const end = text.indexOf(".", i + 1);
      list.push({ enum: text.slice(i + 1, end) }); i = end + 1;
    } else if (c === 34) { const end = text.indexOf('"', i + 1); list.push(null); i = end + 1; }
    else if (isDigit(c) || c === 45 || c === 43) {
      let end = i + 1;
      while (/[0-9.eE+-]/.test(text[end])) end++;
      list.push(Number(text.slice(i, end))); i = end;
    } else if (c >= 65 && c <= 122) {
      const open = text.indexOf("(", i);
      const [args, next] = parseArgs(text, open);
      list.push({ type: text.slice(i, open).trim().toUpperCase(), args }); i = next;
    } else throw new Error("Unlesbare Zeile in der IFC-Datei");
  }
}

export class StepFile {
  constructor(bytes) {
    this.bytes = bytes;
    // latin1 keeps one character per byte, so text positions are byte positions
    this.text = decodeLatin1(bytes);
    const head = this.text.slice(0, 4096);
    if (!/^\s*(\ufeff|ï»¿)?\s*ISO-10303-21/.test(head)) {
      if (head.startsWith("PK")) throw new Error("Das ist eine gepackte Datei (vermutlich .ifcZIP). Bitte zuerst entpacken und die .ifc-Datei öffnen.");
      if (/^\s*(ï»¿)?\s*<(\?xml|\w*:?ifcXML)/i.test(head)) throw new Error("Das ist eine XML-Datei (vermutlich ifcXML). Bitte das Modell als .ifc exportieren.");
      throw new Error("Das ist keine IFC-Datei. Erwartet wird eine .ifc-Datei im STEP-Format.");
    }
    this.schema = (/FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/i.exec(this.text.slice(0, 65536)) || [])[1]?.toUpperCase() || "";
    this.records = new Map();
    this.byType = new Map();
    this.cache = new Map();
    this.scan();
  }

  scan() {
    const { text } = this;
    let i = text.search(/\bDATA\s*(\([^;]*\))?\s*;/);
    if (i < 0) throw new Error("Die IFC-Datei enthält keinen Datenteil (DATA).");
    i = text.indexOf(";", i) + 1;
    const n = text.length;
    let ended = false;
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c <= 32) { i++; continue; }
      if (c === 47 && text[i + 1] === "*") { const e = text.indexOf("*/", i); if (e < 0) break; i = e + 2; continue; }
      if (c !== 35) { ended = text.startsWith("ENDSEC", i); break; }
      const start = i++;
      let id = 0;
      while (isDigit(text.charCodeAt(i))) id = id * 10 + text.charCodeAt(i++) - 48;
      while (text.charCodeAt(i) <= 32) i++;
      if (text.charCodeAt(i) !== 61) break;
      i++;
      while (text.charCodeAt(i) <= 32) i++;
      const open = text.indexOf("(", i);
      if (open < 0) break;
      const type = text.slice(i, open).trim().toUpperCase();
      // to the ";" outside of quotes
      let j = open;
      for (;;) {
        const semi = text.indexOf(";", j), quote = text.indexOf("'", j);
        if (semi < 0) { j = -1; break; }
        if (quote < 0 || quote > semi) { j = semi; break; }
        const close = text.indexOf("'", quote + 1);
        if (close < 0) { j = -1; break; }
        j = close + 1;
      }
      if (j < 0) break;
      this.records.set(id, { id, type, start, open, end: j + 1 });
      let list = this.byType.get(type);
      if (!list) this.byType.set(type, list = []);
      list.push(id);
      i = j + 1;
    }
    /** true when the file stops in the middle, for example after a broken download */
    this.truncated = !ended;
    if (!this.records.size) throw new Error("Die IFC-Datei enthält keine Bauteile.");
  }

  ids(...types) { return types.flatMap((t) => this.byType.get(t) || []); }
  type(id) { return this.records.get(id)?.type; }

  args(id) {
    let args = this.cache.get(id);
    if (args) return args;
    const record = this.records.get(id);
    if (!record) return [];
    [args] = parseArgs(this.text, record.open);
    this.cache.set(id, args);
    return args;
  }

  /** The same file with all records of the given types blanked out. */
  without(...types) {
    const copy = this.bytes.slice();
    for (const id of this.ids(...types)) {
      const { start, end } = this.records.get(id);
      copy.fill(32, start, end);
    }
    return copy;
  }
}

function decodeLatin1(bytes) {
  // TextDecoder("latin1") is really windows-1252 and changes 0x80–0x9f.
  const parts = [];
  for (let i = 0; i < bytes.length; i += 32768) parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)));
  return parts.join("");
}
