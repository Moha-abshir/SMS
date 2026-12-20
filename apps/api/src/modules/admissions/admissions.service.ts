import { captureStartedExamRosters } from '../exams/examRoster.js';
import { CurrentFeesService } from '../finance/currentFees.service.js';
import { buildImportTemplateWorkbook, parseExcelWorkbook } from './admissionsExcel.js';
import { db } from '../../config/db.js';
import { students, guardians, classes, auditLogs, and, eq, isNull, desc, ilike, or, inArray, ne, sql, roles, users } from '@school/shared';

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
            studentData.admissionDate || new Date().toISOString().split('T')[0],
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
      if (approvedById) await CurrentFeesService.apply(tx, admittedById);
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

    const existingClasses = await this.getClasses();
    const classByName = new Map(existingClasses.map((cls) => [cls.name.trim().toLowerCase(), cls]));
    const warnings: string[] = [];

    rows.forEach((row, index) => {
      const rowNum = index + 2;
      const cls = classByName.get(row.className.trim().toLowerCase());
      if (!row.firstName || !row.lastName) {
        warnings.push(`Row ${rowNum}: Missing learner first or last name.`);
      }
      if (!cls) {
        warnings.push(`Row ${rowNum}: Unrecognized class '${row.className}'.`);
      } else if (cls.numericOrder > 6 && !row.assessmentNumber) {
        warnings.push(`Row ${rowNum}: Assessment number is required for ${cls.name}.`);
      }
      if (!row.guardianFullName || !row.guardianPhoneNumber || !row.guardianIdNumber) {
        warnings.push(`Row ${rowNum}: Missing guardian name, phone number, or ID number.`);
      }
    });

    return {
      totalRows,
      rows,
      previewRows: rows.slice(0, 10),
      warnings,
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

    if (validRows.length === 0) {
      return { totalRows: rows.length, insertedCount: 0, errors, pendingApproval: false };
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
      for (let offset = 0; offset < studentValues.length; offset += 500)
        await tx.insert(students).values(studentValues.slice(offset, offset + 500));
      if (approvedById) await CurrentFeesService.apply(tx, admittedById);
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
      await CurrentFeesService.apply(tx, approvedById);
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
      await CurrentFeesService.apply(tx);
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
      await CurrentFeesService.apply(tx);
      return updated;
    });
  }

  static async expelStudent(
    studentId: string,
    reason: string,
    expelledById: string,
  ) {
    return db.transaction(async (tx) => {
      await CurrentFeesService.lock(tx);
      await captureStartedExamRosters(tx);
      await CurrentFeesService.apply(tx);
      const [updated] = await tx
        .update(students)
        .set({
          status: 'EXPELLED',
          approvedById: expelledById,
          updatedAt: new Date(),
        })
        .where(eq(students.id, studentId))
        .returning();

      await CurrentFeesService.apply(tx);
      return updated;
    });
  }

  static async transferStudent(
    studentId: string,
    reason: string,
    approvedById: string,
  ) {
    return db.transaction(async (tx) => {
      await CurrentFeesService.lock(tx);
      await captureStartedExamRosters(tx);
      await CurrentFeesService.apply(tx);
      const [updated] = await tx
        .update(students)
        .set({
          status: 'TRANSFERRED',
          approvedById,
          updatedAt: new Date(),
        })
        .where(eq(students.id, studentId))
        .returning();

      await CurrentFeesService.apply(tx);
      return updated;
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

