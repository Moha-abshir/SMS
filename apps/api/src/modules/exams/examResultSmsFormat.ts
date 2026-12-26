import { measureSms } from '@school/shared/types';

interface SubjectResult {
  name: string;
  code: string;
  marks: number | null;
  grade: string;
  isAbsent?: boolean;
}

interface LearnerResult {
  examTitle?: string;
  name: string;
  className: string;
  total: number;
  max: number;
  rank: number | null;
  rankedCount: number;
  subjects: SubjectResult[];
}

const gsmFriendly = (value: string) => value.normalize('NFKD')
  .replace(/\p{M}/gu, '')
  .replace(/[‘’]/g, "'")
  .replace(/[“”]/g, '"')
  .replace(/[–—]/g, '-');

export function formatExamResultSms(result: LearnerResult) {
  const trimmedCodes = result.subjects.map((subject) => subject.code.replace(/^(PPE|PP|LP|UP|JSS)-/i, ''));
  const compactCodes = new Set(trimmedCodes.map((code) => code.toUpperCase())).size === trimmedCodes.length
    ? trimmedCodes : result.subjects.map((subject) => subject.code);
  const compactGrade = (grade: string) => grade.replace(/\/[A-Z]{2}\d$/, '');
  const build = (labels: string[], includeTitle: boolean, shortGrades: boolean) => [
    ...(includeTitle && result.examTitle ? [result.examTitle] : []),
    `${result.name} ${result.total}/${result.max}`,
    result.rank !== null ? `${result.className} Pos ${result.rank}/${result.rankedCount}` : `${result.className} Partial (Unranked)`,
    ...result.subjects.map((subject, index) => {
      if (subject.isAbsent) return `${labels[index]} ABS`;
      if (subject.marks === null) return `${labels[index]} NR`;
      const g = shortGrades ? compactGrade(subject.grade) : subject.grade;
      return `${labels[index]} ${subject.marks} ${g}`;
    }),
  ].join('\n');

  const fullNames = result.subjects.map((subject) => subject.name);
  const rawVariants = [
    build(fullNames, true, false),
    build(compactCodes, true, false),
    build(compactCodes, true, true),
    build(fullNames, false, false),
    build(compactCodes, false, false),
    build(compactCodes, false, true),
  ];
  const variants = [...rawVariants, ...rawVariants.map(gsmFriendly)];
  return variants.find((message) => measureSms(message).segments === 1)
    ?? variants.find((message) => measureSms(message).segments === 2)
    ?? null;
}
