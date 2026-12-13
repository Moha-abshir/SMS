import { measureSms } from '@school/shared/types';

interface SubjectResult {
  name: string;
  code: string;
  marks: number | null;
  grade: string;
}

interface LearnerResult {
  name: string;
  className: string;
  total: number;
  max: number;
  rank: number;
  rankedCount: number;
  subjects: SubjectResult[];
}

const gsmFriendly = (value: string) => value.normalize('NFKD')
  .replace(/\p{M}/gu, '')
  .replace(/[‘’]/g, "'")
  .replace(/[“”]/g, '"')
  .replace(/[–—]/g, '-');

export function formatExamResultSms(result: LearnerResult) {
  const trimmedCodes = result.subjects.map((subject) => subject.code.replace(/^(PPE|LP|UP|JSS)-/i, ''));
  const compactCodes = new Set(trimmedCodes.map((code) => code.toUpperCase())).size === trimmedCodes.length
    ? trimmedCodes : result.subjects.map((subject) => subject.code);
  const build = (labels: string[]) => [
    `${result.name} ${result.total}/${result.max}`,
    `${result.className} Pos ${result.rank}/${result.rankedCount}`,
    ...result.subjects.map((subject, index) => subject.marks === null
      ? `${labels[index]} NR` : `${labels[index]} ${subject.marks} ${subject.grade}`),
  ].join('\n');

  const full = build(result.subjects.map((subject) => subject.name));
  const compact = build(compactCodes);
  const variants = [full, compact, gsmFriendly(full), gsmFriendly(compact)];
  return variants.find((message) => measureSms(message).segments === 1)
    ?? variants.find((message) => measureSms(message).segments === 2)
    ?? null;
}
