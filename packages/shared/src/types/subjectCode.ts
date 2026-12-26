import type { LevelCategory } from './index.js';

const LEVEL_CODE_PREFIX: Record<string, string> = {
  PPE: 'PPE',
  LOWER_PRIMARY: 'LP',
  PRIMARY: 'LP',
  UPPER_PRIMARY: 'UP',
  JUNIOR: 'JSS',
};

const CONNECTOR_WORDS = new Set(['and', 'of', 'the', 'for', 'in', 'to']);

const SECONDARY_FILLER_WORDS = new Set([
  ...CONNECTOR_WORDS,
  'activities',
  'activity',
  'studies',
  'study',
  'education',
  'skills',
]);

const FILLER_WORDS = new Set([
  ...SECONDARY_FILLER_WORDS,
  'language',
  'languages',
]);

const STEM_MAP: Record<string, string> = {
  mathematics: 'MATH',
  mathematical: 'MATH',
  english: 'ENG',
  kiswahili: 'KISW',
  environmental: 'ENV',
  science: 'SCI',
  technology: 'TECH',
  agriculture: 'AGRI',
  nutrition: 'NUT',
  social: 'SOC',
  creative: 'CREAT',
  arts: 'ARTS',
  sports: 'SPORT',
  integrated: 'INT',
  health: 'HLTH',
  hygiene: 'HYG',
  computer: 'COMP',
  computing: 'COMP',
  arabic: 'ARAB',
  french: 'FREN',
  history: 'HIST',
  geography: 'GEOG',
  biology: 'BIO',
  chemistry: 'CHEM',
  physics: 'PHYS',
  business: 'BUS',
  language: 'LANG',
  psychomotor: 'PSYCH',
  movement: 'MOV',
  quran: 'QUR',
  islamic: 'ISL',
  christian: 'CHR',
  hindu: 'HIN',
  pre: 'PRE',
  technical: 'TECH',
  home: 'HOME',
  music: 'MUS',
  coding: 'COD',
  robotics: 'ROB',
};

/**
 * Returns the canonical level prefix used in system-wide subject codes.
 */
export function getSubjectLevelPrefix(levelCategory: LevelCategory | string): string {
  const key = String(levelCategory || '').trim().toUpperCase();
  return LEVEL_CODE_PREFIX[key] || 'SUBJ';
}

function mapTokenStem(token: string, maxLen: number): string {
  const lower = token.toLowerCase();
  const mapped = STEM_MAP[lower];
  if (mapped) return mapped.slice(0, maxLen);
  return lower.replace(/[^a-z0-9]/g, '').slice(0, maxLen).toUpperCase();
}

function extractSubjectStem(name: string): string {
  const trimmed = String(name || '').trim();
  if (!trimmed) return 'SUBJ';

  // 1. Prefer explicit parenthetical acronym like "(IRE)" or "(PHE)"
  const acronymMatch = trimmed.match(/\(([A-Za-z0-9]{2,6})\)/);
  if (acronymMatch) {
    return acronymMatch[1].toUpperCase();
  }

  // 2. Tokenize alphanumeric words (splitting spaces, hyphens, punctuation)
  const rawTokens = trimmed
    .split(/[^A-Za-z0-9]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  let significant = rawTokens.filter((t) => !FILLER_WORDS.has(t.toLowerCase()));
  if (significant.length === 0) {
    significant = rawTokens.filter((t) => !SECONDARY_FILLER_WORDS.has(t.toLowerCase()));
  }
  if (significant.length === 0) {
    significant = rawTokens.filter((t) => !CONNECTOR_WORDS.has(t.toLowerCase()));
  }
  if (significant.length === 0) {
    return 'SUBJ';
  }

  if (significant.length === 1) {
    return mapTokenStem(significant[0], 8) || 'SUBJ';
  }

  const first = mapTokenStem(significant[0], 4);
  const second = mapTokenStem(significant[1], 4);
  const combined = `${first}${second}`;
  if (combined.length <= 8) return combined || 'SUBJ';

  return `${mapTokenStem(significant[0], 3)}${mapTokenStem(significant[1], 4)}`.slice(0, 8) || 'SUBJ';
}

/**
 * Generates a unique, level-prefixed subject code (e.g. PPE-MATH, LP-ENG, UP-SCITECH, JSS-PRETECH).
 * Always fits within the database `varchar(20)` column limit.
 */
export function generateSubjectCode(
  name: string,
  levelCategory: LevelCategory | string,
  existingCodes?: Iterable<string>,
): string {
  const prefix = getSubjectLevelPrefix(levelCategory);
  const stem = extractSubjectStem(name);
  const base = `${prefix}-${stem}`.slice(0, 16);

  if (!existingCodes) return base;

  const taken = new Set<string>();
  for (const code of existingCodes) {
    if (code) taken.add(String(code).trim().toUpperCase());
  }

  if (!taken.has(base.toUpperCase())) return base;

  let suffix = 2;
  while (suffix < 10000) {
    const suffixStr = String(suffix);
    const candidate = `${base.slice(0, 20 - suffixStr.length)}${suffixStr}`;
    if (!taken.has(candidate.toUpperCase())) return candidate;
    suffix++;
  }

  return base;
}
