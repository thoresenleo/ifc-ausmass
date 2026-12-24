// SPDX-License-Identifier: MIT
// Small .xlsx writer. Cells are strings, numbers or { f: formula, v: cached value }.

const xml = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function columnName(i) {
  let name = "";
  for (let n = i + 1; n; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

// Cell styles: index in cellXfs
const STYLE = { text: 0, head: 1, m2: 2, m3: 3, int: 4, wrap: 5, title: 6, sum: 7, sum3: 8 };
const STYLES = '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.000"/></numFmts>' +
  '<fonts count="3"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
  '<font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFFBEEE7"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="9">' +
  [[0, 0, 0, ""], [0, 1, 2, ' wrapText="1"'], [4, 0, 0, ""], [164, 0, 0, ""], [1, 0, 0, ""], [0, 0, 0, ' wrapText="1"'], [0, 2, 0, ""], [4, 1, 0, ""], [164, 1, 0, ""]]
    .map(([fmt, font, fill, extra]) => `<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top"${extra}/></xf>`).join("") +
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

/** sheet: { name, columns: [{ title, width, style }], rows: [[…]], filter } or { name, free: rows of text } */
function sheetXml(sheet) {
  const cell = (value, r, c, style) => {
    if (value === null || value === undefined || value === "") return "";
    const at = `r="${columnName(c)}${r}" s="${STYLE[style] ?? 0}"`;
    if (typeof value === "object") {
      return typeof value.v === "string" ? `<c ${at} t="str"><f>${xml(value.f)}</f><v>${xml(value.v)}</v></c>` : `<c ${at}><f>${xml(value.f)}</f><v>${value.v ?? 0}</v></c>`;
    }
    if (typeof value === "number") return Number.isFinite(value) ? `<c ${at}><v>${value}</v></c>` : "";
    return `<c ${at} t="inlineStr"><is><t xml:space="preserve">${xml(value.slice(0, 32000))}</t></is></c>`;
  };
  const columns = sheet.columns;
  const rows = [`<row r="1">${columns.map((c, i) => cell(c.title, 1, i, "head")).join("")}</row>`];
  sheet.rows.forEach((row, i) => rows.push(`<row r="${i + 2}">${row.map((v, c) => cell(v, i + 2, c, columns[c].style || "text")).join("")}</row>`));
  const last = `${columnName(columns.length - 1)}${sheet.rows.length + 1}`;
  return '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<cols>${columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width || 12}" customWidth="1"/>`).join("")}</cols>` +
    `<sheetData>${rows.join("")}</sheetData>` + (sheet.filter && sheet.rows.length ? `<autoFilter ref="A1:${last}"/>` : "") +
    '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/></worksheet>';
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** ZIP without compression, which every spreadsheet program reads. */
function zip(files) {
  const encoder = new TextEncoder(), parts = [], directory = [];
  let offset = 0;
  const record = (fields) => {
    const view = new DataView(new ArrayBuffer(fields.reduce((s, [w]) => s + w, 0)));
    let at = 0;
    for (const [width, value] of fields) { if (width === 2) view.setUint16(at, value, true); else view.setUint32(at, value, true); at += width; }
    return new Uint8Array(view.buffer);
  };
  for (const [name, text] of files) {
    const nameBytes = encoder.encode(name), data = encoder.encode(text), crc = crc32(data);
    const common = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x21], [4, crc], [4, data.length], [4, data.length], [2, nameBytes.length], [2, 0]];
    const local = record([[4, 0x04034b50], ...common]);
    parts.push(local, nameBytes, data);
    directory.push(record([[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const size = directory.reduce((s, p) => s + p.length, 0);
  const all = [...parts, ...directory, record([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, offset], [2, 0]])];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

export function makeXlsx(sheets) {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", pack = "http://schemas.openxmlformats.org/package/2006";
  const type = (part, kind) => `<Override PartName="/xl/${part}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${kind}+xml"/>`;
  return zip([
    ["[Content_Types].xml", `${head}<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
      type("workbook", "sheet.main") + type("styles", "styles") + sheets.map((_, i) => type(`worksheets/sheet${i + 1}`, "worksheet")).join("") + "</Types>"],
    ["_rels/.rels", `${head}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${office}"><sheets>` +
      sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") + '</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>'],
    ["xl/_rels/workbook.xml.rels", `${head}<Relationships xmlns="${pack}/relationships">` +
      sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${office}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
      `<Relationship Id="rId${sheets.length + 1}" Type="${office}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", head + STYLES],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, head + sheetXml(s)]),
  ]);
}
