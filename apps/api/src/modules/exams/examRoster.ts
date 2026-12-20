import { and, classes, eq, examCandidateRosters, examinations, inArray, isNull, lte, sql, students } from '@school/shared';
import { db } from '../../config/db.js';
import { isClassIncludedInExam } from './examScope.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const examCutoffs = sql`
  WITH exam_cutoffs AS (
    SELECT e.id, e.status, COALESCE(first_paper.starts_at, e.start_date::timestamp, t.end_date + interval '1 day') AS starts_at,
      COALESCE(first_paper.starts_at::date, e.start_date, t.end_date) AS cutoff
    FROM examinations e
    JOIN academic_terms t ON t.id = e.term_id
    LEFT JOIN LATERAL (
      SELECT min(p.session_date + CASE
        WHEN p.session_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]' THEN left(p.session_time, 5)::time
        ELSE time '00:00' END) AS starts_at
      FROM exam_sessions p WHERE p.exam_id = e.id AND p.deleted_at IS NULL
    ) first_paper ON true
    WHERE e.deleted_at IS NULL
  )
`;
const started = sql`status = 'LOCKED' OR (status = 'APPROVED' AND starts_at <= now() AT TIME ZONE 'Africa/Nairobi')`;

async function includedClassIdSet(tx: Transaction, examId: string): Promise<Set<string>> {
  const [examRow] = await tx
    .select({ excludedClassIds: examinations.excludedClassIds })
    .from(examinations)
    .where(and(eq(examinations.id, examId), isNull(examinations.deletedAt)));
  const excluded = examRow?.excludedClassIds ?? [];
  const allClasses = await tx
    .select({ id: classes.id, name: classes.name, numericOrder: classes.numericOrder })
    .from(classes)
    .where(isNull(classes.deletedAt));
  return new Set(allClasses.filter((cls) => isClassIncludedInExam(cls, excluded)).map((cls) => cls.id));
}

async function rosterCandidates(tx: Transaction, examId: string, forceCapture = false) {
  const includedIds = await includedClassIdSet(tx, examId);
  const read = () => tx.select({ candidates: examCandidateRosters.candidates })
    .from(examCandidateRosters).where(eq(examCandidateRosters.examId, examId));
  const [existing] = await read();
  if (existing) {
    return existing.candidates.filter((candidate) => includedIds.has(candidate.classId));
  }

  const [exam] = await tx.execute<{ cutoff: string; started: boolean }>(sql`
    ${examCutoffs}
    SELECT cutoff::text, (${started}) AS started FROM exam_cutoffs WHERE id = ${examId}::uuid
  `);
  if (!exam) throw new Error('Examination not found');

  const capture = forceCapture || exam.started;
  if (capture) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`exam-roster:${examId}`}, 0))`);
    const [captured] = await read();
    if (captured) {
      return captured.candidates.filter((candidate) => includedIds.has(candidate.classId));
    }
  }

  // Older exams predate snapshots. A recorded withdrawal after the cutoff
  // still leaves that learner eligible for the historical exam.
  const rawCandidates = await tx.select({ studentId: students.id, classId: students.classId })
    .from(students)
    .where(and(
      isNull(students.deletedAt),
      lte(students.admissionDate, exam.cutoff),
      capture
        ? sql`(${students.status} = 'ACTIVE' OR (${students.status} IN ('TRANSFERRED', 'EXPELLED', 'GRADUATED', 'PENDING_GRADUATION')
            AND (${students.updatedAt} AT TIME ZONE 'Africa/Nairobi')::date > ${exam.cutoff}::date))`
        : eq(students.status, 'ACTIVE'),
    ))
    .orderBy(students.id);
  const candidates = rawCandidates.filter((candidate) => includedIds.has(candidate.classId));

  if (capture) await tx.insert(examCandidateRosters).values({ examId, candidates });
  return candidates;
}

export async function getExamCandidates(examId: string) {
  return db.transaction((tx) => rosterCandidates(tx, examId));
}

export async function getExamRoster(examId: string, classId?: string, tx?: Transaction) {
  if (!tx) return db.transaction((transaction) => getExamRosterRows(transaction, examId, classId));
  return getExamRosterRows(tx, examId, classId);
}

async function getExamRosterRows(tx: Transaction, examId: string, classId?: string) {
  const candidates = await rosterCandidates(tx, examId);
  const classByStudent = new Map(candidates
    .filter((candidate) => !classId || candidate.classId === classId)
    .map((candidate) => [candidate.studentId, candidate.classId]));
  if (!classByStudent.size) return [];
  const learners = await tx.select().from(students)
    .where(inArray(students.id, [...classByStudent.keys()]))
    .orderBy(students.lastName, students.firstName, students.id);
  return learners.map((learner) => ({ ...learner, classId: classByStudent.get(learner.id)! }));
}

export async function captureStartedExamRosters(tx: Transaction) {
  const exams = await tx.execute<{ id: string }>(sql`
    ${examCutoffs}
    SELECT id FROM exam_cutoffs e
    WHERE (${started}) AND NOT EXISTS (SELECT 1 FROM exam_candidate_rosters r WHERE r.exam_id = e.id)
    ORDER BY id
  `);
  for (const { id } of exams) await rosterCandidates(tx, id);
}

export async function captureExamRoster(tx: Transaction, examId: string) {
  await rosterCandidates(tx, examId, true);
}
