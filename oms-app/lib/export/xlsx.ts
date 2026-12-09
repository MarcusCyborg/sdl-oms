import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

export type XlsxColumnType = 'text' | 'number' | 'currency' | 'signed';

export type XlsxColumn = {
  header: string;
  width: number;
  type?: XlsxColumnType;
};

export type XlsxCellValue = string | number | null | undefined;

export type XlsxSheet = {
  name: string;
  title: string;
  subtitle?: string;
  metaLines?: Array<[string, string]>;
  columns: XlsxColumn[];
  rows: XlsxCellValue[][];
  totalsRow?: XlsxCellValue[];
};

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const XML_INVALID_CTRL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function sanitizeSpreadsheetText(value: string): string {
  const cleaned = value.replace(XML_INVALID_CTRL_RE, '');
  const trimmed = cleaned.trimStart();
  if (FORMULA_PREFIX_RE.test(cleaned) || FORMULA_PREFIX_RE.test(trimmed)) {
    return `'${cleaned}`;
  }
  return cleaned;
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function colLetter(index1Based: number): string {
  let n = index1Based;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function sanitizeSheetNames(sheets: XlsxSheet[]): string[] {
  const used = new Set<string>();
  return sheets.map((sheet, idx) => {
    const baseRaw = sheet.name
      .replace(/[\\/*?:[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || `Sheet${idx + 1}`;
    let candidate = baseRaw.slice(0, 31);
    let suffix = 1;
    while (used.has(candidate.toLowerCase())) {
      suffix += 1;
      const tag = ` (${suffix})`;
      candidate = `${baseRaw.slice(0, Math.max(1, 31 - tag.length))}${tag}`;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

// Style indices matching xl/styles.xml:
// 0: Normal text with thin border
// 1: Sheet title (13pt bold navy #1E4E79, no border)
// 2: Metadata / subtitle (9.5pt muted #4B5563, no border)
// 3: Table header (10pt bold white on #1E4E79 fill, thin border, wrapText)
// 4: Integer #,##0 with thin border
// 5: Currency #,##0 "₫" with thin border
// 6: Signed integer +#,##0;-#,##0;0 with thin border
// 7: Totals text (bold on #EDF3FA, thin border)
// 8: Totals number #,##0 (bold on #EDF3FA, thin border)
// 9: Totals currency #,##0 "₫" (bold on #EDF3FA, thin border)
// 10: Totals signed +#,##0;-#,##0;0 (bold on #EDF3FA, thin border)
// 11: Metadata label bold (9.5pt bold #141414, no border)

function styleForType(type: XlsxColumnType | undefined, isTotals: boolean): number {
  if (isTotals) {
    if (type === 'number') return 8;
    if (type === 'currency') return 9;
    if (type === 'signed') return 10;
    return 7;
  }
  if (type === 'number') return 4;
  if (type === 'currency') return 5;
  if (type === 'signed') return 6;
  return 0;
}

function renderCellXml(
  colIndex1: number,
  rowIndex1: number,
  value: XlsxCellValue,
  type: XlsxColumnType | undefined,
  styleOverride?: number,
  isTotals = false,
): string {
  const ref = `${colLetter(colIndex1)}${rowIndex1}`;
  const style = styleOverride ?? styleForType(type, isTotals);
  if (
    (type === 'number' || type === 'currency' || type === 'signed') &&
    typeof value === 'number' &&
    Number.isFinite(value)
  ) {
    return `<c r="${ref}" s="${style}" t="n"><v>${value}</v></c>`;
  }
  if (value === null || value === undefined || value === '') {
    return `<c r="${ref}" s="${style}"/>`;
  }
  const safeText = sanitizeSpreadsheetText(String(value));
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(safeText)}</t></is></c>`;
}

function buildWorksheetXml(sheet: XlsxSheet): string {
  const rowXmls: string[] = [];
  let rowIndex = 1;

  // Title row
  rowXmls.push(
    `<row r="${rowIndex}" ht="22" customHeight="1">${renderCellXml(1, rowIndex, sheet.title, 'text', 1)}</row>`,
  );
  rowIndex += 1;

  if (sheet.subtitle) {
    rowXmls.push(
      `<row r="${rowIndex}" ht="17" customHeight="1">${renderCellXml(1, rowIndex, sheet.subtitle, 'text', 2)}</row>`,
    );
    rowIndex += 1;
  }

  if (sheet.metaLines && sheet.metaLines.length > 0) {
    for (const [label, val] of sheet.metaLines) {
      rowXmls.push(
        `<row r="${rowIndex}" ht="17" customHeight="1">${renderCellXml(1, rowIndex, label, 'text', 11)}${renderCellXml(2, rowIndex, val, 'text', 2)}</row>`,
      );
      rowIndex += 1;
    }
  }

  // Blank spacer row
  rowIndex += 1;

  const headerRowIndex = rowIndex;
  const headerCells = sheet.columns
    .map((col, idx) => renderCellXml(idx + 1, headerRowIndex, col.header, 'text', 3))
    .join('');
  rowXmls.push(`<row r="${headerRowIndex}" ht="26" customHeight="1">${headerCells}</row>`);
  rowIndex += 1;

  for (const dataRow of sheet.rows) {
    const cells = sheet.columns
      .map((col, idx) => renderCellXml(idx + 1, rowIndex, dataRow[idx], col.type))
      .join('');
    rowXmls.push(`<row r="${rowIndex}">${cells}</row>`);
    rowIndex += 1;
  }

  const lastDataRowIndex = sheet.rows.length > 0 ? rowIndex - 1 : headerRowIndex;

  if (sheet.totalsRow && sheet.totalsRow.length > 0) {
    const totalCells = sheet.columns
      .map((col, idx) => {
        const val = sheet.totalsRow?.[idx];
        const cellType: XlsxColumnType = typeof val === 'number' && Number.isFinite(val) ? (col.type ?? 'number') : 'text';
        return renderCellXml(idx + 1, rowIndex, val, cellType, undefined, true);
      })
      .join('');
    rowXmls.push(`<row r="${rowIndex}" ht="20" customHeight="1">${totalCells}</row>`);
  }

  const colsXml = sheet.columns
    .map((col, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${Math.max(8, col.width)}" customWidth="1"/>`)
    .join('');

  const lastCol = colLetter(Math.max(1, sheet.columns.length));
  const autoFilterXml =
    sheet.columns.length > 0
      ? `<autoFilter ref="A${headerRowIndex}:${lastCol}${lastDataRowIndex}"/>`
      : '';

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheetViews><sheetView workbookViewId="0">` +
    `<pane ySplit="${headerRowIndex}" topLeftCell="A${headerRowIndex + 1}" activePane="bottomLeft" state="frozen"/>` +
    `</sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="18"/>` +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${rowXmls.join('')}</sheetData>` +
    autoFilterXml +
    `</worksheet>`
  );
}

function buildStylesXml(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<numFmts count="3">` +
    `<numFmt numFmtId="164" formatCode="#,##0"/>` +
    `<numFmt numFmtId="165" formatCode="#,##0 &quot;₫&quot;"/>` +
    `<numFmt numFmtId="166" formatCode="+#,##0;-#,##0;0"/>` +
    `</numFmts>` +
    `<fonts count="6">` +
    `<font><sz val="10"/><color rgb="FF141414"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="13"/><color rgb="FF1E4E79"/><name val="Calibri"/></font>` +
    `<font><sz val="9.5"/><color rgb="FF4B5563"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="10"/><color rgb="FF141414"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="9.5"/><color rgb="FF141414"/><name val="Calibri"/></font>` +
    `</fonts>` +
    `<fills count="4">` +
    `<fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FF1E4E79"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFEDF3FA"/></patternFill></fill>` +
    `</fills>` +
    `<borders count="2">` +
    `<border><left/><right/><top/><bottom/><diagonal/></border>` +
    `<border>` +
    `<left style="thin"><color rgb="FFD0D7DE"/></left>` +
    `<right style="thin"><color rgb="FFD0D7DE"/></right>` +
    `<top style="thin"><color rgb="FFD0D7DE"/></top>` +
    `<bottom style="thin"><color rgb="FFD0D7DE"/></bottom>` +
    `<diagonal/>` +
    `</border>` +
    `</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="12">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>` +
    `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
    `<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
    `<xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" horizontal="left" wrapText="1"/></xf>` +
    `<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" horizontal="right"/></xf>` +
    `<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" horizontal="right"/></xf>` +
    `<xf numFmtId="166" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" horizontal="right"/></xf>` +
    `<xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
    `<xf numFmtId="164" fontId="4" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" horizontal="right"/></xf>` +
    `<xf numFmtId="165" fontId="4" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" horizontal="right"/></xf>` +
    `<xf numFmtId="166" fontId="4" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" horizontal="right"/></xf>` +
    `<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
    `</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `</styleSheet>`
  );
}

type ZipEntry = {
  name: string;
  content: Buffer;
};

function createZipArchive(entries: ZipEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = entry.content;
    const compressedBuf = deflateRawSync(rawBuf);
    const checksum = crc32(rawBuf) >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressedBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressedBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressedBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressedBuf.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

export function buildXlsxWorkbook(sheets: XlsxSheet[]): Buffer {
  if (sheets.length === 0) {
    throw new Error('Workbook must contain at least one sheet.');
  }

  const sheetNames = sanitizeSheetNames(sheets);

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.style+xml"/>` +
    sheets
      .map(
        (_, idx) =>
          `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join('') +
    `</Types>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>` +
    sheetNames
      .map(
        (name, idx) =>
          `<sheet name="${escapeXml(name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`,
      )
      .join('') +
    `</sheets>` +
    `</workbook>`;

  const workbookRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheets
      .map(
        (_, idx) =>
          `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`,
      )
      .join('') +
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', content: Buffer.from(contentTypesXml, 'utf8') },
    { name: '_rels/.rels', content: Buffer.from(rootRelsXml, 'utf8') },
    { name: 'xl/workbook.xml', content: Buffer.from(workbookXml, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', content: Buffer.from(workbookRelsXml, 'utf8') },
    { name: 'xl/styles.xml', content: Buffer.from(buildStylesXml(), 'utf8') },
    ...sheets.map((sheet, idx) => ({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      content: Buffer.from(buildWorksheetXml(sheet), 'utf8'),
    })),
  ];

  return createZipArchive(entries);
}

export function createXlsxResponse(filename: string, sheets: XlsxSheet[]): Response {
  const safeAscii = filename.replace(/[^A-Za-z0-9._-]/g, '_');
  const encoded = encodeURIComponent(filename);
  const body = buildXlsxWorkbook(sheets);

  return new Response(new Uint8Array(body), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${safeAscii}"; filename*=UTF-8''${encoded}`,
      'Cache-Control': 'no-store, private',
      Vary: 'Cookie',
    },
  });
}

export function unzipXlsxEntries(buffer: Buffer): Map<string, string> {
  const result = new Map<string, string>();
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP buffer: missing EOCD.');
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  let cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (buffer.readUInt32LE(cdOffset) !== 0x02014b50) {
      throw new Error('Invalid ZIP buffer: bad central directory header.');
    }
    const method = buffer.readUInt16LE(cdOffset + 10);
    const compressedSize = buffer.readUInt32LE(cdOffset + 20);
    const nameLen = buffer.readUInt16LE(cdOffset + 28);
    const extraLen = buffer.readUInt16LE(cdOffset + 30);
    const commentLen = buffer.readUInt16LE(cdOffset + 32);
    const localOffset = buffer.readUInt32LE(cdOffset + 42);
    const name = buffer.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');

    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    const uncompressed = method === 0 ? compressed : method === 8 ? inflateRawSync(compressed) : null;
    if (!uncompressed) {
      throw new Error(`Unsupported ZIP compression method: ${method}`);
    }
    result.set(name, uncompressed.toString('utf8'));
    cdOffset += 46 + nameLen + extraLen + commentLen;
  }

  return result;
}
