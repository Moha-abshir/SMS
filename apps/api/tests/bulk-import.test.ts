import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { buildImportTemplateWorkbook, parseExcelWorkbook } from '../src/modules/admissions/admissionsExcel.js';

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

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);
  assert.ok(wb.getWorksheet('Learners'), 'Learners sheet should exist');
  assert.ok(wb.getWorksheet('Instructions'), 'Instructions sheet should exist');
});

test('parseExcelWorkbook handles numeric phones/IDs, Date objects, formula results, and skips blank rows', async () => {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Learners');
  sheet.addRow([
    'assessmentNumber', 'firstName', 'middleName', 'lastName', 'gender',
    'className', 'admissionDate', 'guardianFullName', 'guardianPhoneNumber', 'guardianIdNumber',
  ]);
  sheet.addRow([
    { richText: [{ text: 'KNEC-' }, { text: '100' }] },
    'Fatuma',
    '',
    'Omar',
    'FEMALE',
    'Grade 5',
    new Date('2026-01-12T00:00:00Z'),
    'Omar Hassan',
    712345678,
    { formula: '12345678', result: 12345678 },
  ]);
  // Blank row should be ignored
  sheet.addRow(['', '', '', '', '', '', '', '', '', '']);

  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const parsed = await parseExcelWorkbook(buf);
  assert.equal(parsed.totalRows, 1);
  assert.equal(parsed.rows[0].assessmentNumber, 'KNEC-100');
  assert.equal(parsed.rows[0].admissionDate, '2026-01-12');
  assert.equal(parsed.rows[0].guardianPhoneNumber, '712345678');
  assert.equal(parsed.rows[0].guardianIdNumber, '12345678');
});

test('parseExcelWorkbook rejects workbook with no recognized headers', async () => {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Sheet1');
  sheet.addRow(['RandomCol1', 'RandomCol2']);
  sheet.addRow(['foo', 'bar']);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());

  await assert.rejects(() => parseExcelWorkbook(buf), /No recognized column headers/i);
});
