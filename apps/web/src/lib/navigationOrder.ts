export type NavigationGroup =
  | 'School Administration'
  | 'Students'
  | 'Classes & Teaching'
  | 'Fees & Payments'
  | 'Finance & Reporting'
  | 'Communication'
  | 'Schoolwide Exams'
  | 'Class & Subject Exams'
  | 'Continuous Assessment';

export const DEFAULT_NAVIGATION_GROUP_ORDER: readonly NavigationGroup[] = [
  'School Administration',
  'Students',
  'Classes & Teaching',
  'Fees & Payments',
  'Finance & Reporting',
  'Communication',
  'Schoolwide Exams',
  'Class & Subject Exams',
  'Continuous Assessment',
];

const ROLE_NAVIGATION_GROUP_ORDER: Record<string, readonly NavigationGroup[]> = {
  HEAD_TEACHER: DEFAULT_NAVIGATION_GROUP_ORDER,
  DEPUTY_HEAD: [
    'Students',
    'Classes & Teaching',
    'School Administration',
    'Schoolwide Exams',
    'Class & Subject Exams',
    'Continuous Assessment',
    'Communication',
    'Fees & Payments',
    'Finance & Reporting',
  ],
  DEPUTY_HEAD_TEACHER: [
    'Students',
    'Classes & Teaching',
    'School Administration',
    'Schoolwide Exams',
    'Class & Subject Exams',
    'Continuous Assessment',
    'Communication',
    'Fees & Payments',
    'Finance & Reporting',
  ],
  DOS: [
    'Schoolwide Exams',
    'Class & Subject Exams',
    'Continuous Assessment',
    'Classes & Teaching',
    'Communication',
    'Students',
    'School Administration',
    'Fees & Payments',
    'Finance & Reporting',
  ],
  BURSAR: [
    'Fees & Payments',
    'Finance & Reporting',
    'Communication',
    'Classes & Teaching',
    'Class & Subject Exams',
    'Schoolwide Exams',
    'Continuous Assessment',
    'Students',
    'School Administration',
  ],
  SECRETARY: [
    'School Administration',
    'Fees & Payments',
    'Communication',
    'Students',
    'Classes & Teaching',
    'Class & Subject Exams',
    'Schoolwide Exams',
    'Continuous Assessment',
    'Finance & Reporting',
  ],
  TEACHER: [
    'Classes & Teaching',
    'Class & Subject Exams',
    'Schoolwide Exams',
    'Continuous Assessment',
    'Communication',
    'Students',
    'School Administration',
    'Fees & Payments',
    'Finance & Reporting',
  ],
};

export function getNavigationGroupOrder(
  roleName: string | undefined | null,
): readonly NavigationGroup[] {
  const key = String(roleName || '').toUpperCase();
  return ROLE_NAVIGATION_GROUP_ORDER[key] ?? ROLE_NAVIGATION_GROUP_ORDER.TEACHER;
}
