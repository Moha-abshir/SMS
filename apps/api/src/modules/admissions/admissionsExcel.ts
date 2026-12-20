import ExcelJS from 'exceljs';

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

function normalizeHeader(value: string): keyof ParsedImportRow | null {
  const key = value.trim().toLowerCase().replace(/[\s\-]+/g, '').replace(/[^a-z0-9_]/g, '');
  return HEADER_ALIASES[key] ?? HEADER_ALIASES[key.replace(/_/g, '')] ?? null;
}

function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? BigInt(value).toString() : String(value);
  }
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text ?? '').join('').trim();
    }
    if ('result' in value) {
      return cellToString(value.result as ExcelJS.CellValue);
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text.trim();
    }
  }
  return String(value).trim();
}

export async function buildImportTemplateWorkbook(classNames: string[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'School Management System';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Learners', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  sheet.columns = COLUMNS.map((col) => ({
    header: col.header,
    key: col.key,
    width: col.width,
    style: { numFmt: '@' },
  }));

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0284C7' },
  };
  headerRow.alignment = { vertical: 'middle', horizontal: 'left' };
  headerRow.height = 24;

  const sampleDate = new Date().toISOString().slice(0, 10);
  const firstUpper = classNames.find((name) => /grade\s*6/i.test(name)) || classNames[0] || 'Grade 6';
  const firstEarly = classNames.find((name) => /^pp2$/i.test(name)) || classNames[0] || 'PP2';

  sheet.addRow({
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
  });

  sheet.addRow({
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
  });

  // Add subtle tint on sample rows so users recognize them easily
  [2, 3].forEach((rowIdx) => {
    const row = sheet.getRow(rowIdx);
    row.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFF0F9FF' },
    };
  });

  // Add text format + dropdown validations for rows 2..500
  const classListSheet = workbook.addWorksheet('ClassList');
  classListSheet.state = 'hidden';
  const validClasses = classNames.length ? classNames : ['Playgroup', 'PP1', 'PP2', 'Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9'];
  validClasses.forEach((name, idx) => {
    classListSheet.getCell(`A${idx + 1}`).value = name;
  });

  const genderColIndex = COLUMNS.findIndex((col) => col.key === 'gender') + 1;
  const classColIndex = COLUMNS.findIndex((col) => col.key === 'className') + 1;
  const genderColLetter = sheet.getColumn(genderColIndex).letter;
  const classColLetter = sheet.getColumn(classColIndex).letter;

  for (let rowIdx = 2; rowIdx <= 500; rowIdx++) {
    sheet.getCell(`${genderColLetter}${rowIdx}`).dataValidation = {
      type: 'list',
      allowBlank: false,
      formulae: ['"MALE,FEMALE"'],
      showErrorMessage: true,
      errorTitle: 'Invalid gender',
      error: 'Choose MALE or FEMALE from the dropdown.',
    };
    sheet.getCell(`${classColLetter}${rowIdx}`).dataValidation = {
      type: 'list',
      allowBlank: false,
      formulae: [`ClassList!$A$1:$A$${validClasses.length}`],
      showErrorMessage: true,
      errorTitle: 'Invalid class',
      error: 'Choose a valid class from the school list.',
    };
  }

  // Instructions sheet
  const instructions = workbook.addWorksheet('Instructions');
  instructions.columns = [
    { header: 'Column', key: 'column', width: 24 },
    { header: 'Required', key: 'required', width: 12 },
    { header: 'Notes', key: 'notes', width: 72 },
  ];
  const instHeader = instructions.getRow(1);
  instHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  instHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0369A1' } };

  instructions.addRow({
    column: 'Step 1',
    required: '',
    notes: 'Open the "Learners" sheet and DELETE the two blue sample rows (rows 2 and 3) before entering your real learners.',
  });
  instructions.addRow({
    column: 'Step 2',
    required: '',
    notes: 'Enter one learner per row. Phone numbers and ID numbers are formatted as text so leading zeros are preserved.',
  });
  instructions.addRow({
    column: 'Step 3',
    required: '',
    notes: 'To link siblings under the same parent/guardian, repeat the exact same guardianIdNumber on each sibling row.',
  });
  instructions.addRow({
    column: 'Step 4',
    required: '',
    notes: 'Save the workbook as .xlsx (do not rename columns in row 1) and upload it in Admissions > Bulk Excel Import.',
  });
  instructions.addRow({ column: '', required: '', notes: '' });

  for (const col of COLUMNS) {
    instructions.addRow({
      column: col.header,
      required: col.required ? 'Yes' : 'Optional',
      notes: col.description,
    });
  }

  const raw = await workbook.xlsx.writeBuffer();
  return Buffer.from(raw);
}

export async function parseExcelWorkbook(buffer: Buffer): Promise<{
  rows: ParsedImportRow[];
  totalRows: number;
}> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);

  const sheet = workbook.getWorksheet('Learners') || workbook.worksheets[0];
  if (!sheet) {
    throw new Error('The uploaded Excel workbook contains no worksheets.');
  }

  const headerRow = sheet.getRow(1);
  const columnMap = new Map<number, keyof ParsedImportRow>();
  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const mapped = normalizeHeader(cellToString(cell.value));
    if (mapped) columnMap.set(colNumber, mapped);
  });

  if (columnMap.size === 0) {
    throw new Error('No recognized column headers found in row 1. Download the official Excel template and try again.');
  }

  const rows: ParsedImportRow[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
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
      const value = cellToString(row.getCell(colNumber).value);
      if (value) hasContent = true;
      record[field] = value;
    }

    if (hasContent) {
      rows.push(record);
    }
  });

  return { rows, totalRows: rows.length };
}
