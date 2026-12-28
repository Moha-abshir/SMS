import {financeChecks} from './helpers/financeChecks.js';
import { secretaryAccessChecks } from './helpers/secretaryAccessChecks.js';
import { AllocationsService } from '../src/modules/allocations/allocations.service.js';
import { ExamsService } from '../src/modules/exams/exams.service.js';
import { AdmissionsService } from '../src/modules/admissions/admissions.service.js';
import { StaffService } from '../src/modules/staff/staff.service.js';
import { TeacherService } from '../src/modules/teacher/teacher.service.js';
import { PermissionsService } from '../src/modules/permissions/permissions.service.js';
import app from '../src/app.js';
import jwt from 'jsonwebtoken';
import { env } from '../src/config/env.js';
import { FeeStructuresService } from '../src/modules/fee-structures/feeStructures.service.js';
import { FinanceService } from '../src/modules/finance/finance.service.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import * as schema from '@school/shared';
import { db } from '../src/config/db.js';
import { CatsService } from '../src/modules/cats/cats.service.js';
import { MarkSubmissionsService } from '../src/modules/mark-submissions/markSubmissions.service.js';
import { closeHttpServer } from './helpers/securityDbLock.js';

// Schema must be installed in a disposable database. Never use application credentials here.
test('CAT object scopes, learner membership, marks locks and concurrent transitions', { skip: !process.env.SECURITY_TEST_DATABASE_URL, timeout: 30_000 }, async () => {
  const lockClient = postgres(process.env.SECURITY_TEST_DATABASE_URL!, { max: 1 });
  const client = postgres(process.env.SECURITY_TEST_DATABASE_URL!, { max: 4, connection: { statement_timeout: 10_000, lock_timeout: 10_000 } });
  let queries = 0;
  const local = schema.drizzle(client, { schema, logger: { logQuery() { queries++; } } });
  const methods = ['select','selectDistinct','insert','update','delete','execute','transaction'] as const;
  const saved = new Map(methods.map(key => [key, db[key]]));
  const savedQuery = db.query;
  for (const key of methods) (db as any)[key] = (local[key] as Function).bind(local);
  (db as any).query = local.query;
  const suffix = randomUUID().slice(0, 8);
  let schoolSettingsId: string | undefined;
  let previousAcademicYear: number | undefined;
  try {
    await lockClient`SELECT pg_advisory_lock(982341)`;
    const [role] = await db.insert(schema.roles).values({ name: `TEST_${suffix}` }).returning();
    const makeUser = async (label: string) => (await db.insert(schema.users).values({ email: `${label}${suffix}@example.test`, passwordHash: 'test-only', firstName: label, lastName: 'Test', nationalId: label+suffix, phoneNumber: label+suffix, roleId: role.id }).returning())[0];
    const teacher = await makeUser('teacher'), outsider = await makeUser('outsider');
    const actor = { id: teacher.id, roleName: 'TEACHER' } as any;
    const other = { id: outsider.id, roleName: 'TEACHER' } as any;
    const leader = { id: teacher.id, roleName: 'HEAD_TEACHER' } as any;
    const [cls] = await db.insert(schema.classes).values({ name: `Grade 9 ${suffix}`, numericOrder: 12, levelCategory: 'JUNIOR', classTeacherId: teacher.id }).returning();
    const [subject] = await db.insert(schema.subjects).values({ name: 'Math', code: suffix, levelCategory: 'JUNIOR' }).returning();
    const [{ nextYear }] = await db.select({ nextYear: schema.sql<number>`coalesce(max(${schema.academicTerms.year}), 2079)::int + 1` }).from(schema.academicTerms);
    await db.update(schema.academicTerms).set({ isCurrent: false }).where(schema.eq(schema.academicTerms.isCurrent, true));
    const [term] = await db.insert(schema.academicTerms).values({ year: nextYear, termNumber: 1, isCurrent:true, startDate: '2080-01-01', endDate: '2080-04-01' }).returning();
    await db.insert(schema.teacherSubjectAllocations).values({ academicYear: nextYear, classId: cls.id, subjectId: subject.id, teacherId: teacher.id });
    const [guardian] = await db.insert(schema.guardians).values({ fullName: 'Test', phoneNumber: suffix, idNumber: suffix }).returning();
    const [learner] = await db.insert(schema.students).values({ assessmentNumber: suffix, firstName: 'Learner', lastName: 'Test', gender: 'MALE', classId: cls.id, primaryGuardianId: guardian.id, admissionDate: '2080-01-01', status: 'ACTIVE' }).returning();
    const cat = await CatsService.createCat(teacher.id, { classId: cls.id, subjectId: subject.id, catNumber: 1, termId: term.id }, actor);
    // More simultaneous requests than pool connections must not borrow a second connection while holding a transaction.
    await Promise.all([2,3,4,5,6,7].map(catNumber => CatsService.createCat(teacher.id, { classId: cls.id, subjectId: subject.id, catNumber, termId: term.id }, actor)));
    await assert.rejects(() => CatsService.getCatMarksheet(cat.id, other), /access denied/);
    await assert.rejects(() => CatsService.getClassCatsDetail(cls.id, other, term.id), /access denied/);
    await assert.rejects(() => CatsService.deleteCat(cat.id, outsider.id, other), /access denied/);
    await assert.rejects(() => CatsService.saveCatScores(cat.id, teacher.id, { scores: [{ studentId: outsider.id, marksObtained: 50 }] }, actor), /outside/);
    await CatsService.saveCatScores(cat.id, teacher.id, { scores: [{ studentId: learner.id, marksObtained: 0 }] }, actor);
    assert.equal((await CatsService.getCatMarksheet(cat.id, actor)).learners.length, 1);
    await assert.rejects(() => CatsService.getCatMarksheet(cat.id, { ...other, roleName: 'BURSAR' }), /access denied/);
    const [exam] = await db.insert(schema.examinations).values({ termId: term.id, title: 'Test', status: 'APPROVED' }).returning();
    const more = await db.insert(schema.students).values(Array.from({ length: 29 }, (_, i) => ({ assessmentNumber: `${suffix}-${i}`, firstName: 'Learner', lastName: 'Test', gender: 'MALE' as const, classId: cls.id, primaryGuardianId: guardian.id, admissionDate: '2080-01-01', status: 'ACTIVE' as const }))).returning();
    const scores = [learner, ...more].map(row => ({ studentId: row.id, marksObtained: 75 }));
    let before = queries;
    await MarkSubmissionsService.saveMarksheetDraft(exam.id, cls.id, subject.id, scores.slice(0,1), teacher.id, 'HEAD_TEACHER');
    const oneLearnerQueries = queries-before;
    before = queries;
    await MarkSubmissionsService.saveMarksheetDraft(exam.id, cls.id, subject.id, scores, teacher.id, 'HEAD_TEACHER');
    const thirtyLearnerQueries = queries-before;
    assert.equal(thirtyLearnerQueries, oneLearnerQueries);
    const draftOutcomes = await Promise.allSettled(Array.from({ length: 12 }, () => MarkSubmissionsService.saveMarksheetDraft(exam.id, cls.id, subject.id, scores, teacher.id, 'TEACHER')));
    assert.equal(draftOutcomes.filter(r => r.status === 'fulfilled').length, 12);

    console.log(`Draft SQL count: 1 learner=${oneLearnerQueries}; 30 learners=${thirtyLearnerQueries}`);
    const [sub] = await db.select().from(schema.markSubmissions).where(schema.eq(schema.markSubmissions.examId, exam.id));
    await assert.rejects(() => MarkSubmissionsService.lockSubmission(sub.id, teacher.id, 'HEAD_TEACHER'), /Only completed, submitted marksheets can be locked/i);
    await MarkSubmissionsService.submitMarksheet(exam.id, cls.id, subject.id, scores, teacher.id, 'HEAD_TEACHER');
    await MarkSubmissionsService.lockSubmission(sub.id, teacher.id, 'HEAD_TEACHER');
    await assert.rejects(() => MarkSubmissionsService.saveMarksheetDraft(exam.id, cls.id, subject.id, scores, teacher.id, 'HEAD_TEACHER'), /Cannot modify/);
    await assert.rejects(() => MarkSubmissionsService.submitMarksheet(exam.id, cls.id, subject.id, scores, teacher.id, 'HEAD_TEACHER'), /unlock/);
    await assert.rejects(() => MarkSubmissionsService.approveSubmission(sub.id, teacher.id), /cannot be modified|unlock/i);
    await assert.rejects(() => MarkSubmissionsService.unlockSubmission(sub.id, teacher.id, 'HEAD_TEACHER'), /cannot be unlocked/i);
    await db.update(schema.markSubmissions).set({ status: 'SUBMITTED' }).where(schema.eq(schema.markSubmissions.id, sub.id));
    await MarkSubmissionsService.requestCorrectionByTeacher(exam.id, cls.id, subject.id, 'Test', teacher.id);
    await assert.rejects(() => MarkSubmissionsService.saveMarksheetDraft(exam.id, cls.id, subject.id, scores, teacher.id, 'HEAD_TEACHER'), /Cannot modify/);
    await MarkSubmissionsService.unlockSubmission(sub.id, teacher.id, 'HEAD_TEACHER');
    const outcomes = await Promise.allSettled([1,2].map(() => MarkSubmissionsService.submitMarksheet(exam.id, cls.id, subject.id, scores, teacher.id, 'HEAD_TEACHER')));
    assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1);
    const [schoolSettings]=await db.select().from(schema.systemSettings).limit(1);
    schoolSettingsId = schoolSettings?.id;
    previousAcademicYear = schoolSettings?.currentAcademicYear;
    if(schoolSettings) await db.update(schema.systemSettings).set({currentAcademicYear:term.year}).where(schema.eq(schema.systemSettings.id,schoolSettings.id));
    else await db.insert(schema.systemSettings).values({currentAcademicYear:term.year});
    const configuredFees=await db.insert(schema.feeStructures).values(['PPE','LOWER_PRIMARY','UPPER_PRIMARY','JUNIOR'].map(levelCategory=>({termId:term.id,levelCategory:levelCategory as any,totalAmount:'7000.00',approvedById:outsider.id,approvedAt:new Date()}))).returning();
    await FinanceService.generateBills(term.year,1,outsider.id);
    const nairobiToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());
    const paymentDate = `${term.year}-01-15` <= nairobiToday ? `${term.year}-01-15T12:00:00+03:00` : `${nairobiToday}T12:00:00+03:00`;
    const paymentInput = { requestKey:randomUUID(), studentId: learner.id, amountPaid: 10, paymentMethod: 'CASH' as const, paidBy: 'Test', paymentDate, academicYear: term.year, termNumber: 1 };
    const payments = await Promise.all([10,20].map(amountPaid => FinanceService.recordPayment({ ...paymentInput, requestKey:randomUUID(), amountPaid }, teacher.id)));
    assert.notEqual(payments[0].receiptNumber, payments[1].receiptNumber);
    const [bill] = await db.select().from(schema.studentBills).where(schema.eq(schema.studentBills.id, payments[0].billId!));
    assert.equal(Number(bill.paidAmount), 30);
    const referenced = { ...paymentInput, requestKey:randomUUID(), amountPaid: 50, paymentMethod: 'MANUAL_MPESA' as const, mpesaRefCode: `REF${suffix}` };
    const retried = await Promise.all([1,2].map(() => FinanceService.recordPayment(referenced, teacher.id)));
    assert.equal(retried[0].id, retried[1].id);
    await assert.rejects(() => FinanceService.recordPayment({ ...referenced, requestKey:randomUUID(), amountPaid: 51 }, teacher.id), /reference/);
    const [afterRetry] = await db.select().from(schema.studentBills).where(schema.eq(schema.studentBills.id, bill.id));
    assert.equal(Number(afterRetry.paidAmount), 80);

    const outsiderOverview = await MarkSubmissionsService.getClassesReviewOverview(exam.id, other);
    assert.equal(outsiderOverview.length, 0);
    await assert.rejects(() => MarkSubmissionsService.getSubmissionScores(sub.id, other), /access denied/);
    await assert.rejects(() => TeacherService.getClassLearners(outsider.id, cls.id, other), /access denied/);
    await assert.rejects(() => TeacherService.getLearnerPerformance(learner.id, other), /access denied/);
    const importRow = { assessmentNumber: `IM${suffix}`, firstName: 'Imported', lastName: 'Learner', gender: 'MALE', className: cls.name,
      admissionDate: '2080-01-01', guardianFullName: 'Imported Parent', guardianPhoneNumber: '0700000000', guardianIdNumber: `P${suffix}` };
    const batchRows = Array.from({ length: 20 }, (_, i) => ({ ...importRow, assessmentNumber: `IM${i}-${suffix}` }));
    await assert.rejects(() => AdmissionsService.bulkImportStudents(batchRows.slice(0, 19), teacher.id), /at least 20/i);
    const imported = await AdmissionsService.bulkImportStudents(batchRows, teacher.id);
    assert.equal(imported.insertedCount, 20);
    const importedChildren = await db.select().from(schema.students).where(schema.inArray(schema.students.assessmentNumber, [`IM0-${suffix}`, `IM1-${suffix}`]));
    assert.equal(importedChildren[0].primaryGuardianId, importedChildren[1].primaryGuardianId);
    const rollbackRows = [
      ...Array.from({ length: 19 }, (_, i) => ({ ...importRow, assessmentNumber: `RB${i}-${suffix}`, guardianIdNumber: `ROLLBACK${suffix}` })),
      { ...importRow, assessmentNumber: `BAD${suffix}`, guardianIdNumber: `ROLLBACK${suffix}`, admissionDate: 'invalid' },
    ];
    await assert.rejects(() => AdmissionsService.bulkImportStudents(rollbackRows, teacher.id));
    assert.equal((await db.select().from(schema.guardians).where(schema.eq(schema.guardians.idNumber, `ROLLBACK${suffix}`))).length, 0);
    await financeChecks({teacherId:teacher.id,headId:outsider.id,learnerId:learner.id,classId:cls.id,term,suffix,billId:bill.id,fees:configuredFees});
    const [otherExam] = await db.insert(schema.examinations).values({ termId: term.id, title: 'Unrelated exam' }).returning();
    const [otherSession] = await db.insert(schema.examSessions).values({ examId: otherExam.id, classId: cls.id, subjectId: subject.id, sessionDate: '2080-01-22', sessionTime: '08:00 - 09:00', durationMinutes: 60 }).returning();
    const [otherInvigilator] = await db.insert(schema.invigilatorAllocations).values({ examSessionId: otherSession.id, classId: cls.id, teacherId: teacher.id }).returning();
    const [draftExam] = await db.insert(schema.examinations).values({ termId: term.id, title: 'Draft schedule', status: 'DRAFT' }).returning();
    const examSchedule = { examId: draftExam.id, startDate: '2080-01-08', endDate: '2080-01-12', dailyStartTime: '08:00', dailyEndTime: '16:00', breaks: [], classInvigilators: { [cls.id]: teacher.id } };
    await ExamsService.generateExamTimetable(examSchedule);
    await ExamsService.generateExamTimetable(examSchedule);
    const [untouched] = await db.select().from(schema.invigilatorAllocations).where(schema.eq(schema.invigilatorAllocations.id, otherInvigilator.id));
    assert.equal(untouched.deletedAt, null);
    const [lower] = await db.insert(schema.classes).values({ name: `Grade 3 ${suffix}`, numericOrder: 6, levelCategory: 'LOWER_PRIMARY' }).returning();
    const [lowerSubject] = await db.insert(schema.subjects).values({ name: 'Lower Math', code: `LM${suffix}`, levelCategory: 'LOWER_PRIMARY' }).returning();
    await assert.rejects(() => AllocationsService.assignClassTeacher(lower.id, teacher.id, term.year), /already the Class Teacher/i);
    const lowerTeacher = await makeUser('lower');
    await AllocationsService.assignClassTeacher(lower.id, lowerTeacher.id, term.year);
    const lowerBefore = await db.select().from(schema.teacherSubjectAllocations).where(schema.and(schema.eq(schema.teacherSubjectAllocations.classId, lower.id), schema.isNull(schema.teacherSubjectAllocations.deletedAt)));
    assert(lowerBefore.length > 0);
    await AllocationsService.assignClassTeacher(lower.id, outsider.id, term.year);
    await AllocationsService.assignClassTeacher(lower.id, lowerTeacher.id, term.year);
    const lowerAfter = await db.select().from(schema.teacherSubjectAllocations).where(schema.and(schema.eq(schema.teacherSubjectAllocations.classId, lower.id), schema.isNull(schema.teacherSubjectAllocations.deletedAt)));
    assert.equal(lowerAfter.length, lowerBefore.length);
    assert(lowerAfter.every(row => row.teacherId === lowerTeacher.id));
    await AllocationsService.assignClassTeacher(lower.id, null, term.year);
    await db.delete(schema.teacherSubjectAllocations).where(schema.eq(schema.teacherSubjectAllocations.classId, lower.id));
    await db.delete(schema.classes).where(schema.eq(schema.classes.id, lower.id));
    await db.delete(schema.subjects).where(schema.eq(schema.subjects.id, lowerSubject.id));
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    try {
      const port = (server.address() as any).port;
      const token = jwt.sign({ ...other, email: outsider.email, tokenVersion: 1, permissions: [] }, env.JWT_SECRET, { expiresIn: '5m' });
      const response = await fetch(`http://127.0.0.1:${port}/api/cats/${cat.id}/marksheet`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(response.status, 403);
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      const denied = await fetch(`http://127.0.0.1:${port}/api/mark-submissions/${sub.id}/scores`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(denied.status, 403);
      const bursarToken=jwt.sign({...other,roleName:'BURSAR',email:outsider.email,tokenVersion:1,permissions:['*']},env.JWT_SECRET,{expiresIn:'5m'});
      // Old wildcard/edit claims must not let a bursar change school charges.
      for(const path of ['/api/fee-structures/batch', `/api/fee-structures/${sub.id}`]) {
        const reply=await fetch(`http://127.0.0.1:${port}${path}`,{method:'PUT',headers:{authorization:`Bearer ${bursarToken}`,'content-type':'application/json'},body:JSON.stringify(path.endsWith('/batch')?{updates:[{id:sub.id,totalAmount:'1.00'}]}:{totalAmount:'1.00'})});
        assert.equal(reply.status,403,path);await reply.json();
      }
      for(const [path,body] of [[`/api/academic-terms/${term.id}`,{isCurrent:true}],['/api/settings',{currentAcademicYear:term.year}]] as const){
        const reply=await fetch(`http://127.0.0.1:${port}${path}`,{method:'PUT',headers:{authorization:`Bearer ${bursarToken}`,'content-type':'application/json'},body:JSON.stringify(body)});assert.equal(reply.status,403);await reply.json();
      }
      const currentMatrix=await fetch(`http://127.0.0.1:${port}/api/fee-structures`,{headers:{authorization:`Bearer ${bursarToken}`}});
      assert.equal(currentMatrix.status,200);assert.equal((await currentMatrix.json() as any).data.year,term.year);
      const feeId=configuredFees.find(fee=>fee.levelCategory==='JUNIOR')!.id;
      const headToken=jwt.sign({...other,roleName:'HEAD_TEACHER',email:outsider.email,tokenVersion:1,permissions:[]},env.JWT_SECRET,{expiresIn:'5m'});
      const oldFinanceToken = jwt.sign({...other,roleName:'HEAD_TEACHER',email:outsider.email,tokenVersion:1,permissions:['*','finance:reversal_approve']},env.JWT_SECRET,{expiresIn:'5m'});
      const oldReversalPaths = [
        ['POST', '/api/finance/reversals'],
        ['GET', '/api/finance/reversals/pending'],
        ['GET', '/api/finance/reversals/history'],
        ['PUT', `/api/finance/reversals/${payments[0].id}/approve`],
        ['PUT', `/api/finance/reversals/${payments[0].id}/reject`],
      ];
      for (const [method, path] of oldReversalPaths) {
        const reply = await fetch(`http://127.0.0.1:${port}${path}`, {
          method,
          headers: { authorization: `Bearer ${oldFinanceToken}` },
        });
        assert.equal(reply.status, 404, `${method} ${path}`);
        await reply.text();
      }
      const headEdit=await fetch(`http://127.0.0.1:${port}/api/fee-structures/${feeId}`,{method:'PUT',headers:{authorization:`Bearer ${headToken}`,'content-type':'application/json'},body:JSON.stringify({totalAmount:'7600.00'})});
      assert.equal(headEdit.status,200);assert.equal((await headEdit.json() as any).data.totalAmount,'7600.00');
      const [preservedBill]=await db.select().from(schema.studentBills).where(schema.eq(schema.studentBills.id,bill.id));
      assert.equal(preservedBill.netAmount,'7600.00');
      const savedPaymentTransaction=db.transaction;
      try {
        (db as any).transaction=()=>{throw Object.assign(new Error('Synthetic connection loss near commit'),{code:'ECONNRESET'});};
        const uncertain=await fetch(`http://127.0.0.1:${port}/api/finance/payments`,{method:'POST',headers:{authorization:`Bearer ${bursarToken}`,'content-type':'application/json'},body:JSON.stringify({...paymentInput,requestKey:randomUUID()})});
        assert.equal(uncertain.status,503);
        assert.match((await uncertain.json() as any).message,/retry the same payment request/);
      } finally {db.transaction=savedPaymentTransaction;}
      const escalation = await fetch(`http://127.0.0.1:${port}/api/staff/${outsider.id}`, {
        method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ roleId: role.id }),
      });
      assert.equal(escalation.status, 403);
      for (const path of [`/api/attendance/classes/${cls.id}/register`, '/api/attendance/school-wide', '/api/leave-requests', '/api/inventory/checkouts', '/api/admissions/guardians/search?q=test', '/api/admissions/students', '/api/staff']) {
        const blocked = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { authorization: `Bearer ${token}` } });
        assert.equal(blocked.status, 403, path);
      }
      const wrongClassWrite = await fetch(`http://127.0.0.1:${port}/api/attendance/classes/${cls.id}/register`, {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ date: '2080-01-01', records: [] }),
      });
      assert.equal(wrongClassWrite.status, 403);
      const secretaryToken = jwt.sign({ ...other, roleName: 'SECRETARY', email: outsider.email, tokenVersion: 1, permissions: [] }, env.JWT_SECRET, { expiresIn: '5m' });
      const privilegedInvitation = await fetch(`http://127.0.0.1:${port}/api/staff/invitations`, {
        method: 'POST', headers: { authorization: `Bearer ${secretaryToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ roleId: role.id }),
      });
      assert.equal(privilegedInvitation.status, 403);

      // S1: SECRETARY cannot settle a learner balance during exit even if calling expel directly
      const secretaryExitSettlement = await fetch(`http://127.0.0.1:${port}/api/admissions/students/${learner.id}/expel`, {
        method: 'POST',
        headers: { authorization: `Bearer ${secretaryToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ reason: 'Unauthorized settlement test', settlement: { settleBalance: true, amountPaid: '100', paymentMethod: 'CASH' } }),
      });
      assert.equal(secretaryExitSettlement.status, 403);

      // S3: cannot delegate finance:record_payment to SECRETARY
      const [secRole] = await db.insert(schema.roles).values({ name: 'SECRETARY' }).onConflictDoNothing().returning();
      const [secRoleRow] = secRole ? [secRole] : await db.select().from(schema.roles).where(schema.eq(schema.roles.name, 'SECRETARY'));
      const [secUser] = await db.insert(schema.users).values({
        email: `sec-perm-${suffix}@example.test`,
        passwordHash: 'test-only',
        firstName: 'Sec',
        lastName: 'Perm',
        nationalId: `SP${suffix}`,
        phoneNumber: `071${suffix.slice(0, 7)}`,
        roleId: secRoleRow.id,
        isActive: true,
      }).returning();
      try {
        await assert.rejects(
          () => PermissionsService.updateStaffPermissions(secUser.id, ['finance:record_payment'], outsider.id, outsider.email),
          /cannot be delegated to the Secretary/i,
        );
      } finally {
        await db.delete(schema.users).where(schema.eq(schema.users.id, secUser.id));
        if (secRole) await db.delete(schema.roles).where(schema.eq(schema.roles.id, secRole.id));
      }

      // S5: settings strips/ignores unknown deletedAt; invalid year on academic-terms returns 400 without inserting
      const htToken = jwt.sign({ ...other, roleName: 'HEAD_TEACHER', email: outsider.email, tokenVersion: 1, permissions: ['*'] }, env.JWT_SECRET, { expiresIn: '5m' });
      const settingsRes = await fetch(`http://127.0.0.1:${port}/api/settings`, {
        method: 'PUT',
        headers: { authorization: `Bearer ${htToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ schoolMotto: 'Verified Motto', deletedAt: new Date().toISOString() }),
      });
      assert.equal(settingsRes.status, 200);
      const [settingsAfter] = await db.select().from(schema.systemSettings).limit(1);
      assert.equal(settingsAfter.deletedAt, null);
      const badYearRes = await fetch(`http://127.0.0.1:${port}/api/academic-terms?year=99999`, {
        headers: { authorization: `Bearer ${htToken}` },
      });
      assert.equal(badYearRes.status, 400);
      assert.equal((await db.select().from(schema.academicTerms).where(schema.eq(schema.academicTerms.year, 99999))).length, 0);

      // S6: stale JWT permissions: ['*'] on TEACHER is ignored; invalid UUID statement returns 400
      const staleTeacherToken = jwt.sign({ ...other, roleName: 'TEACHER', email: outsider.email, tokenVersion: 1, permissions: ['*'] }, env.JWT_SECRET, { expiresIn: '5m' });
      const staleFinanceRes = await fetch(`http://127.0.0.1:${port}/api/finance/summary?academicYear=${term.year}`, {
        headers: { authorization: `Bearer ${staleTeacherToken}` },
      });
      assert.equal(staleFinanceRes.status, 403);
      const badUuidStmt = await fetch(`http://127.0.0.1:${port}/api/finance/students/not-a-uuid/statement?academicYear=${term.year}`, {
        headers: { authorization: `Bearer ${htToken}` },
      });
      assert.equal(badUuidStmt.status, 400);
      await secretaryAccessChecks({
        port, suffix, headId: outsider.id, classId: cls.id, guardianId: guardian.id, academicYear: term.year,
      });
      const invalidLogin = await fetch(`http://127.0.0.1:${port}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'invalid', password: '' }) });
      assert.equal(invalidLogin.status, 400);
      assert(Array.isArray((await invalidLogin.json() as any).errors));
      await db.update(schema.users).set({ twoFactorOtp: '123456', twoFactorExpiresAt: new Date(Date.now()+60_000) }).where(schema.eq(schema.users.id, outsider.id));
      const verifications = await Promise.all([1,2].map(() => fetch(`http://127.0.0.1:${port}/api/auth/verify-2fa`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: outsider.email, otp: '123456' }),
      })));
      assert.equal(verifications.filter(r => r.status === 200).length, 1);
      const dosToken = jwt.sign({ ...other, roleName: 'DOS', email: outsider.email, tokenVersion: 1, permissions: [] }, env.JWT_SECRET, { expiresIn: '5m' });
      const directoryResponse = await fetch(`http://127.0.0.1:${port}/api/staff`, { headers: { authorization: `Bearer ${dosToken}` } });
      assert.equal(directoryResponse.status, 200);
      const directory = (await directoryResponse.json() as any).data;
      assert(directory.length > 0);
      assert(!('salaryAmount' in directory[0]));
      assert(!('nationalId' in directory[0]));

      const unchanged = await StaffService.updateStaff(outsider.id, { ...outsider, roleId: role.id });
      assert(unchanged && !('passwordHash' in unchanged) && !('twoFactorOtp' in unchanged));
      const [sameIdentity] = await db.select().from(schema.users).where(schema.eq(schema.users.id, outsider.id));
      assert.equal(sameIdentity.tokenVersion, 1);
      const [newRole] = await db.insert(schema.roles).values({ name: `CHANGED_${suffix}` }).returning();
      await StaffService.updateStaff(outsider.id, { ...outsider, roleId: newRole.id });
      const oldSession = await fetch(`http://127.0.0.1:${port}/api/cats/${cat.id}/marksheet`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(oldSession.status, 401);



    } finally { await closeHttpServer(server); }
    const [leave] = await db.insert(schema.teacherLeaveRequests).values({ teacherId: teacher.id, leaveType: 'PERSONAL', startDate: '2080-01-01', endDate: '2080-01-02', reason: 'Test', status: 'APPROVED', notes: JSON.stringify({ standingInTeacherId: outsider.id }) }).returning();
    await assert.rejects(() => TeacherService.assertClassAccess(other, cls.id), /access denied/);
    await db.update(schema.teacherLeaveRequests).set({ startDate: '2020-01-01' }).where(schema.eq(schema.teacherLeaveRequests.id, leave.id));
    await TeacherService.assertClassAccess(other, cls.id);
    await db.update(schema.teacherLeaveRequests).set({ notes: JSON.stringify({ standingInTeacherId: outsider.id, isReturned: true }) }).where(schema.eq(schema.teacherLeaveRequests.id, leave.id));
    await assert.rejects(() => TeacherService.assertClassAccess(other, cls.id), /access denied/);
    console.log(`Academic integration fixture: ${queries} SQL statements across all checks`);
  } finally {
    if (schoolSettingsId && previousAcademicYear !== undefined) {
      await db.update(schema.systemSettings).set({ currentAcademicYear: previousAcademicYear }).where(schema.eq(schema.systemSettings.id, schoolSettingsId)).catch(() => {});
    }
    for (const [key,value] of saved) (db as any)[key] = value;
    (db as any).query = savedQuery;
    await Promise.allSettled([client.end({ timeout: 2 }), lockClient.end({ timeout: 1 })]);
  }
});
