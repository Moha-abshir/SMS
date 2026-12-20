import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildImportTemplateWorkbook,
  buildZipBufferForTest,
  listWorkbookSheets,
  parseExcelWorkbook,
} from '../src/modules/admissions/admissionsExcel.js';

function createWorkbook(sheetName: string, sheetXml: string, extra: Array<{ name: string; content: string }> = []): Buffer {
  return buildZipBufferForTest([
    {
      name: '[Content_Types].xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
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
  <sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
    },
    { name: 'xl/worksheets/sheet1.xml', content: sheetXml },
    ...extra,
  ]);
}

test('buildImportTemplateWorkbook generates Learners and Instructions sheets with sample rows', async () => {
  const classes = ['Playgroup', 'PP1', 'PP2', 'Grade 1', 'Grade 4', 'Grade 6', 'Grade 9'];
  const buffer = await buildImportTemplateWorkbook(classes);
  assert.ok(buffer.length > 0, 'Template workbook buffer should not be empty');

  const parsed = await parseExcelWorkbook(buffer);
  assert.equal(parsed.totalRows, 2, 'Template should include 2 sample rows');
  assert.equal(parsed.rows[0].firstName, 'Amina');
  assert.equal(parsed.rows[0].className, 'Grade 6');
  assert.equal(parsed.rows[0].assessmentNumber, 'A001234567');
  assert.equal(parsed.rows[0].guardianPhoneNumber, '0712345678');
  assert.equal(parsed.rows[1].firstName, 'Brian');
  assert.equal(parsed.rows[1].className, 'PP2');
  assert.equal(parsed.rows[1].assessmentNumber, '');

  const sheets = listWorkbookSheets(buffer);
  assert.ok(sheets.includes('Learners'), 'Learners sheet should exist');
  assert.ok(sheets.includes('Instructions'), 'Instructions sheet should exist');
});

test('parseExcelWorkbook handles numeric phones/IDs, Date objects, formula results, and skips blank rows', async () => {
  // Excel serial date for 2026-01-12 is 46034
  const serial20260112 = Math.round((Date.UTC(2026, 0, 12) - Date.UTC(1899, 11, 30)) / 86400000);
  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="1" uniqueCount="1">
  <si><r><t>KNEC-</t></r><r><t>100</t></r></si>
</sst>`;
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cellXfs count="2">
    <xf numFmtId="0"/>
    <xf numFmtId="14"/>
  </cellXfs>
</styleSheet>`;
  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t>assessmentNumber</t></is></c>
      <c r="B1" t="inlineStr"><is><t>firstName</t></is></c>
      <c r="C1" t="inlineStr"><is><t>middleName</t></is></c>
      <c r="D1" t="inlineStr"><is><t>lastName</t></is></c>
      <c r="E1" t="inlineStr"><is><t>gender</t></is></c>
      <c r="F1" t="inlineStr"><is><t>className</t></is></c>
      <c r="G1" t="inlineStr"><is><t>admissionDate</t></is></c>
      <c r="H1" t="inlineStr"><is><t>guardianFullName</t></is></c>
      <c r="I1" t="inlineStr"><is><t>guardianPhoneNumber</t></is></c>
      <c r="J1" t="inlineStr"><is><t>guardianIdNumber</t></is></c>
    </row>
    <row r="2">
      <c r="A2" t="s"><v>0</v></c>
      <c r="B2" t="inlineStr"><is><t>Fatuma</t></is></c>
      <c r="C2" t="inlineStr"><is><t></t></is></c>
      <c r="D2" t="inlineStr"><is><t>Omar</t></is></c>
      <c r="E2" t="inlineStr"><is><t>FEMALE</t></is></c>
      <c r="F2" t="inlineStr"><is><t>Grade 5</t></is></c>
      <c r="G2" s="1"><v>${serial20260112}</v></c>
      <c r="H2" t="inlineStr"><is><t>Omar Hassan</t></is></c>
      <c r="I2"><v>712345678</v></c>
      <c r="J2"><f>12345678</f><v>12345678</v></c>
    </row>
    <row r="3">
      <c r="A3" t="inlineStr"><is><t></t></is></c>
      <c r="B3" t="inlineStr"><is><t>   </t></is></c>
    </row>
  </sheetData>
</worksheet>`;

  const buf = createWorkbook('Learners', sheetXml, [
    { name: 'xl/sharedStrings.xml', content: sharedStringsXml },
    { name: 'xl/styles.xml', content: stylesXml },
  ]);
  const parsed = await parseExcelWorkbook(buf);
  assert.equal(parsed.totalRows, 1);
  assert.equal(parsed.rows[0].assessmentNumber, 'KNEC-100');
  assert.equal(parsed.rows[0].admissionDate, '2026-01-12');
  assert.equal(parsed.rows[0].guardianPhoneNumber, '712345678');
  assert.equal(parsed.rows[0].guardianIdNumber, '12345678');
});

test('parseExcelWorkbook rejects workbook with no recognized headers', async () => {
  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t>RandomCol1</t></is></c>
      <c r="B1" t="inlineStr"><is><t>RandomCol2</t></is></c>
    </row>
    <row r="2">
      <c r="A2" t="inlineStr"><is><t>foo</t></is></c>
      <c r="B2" t="inlineStr"><is><t>bar</t></is></c>
    </row>
  </sheetData>
</worksheet>`;

  const buf = createWorkbook('Sheet1', sheetXml);
  await assert.rejects(() => parseExcelWorkbook(buf), /No recognized column headers/i);
});
