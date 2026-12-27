import { test } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import * as s from '@school/shared';
import { measureSms } from '@school/shared/types';
import { db } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { assignCompetitionRanks, isJuniorExceeding, isJuniorNeedsAttention, isJuniorProficient, isJuniorRemedial, normalizeScorePct } from '../src/modules/exams/examScoring.js';
import { SchoolwideOverviewService } from '../src/modules/exams/schoolwide-overview.service.js';
import { ClassWorkspaceService } from '../src/modules/exams/class-workspace.service.js';
import { DosService } from '../src/modules/dos/dos.service.js';
import { formatExamResultSms } from '../src/modules/exams/examResultSmsFormat.js';
import { processExamResultSms, queueExamResultSms } from '../src/modules/exams/examResultSms.service.js';
import { initializeNotificationSchema } from '../src/modules/notifications/notifications.schema.js';
import { acquireSecurityDbLock } from './helpers/securityDbLock.js';

const testDbUrl = process.env.ANALYTICS_TEST_DATABASE_URL || process.env.SECURITY_TEST_DATABASE_URL;

test('pure helpers: maxMarks normalization, competition tie-ranking, Junior 8-point predicates, and SMS format', () => {
  assert.equal(normalizeScorePct(40, 50), 80);
  assert.equal(normalizeScorePct('30', 60), 50);
  assert.equal(normalizeScorePct(72, 100), 72);
  assert.equal(normalizeScorePct(50, null), 50);

  const items = [
    { id: 'a', score: 90 },
    { id: 'b', score: 90 },
    { id: 'c', score: 75 },
    { id: 'd', score: null as number | null },
  ];
  const ranks = assignCompetitionRanks(items, (x) => x.score);
  assert.equal(ranks.get(items[0]), 1);
  assert.equal(ranks.get(items[1]), 1);
  assert.equal(ranks.get(items[2]), 3);
  assert.equal(ranks.get(items[3]), null);

  // Locked Junior 8-point scale decision #4
  assert.equal(isJuniorExceeding(7), true);
  assert.equal(isJuniorExceeding(6), false);
  assert.equal(isJuniorProficient(5), true); // ME2 = Proficient
  assert.equal(isJuniorProficient(4), false);
  assert.equal(isJuniorNeedsAttention(5), false); // ME2 is NOT Needs Attention
  assert.equal(isJuniorNeedsAttention(4), true);
  assert.equal(isJuniorRemedial(2), true);
  assert.equal(isJuniorRemedial(3), false);

  const msg = formatExamResultSms({
    examTitle: 'End of Term 1 2026',
    name: 'Amina Hassan',
    className: 'Grade 8',
    total: 80,
    max: 100,
    rank: 1,
    rankedCount: 25,
    subjects: [
      { name: 'Mathematics', code: 'JSS-MAT', marks: 40, grade: '7p/EE2' },
      { name: 'English', code: 'JSS-ENG', marks: 40, grade: '7p/EE2' },
    ],
  });
  assert.ok(msg, 'SMS must fit within 2 segments');
  assert.ok(msg!.includes('End of Term 1 2026'), 'SMS should include exam title');
  assert.ok(msg!.includes('7p/EE2'), 'Junior SMS should use compact points/label format');
  assert.ok(measureSms(msg!).segments <= 2, 'SMS must not exceed 2 segments');

  const partialAbsMsg = formatExamResultSms({
    examTitle: 'End of Term 1 2026',
    name: 'Brian Otieno',
    className: 'Grade 8',
    total: 40,
    max: 50,
    rank: null,
    rankedCount: 25,
    subjects: [
      { name: 'Mathematics', code: 'JSS-MAT', marks: 40, grade: '7p/EE2' },
      { name: 'English', code: 'JSS-ENG', marks: null, isAbsent: true, grade: '' },
    ],
  });
  assert.ok(partialAbsMsg, 'Partial ABS SMS must fit within 2 segments');
  assert.ok(partialAbsMsg!.includes('ABS'), 'Partial ABS SMS should include ABS label');
  assert.ok(partialAbsMsg!.includes('Partial (Unranked)'), 'Partial ABS SMS should show Unranked status instead of Pos null');
});

test(
  'analytics & SMS integration: maxMarks normalization, tie-ranking, Term 3 exclusions, summative roster, safe SMS retry, and lease SQL',
  { skip: !testDbUrl, timeout: 60000 },
  async () => {
    const releaseLock = await acquireSecurityDbLock(testDbUrl!);
    const client = postgres(testDbUrl!, {
      max: 4,
      connection: { statement_timeout: 15_000, lock_timeout: 10_000 },
    });
    const local = s.drizzle(client);
    const methods = ['select', 'selectDistinct', 'insert', 'update', 'delete', 'execute', 'transaction'] as const;
    const saved = new Map(methods.map((key) => [key, db[key]]));
    for (const key of methods) (db as any)[key] = (local[key] as Function).bind(local);

    const savedApiKey = env.HOSTPINNACLE_API_KEY;
    const savedSenderId = env.HOSTPINNACLE_SENDER_ID;
    (env as any).HOSTPINNACLE_API_KEY = 'test-key';
    (env as any).HOSTPINNACLE_SENDER_ID = 'TESTID';

    const suffix = Date.now();
    const userIds: string[] = [];
    const classIds: string[] = [];
    const subjectIds: string[] = [];
    const termIds: string[] = [];
    const examIds: string[] = [];
    const guardianIds: string[] = [];
    const studentIds: string[] = [];

    const ensureRole = async (name: string) => {
      const [existing] = await db.select().from(s.roles).where(s.eq(s.roles.name, name)).limit(1);
      if (existing) return existing.id;
      const [created] = await db.insert(s.roles).values({ name }).returning();
      return created.id;
    };

    try {
      await initializeNotificationSchema();
      const headRoleId = await ensureRole('HEAD_TEACHER');
      const [head] = await db
        .insert(s.users)
        .values({
          roleId: headRoleId,
          email: `an-ht-${suffix}@test.local`,
          passwordHash: 'x',
          nationalId: `ANHT${suffix}`.slice(0, 18),
          phoneNumber: `0741${String(suffix).slice(-6)}`,
          firstName: 'Head',
          lastName: 'Tester',
          isActive: true,
        })
        .returning();
      userIds.push(head.id);

      const [clsJss, clsExcl] = await db
        .insert(s.classes)
        .values([
          { name: `Grade 8-${suffix}`, levelCategory: 'JUNIOR', numericOrder: 11 },
          { name: `Grade 9-${suffix}`, levelCategory: 'JUNIOR', numericOrder: 12 },
        ])
        .returning();
      classIds.push(clsJss.id, clsExcl.id);

      const [subMath, subEng] = await db
        .insert(s.subjects)
        .values([
          { name: 'Mathematics', code: `ANM-${suffix}`.slice(0, 18), levelCategory: 'JUNIOR' },
          { name: 'English', code: `ANE-${suffix}`.slice(0, 18), levelCategory: 'JUNIOR' },
        ])
        .returning();
      subjectIds.push(subMath.id, subEng.id);

      const [gValid, gInvalid] = await db
        .insert(s.guardians)
        .values([
          { fullName: 'Valid Guardian', phoneNumber: '0712345678', idNumber: `ANG1-${suffix}`.slice(0, 18) },
          { fullName: 'Invalid Guardian', phoneNumber: '0000', idNumber: `ANG2-${suffix}`.slice(0, 18) },
        ])
        .returning();
      guardianIds.push(gValid.id, gInvalid.id);

      const [stTie1, stTie2, stZero, stNoMarks, stLateJoin, stPartialAbs, stAllAbs] = await db
        .insert(s.students)
        .values([
          { admissionNumber: `AN1-${suffix}`, assessmentNumber: `ANA1-${suffix}`, firstName: 'Tie', lastName: 'One', gender: 'FEMALE', classId: clsJss.id, primaryGuardianId: gValid.id, status: 'ACTIVE', admissionDate: '2025-01-01' },
          { admissionNumber: `AN2-${suffix}`, assessmentNumber: `ANA2-${suffix}`, firstName: 'Tie', lastName: 'Two', gender: 'MALE', classId: clsJss.id, primaryGuardianId: gInvalid.id, status: 'ACTIVE', admissionDate: '2025-01-01' },
          { admissionNumber: `AN3-${suffix}`, assessmentNumber: `ANA3-${suffix}`, firstName: 'MeTwo', lastName: 'Learner', gender: 'FEMALE', classId: clsJss.id, primaryGuardianId: gValid.id, status: 'ACTIVE', admissionDate: '2025-01-01' },
          { admissionNumber: `AN4-${suffix}`, assessmentNumber: `ANA4-${suffix}`, firstName: 'Zero', lastName: 'Papers', gender: 'MALE', classId: clsJss.id, primaryGuardianId: gValid.id, status: 'ACTIVE', admissionDate: '2025-01-01' },
          { admissionNumber: `AN5-${suffix}`, assessmentNumber: `ANA5-${suffix}`, firstName: 'Late', lastName: 'Joiner', gender: 'FEMALE', classId: clsJss.id, primaryGuardianId: gValid.id, status: 'ACTIVE', admissionDate: '2098-06-01' },
          { admissionNumber: `AN6-${suffix}`, assessmentNumber: `ANA6-${suffix}`, firstName: 'Partial', lastName: 'Absent', gender: 'MALE', classId: clsJss.id, primaryGuardianId: gValid.id, status: 'ACTIVE', admissionDate: '2025-01-01' },
          { admissionNumber: `AN7-${suffix}`, assessmentNumber: `ANA7-${suffix}`, firstName: 'All', lastName: 'Absent', gender: 'FEMALE', classId: clsJss.id, primaryGuardianId: gValid.id, status: 'ACTIVE', admissionDate: '2025-01-01' },
        ])
        .returning();
      studentIds.push(stTie1.id, stTie2.id, stZero.id, stNoMarks.id, stLateJoin.id, stPartialAbs.id, stAllAbs.id);

      const [term3] = await db
        .insert(s.academicTerms)
        .values({ year: 2097, termNumber: 3, startDate: '2097-09-01', endDate: '2097-11-30', isCurrent: false })
        .returning();
      termIds.push(term3.id);

      const [exam1, exam2] = await db
        .insert(s.examinations)
        .values([
          { title: `AN Exam1 ${suffix}`, termId: term3.id, status: 'LOCKED', startDate: '2097-10-01', endDate: '2097-10-05', excludedClassIds: [clsExcl.id] },
          { title: `AN Exam2 ${suffix}`, termId: term3.id, status: 'LOCKED', startDate: '2097-10-10', endDate: '2097-10-15', excludedClassIds: [clsExcl.id] },
        ])
        .returning();
      examIds.push(exam1.id, exam2.id);

      // Freeze historical roster WITHOUT stLateJoin
      await db.insert(s.examCandidateRosters).values([
        {
          examId: exam1.id,
          candidates: [stTie1, stTie2, stZero, stNoMarks, stPartialAbs, stAllAbs].map((st) => ({ studentId: st.id, classId: clsJss.id })),
        },
        {
          examId: exam2.id,
          candidates: [stTie1, stTie2, stPartialAbs, stAllAbs].map((st) => ({ studentId: st.id, classId: clsJss.id })),
        },
      ]);

      await db.insert(s.examScores).values([
        // maxMarks = 50: 40/50 = 80% (EE2, 7 pts) for both Tie One & Tie Two
        { examId: exam1.id, studentId: stTie1.id, subjectId: subMath.id, marksObtained: '40', maxMarks: 50, enteredById: head.id },
        { examId: exam1.id, studentId: stTie2.id, subjectId: subMath.id, marksObtained: '40', maxMarks: 50, enteredById: head.id },
        // 22/50 = 44% (ME2, 5 pts) -> Proficient, NOT remedial/needs-attention!
        { examId: exam1.id, studentId: stZero.id, subjectId: subMath.id, marksObtained: '22', maxMarks: 50, enteredById: head.id },
        // Partial ABS learner: 45/50 (90%) in Math, ABS in English -> meanPct=90, rank=null!
        { examId: exam1.id, studentId: stPartialAbs.id, subjectId: subMath.id, marksObtained: '45', maxMarks: 50, isAbsent: false, enteredById: head.id },
        { examId: exam1.id, studentId: stPartialAbs.id, subjectId: subEng.id, marksObtained: null, maxMarks: 50, isAbsent: true, enteredById: head.id },
        // All ABS learner: ABS in both papers -> unranked, excluded from means, skipped in SMS
        { examId: exam1.id, studentId: stAllAbs.id, subjectId: subMath.id, marksObtained: null, maxMarks: 50, isAbsent: true, enteredById: head.id },
        { examId: exam1.id, studentId: stAllAbs.id, subjectId: subEng.id, marksObtained: null, maxMarks: 50, isAbsent: true, enteredById: head.id },
        // exam2 scores for SMS recipient generation check
        { examId: exam2.id, studentId: stPartialAbs.id, subjectId: subMath.id, marksObtained: '45', maxMarks: 50, isAbsent: false, enteredById: head.id },
        { examId: exam2.id, studentId: stPartialAbs.id, subjectId: subEng.id, marksObtained: null, maxMarks: 50, isAbsent: true, enteredById: head.id },
        { examId: exam2.id, studentId: stAllAbs.id, subjectId: subMath.id, marksObtained: null, maxMarks: 50, isAbsent: true, enteredById: head.id },
      ]);

      // 1. SchoolwideOverviewService: maxMarks normalization, competition tie-ranking, Junior 5-8 proficiency, excluded class rejection
      const gradeOv = await SchoolwideOverviewService.getGradeOverview(clsJss.id, exam1.id);
      const b1 = gradeOv.broadsheet.find((x: any) => x.studentId === stTie1.id)!;
      const b2 = gradeOv.broadsheet.find((x: any) => x.studentId === stTie2.id)!;
      const b3 = gradeOv.broadsheet.find((x: any) => x.studentId === stZero.id)!;
      const b4 = gradeOv.broadsheet.find((x: any) => x.studentId === stNoMarks.id)!;
      assert.equal(b1.meanPct, 80);
      assert.equal(b1.rank, 1);
      assert.equal(b2.rank, 1);
      assert.equal(b3.meanPct, 44);
      assert.equal(b3.rank, 3);
      assert.equal(b4.rank, null);
      assert.equal(b1.maxPossibleMarks, 50);
      const bPartial = gradeOv.broadsheet.find((x: any) => x.studentId === stPartialAbs.id)!;
      const bAllAbs = gradeOv.broadsheet.find((x: any) => x.studentId === stAllAbs.id)!;
      assert.equal(bPartial.meanPct, 90);
      assert.equal(bPartial.rank, null, 'Partial ABS learner must be unranked (Option A)');
      assert.equal(bPartial.subjects[subEng.id]?.isAbsent, true);
      assert.equal(bAllAbs.rank, null);
      assert.equal(bAllAbs.hasMarks, false);
      assert.equal(bAllAbs.hasAbsent, true);

      await assert.rejects(
        () => SchoolwideOverviewService.getGradeOverview(clsExcl.id, exam1.id),
        /excluded/i,
      );

      // 2. ClassWorkspaceService: normalized mean, tie-ranking, historical roster isolation in summative reports
      const ws = await ClassWorkspaceService.getClassWorkspace(clsJss.id, exam1.id, undefined, {
        id: head.id,
        roleName: 'HEAD_TEACHER',
      } as any);
      assert.equal(ws.learners.find((l) => l.studentId === stTie1.id)?.rank, 1);
      assert.equal(ws.learners.find((l) => l.studentId === stTie2.id)?.rank, 1);
      assert.equal(ws.learners.find((l) => l.studentId === stZero.id)?.rank, 3);
      assert.equal(ws.learners.find((l) => l.studentId === stNoMarks.id)?.rank, null);
      assert.equal(ws.learners.find((l) => l.studentId === stPartialAbs.id)?.rank, null, 'Partial ABS learner must be unranked in class workspace');
      assert.equal(ws.learners.find((l) => l.studentId === stPartialAbs.id)?.scoresBySubject[subEng.id]?.isAbsent, true);
      assert.equal(ws.learners.find((l) => l.studentId === stAllAbs.id)?.rank, null);

      const diag = await ClassWorkspaceService.getLearnerDiagnostic(clsJss.id, stTie1.id, exam1.id, {
        id: head.id,
        roleName: 'HEAD_TEACHER',
      } as any);
      assert.equal(diag.studentProfile.rank, 1);
      assert.equal(diag.studentProfile.meanPct, 80);
      assert.equal(diag.subjectComparison.find((c) => c.subjectId === subMath.id)?.learnerExamMarks, 80);
      assert.ok(diag.examHistory.length >= 1, 'Expected at least 1 exam in learner diagnostic history');

      const absDiag = await ClassWorkspaceService.getLearnerDiagnostic(clsJss.id, stPartialAbs.id, exam1.id, {
        id: head.id,
        roleName: 'HEAD_TEACHER',
      } as any);
      assert.equal(absDiag.studentProfile.rank, null);
      assert.equal(absDiag.subjectComparison.find((c) => c.subjectId === subEng.id)?.isAbsent, true);

      const summative = await ClassWorkspaceService.getSummativeReports(
        clsJss.id,
        { id: head.id, roleName: 'HEAD_TEACHER' } as any,
        { termId: term3.id, examIds: [exam1.id] },
      );
      assert.equal(summative.learners.some((l) => l.id === stLateJoin.id), false, 'Late active joiner must not leak into historical exam roster');
      const partialSumRow = summative.learners.find((l) => l.id === stPartialAbs.id)?.rows.find((r) => r.subjectId === subEng.id);
      assert.equal(partialSumRow?.assessments[0]?.commentCode, 'ABS');
      assert.equal(partialSumRow?.assessments[0]?.isAbsent, true);

      // 3. DosService: Junior ME2 (44%, 5 pts) and ABS learners MUST NOT appear in remedial watchlist; excluded class absent
      const dosOv = await DosService.getExamAnalysis(exam1.id, undefined, {
        id: head.id,
        roleName: 'HEAD_TEACHER',
      } as any);
      assert.equal(dosOv.remedialWatchlist.some((r: any) => r.studentId === stZero.id), false, 'Junior ME2 (5 pts / 44%) must not be flagged remedial');
      assert.equal(dosOv.remedialWatchlist.some((r: any) => r.studentId === stAllAbs.id), false, 'All-ABS learner must not be flagged remedial');
      assert.equal(dosOv.classes.some((c: any) => c.classId === clsExcl.id), false, 'Term 3 excluded class must not appear in DoS overview');

      // 4. Safe SMS retry: never touch SUBMITTED or UNCONFIRMED; re-queue fixed SKIPPED items
      await db.insert(s.examResultSmsJobs).values({ examId: exam1.id, requestedBy: head.id, state: 'COMPLETED' });
      await db.insert(s.examResultSmsItems).values([
        { examId: exam1.id, studentId: stTie1.id, studentName: 'Tie One', classId: clsJss.id, className: clsJss.name, gradeOrder: 11, sequence: 0, guardianId: gValid.id, phone: '254712345678', message: 'sent', state: 'SUBMITTED', transactionId: 'tx-1' },
        { examId: exam1.id, studentId: stZero.id, studentName: 'MeTwo Learner', classId: clsJss.id, className: clsJss.name, gradeOrder: 11, sequence: 1, guardianId: gValid.id, phone: '254712345678', message: 'unconf', state: 'UNCONFIRMED', issue: 'Check provider' },
        { examId: exam1.id, studentId: stTie2.id, studentName: 'Tie Two', classId: clsJss.id, className: clsJss.name, gradeOrder: 11, sequence: 2, guardianId: gInvalid.id, phone: null, message: 'old', state: 'SKIPPED', issue: 'No valid primary guardian mobile' },
      ]);
      // Fix the guardian phone number and retry!
      await db.update(s.guardians).set({ phoneNumber: '0799887766' }).where(s.eq(s.guardians.id, gInvalid.id));
      const retryOutcome = await queueExamResultSms(exam1.id, head.id);
      assert.equal(retryOutcome.retriedCount, 1);

      const smsItems = await db.select().from(s.examResultSmsItems).where(s.eq(s.examResultSmsItems.examId, exam1.id));
      assert.equal(smsItems.find((i) => i.studentId === stTie1.id)?.state, 'SUBMITTED', 'SUBMITTED item must never be re-queued');
      assert.equal(smsItems.find((i) => i.studentId === stZero.id)?.state, 'UNCONFIRMED', 'UNCONFIRMED item must never be re-queued');
      assert.equal(smsItems.find((i) => i.studentId === stTie2.id)?.state, 'PENDING', 'Fixed SKIPPED item must be re-queued');
      assert.equal(smsItems.find((i) => i.studentId === stTie2.id)?.phone, '+254799887766');

      // 5. Lease SQL: if exam1 (older) holds an active lease, processExamResultSms MUST pick exam2 (newer QUEUED) instead of starving
      await db.execute(s.sql`UPDATE exam_result_sms_jobs SET state = 'RUNNING', lease_token = gen_random_uuid(), lease_until = now() + interval '5 minutes' WHERE exam_id = ${exam1.id}::uuid`);
      await db.insert(s.examResultSmsJobs).values({ examId: exam2.id, requestedBy: head.id, state: 'QUEUED' });
      const worked = await processExamResultSms();
      assert.equal(worked, true, 'Worker must advance unleased second job when earlier job holds active lease');
      const [job2] = await db.select().from(s.examResultSmsJobs).where(s.eq(s.examResultSmsJobs.examId, exam2.id));
      assert.equal(job2.state, 'RUNNING', 'Unleased queued job should transition to RUNNING');
      const exam2SmsItems = await db.select().from(s.examResultSmsItems).where(s.eq(s.examResultSmsItems.examId, exam2.id));
      const allAbsSms = exam2SmsItems.find((i) => i.studentId === stAllAbs.id);
      const partialAbsSms = exam2SmsItems.find((i) => i.studentId === stPartialAbs.id);
      assert.equal(allAbsSms?.state, 'SKIPPED');
      assert.equal(allAbsSms?.issue, 'Absent for all exam papers');
      assert.equal(partialAbsSms?.state, 'PENDING');
      assert.ok(partialAbsSms?.message?.includes('ABS'));
      assert.ok(partialAbsSms?.message?.includes('Partial (Unranked)'));
    } finally {
      (env as any).HOSTPINNACLE_API_KEY = savedApiKey;
      (env as any).HOSTPINNACLE_SENDER_ID = savedSenderId;
      if (examIds.length) {
        await db.delete(s.examResultSmsItems).where(s.inArray(s.examResultSmsItems.examId, examIds));
        await db.delete(s.examResultSmsJobs).where(s.inArray(s.examResultSmsJobs.examId, examIds));
        await db.delete(s.examScores).where(s.inArray(s.examScores.examId, examIds));
        await db.delete(s.examCandidateRosters).where(s.inArray(s.examCandidateRosters.examId, examIds));
        await db.delete(s.examinations).where(s.inArray(s.examinations.id, examIds));
      }
      if (termIds.length) await db.delete(s.academicTerms).where(s.inArray(s.academicTerms.id, termIds));
      if (studentIds.length) await db.delete(s.students).where(s.inArray(s.students.id, studentIds));
      if (guardianIds.length) await db.delete(s.guardians).where(s.inArray(s.guardians.id, guardianIds));
      if (classIds.length) await db.delete(s.classes).where(s.inArray(s.classes.id, classIds));
      if (subjectIds.length) await db.delete(s.subjects).where(s.inArray(s.subjects.id, subjectIds));
      if (userIds.length) await db.delete(s.users).where(s.inArray(s.users.id, userIds));
      for (const [key, fn] of saved) (db as any)[key] = fn;
      await client.end({ timeout: 2 });
      await releaseLock();
    }
  },
);
