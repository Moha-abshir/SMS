import { z } from 'zod';
import { captureStartedExamRosters } from '../exams/examRoster.js';
import { CurrentFeesService } from '../finance/currentFees.service.js';
import { feeAccountProjection } from '../finance/feeAccounts.js';
import { cents, currentFinanceTerm, FinanceValidationError, money, outstandingCents, type FinanceTransaction } from '../finance/financeRules.js';
import { recordSingleLearnerSettlementInTx } from '../finance/parentPayments.service.js';
import { buildImportTemplateWorkbook, MIN_BULK_IMPORT_STUDENTS, parseExcelWorkbook } from './admissionsExcel.js';
import { db } from '../../config/db.js';
import { students, studentTransferRequests, guardians, classes, auditLogs, feeDeferrals, feePaymentIntakes, and, eq, isNull, desc, ilike, or, inArray, ne, sql, roles, users } from '@school/shared';

export const createTransferRequestInput = z.object({
  studentId: z.uuid('Select a valid learner.'),
  reason: z.string().trim().min(3, 'Enter the reason for the transfer request.').max(1000),
  destinationSchool: z.string().trim().max(150).optional().nullable().transform((val) => (val && val.length > 0 ? val : null)),
});

export const rejectTransferRequestInput = z.object({
  reason: z.string().trim().min(3, 'Enter a reason for declining this transfer request.').max(1000),
});

export interface LearnerExitOptions {
  allowWithBalance?: boolean;
  settlement?: {
    settleBalance: true;
    amountPaid: string | number;
    paymentMethod: 'CASH' | 'MANUAL_MPESA';
    mpesaRefCode?: string;
    notes?: string;
    requestKey?: string;
  };
}

function normalizeGuardianPhone(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, '');
  if (digits.startsWith('+254')) return `0${digits.slice(4)}`;
  if (digits.startsWith('254') && digits.length >= 12) return `0${digits.slice(3)}`;
  return digits.replace(/\D/g, '');
}

function normalizeGuardianName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export class SecretaryAdmissionAccessError extends Error {}

export class AdmissionsService {
  static async searchGuardians(query: string) {
    if (!query || query.trim().length < 2) return [];
    const searchPattern = `%${query.trim()}%`;
    return await db
      .select()
      .from(guardians)
      .where(
        or(
          ilike(guardians.phoneNumber, searchPattern),
          ilike(guardians.idNumber, searchPattern),
          ilike(guardians.fullName, searchPattern)
        )
      )
      .limit(10);
  }

  static async getClasses() {
    return await db
      .select()
      .from(classes)
      .where(isNull(classes.deletedAt))
      .orderBy(classes.numericOrder);
  }

  static async seedClassesIfEmpty() {
    const existing = await db.select().from(classes);
    if (existing.length === 0) {
      const defaultClasses = [
        { name: 'Playgroup', levelCategory: 'PPE' as const, numericOrder: 1 },
        { name: 'PP1', levelCategory: 'PPE' as const, numericOrder: 2 },
        { name: 'PP2', levelCategory: 'PPE' as const, numericOrder: 3 },
        { name: 'Grade 1', levelCategory: 'LOWER_PRIMARY' as const, numericOrder: 4 },
        { name: 'Grade 2', levelCategory: 'LOWER_PRIMARY' as const, numericOrder: 5 },
        { name: 'Grade 3', levelCategory: 'LOWER_PRIMARY' as const, numericOrder: 6 },
        { name: 'Grade 4', levelCategory: 'UPPER_PRIMARY' as const, numericOrder: 7 },
        { name: 'Grade 5', levelCategory: 'UPPER_PRIMARY' as const, numericOrder: 8 },
        { name: 'Grade 6', levelCategory: 'UPPER_PRIMARY' as const, numericOrder: 9 },
        { name: 'Grade 7', levelCategory: 'JUNIOR' as const, numericOrder: 10 },
        { name: 'Grade 8', levelCategory: 'JUNIOR' as const, numericOrder: 11 },
        { name: 'Grade 9', levelCategory: 'JUNIOR' as const, numericOrder: 12 },
      ];
      await db.insert(classes).values(defaultClasses);
    }
    return await this.getClasses();
  }

  static async admitStudent(
    studentData: {
      assessmentNumber?: string | null;
      firstName: string;
      middleName?: string;
      lastName: string;
      gender: 'MALE' | 'FEMALE';
      previousGrade?: string;
      classId: string;
      admissionDate: string;
    },
    guardianData: {
      existingGuardianId?: string;
      fullName?: string;
      phoneNumber?: string;
      idNumber?: string;
      address?: string;
      emergencyContact?: string;
      relationship?: string;
    },
    admittedById: string,
    mode: boolean | 'secretary' = true,
  ) {
    return db.transaction(async (tx) => {
      if (mode === 'secretary') {
        const [account] = await tx.select({ id: users.id }).from(users)
          .innerJoin(roles, eq(roles.id, users.roleId))
          .where(and(eq(users.id, admittedById), eq(roles.name, 'SECRETARY'),
            eq(users.isActive, true), isNull(users.deletedAt), isNull(roles.deletedAt)))
          .for('update', { of: users });
        if (!account) throw new SecretaryAdmissionAccessError('An active Secretary account is required.');
      }
      const approvedById = mode === true ? admittedById : null;
      await CurrentFeesService.lock(tx);
      await captureStartedExamRosters(tx);
      const [targetClass] = await tx
        .select()
        .from(classes)
        .where(eq(classes.id, studentData.classId));
      if (!targetClass || targetClass.deletedAt)
        throw new Error('Select a valid class for admission.');
      const assessmentNumber = studentData.assessmentNumber?.trim() || null;
      if (targetClass.numericOrder > 6 && !assessmentNumber)
        throw new Error(
          'KNEC assessment number is required for Grade 4 and above.',
        );
      if (assessmentNumber && assessmentNumber.length > 50)
        throw new Error('Assessment number must be at most 50 characters.');
      let targetGuardianId = guardianData.existingGuardianId;

      if (!targetGuardianId) {
        // Create new guardian if not linked to an existing one
        if (
          !guardianData.fullName ||
          !guardianData.phoneNumber ||
          !guardianData.idNumber
        ) {
          throw new Error(
            'Guardian full name, phone number, and ID number are required',
          );
        }

        // Check if guardian with this ID number already exists
        const [existingGuardian] = await tx
          .select()
          .from(guardians)
          .where(eq(guardians.idNumber, guardianData.idNumber.trim()));

        if (existingGuardian) {
          targetGuardianId = existingGuardian.id;
        } else {
          const [newGuardian] = await tx
            .insert(guardians)
            .values({
              fullName: guardianData.fullName.trim(),
              phoneNumber: guardianData.phoneNumber.trim(),
              idNumber: guardianData.idNumber.trim(),
              address: guardianData.address?.trim(),
              emergencyContact: guardianData.emergencyContact?.trim(),
              relationship:
                guardianData.relationship?.trim() || 'Parent/Guardian',
              createdBy: admittedById,
            })
            .returning();
          targetGuardianId = newGuardian.id;
        }
      }

      // Insert student record with KNEC Assessment Number
      const [newStudent] = await tx
        .insert(students)
        .values({
          assessmentNumber,
          firstName: studentData.firstName.trim(),
          middleName: studentData.middleName?.trim(),
          lastName: studentData.lastName.trim(),
          gender: studentData.gender,
          previousGrade: studentData.previousGrade?.trim(),
          classId: studentData.classId,
          primaryGuardianId: targetGuardianId!,
          admissionDate:
            studentData.admissionDate || new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date()),
          approvedById,
          status: approvedById ? 'ACTIVE' : 'PENDING',
          createdBy: admittedById,
        })
        .returning();

      if (mode === 'secretary') await tx.insert(auditLogs).values({
        actorId: admittedById, userIdentifier: admittedById, entityName: 'students', entityId: newStudent.id,
        action: 'ADMISSION_SUBMITTED',
        newValues: { status: newStudent.status, approvedById, activity: 'admissions.submit' },
      });
      if (approvedById) await CurrentFeesService.apply(tx, admittedById, false, [newStudent.id]);
      return newStudent;
    });
  }

  static getImportTemplateCsv(): string {
    const headers = [
      'assessmentNumber',
      'firstName',
      'middleName',
      'lastName',
      'gender',
      'className',
      'admissionDate',
      'previousGrade',
      'guardianFullName',
      'guardianPhoneNumber',
      'guardianIdNumber',
      'guardianRelationship',
      'guardianAddress',
      'emergencyContact',
    ];
    const sampleRow1 = [
      'KNEC-2026-001',
      'John',
      'Kip',
      'Kemboi',
      'MALE',
      'Grade 1',
      '2026-01-10',
      'PP2',
      'Mary Kemboi',
      '0712345678',
      '28475920',
      'Mother',
      'Eldoret West',
      '0723456789',
    ];
    const sampleRow2 = [
      'KNEC-2026-002',
      'Amina',
      '',
      'Hassan',
      'FEMALE',
      'Grade 7',
      '2026-01-10',
      'Grade 6',
      'Ali Hassan',
      '0722334455',
      '19384729',
      'Father',
      'Eldoret Central',
      '0733445566',
    ];
    return [headers.join(','), sampleRow1.join(','), sampleRow2.join(',')].join('\n');
  }

  static async getImportTemplateXlsx() {
    const schoolClasses = await this.getClasses();
    return buildImportTemplateWorkbook(schoolClasses.map((cls) => cls.name));
  }

  static async previewExcelImport(buffer: Buffer) {
    const { rows, totalRows } = await parseExcelWorkbook(buffer);
    if (totalRows === 0) {
      throw new Error('No learner rows were found in the Excel file. Remove empty rows or check the Learners worksheet.');
    }
    if (totalRows < MIN_BULK_IMPORT_STUDENTS) {
      throw new Error(
        `Bulk import requires at least ${MIN_BULK_IMPORT_STUDENTS} learners (this file has ${totalRows}). Use individual Student Admission for fewer than ${MIN_BULK_IMPORT_STUDENTS} learners.`,
      );
    }

    const existingClasses = await this.getClasses();
    const classByName = new Map(existingClasses.map((cls) => [cls.name.trim().toLowerCase(), cls]));
    const classById = new Map(existingClasses.map((cls) => [cls.id, cls]));
    const existingStudents = await db.select({ assessmentNumber: students.assessmentNumber }).from(students);
    const existingAssessments = new Set(existingStudents.map((s) => s.assessmentNumber?.trim().toLowerCase()));
    const existingGuardians = await db
      .select({
        idNumber: guardians.idNumber,
        fullName: guardians.fullName,
        phoneNumber: guardians.phoneNumber,
      })
      .from(guardians)
      .where(isNull(guardians.deletedAt));

    const dbGuardianById = new Map(
      existingGuardians.map((g) => [g.idNumber.trim().toLowerCase(), g]),
    );
    const dbGuardianByPhone = new Map<string, (typeof existingGuardians)[number]>();
    for (const g of existingGuardians) {
      const normalized = normalizeGuardianPhone(g.phoneNumber);
      if (normalized.length >= 7 && !dbGuardianByPhone.has(normalized)) {
        dbGuardianByPhone.set(normalized, g);
      }
    }

    const seenInFile = new Set<string>();
    const fileGuardianById = new Map<string, { rowNum: number; fullName: string; phoneNumber: string; idNumber: string }>();
    const fileGuardianByPhone = new Map<string, { rowNum: number; fullName: string; phoneNumber: string; idNumber: string }>();
    const warnings: string[] = [];
    const guardianWarnings: string[] = [];
    const validRows: typeof rows = [];

    rows.forEach((row, index) => {
      const rowNum = index + 2;
      const assessmentNo = row.assessmentNumber.trim();
      const firstName = row.firstName.trim();
      const lastName = row.lastName.trim();
      const classKey = row.className.trim().toLowerCase();
      const cls = classByName.get(classKey) ?? classById.get(row.className.trim());
      const guardianFullName = row.guardianFullName.trim();
      const guardianPhoneNumber = row.guardianPhoneNumber.trim();
      const guardianIdNumber = row.guardianIdNumber.trim();

      const rowErrors: string[] = [];
      if (!assessmentNo && cls && cls.numericOrder > 6) {
        rowErrors.push(`Row ${rowNum}: Assessment number is required for ${cls.name}.`);
      }
      if (assessmentNo.length > 50) {
        rowErrors.push(`Row ${rowNum}: Assessment number must be at most 50 characters.`);
      }
      if (assessmentNo && existingAssessments.has(assessmentNo.toLowerCase())) {
        rowErrors.push(`Row ${rowNum}: Assessment number '${assessmentNo}' already exists in the database.`);
      }
      if (assessmentNo && seenInFile.has(assessmentNo.toLowerCase())) {
        rowErrors.push(`Row ${rowNum}: Duplicate assessment number '${assessmentNo}' within import file.`);
      }
      if (!firstName || !lastName) {
        rowErrors.push(`Row ${rowNum}: Missing learner first or last name.`);
      }
      if (!cls) {
        rowErrors.push(`Row ${rowNum}: Unrecognized class '${row.className}'.`);
      }
      if (!guardianFullName || !guardianPhoneNumber || !guardianIdNumber) {
        rowErrors.push(`Row ${rowNum}: Missing guardian name, phone number, or ID number.`);
      }

      if (rowErrors.length > 0) {
        warnings.push(...rowErrors);
        return;
      }
      if (assessmentNo) seenInFile.add(assessmentNo.toLowerCase());

      // Detect potential guardian typos or split siblings (warnings do not skip valid rows)
      const idKey = guardianIdNumber.toLowerCase();
      const normName = normalizeGuardianName(guardianFullName);
      const normPhone = normalizeGuardianPhone(guardianPhoneNumber);

      const earlierById = fileGuardianById.get(idKey);
      if (earlierById) {
        const diffName = normalizeGuardianName(earlierById.fullName) !== normName;
        const diffPhone = normalizeGuardianPhone(earlierById.phoneNumber) !== normPhone;
        if (diffName || diffPhone) {
          guardianWarnings.push(
            `Row ${rowNum} shares Guardian ID '${guardianIdNumber}' with Row ${earlierById.rowNum} (${earlierById.fullName}, ${earlierById.phoneNumber}) but has different details (${guardianFullName}, ${guardianPhoneNumber}). Import will keep Row ${earlierById.rowNum}'s details.`,
          );
        }
      } else {
        fileGuardianById.set(idKey, { rowNum, fullName: guardianFullName, phoneNumber: guardianPhoneNumber, idNumber: guardianIdNumber });
      }

      const existingById = dbGuardianById.get(idKey);
      if (existingById) {
        const diffName = normalizeGuardianName(existingById.fullName) !== normName;
        const diffPhone = normalizeGuardianPhone(existingById.phoneNumber) !== normPhone;
        if (diffName || diffPhone) {
          guardianWarnings.push(
            `Row ${rowNum} matches existing Guardian ID '${guardianIdNumber}' (${existingById.fullName}, ${existingById.phoneNumber}) in the system, but has different details (${guardianFullName}, ${guardianPhoneNumber}). Check for a typo before importing.`,
          );
        }
      }

      if (normPhone.length >= 7) {
        const earlierByPhone = fileGuardianByPhone.get(normPhone);
        if (earlierByPhone && earlierByPhone.idNumber.trim().toLowerCase() !== idKey) {
          guardianWarnings.push(
            `Row ${rowNum} uses the same phone (${guardianPhoneNumber}) as Row ${earlierByPhone.rowNum} (${earlierByPhone.fullName}) but a different Guardian ID ('${guardianIdNumber}' vs '${earlierByPhone.idNumber}'). This may be an ID typo that splits siblings.`,
          );
        } else if (!earlierByPhone) {
          fileGuardianByPhone.set(normPhone, { rowNum, fullName: guardianFullName, phoneNumber: guardianPhoneNumber, idNumber: guardianIdNumber });
        }

        const existingByPhone = dbGuardianByPhone.get(normPhone);
        if (existingByPhone && existingByPhone.idNumber.trim().toLowerCase() !== idKey) {
          guardianWarnings.push(
            `Row ${rowNum} uses the same phone (${guardianPhoneNumber}) as existing guardian ${existingByPhone.fullName} (ID '${existingByPhone.idNumber}') but specifies ID '${guardianIdNumber}'. Check if this is an ID typo.`,
          );
        }
      }

      validRows.push(row);
    });

    if (validRows.length < MIN_BULK_IMPORT_STUDENTS) {
      throw new Error(
        `Bulk import requires at least ${MIN_BULK_IMPORT_STUDENTS} valid learner rows (only ${validRows.length} of ${totalRows} rows are valid). Fix the invalid rows or use individual Student Admission.`,
      );
    }

    return {
      totalRows,
      validRowCount: validRows.length,
      minRequired: MIN_BULK_IMPORT_STUDENTS,
      rows,
      validRows,
      previewRows: rows.slice(0, 10),
      warnings,
      guardianWarnings,
    };
  }

  static async bulkImportStudents(
    input: any,
    admittedById: string,
    activate = true,
  ) {
    let rows: any[] = [];
    if (typeof input === 'string') {
      const lines = input.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length < 2) {
        throw new Error('CSV file must contain a header row and at least one data row');
      }
      const headers = lines[0].split(',').map((h) => h.trim().replace(/^["']|["']$/g, ''));
      for (let i = 1; i < lines.length; i++) {
        const values = lines[i].split(',').map((v) => v.trim().replace(/^["']|["']$/g, ''));
        const obj: any = {};
        headers.forEach((h, idx) => {
          obj[h] = values[idx] || '';
        });
        rows.push(obj);
      }
    } else if (Array.isArray(input)) {
      rows = input;
    } else if (input && Array.isArray(input.rows)) {
      rows = input.rows;
    } else {
      throw new Error('Invalid payload: expected rows array or CSV text string');
    }

    if (rows.length === 0) {
      throw new Error('No student records found in payload');
    }
    if (rows.length < MIN_BULK_IMPORT_STUDENTS) {
      throw new Error(
        `Bulk import requires at least ${MIN_BULK_IMPORT_STUDENTS} learners (received ${rows.length}). Use individual Student Admission for fewer than ${MIN_BULK_IMPORT_STUDENTS} learners.`,
      );
    }

    const existingClasses = await db.select().from(classes).where(isNull(classes.deletedAt));
    const classMap = new Map<string, string>();
    existingClasses.forEach((c) => {
      classMap.set(c.name.trim().toLowerCase(), c.id);
      classMap.set(c.id, c.id);
    });

    const classById = new Map(existingClasses.map(cls => [cls.id, cls]));
    const existingStudents = await db.select({ assessmentNumber: students.assessmentNumber }).from(students);
    const existingAssessments = new Set(existingStudents.map((s) => s.assessmentNumber?.trim().toLowerCase()));

    const seenInFile = new Set<string>();
    const errors: string[] = [];
    const validRows: any[] = [];

    rows.forEach((r, idx) => {
      const lineNum = idx + 1;
      const assessmentNo = (r.assessmentNumber || r.assessment_number || '').toString().trim();
      const firstName = (r.firstName || r.first_name || '').toString().trim();
      const lastName = (r.lastName || r.last_name || '').toString().trim();
      const middleName = (r.middleName || r.middle_name || '').toString().trim();
      const genderRaw = (r.gender || 'MALE').toString().trim().toUpperCase();
      const gender = (genderRaw === 'FEMALE' ? 'FEMALE' : 'MALE') as 'MALE' | 'FEMALE';
      const classNameRaw = (r.className || r.class_name || r.classId || r.class_id || '').toString().trim();
      const classId = classMap.get(classNameRaw.toLowerCase());
      const admissionDate = (r.admissionDate || r.admission_date || new Date().toISOString().split('T')[0]).toString().trim();
      const previousGrade = (r.previousGrade || r.previous_grade || '').toString().trim();

      const guardianFullName = (r.guardianFullName || r.guardian_full_name || r.guardianName || '').toString().trim();
      const guardianPhoneNumber = (r.guardianPhoneNumber || r.guardian_phone_number || r.guardianPhone || '').toString().trim();
      const guardianIdNumber = (r.guardianIdNumber || r.guardian_id_number || r.guardianId || '').toString().trim();
      const guardianRelationship = (r.guardianRelationship || r.guardian_relationship || 'Parent/Guardian').toString().trim();
      const guardianAddress = (r.guardianAddress || r.guardian_address || '').toString().trim();
      const emergencyContact = (r.emergencyContact || r.emergency_contact || '').toString().trim();

      if (!assessmentNo && classId && (classById.get(classId)?.numericOrder || 0) > 6) {
        errors.push(`Row ${lineNum}: Missing Assessment Number`);
        return;
      }
      if (assessmentNo.length > 50) {
        errors.push(`Row ${lineNum}: Assessment Number must be at most 50 characters`);
        return;
      }
      if (assessmentNo && existingAssessments.has(assessmentNo.toLowerCase())) {
        errors.push(`Row ${lineNum}: Assessment Number '${assessmentNo}' already exists in database`);
        return;
      }
      if (assessmentNo && seenInFile.has(assessmentNo.toLowerCase())) {
        errors.push(`Row ${lineNum}: Duplicate Assessment Number '${assessmentNo}' within import file`);
        return;
      }
      if (assessmentNo) seenInFile.add(assessmentNo.toLowerCase());

      if (!firstName || !lastName) {
        errors.push(`Row ${lineNum}: First name and Last name are required for student '${assessmentNo}'`);
        return;
      }
      if (!classId) {
        errors.push(`Row ${lineNum}: Class '${classNameRaw}' not recognized. Valid classes: ${existingClasses.map((c) => c.name).join(', ')}`);
        return;
      }
      if (!guardianFullName || !guardianPhoneNumber || !guardianIdNumber) {
        errors.push(`Row ${lineNum}: Guardian Name, Phone, and ID Number are required for student '${assessmentNo}'`);
        return;
      }

      validRows.push({
        student: {
          assessmentNumber: assessmentNo || null,
          firstName,
          middleName: middleName || null,
          lastName,
          gender,
          classId,
          admissionDate,
          previousGrade: previousGrade || null,
        },
        guardian: {
          fullName: guardianFullName,
          phoneNumber: guardianPhoneNumber,
          idNumber: guardianIdNumber,
          relationship: guardianRelationship,
          address: guardianAddress || null,
          emergencyContact: emergencyContact || null,
        },
      });
    });

    if (validRows.length < MIN_BULK_IMPORT_STUDENTS) {
      throw new Error(
        `Bulk import requires at least ${MIN_BULK_IMPORT_STUDENTS} valid learner rows (only ${validRows.length} of ${rows.length} rows passed validation). Fix the errors or use individual Student Admission.`,
      );
    }

    let insertedCount = 0;
    let pendingApproval = false;
    await db.transaction(async (tx) => {
      const approvedById = activate ? admittedById : null;
      pendingApproval = !activate;
      await CurrentFeesService.lock(tx);
      await captureStartedExamRosters(tx);
      const guardiansByIdentity = new Map<string, any>();
      for (const item of validRows) if (!guardiansByIdentity.has(item.guardian.idNumber)) guardiansByIdentity.set(item.guardian.idNumber, item.guardian);
      const guardianValues = [...guardiansByIdentity.values()].map(guardian => ({ ...guardian, createdBy: admittedById }));
      for (let offset = 0; offset < guardianValues.length; offset += 500)
        await tx.insert(guardians).values(guardianValues.slice(offset, offset + 500)).onConflictDoNothing({ target: guardians.idNumber });
      const guardianRows = await tx.select({ id: guardians.id, idNumber: guardians.idNumber }).from(guardians)
        .where(inArray(guardians.idNumber, [...guardiansByIdentity.keys()]));
      const guardianIds = new Map(guardianRows.map(guardian => [guardian.idNumber, guardian.id]));
      const studentValues = validRows.map(item => ({ ...item.student, primaryGuardianId: guardianIds.get(item.guardian.idNumber)!,
        approvedById, status: approvedById ? 'ACTIVE' as const : 'PENDING' as const, createdBy: admittedById }));
      const insertedIds: string[] = [];
      for (let offset = 0; offset < studentValues.length; offset += 500) {
        const rows = await tx.insert(students).values(studentValues.slice(offset, offset + 500)).returning({ id: students.id });
        for (const r of rows) insertedIds.push(r.id);
      }
      if (approvedById && insertedIds.length) await CurrentFeesService.apply(tx, admittedById, false, insertedIds);
      insertedCount = studentValues.length;
      await tx.insert(auditLogs).values({
        actorId: admittedById,
        userIdentifier: admittedById,
        action: 'BULK_IMPORT_STUDENTS',
        entityName: 'students',
        entityId: admittedById,
        newValues: {
          insertedCount,
          skippedCount: errors.length,
          activate,
        },
      });
    });

    return {
      totalRows: rows.length,
      insertedCount,
      skippedCount: errors.length,
      errors,
      pendingApproval,
    };
  }

  static async approveAdmission(studentId: string, approvedById: string) {
    return db.transaction(async (tx) => {
      await CurrentFeesService.lock(tx);
      await captureStartedExamRosters(tx);
      const [updated] = await tx
        .update(students)
        .set({
          status: 'ACTIVE',
          approvedById,
          updatedAt: new Date(),
        })
        .where(and(eq(students.id, studentId), eq(students.status, 'PENDING'), isNull(students.deletedAt)))
        .returning();

      if (!updated) throw new Error('Only a pending admission can be approved.');
      await tx.insert(auditLogs).values({
        actorId: approvedById, userIdentifier: approvedById, entityName: 'students', entityId: studentId,
        action: 'ADMISSION_APPROVED', oldValues: { status: 'PENDING' }, newValues: { status: 'ACTIVE' },
      });
      await CurrentFeesService.apply(tx, approvedById, false, [studentId]);
      return updated;
    });
  }

  static async rejectAdmission(
    studentId: string,
    reason: string,
    rejectedById: string,
  ) {
    return db.transaction(async (tx) => {
      await CurrentFeesService.lock(tx);
      const [updated] = await tx
        .update(students)
        .set({
          status: 'EXPELLED',
          approvedById: rejectedById,
          deletedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(students.id, studentId), eq(students.status, 'PENDING'), isNull(students.deletedAt)))
        .returning();

      if (!updated) throw new Error('Only a pending admission can be rejected.');
      await tx.insert(auditLogs).values({
        actorId: rejectedById, userIdentifier: rejectedById, entityName: 'students', entityId: studentId,
        action: 'ADMISSION_REJECTED', oldValues: { status: 'PENDING' }, newValues: { decision: 'REJECTED', reason },
      });
      return updated;
    });
  }

  static async getLearnerExitBalance(studentId: string) {
    const [row] = await db
      .select({
        student: students,
        className: classes.name,
        guardianId: guardians.id,
        guardianName: guardians.fullName,
        guardianPhone: guardians.phoneNumber,
      })
      .from(students)
      .innerJoin(classes, eq(students.classId, classes.id))
      .innerJoin(guardians, eq(students.primaryGuardianId, guardians.id))
      .where(and(eq(students.id, studentId), isNull(students.deletedAt)));

    if (!row) throw new Error('Learner not found.');

    const term = await currentFinanceTerm();
    const { base } = await feeAccountProjection({
      academicYear: term.year,
      termNumber: term.termNumber,
    });
    const [account] = await db.execute<{ outstanding: string }>(sql`
      ${base}
      SELECT outstanding::text FROM accounts WHERE id = ${studentId}::uuid
    `);
    const outstandingMinor = account ? outstandingCents(account.outstanding) : 0;

    return {
      studentId: row.student.id,
      fullName: [row.student.firstName, row.student.middleName, row.student.lastName].filter(Boolean).join(' '),
      assessmentNumber: row.student.assessmentNumber,
      className: row.className,
      guardianId: row.guardianId,
      guardianName: row.guardianName,
      guardianPhone: row.guardianPhone,
      currentTermId: term.id,
      currentTermLabel: `Term ${term.termNumber} · ${term.year}`,
      outstandingBalance: money(outstandingMinor),
      hasBalance: outstandingMinor > 0,
    };
  }

  private static async processLearnerExitInTx(
    tx: FinanceTransaction,
    studentId: string,
    targetStatus: 'EXPELLED' | 'TRANSFERRED',
    reason: string,
    actorId: string,
    options?: LearnerExitOptions,
  ) {
    await CurrentFeesService.lock(tx);
    await captureStartedExamRosters(tx);
    await CurrentFeesService.apply(tx, actorId, false, [studentId]);

    const [existing] = await tx
      .select()
      .from(students)
      .where(and(eq(students.id, studentId), isNull(students.deletedAt)))
      .for('update');
    if (!existing) throw new Error('Learner not found.');
    if (existing.status !== 'ACTIVE') {
      throw new Error('Only an active learner can be transferred or expelled.');
    }

    const term = await currentFinanceTerm(tx, true).catch((err) => {
      if (err instanceof FinanceValidationError) return null;
      throw err;
    });
    let outstandingMinor = 0;
    if (term) {
      const { base } = await feeAccountProjection(
        { academicYear: term.year, termNumber: term.termNumber },
        tx as unknown as typeof db,
      );
      const [account] = await tx.execute<{ outstanding: string }>(sql`
        ${base}
        SELECT outstanding::text FROM accounts WHERE id = ${studentId}::uuid
      `);
      outstandingMinor = account ? outstandingCents(account.outstanding) : 0;
    }

    let settledPayment: { paymentId: string; receiptNumber: string; amountPaid: string } | null = null;
    let remainingBalance = money(outstandingMinor);

    if (outstandingMinor > 0) {
      if (options?.settlement?.settleBalance) {
        const enteredMinor = cents(options.settlement.amountPaid);
        if (enteredMinor !== outstandingMinor) {
          throw new Error(
            `Enter the exact remaining fee balance of KES ${money(outstandingMinor)} to proceed.`,
          );
        }
        if (options.settlement.paymentMethod === 'MANUAL_MPESA' && !options.settlement.mpesaRefCode?.trim()) {
          throw new Error('An M-Pesa reference code is required.');
        }
        settledPayment = await recordSingleLearnerSettlementInTx(
          tx,
          {
            studentId,
            guardianId: existing.primaryGuardianId,
            amountPaid: money(outstandingMinor),
            paymentMethod: options.settlement.paymentMethod,
            mpesaRefCode: options.settlement.mpesaRefCode,
            notes:
              options.settlement.notes?.trim() ||
              `${targetStatus === 'EXPELLED' ? 'Expulsion' : 'Transfer'} clearance settlement`,
            requestKey: options.settlement.requestKey,
          },
          actorId,
        );
        remainingBalance = '0.00';
      } else if (!options?.allowWithBalance) {
        throw new Error(
          `Learner has an outstanding fee balance of KES ${money(outstandingMinor)}. Confirm whether to continue with the balance or settle it first.`,
        );
      }
    }

    const [updated] = await tx
      .update(students)
      .set({
        status: targetStatus,
        approvedById: actorId,
        updatedBy: actorId,
        updatedAt: new Date(),
      })
      .where(eq(students.id, studentId))
      .returning();

    await tx.insert(auditLogs).values({
      actorId,
      userIdentifier: actorId,
      entityName: 'students',
      entityId: studentId,
      action: targetStatus === 'EXPELLED' ? 'STUDENT_EXPELLED' : 'STUDENT_TRANSFERRED',
      oldValues: { status: existing.status, classId: existing.classId },
      newValues: {
        status: targetStatus,
        reason: reason?.trim() || null,
        previousClassId: existing.classId,
        settledAmount: settledPayment?.amountPaid ?? null,
        remainingBalance,
        paymentId: settledPayment?.paymentId ?? null,
        receiptNumber: settledPayment?.receiptNumber ?? null,
      },
    });

    // Auto-close pending carry-forward requests and pending intake submissions on learner exit.
    await tx
      .update(feeDeferrals)
      .set({
        status: 'REJECTED',
        decidedById: actorId,
        decidedAt: new Date(),
        decisionReason: 'Learner exited school',
      })
      .where(and(eq(feeDeferrals.studentId, studentId), eq(feeDeferrals.status, 'PENDING')));
    await tx
      .update(feePaymentIntakes)
      .set({
        status: 'DECLINED',
        decidedBy: actorId,
        decidedAt: new Date(),
        decisionReason: 'Learner exited school',
      })
      .where(and(eq(feePaymentIntakes.studentId, studentId), eq(feePaymentIntakes.status, 'PENDING')));

    return {
      student: updated,
      paymentId: settledPayment?.paymentId ?? null,
      receiptNumber: settledPayment?.receiptNumber ?? null,
      settledAmount: settledPayment?.amountPaid ?? null,
      remainingBalance,
    };
  }

  private static async processLearnerExit(
    studentId: string,
    targetStatus: 'EXPELLED' | 'TRANSFERRED',
    reason: string,
    actorId: string,
    options?: LearnerExitOptions,
  ) {
    return db.transaction((tx) =>
      this.processLearnerExitInTx(tx, studentId, targetStatus, reason, actorId, options),
    );
  }

  static async requestStudentTransfer(
    input: z.infer<typeof createTransferRequestInput>,
    secretaryId: string,
  ) {
    return db.transaction(async (tx) => {
      const [account] = await tx.select({ id: users.id }).from(users)
        .innerJoin(roles, eq(roles.id, users.roleId))
        .where(and(eq(users.id, secretaryId), eq(roles.name, 'SECRETARY'),
          eq(users.isActive, true), isNull(users.deletedAt), isNull(roles.deletedAt)))
        .for('update', { of: users });
      if (!account) throw new SecretaryAdmissionAccessError('An active Secretary account is required.');

      const [student] = await tx.select().from(students)
        .where(and(eq(students.id, input.studentId), isNull(students.deletedAt)))
        .for('update');
      if (!student) throw new Error('Learner not found.');
      if (student.status !== 'ACTIVE') {
        throw new Error('Only an active learner can be submitted for transfer.');
      }

      const [existingPending] = await tx.select({ id: studentTransferRequests.id })
        .from(studentTransferRequests)
        .where(and(
          eq(studentTransferRequests.studentId, input.studentId),
          eq(studentTransferRequests.status, 'PENDING'),
          isNull(studentTransferRequests.deletedAt),
        ));
      if (existingPending) {
        throw new Error('A transfer request for this learner is already awaiting Head Teacher approval.');
      }

      const [created] = await tx.insert(studentTransferRequests).values({
        studentId: input.studentId,
        requestedById: secretaryId,
        reason: input.reason,
        destinationSchool: input.destinationSchool ?? null,
        status: 'PENDING',
      }).returning();

      await tx.insert(auditLogs).values({
        actorId: secretaryId,
        userIdentifier: secretaryId,
        entityName: 'student_transfer_requests',
        entityId: created.id,
        action: 'TRANSFER_REQUEST_SUBMITTED',
        newValues: {
          studentId: input.studentId,
          reason: input.reason,
          destinationSchool: input.destinationSchool ?? null,
          status: 'PENDING',
        },
      });

      return created;
    });
  }

  static async getPendingTransferRequests() {
    const rows = await db
      .select({
        id: studentTransferRequests.id,
        studentId: studentTransferRequests.studentId,
        reason: studentTransferRequests.reason,
        destinationSchool: studentTransferRequests.destinationSchool,
        status: studentTransferRequests.status,
        createdAt: studentTransferRequests.createdAt,
        firstName: students.firstName,
        middleName: students.middleName,
        lastName: students.lastName,
        assessmentNumber: students.assessmentNumber,
        className: classes.name,
        guardianName: guardians.fullName,
        guardianPhone: guardians.phoneNumber,
        requestedByFirstName: users.firstName,
        requestedByLastName: users.lastName,
      })
      .from(studentTransferRequests)
      .innerJoin(students, eq(studentTransferRequests.studentId, students.id))
      .innerJoin(classes, eq(students.classId, classes.id))
      .innerJoin(guardians, eq(students.primaryGuardianId, guardians.id))
      .innerJoin(users, eq(studentTransferRequests.requestedById, users.id))
      .where(and(
        eq(studentTransferRequests.status, 'PENDING'),
        isNull(studentTransferRequests.deletedAt),
        isNull(students.deletedAt),
      ))
      .orderBy(desc(studentTransferRequests.createdAt));

    if (!rows.length) return [];

    const term = await currentFinanceTerm().catch(() => null);
    const balanceMap = new Map<string, string>();
    if (term) {
      const projection = await feeAccountProjection({ academicYear: term.year, termNumber: term.termNumber });
      const studentIds = [...new Set(rows.map((r) => r.studentId))];
      const balances = await db.execute<{ id: string; outstanding: string }>(sql`
        ${projection.base}
        SELECT id, outstanding::text FROM accounts
        WHERE id IN (${sql.join(studentIds.map((id) => sql`${id}::uuid`), sql`,`)})
      `);
      for (const b of balances) balanceMap.set(b.id, b.outstanding);
    }

    return rows.map((row) => ({
      id: row.id,
      studentId: row.studentId,
      studentName: [row.firstName, row.middleName, row.lastName].filter(Boolean).join(' '),
      assessmentNumber: row.assessmentNumber,
      className: row.className,
      guardianName: row.guardianName,
      guardianPhone: row.guardianPhone,
      reason: row.reason,
      destinationSchool: row.destinationSchool,
      status: row.status,
      requestedByName: [row.requestedByFirstName, row.requestedByLastName].filter(Boolean).join(' '),
      createdAt: row.createdAt,
      outstandingBalance: balanceMap.get(row.studentId) ?? '0.00',
    }));
  }

  static async getSecretaryTransferRequests(secretaryId: string) {
    const rows = await db
      .select({
        id: studentTransferRequests.id,
        studentId: studentTransferRequests.studentId,
        firstName: students.firstName,
        middleName: students.middleName,
        lastName: students.lastName,
        className: classes.name,
        reason: studentTransferRequests.reason,
        destinationSchool: studentTransferRequests.destinationSchool,
        status: studentTransferRequests.status,
        decisionReason: studentTransferRequests.decisionReason,
        createdAt: studentTransferRequests.createdAt,
        reviewedAt: studentTransferRequests.reviewedAt,
      })
      .from(studentTransferRequests)
      .innerJoin(students, eq(studentTransferRequests.studentId, students.id))
      .innerJoin(classes, eq(students.classId, classes.id))
      .where(and(
        eq(studentTransferRequests.requestedById, secretaryId),
        isNull(studentTransferRequests.deletedAt),
      ))
      .orderBy(desc(studentTransferRequests.createdAt));

    return rows.map((row) => ({
      id: row.id,
      studentId: row.studentId,
      studentName: [row.firstName, row.middleName, row.lastName].filter(Boolean).join(' '),
      className: row.className,
      reason: row.reason,
      destinationSchool: row.destinationSchool,
      status: row.status,
      decisionReason: row.decisionReason,
      createdAt: row.createdAt,
      reviewedAt: row.reviewedAt,
    }));
  }

  static async approveTransferRequest(
    requestId: string,
    headTeacherId: string,
    options?: LearnerExitOptions,
  ) {
    return db.transaction(async (tx) => {
      const [request] = await tx
        .select()
        .from(studentTransferRequests)
        .where(and(eq(studentTransferRequests.id, requestId), isNull(studentTransferRequests.deletedAt)))
        .for('update');
      if (!request) throw new Error('Transfer request not found.');
      if (request.status !== 'PENDING') {
        throw new Error('This transfer request has already been reviewed.');
      }

      const combinedReason = [
        request.reason,
        request.destinationSchool ? `Destination: ${request.destinationSchool}` : null,
      ].filter(Boolean).join(' · ');

      const exitResult = await this.processLearnerExitInTx(
        tx,
        request.studentId,
        'TRANSFERRED',
        combinedReason,
        headTeacherId,
        options,
      );

      const [updatedRequest] = await tx
        .update(studentTransferRequests)
        .set({
          status: 'APPROVED',
          reviewedById: headTeacherId,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(studentTransferRequests.id, requestId))
        .returning();

      await tx.insert(auditLogs).values({
        actorId: headTeacherId,
        userIdentifier: headTeacherId,
        entityName: 'student_transfer_requests',
        entityId: requestId,
        action: 'TRANSFER_REQUEST_APPROVED',
        oldValues: { status: 'PENDING' },
        newValues: { status: 'APPROVED', studentId: request.studentId, paymentId: exitResult.paymentId },
      });

      return { request: updatedRequest, ...exitResult };
    });
  }

  static async rejectTransferRequest(
    requestId: string,
    reason: string,
    headTeacherId: string,
  ) {
    return db.transaction(async (tx) => {
      const [request] = await tx
        .select()
        .from(studentTransferRequests)
        .where(and(eq(studentTransferRequests.id, requestId), isNull(studentTransferRequests.deletedAt)))
        .for('update');
      if (!request) throw new Error('Transfer request not found.');
      if (request.status !== 'PENDING') {
        throw new Error('This transfer request has already been reviewed.');
      }

      const [updated] = await tx
        .update(studentTransferRequests)
        .set({
          status: 'REJECTED',
          decisionReason: reason,
          reviewedById: headTeacherId,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(studentTransferRequests.id, requestId))
        .returning();

      await tx.insert(auditLogs).values({
        actorId: headTeacherId,
        userIdentifier: headTeacherId,
        entityName: 'student_transfer_requests',
        entityId: requestId,
        action: 'TRANSFER_REQUEST_REJECTED',
        oldValues: { status: 'PENDING' },
        newValues: { status: 'REJECTED', studentId: request.studentId, decisionReason: reason },
      });

      return updated;
    });
  }

  static async expelStudent(
    studentId: string,
    reason: string,
    expelledById: string,
    options?: LearnerExitOptions,
  ) {
    return this.processLearnerExit(studentId, 'EXPELLED', reason, expelledById, options);
  }

  static async transferStudent(
    studentId: string,
    reason: string,
    approvedById: string,
    options?: LearnerExitOptions,
  ) {
    return this.processLearnerExit(studentId, 'TRANSFERRED', reason, approvedById, options);
  }

  static async getArchivedStudents() {
    const term = await currentFinanceTerm().catch(() => null);
    const projection = term
      ? await feeAccountProjection({ academicYear: term.year, termNumber: term.termNumber })
      : null;

    const rows = await db
      .select({
        student: students,
        guardian: {
          fullName: guardians.fullName,
          phoneNumber: guardians.phoneNumber,
        },
        class: {
          id: classes.id,
          name: classes.name,
        },
      })
      .from(students)
      .innerJoin(guardians, eq(students.primaryGuardianId, guardians.id))
      .innerJoin(classes, eq(students.classId, classes.id))
      .where(
        and(
          isNull(students.deletedAt),
          sql`${students.status}::text IN ('TRANSFERRED', 'EXPELLED', 'GRADUATED', 'PENDING_GRADUATION')`,
        ),
      )
      .orderBy(desc(students.updatedAt));

    if (!rows.length) return [];

    const studentIds = rows.map((row) => row.student.id);
    const [logs, balances] = await Promise.all([
      db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.entityName, 'students'),
            inArray(auditLogs.entityId, studentIds),
            inArray(auditLogs.action, ['STUDENT_TRANSFERRED', 'STUDENT_EXPELLED', 'STUDENT_GRADUATED']),
          ),
        )
        .orderBy(desc(auditLogs.createdAt)),
      projection
        ? db.execute<{ id: string; outstanding: string }>(sql`
            ${projection.base}
            SELECT id, outstanding::text FROM accounts
            WHERE id IN (${sql.join(studentIds.map((id) => sql`${id}::uuid`), sql`,`)})
          `)
        : Promise.resolve([]),
    ]);

    const latestLogByStudent = new Map<string, typeof logs[number]>();
    for (const log of logs) {
      if (log.entityId && !latestLogByStudent.has(log.entityId)) {
        latestLogByStudent.set(log.entityId, log);
      }
    }
    const balanceByStudent = new Map(balances.map((row) => [row.id, row.outstanding]));

    return rows.map((row) => {
      const log = latestLogByStudent.get(row.student.id);
      const newValues = (log?.newValues as Record<string, any> | null) ?? null;
      return {
        id: row.student.id,
        firstName: row.student.firstName,
        middleName: row.student.middleName,
        lastName: row.student.lastName,
        assessmentNumber: row.student.assessmentNumber,
        gender: row.student.gender,
        status: row.student.status,
        className: row.class.name,
        guardianName: row.guardian.fullName,
        guardianPhone: row.guardian.phoneNumber,
        admissionDate: row.student.admissionDate,
        exitDate: log?.createdAt ?? row.student.updatedAt,
        reason: typeof newValues?.reason === 'string' ? newValues.reason : null,
        outstandingBalance: balanceByStudent.get(row.student.id) ?? '0.00',
      };
    });
  }

  static async getPendingAdmissions() {
    return await db
      .select({
        student: students,
        guardian: guardians,
        class: classes,
      })
      .from(students)
      .innerJoin(guardians, eq(students.primaryGuardianId, guardians.id))
      .innerJoin(classes, eq(students.classId, classes.id))
      .where(and(eq(students.status, 'PENDING'), isNull(students.deletedAt)))
      .orderBy(desc(students.createdAt));
  }

  static async getSecretarySubmissions(secretaryId: string) {
    return db.select({
      id: students.id,
      firstName: students.firstName,
      middleName: students.middleName,
      lastName: students.lastName,
      className: classes.name,
      admissionDate: students.admissionDate,
      status: sql<'REJECTED' | 'PENDING' | 'APPROVED'>`CASE
        WHEN ${auditLogs.id} IS NOT NULL THEN 'REJECTED'
        WHEN ${students.status} = 'PENDING' THEN 'PENDING'
        ELSE 'APPROVED'
      END`,
      rejectionReason: sql<string | null>`${auditLogs.newValues}->>'reason'`,
    })
      .from(students)
      .innerJoin(classes, eq(students.classId, classes.id))
      .leftJoin(auditLogs, and(
        eq(auditLogs.entityName, 'students'), eq(auditLogs.entityId, students.id),
        eq(auditLogs.action, 'ADMISSION_REJECTED'),
      ))
      .where(and(eq(students.createdBy, secretaryId), or(isNull(students.deletedAt), eq(auditLogs.action, 'ADMISSION_REJECTED'))))
      .orderBy(desc(students.createdAt), desc(students.id));
  }

  static async getStudents(secretaryRoster = false) {
    return await db
      .select({
        student: students,
        guardian: secretaryRoster ? { fullName: guardians.fullName, phoneNumber: guardians.phoneNumber } : guardians,
        class: classes,
      })
      .from(students)
      .innerJoin(guardians, eq(students.primaryGuardianId, guardians.id))
      .innerJoin(classes, eq(students.classId, classes.id))
      .where(and(isNull(students.deletedAt), secretaryRoster ? eq(students.status, 'ACTIVE') : ne(students.status, 'PENDING')))
      .orderBy(desc(students.createdAt));
  }
}

