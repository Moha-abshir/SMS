export function normalizeScorePct(
  marksObtained: number | string,
  maxMarks?: number | null,
): number {
  const raw =
    typeof marksObtained === 'number'
      ? marksObtained
      : parseFloat(String(marksObtained));
  if (!Number.isFinite(raw)) return 0;
  const max = typeof maxMarks === 'number' && Number.isFinite(maxMarks) && maxMarks > 0 ? maxMarks : 100;
  return +((raw / max) * 100).toFixed(1);
}

/**
 * Competition tie-ranking (1, 1, 3):
 * - Equal scores receive the same rank.
 * - The next distinct lower score receives `index + 1` (1-based sorted position).
 * - Items with `null` scores are unranked (`null`).
 */
export function assignCompetitionRanks<T>(
  items: T[],
  getScore: (item: T) => number | null,
): Map<T, number | null> {
  const ranks = new Map<T, number | null>();
  const scored: Array<{ item: T; score: number }> = [];

  for (const item of items) {
    const score = getScore(item);
    if (score === null || score === undefined || !Number.isFinite(score)) {
      ranks.set(item, null);
    } else {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  let currentRank = 1;
  for (let i = 0; i < scored.length; i++) {
    if (i > 0 && scored[i].score < scored[i - 1].score) {
      currentRank = i + 1;
    }
    ranks.set(scored[i].item, currentRank);
  }

  return ranks;
}

// Junior Secondary (Grades 7–9) 8-point CBC predicates (locked decision #4):
// 5–8 pts (ME2–EE1, >= 41%) = Proficient
// 1–4 pts (AE1–BE2, <= 40%) = Needs Attention
// 1–2 pts (BE1–BE2, <= 20%) = Remedial / BE
// 7–8 pts (EE2–EE1, >= 75%) = Exceeding Expectations
export const isJuniorProficient = (points: number): boolean => points >= 5;
export const isJuniorNeedsAttention = (points: number): boolean => points <= 4;
export const isJuniorRemedial = (points: number): boolean => points <= 2;
export const isJuniorExceeding = (points: number): boolean => points >= 7;
