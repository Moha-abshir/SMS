import { deflateRawSync, inflateRawSync } from 'node:zlib';

export const MIN_BULK_IMPORT_STUDENTS = 20;

export interface ParsedImportRow {
  assessmentNumber: string;
  firstName: string;
  middleName: string;
  lastName: string;
  gender: string;
  className: string;
  admissionDate: string;
  previousGrade: string;
  guardianFullName: string;
  guardianPhoneNumber: string;
  guardianIdNumber: string;
  guardianRelationship: string;
  guardianAddress: string;
  emergencyContact: string;
}

const COLUMNS: Array<{
  header: string;
  key: keyof ParsedImportRow;
  width: number;
  required: boolean;
  description: string;
}> = [
  { header: 'assessmentNumber', key: 'assessmentNumber', width: 22, required: false, description: 'KNEC assessment number. Required for Grade 4 to Grade 9; optional for Playgroup to Grade 3.' },
  { header: 'firstName', key: 'firstName', width: 16, required: true, description: 'Learner first name.' },
  { header: 'middleName', key: 'middleName', width: 16, required: false, description: 'Learner middle name (optional).' },
  { header: 'lastName', key: 'lastName', width: 16, required: true, description: 'Learner last name.' },
  { header: 'gender', key: 'gender', width: 12, required: true, description: 'MALE or FEMALE (use dropdown).' },
  { header: 'className', key: 'className', width: 16, required: true, description: 'Target class name matching the school list (use dropdown).' },
  { header: 'admissionDate', key: 'admissionDate', width: 16, required: false, description: 'Date of admission in YYYY-MM-DD format (defaults to today if blank).' },
  { header: 'previousGrade', key: 'previousGrade', width: 16, required: false, description: 'Previous grade for transferred learners (optional).' },
  { header: 'guardianFullName', key: 'guardianFullName', width: 24, required: true, description: 'Primary parent or guardian full name.' },
  { header: 'guardianPhoneNumber', key: 'guardianPhoneNumber', width: 20, required: true, description: 'Primary guardian phone number (e.g. 0712345678). Format as text to keep leading zero.' },
  { header: 'guardianIdNumber', key: 'guardianIdNumber', width: 18, required: true, description: 'Guardian national ID number. Siblings sharing the same ID are linked to one parent automatically.' },
  { header: 'guardianRelationship', key: 'guardianRelationship', width: 20, required: false, description: 'Father, Mother, Guardian, etc. (optional).' },
  { header: 'guardianAddress', key: 'guardianAddress', width: 24, required: false, description: 'Residential address (optional).' },
  { header: 'emergencyContact', key: 'emergencyContact', width: 20, required: false, description: 'Alternative emergency phone number (optional).' },
];

const HEADER_ALIASES: Record<string, keyof ParsedImportRow> = {
  assessmentnumber: 'assessmentNumber',
  assessment_number: 'assessmentNumber',
  assessmentno: 'assessmentNumber',
  firstname: 'firstName',
  first_name: 'firstName',
  middlename: 'middleName',
  middle_name: 'middleName',
  lastname: 'lastName',
  last_name: 'lastName',
  gender: 'gender',
  sex: 'gender',
  classname: 'className',
  class_name: 'className',
  class: 'className',
  grade: 'className',
  classid: 'className',
  class_id: 'className',
  admissiondate: 'admissionDate',
  admission_date: 'admissionDate',
  previousgrade: 'previousGrade',
  previous_grade: 'previousGrade',
  guardianfullname: 'guardianFullName',
  guardian_full_name: 'guardianFullName',
  guardianname: 'guardianFullName',
  parentname: 'guardianFullName',
  guardianphonenumber: 'guardianPhoneNumber',
  guardian_phone_number: 'guardianPhoneNumber',
  guardianphone: 'guardianPhoneNumber',
  parentphone: 'guardianPhoneNumber',
  guardianidnumber: 'guardianIdNumber',
  guardian_id_number: 'guardianIdNumber',
  guardianid: 'guardianIdNumber',
  parentid: 'guardianIdNumber',
  guardianrelationship: 'guardianRelationship',
  guardian_relationship: 'guardianRelationship',
  relationship: 'guardianRelationship',
  guardianaddress: 'guardianAddress',
  guardian_address: 'guardianAddress',
  emergencycontact: 'emergencyContact',
  emergency_contact: 'emergencyContact',
};

const MAX_ZIP_ENTRIES = 50;
const MAX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;
const BUILTIN_DATE_FORMAT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

function normalizeHeader(value: string): keyof ParsedImportRow | null {
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, '').replace(/[^a-z0-9_]/g, '');
  return HEADER_ALIASES[key] ?? HEADER_ALIASES[key.replace(/_/g, '')] ?? null;
}

// ── Minimal in-memory ZIP implementation (zero dependencies, zero disk I/O) ──

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(entries: Array<{ name: string; content: string | Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const data = typeof entry.content === 'string' ? Buffer.from(entry.content, 'utf8') : entry.content;
    const compressed = deflateRawSync(data);
    const crc = crc32(data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0, 6); // flags
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x5421, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0, 8); // flags
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(0, 12); // mod time
    centralHeader.writeUInt16LE(0x5421, 14); // mod date
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function readZip(buffer: Buffer): Map<string, Buffer> {
  if (buffer.length < 22) {
    throw new Error('The uploaded file is not a valid Excel (.xlsx) workbook.');
  }

  // Locate End of Central Directory (scan backwards up to 65557 bytes for zip comment)
  const minOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('The uploaded file is not a valid Excel (.xlsx) workbook.');
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirSize = buffer.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error('The uploaded Excel workbook contains too many embedded entries.');
  }
  if (centralDirOffset + centralDirSize > buffer.length) {
    throw new Error('The uploaded Excel (.xlsx) workbook appears corrupted.');
  }

  const files = new Map<string, Buffer>();
  let totalUncompressed = 0;
  let pos = centralDirOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > buffer.length || buffer.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('The uploaded Excel (.xlsx) workbook has a corrupted directory.');
    }

    const method = buffer.readUInt16LE(pos + 10);
    const compressedSize = buffer.readUInt32LE(pos + 20);
    const uncompressedSize = buffer.readUInt32LE(pos + 24);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localHeaderOffset = buffer.readUInt32LE(pos + 42);

    const name = buffer.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;
    if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error('The uploaded Excel (.xlsx) workbook has a corrupted entry header.');
    }

    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) {
      throw new Error('The uploaded Excel (.xlsx) workbook is truncated.');
    }

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('The uploaded Excel workbook exceeds the maximum allowed uncompressed size.');
    }

    const raw = buffer.subarray(dataStart, dataEnd);
    let content: Buffer;
    if (method === 0) {
      content = Buffer.from(raw);
    } else if (method === 8) {
      content = inflateRawSync(raw, { maxOutputLength: MAX_UNCOMPRESSED_BYTES });
    } else {
      throw new Error('The uploaded Excel workbook uses an unsupported compression method.');
    }

    if (content.length > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('The uploaded Excel workbook exceeds the maximum allowed uncompressed size.');
    }
    const normalizedPath = name.replace(/\\/g, '/').replace(/^\/+/, '');
    files.set(normalizedPath, content);
  }

  return files;
}

// ── XML helpers ──────────────────────────────────────────────────────────────

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(attrText)) !== null) {
    attrs[match[1]] = decodeXmlEntities(match[2]);
  }
  return attrs;
}

function columnNumberToLetter(colNum: number): string {
  let n = colNum;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function columnLetterToNumber(letters: string): number {
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col;
}

function extractTextRuns(xmlFragment: string): string {
  const parts: string[] = [];
  const tRegex = /<(?:[a-zA-Z0-9_]+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z0-9_]+:)?t>/g;
  let match: RegExpExecArray | null;
  while ((match = tRegex.exec(xmlFragment)) !== null) {
    parts.push(decodeXmlEntities(match[1]));
  }
  return parts.join('');
}

function excelSerialToIsoDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2958465) return null;
  // Excel 1900 date system (includes the Lotus 1-2-3 1900 leap year offset)
  const utcMs = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(utcMs);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function isCustomDateFormat(formatCode: string): boolean {
  // Strip quoted literals and bracketed tokens like [Red] or [$-409]
  const cleaned = formatCode.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').toLowerCase();
  return /[dy]/.test(cleaned) && !/[#0]/.test(cleaned.replace(/[hms]/g, ''));
}

function parseDateStyleIndexes(stylesXml: string | undefined): Set<number> {
  const dateStyleIndexes = new Set<number>();
  if (!stylesXml) return dateStyleIndexes;

  const customFormats = new Map<number, string>();
  const numFmtRegex = /<(?:[a-zA-Z0-9_]+:)?numFmt\s+([^>]*?)\/>/g;
  let match: RegExpExecArray | null;
  while ((match = numFmtRegex.exec(stylesXml)) !== null) {
    const attrs = parseAttributes(match[1]);
    const id = Number(attrs.numFmtId);
    if (Number.isInteger(id) && attrs.formatCode) {
      customFormats.set(id, attrs.formatCode);
    }
  }

  const cellXfsMatch = /<(?:[a-zA-Z0-9_]+:)?cellXfs(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z0-9_]+:)?cellXfs>/.exec(stylesXml);
  if (!cellXfsMatch) return dateStyleIndexes;

  const xfRegex = /<(?:[a-zA-Z0-9_]+:)?xf\s+([^>]*?)(?:\/>|>[\s\S]*?<\/(?:[a-zA-Z0-9_]+:)?xf>)/g;
  let idx = 0;
  while ((match = xfRegex.exec(cellXfsMatch[1])) !== null) {
    const attrs = parseAttributes(match[1]);
    const numFmtId = Number(attrs.numFmtId);
    if (
      BUILTIN_DATE_FORMAT_IDS.has(numFmtId) ||
      (customFormats.has(numFmtId) && isCustomDateFormat(customFormats.get(numFmtId)!))
    ) {
      dateStyleIndexes.add(idx);
    }
    idx++;
  }

  return dateStyleIndexes;
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  const strings: string[] = [];
  const siRegex = /<(?:[a-zA-Z0-9_]+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z0-9_]+:)?si>/g;
  let match: RegExpExecArray | null;
  while ((match = siRegex.exec(xml)) !== null) {
    strings.push(extractTextRuns(match[1]));
  }
  return strings;
}

function resolveWorkbookSheets(files: Map<string, Buffer>): Array<{ name: string; path: string }> {
  const workbookXml = files.get('xl/workbook.xml')?.toString('utf8');
  if (!workbookXml) {
    throw new Error('The uploaded Excel workbook contains no worksheets.');
  }

  const relsMap = new Map<string, string>();
  const relsXml = files.get('xl/_rels/workbook.xml.rels')?.toString('utf8') ?? '';
  const relRegex = /<Relationship\s+([^>]*?)\/>/g;
  let relMatch: RegExpExecArray | null;
  while ((relMatch = relRegex.exec(relsXml)) !== null) {
    const attrs = parseAttributes(relMatch[1]);
    if (attrs.Id && attrs.Target) {
      const target = attrs.Target.replace(/^\/+/, '');
      relsMap.set(attrs.Id, target.startsWith('xl/') ? target : `xl/${target}`);
    }
  }

  const sheets: Array<{ name: string; path: string }> = [];
  const sheetRegex = /<(?:[a-zA-Z0-9_]+:)?sheet\s+([^>]*?)\/>/g;
  let sheetMatch: RegExpExecArray | null;
  let fallbackIndex = 1;
  while ((sheetMatch = sheetRegex.exec(workbookXml)) !== null) {
    const attrs = parseAttributes(sheetMatch[1]);
    const name = attrs.name ?? `Sheet${fallbackIndex}`;
    const relId = attrs['r:id'] ?? attrs.id ?? '';
    const path = relsMap.get(relId) ?? `xl/worksheets/sheet${fallbackIndex}.xml`;
    sheets.push({ name, path });
    fallbackIndex++;
  }
  return sheets;
}

function formatNumericValue(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return trimmed;
  if (Number.isInteger(num) && !/[eE]/.test(trimmed)) return trimmed;
  return Number.isInteger(num) ? BigInt(Math.round(num)).toString() : String(num);
}

function parseWorksheetRows(
  sheetXml: string,
  sharedStrings: string[],
  dateStyles: Set<number>,
): Map<number, Map<number, string>> {
  const rows = new Map<number, Map<number, string>>();
  const rowRegex = /<(?:[a-zA-Z0-9_]+:)?row\s+([^>]*?)>([\s\S]*?)<\/(?:[a-zA-Z0-9_]+:)?row>/g;
  let rowMatch: RegExpExecArray | null;
  let autoRowNum = 0;

  while ((rowMatch = rowRegex.exec(sheetXml)) !== null) {
    const rowAttrs = parseAttributes(rowMatch[1]);
    const rowNum = rowAttrs.r ? Number(rowAttrs.r) : autoRowNum + 1;
    autoRowNum = rowNum;

    const cells = new Map<number, string>();
    const cellRegex = /<(?:[a-zA-Z0-9_]+:)?c\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[a-zA-Z0-9_]+:)?c>)/g;
    let cellMatch: RegExpExecArray | null;
    let autoColNum = 0;

    while ((cellMatch = cellRegex.exec(rowMatch[2])) !== null) {
      const attrs = parseAttributes(cellMatch[1]);
      const inner = cellMatch[2] ?? '';
      let colNum = autoColNum + 1;
      if (attrs.r) {
        const refMatch = /^([A-Za-z]+)/.exec(attrs.r);
        if (refMatch) colNum = columnLetterToNumber(refMatch[1].toUpperCase());
      }
      autoColNum = colNum;

      const type = attrs.t ?? '';
      const styleIdx = attrs.s !== undefined ? Number(attrs.s) : -1;
      let value = '';

      if (type === 'inlineStr') {
        value = extractTextRuns(inner).trim();
      } else {
        const vMatch = /<(?:[a-zA-Z0-9_]+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z0-9_]+:)?v>/.exec(inner);
        const rawVal = vMatch ? decodeXmlEntities(vMatch[1]) : '';
        if (type === 's') {
          const idx = Number(rawVal);
          value = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx].trim() : '';
        } else if (type === 'str') {
          value = rawVal.trim();
        } else if (type === 'b') {
          value = rawVal === '1' || rawVal.toLowerCase() === 'true' ? 'TRUE' : 'FALSE';
        } else if (rawVal !== '') {
          const num = Number(rawVal);
          if (dateStyles.has(styleIdx) && Number.isFinite(num)) {
            value = excelSerialToIsoDate(num) ?? formatNumericValue(rawVal);
          } else {
            value = formatNumericValue(rawVal);
          }
        }
      }

      if (value) cells.set(colNum, value);
    }

    if (cells.size > 0) rows.set(rowNum, cells);
  }

  return rows;
}

// ── Workbook writer helpers ──────────────────────────────────────────────────

function inlineCell(ref: string, value: string, styleIndex: number): string {
  const preserve = /^\s|\s$|\n/.test(value) ? ' xml:space="preserve"' : '';
  return `<c r="${ref}" s="${styleIndex}" t="inlineStr"><is><t${preserve}>${escapeXml(value)}</t></is></c>`;
}

function buildStylesXml(): string {
  // Style indices:
  // 0: default text (@)
  // 1: learners header (bold white on #0284C7)
  // 2: learners sample row (light sky #F0F9FF, text @)
  // 3: instructions header (bold white on #0369A1)
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="5">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0284C7"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF0F9FF"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0369A1"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="4">
    <xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="49" fontId="0" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>
    <xf numFmtId="49" fontId="1" fillId="4" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`;
}

async function buildWorkbook(
  rows: ParsedImportRow[],
  classNames: string[],
  rowStyle: number,
): Promise<Buffer> {
  const validClasses = classNames.length
    ? classNames
    : ['Playgroup', 'PP1', 'PP2', 'Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9'];

  const colsXml = COLUMNS.map(
    (col, i) => `<col min="${i + 1}" max="${i + 1}" width="${col.width}" style="0" customWidth="1"/>`,
  ).join('');

  const headerCells = COLUMNS.map((col, i) =>
    inlineCell(`${columnNumberToLetter(i + 1)}1`, col.header, 1),
  ).join('');

  const dataRowsXml = rows
    .map((record, rowIdx) => {
      const excelRow = rowIdx + 2;
      const cells = COLUMNS.map((col, colIdx) =>
        inlineCell(`${columnNumberToLetter(colIdx + 1)}${excelRow}`, record[col.key] ?? '', rowStyle),
      ).join('');
      return `<row r="${excelRow}">${cells}</row>`;
    })
    .join('');

  const validationEndRow = Math.max(500, rows.length + 50);
  const genderColLetter = columnNumberToLetter(COLUMNS.findIndex((c) => c.key === 'gender') + 1);
  const classColLetter = columnNumberToLetter(COLUMNS.findIndex((c) => c.key === 'className') + 1);

  const learnersSheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  <cols>${colsXml}</cols>
  <sheetData>
    <row r="1" ht="24" customHeight="1">${headerCells}</row>
    ${dataRowsXml}
  </sheetData>
  <dataValidations count="2">
    <dataValidation type="list" allowBlank="0" showErrorMessage="1" errorTitle="Invalid gender" error="Choose MALE or FEMALE from the dropdown." sqref="${genderColLetter}2:${genderColLetter}${validationEndRow}"><formula1>"MALE,FEMALE"</formula1></dataValidation>
    <dataValidation type="list" allowBlank="0" showErrorMessage="1" errorTitle="Invalid class" error="Choose a valid class from the school list." sqref="${classColLetter}2:${classColLetter}${validationEndRow}"><formula1>ClassList!$A$1:$A$${validClasses.length}</formula1></dataValidation>
  </dataValidations>
</worksheet>`;

  const classListRowsXml = validClasses
    .map((name, i) => `<row r="${i + 1}">${inlineCell(`A${i + 1}`, name, 0)}</row>`)
    .join('');

  const classListSheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${classListRowsXml}</sheetData>
</worksheet>`;

  const instructionRows: Array<[string, string, string]> = [
    ['Step 1', '', 'Open the "Learners" sheet and DELETE the two blue sample rows (rows 2 and 3) before entering your real learners (when starting from the blank template).'],
    ['Step 2', '', 'Enter one learner per row. Phone numbers and ID numbers are formatted as text so leading zeros are preserved.'],
    ['Step 3', '', 'To link siblings under the same parent/guardian, repeat the exact same guardianIdNumber on each sibling row.'],
    ['Step 4', '', 'Save the workbook as .xlsx (do not rename columns in row 1) and upload it in Admissions > Bulk Excel Import.'],
    ['Minimum rule', 'Required', `Bulk import requires at least ${MIN_BULK_IMPORT_STUDENTS} valid learner rows. For fewer than ${MIN_BULK_IMPORT_STUDENTS} learners, use single Student Admission.`],
    ['', '', ''],
    ...COLUMNS.map((col): [string, string, string] => [
      col.header,
      col.required ? 'Yes' : 'Optional',
      col.description,
    ]),
  ];

  const instRowsXml = instructionRows
    .map((cells, idx) => {
      const r = idx + 2;
      return `<row r="${r}">${inlineCell(`A${r}`, cells[0], 0)}${inlineCell(`B${r}`, cells[1], 0)}${inlineCell(`C${r}`, cells[2], 0)}</row>`;
    })
    .join('');

  const instructionsSheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols><col min="1" max="1" width="24" customWidth="1"/><col min="2" max="2" width="12" customWidth="1"/><col min="3" max="3" width="72" customWidth="1"/></cols>
  <sheetData>
    <row r="1">${inlineCell('A1', 'Column', 3)}${inlineCell('B1', 'Required', 3)}${inlineCell('C1', 'Notes', 3)}</row>
    ${instRowsXml}
  </sheetData>
</worksheet>`;

  return buildZip([
    {
      name: '[Content_Types].xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`,
    },
    {
      name: '_rels/.rels',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Learners" sheetId="1" r:id="rId1"/>
    <sheet name="ClassList" sheetId="2" state="hidden" r:id="rId2"/>
    <sheet name="Instructions" sheetId="3" r:id="rId3"/>
  </sheets>
</workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
    },
    { name: 'xl/styles.xml', content: buildStylesXml() },
    { name: 'xl/worksheets/sheet1.xml', content: learnersSheetXml },
    { name: 'xl/worksheets/sheet2.xml', content: classListSheetXml },
    { name: 'xl/worksheets/sheet3.xml', content: instructionsSheetXml },
  ]);
}

export async function buildStudentExportWorkbook(
  rows: ParsedImportRow[],
  classNames: string[],
): Promise<Buffer> {
  return buildWorkbook(rows, classNames, 0);
}

export async function buildImportTemplateWorkbook(classNames: string[]): Promise<Buffer> {
  const sampleDate = new Date().toISOString().slice(0, 10);
  const firstUpper = classNames.find((name) => /grade\s*6/i.test(name)) || classNames[0] || 'Grade 6';
  const firstEarly = classNames.find((name) => /^pp2$/i.test(name)) || classNames[0] || 'PP2';

  const sampleRows: ParsedImportRow[] = [
    {
      assessmentNumber: 'A001234567',
      firstName: 'Amina',
      middleName: 'Hassan',
      lastName: 'Ali',
      gender: 'FEMALE',
      className: firstUpper,
      admissionDate: sampleDate,
      previousGrade: 'Grade 5',
      guardianFullName: 'Hassan Ali Mohamed',
      guardianPhoneNumber: '0712345678',
      guardianIdNumber: '12345678',
      guardianRelationship: 'Father',
      guardianAddress: 'Eldoret',
      emergencyContact: '0722334455',
    },
    {
      assessmentNumber: '',
      firstName: 'Brian',
      middleName: '',
      lastName: 'Ochieng',
      gender: 'MALE',
      className: firstEarly,
      admissionDate: sampleDate,
      previousGrade: 'PP1',
      guardianFullName: 'Grace Ochieng',
      guardianPhoneNumber: '0733445566',
      guardianIdNumber: '23456789',
      guardianRelationship: 'Mother',
      guardianAddress: 'Eldoret',
      emergencyContact: '',
    },
  ];

  return buildWorkbook(sampleRows, classNames, 2);
}

export function listWorkbookSheets(buffer: Buffer): string[] {
  const files = readZip(buffer);
  return resolveWorkbookSheets(files).map((s) => s.name);
}

/**
 * Helper for tests to build arbitrary OOXML .xlsx buffers without external dependencies.
 */
export function buildZipBufferForTest(entries: Array<{ name: string; content: string | Buffer }>): Buffer {
  return buildZip(entries);
}

export async function parseExcelWorkbook(buffer: Buffer): Promise<{
  rows: ParsedImportRow[];
  totalRows: number;
}> {
  const files = readZip(buffer);
  const sheets = resolveWorkbookSheets(files);
  if (sheets.length === 0) {
    throw new Error('The uploaded Excel workbook contains no worksheets.');
  }

  const targetSheet = sheets.find((s) => s.name === 'Learners') ?? sheets[0];
  const sheetXml = files.get(targetSheet.path)?.toString('utf8');
  if (!sheetXml) {
    throw new Error('The uploaded Excel workbook contains no readable worksheet data.');
  }

  const sharedStrings = parseSharedStrings(files.get('xl/sharedStrings.xml')?.toString('utf8'));
  const dateStyles = parseDateStyleIndexes(files.get('xl/styles.xml')?.toString('utf8'));
  const rowMap = parseWorksheetRows(sheetXml, sharedStrings, dateStyles);

  const headerCells = rowMap.get(1);
  const columnMap = new Map<number, keyof ParsedImportRow>();
  if (headerCells) {
    for (const [colNumber, text] of headerCells.entries()) {
      const mapped = normalizeHeader(text);
      if (mapped) columnMap.set(colNumber, mapped);
    }
  }

  if (columnMap.size === 0) {
    throw new Error('No recognized column headers found in row 1. Download the official Excel template and try again.');
  }

  const rows: ParsedImportRow[] = [];
  const sortedRowNumbers = [...rowMap.keys()].filter((n) => n > 1).sort((a, b) => a - b);

  for (const rowNumber of sortedRowNumbers) {
    const cells = rowMap.get(rowNumber)!;
    const record: ParsedImportRow = {
      assessmentNumber: '',
      firstName: '',
      middleName: '',
      lastName: '',
      gender: '',
      className: '',
      admissionDate: '',
      previousGrade: '',
      guardianFullName: '',
      guardianPhoneNumber: '',
      guardianIdNumber: '',
      guardianRelationship: '',
      guardianAddress: '',
      emergencyContact: '',
    };

    let hasContent = false;
    for (const [colNumber, field] of columnMap.entries()) {
      const value = cells.get(colNumber) ?? '';
      if (value) hasContent = true;
      record[field] = value;
    }

    if (hasContent) {
      rows.push(record);
    }
  }

  return { rows, totalRows: rows.length };
}
