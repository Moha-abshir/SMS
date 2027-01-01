export interface SchoolBrandLogos {
  logoUrl?: string | null;
  lowerLogoUrl?: string | null;
}

const LOWER_CLASS_NAME_PATTERN = /^(playgroup|pg|baby\s*class|pp\s*1|pp\s*2|pre[- ]?primary|grade\s*[123])\b/i;

/** Returns true for Pre-Primary (Playgroup, PP1, PP2) and Lower Primary (Grades 1–3). */
export function isLowerPrimaryOrPrePrimary(
  levelCategory?: string | null,
  className?: string | null,
): boolean {
  if (levelCategory) {
    return levelCategory === 'PPE' || levelCategory === 'LOWER_PRIMARY';
  }
  if (!className) return false;
  return LOWER_CLASS_NAME_PATTERN.test(className.trim());
}

/**
 * Selects the PP/LP logo for Pre-Primary and Lower Primary grades (falling back to the main logo if unset),
 * and keeps the Junior Secondary / main logo for Upper Primary, Junior Secondary, and general school branding.
 */
export function resolveSchoolLogo(
  school?: SchoolBrandLogos | null,
  levelCategory?: string | null,
  className?: string | null,
): string | null {
  if (isLowerPrimaryOrPrePrimary(levelCategory, className)) {
    return school?.lowerLogoUrl || school?.logoUrl || null;
  }
  return school?.logoUrl || null;
}
