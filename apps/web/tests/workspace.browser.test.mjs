import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

// These tests use synthetic API responses. They never need a database, login,
// email provider, or a real session token. Run after the web production build.
const root = fileURLToPath(new URL('..', import.meta.url));
const origin = 'http://127.0.0.1:4174';
let server;
let browser;
const exam = {
  id: 'exam-1',
  title: 'Term examination',
  status: 'APPROVED',
  startDate: '2026-11-23',
  endDate: '2026-11-27',
  scheduleConfig: {
    dailyStartTime: '08:00',
    dailyEndTime: '16:00',
    breaks: [{ name: 'Tea', startTime: '10:30', endTime: '11:00' }],
  },
};
const cls = {
  id: 'class-1',
  name: 'Grade 7',
  levelCategory: 'JUNIOR',
  numericOrder: 10,
};
const term = { year: 2026, termNumber: 3 };
const paper = {
  subjectId: 'subject-1',
  subjectName: 'Mathematics',
  subjectCode: 'MATH',
  status: 'DRAFT',
};
const sheet = {
  examination: exam,
  class: cls,
  subject: { id: paper.subjectId, name: paper.subjectName },
  status: 'DRAFT',
  canEdit: true,
  isJunior: true,
  scores: [
    {
      studentId: 'learner-1',
      fullName: 'Aisha Review',
      gender: 'FEMALE',
      marksObtained: 70,
      maxMarks: 100,
      juniorPoints: 6,
      cbcRubricLevel: null,
      teacherRemarks: '',
    },
  ],
  summary: {
    totalStudents: 1,
    scoredStudents: 1,
    averageMark: 70,
    highestMark: 70,
    lowestMark: 70,
  },
};

before(async () => {
  server = spawn(
    process.execPath,
    [
      fileURLToPath(
        new URL('./bin/vite.js', import.meta.resolve('vite/package.json')),
      ),
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      '4174',
      '--strictPort',
    ],
    { cwd: root, stdio: 'pipe' },
  );
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      if ((await fetch(origin)).ok) break;
    } catch {}
    if (server.exitCode !== null)
      throw new Error(
        'The test preview could not start. Build the web app first.',
      );
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (attempt === 99)
      throw new Error('The test preview did not become ready.');
  }
  browser = await chromium.launch({
    executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined,
    headless: true,
  });
});
after(async () => {
  await browser?.close();
  server?.kill('SIGTERM');
});

async function workspace(role = 'TEACHER', width = 390, roleField = 'roleName') {
  const context = await browser.newContext({
    viewport: { width, height: 844 },
    serviceWorkers: 'block',
  });
  await context.addInitScript(({roleName,roleField}) => {
    if (!location.protocol.startsWith('http')) return;
    localStorage.setItem(
      'auth_user',
      JSON.stringify({
        id: 'test-user',
        firstName: 'Review',
        lastName: 'Teacher',
        [roleField]:roleName,
      }),
    );
    localStorage.setItem('auth_token', 'browser-fixture-only');
  }, {roleName:role,roleField});
  await context.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    let data = [];
    if (path === '/api/settings/public' || path === '/api/settings')
      data = { schoolName: 'Review school', currentAcademicYear: 2026 };
    if(path === '/api/finance/current-period')data={id:'term-one',year:2026,termNumber:1,schoolName:'Review school'};
    if(path === '/api/finance/carry-forward')data={items:[],total:0};
    if (path === '/api/teacher/workstation')
      data = {
        classTeacher: { ...cls, classId: cls.id, className: cls.name },
        subjectAllocations: [],
      };
    if (path === '/api/exams') data = [{ exam, term }];
    if (path === '/api/exams/my-invigilation') data = { exam: null, assignments: [] };
    if (path === '/api/admissions/classes' || path === '/api/timetable/classes')
      data = [cls];
    const timetableConfig = {
      academicYear: 2026,
      term: 3,
      schoolDays: ['MONDAY'],
      startTime: '08:00',
      endTime: '12:00',
      lessonDurationMinutes: 40,
      breaks: [],
    };
    if (path === '/api/timetable/config') data = timetableConfig;
    if (path === '/api/timetable/teachers')
      data = [{ id: 'test-user', firstName: 'Review', lastName: 'Teacher' }];
    if (path === '/api/timetable/status')
      data = {
        isReady: true,
        totalRequired: 1,
        totalAllocated: 1,
        missing: [],
        unqualified: [],
      };
    if (path === '/api/timetable/teachers/test-user')
      data = {
        teacher: { id: 'test-user' },
        academicYear: 2026,
        term: 3,
        config: timetableConfig,
        periodsGrid: {},
        slots: [],
      };
    if (path === '/api/mark-submissions/classes-overview')
      data = [{ class: cls, papers: [paper] }];
    if (path === '/api/mark-submissions/entry-sheet') data = sheet;
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data }),
    });
  });
  const page = await context.newPage();
  return { context, page };
}

for (const width of [390, 1366])
  test(`cold navigation displays its loading state before code arrives (${width}px)`, async () => {
    const { context, page } = await workspace('HEAD_TEACHER', width);
    let release;
    const hold = new Promise((resolve) => {
      release = resolve;
    });
    try {
      await page.goto(origin + '/letters');
      await page
        .getByRole('heading', { name: 'Official Letters', exact: true })
        .waitFor();
      await page.route('**/assets/SettingsView-*.js', async (route) => {
        await hold;
        await route.continue().catch(() => {});
      });
      if (width < 1024)
        await page
          .getByRole('button', { name: 'Toggle navigation menu' })
          .click();
      await page
        .getByRole('link', { name: 'School Settings', exact: true })
        .click();
      await page
        .getByRole('status', { name: 'Loading content' })
        .waitFor({ timeout: 1500 });
      assert.equal(new URL(page.url()).pathname, '/settings');
      if (width < 1024)
        await page
          .getByRole('button', { name: 'Toggle navigation menu' })
          .click();
      await page
        .getByRole('link', { name: 'Staff Management', exact: true })
        .waitFor({ state: 'visible' });
    } finally {
      release();
      await context.close();
    }
  });

for (const width of [390, 1366]) {
  test(`school sidebar groups student and fee pages and opens the active branch (${width}px)`, async () => {
    const { context, page } = await workspace('HEAD_TEACHER', width);
    const open = async () => {
      if (width < 1024) await page.getByRole('button', { name: 'Toggle navigation menu' }).click();
    };
    try {
      await page.goto(origin + '/learner-balances');
      await open();
      const nav = page.getByRole('navigation', { name: 'Workspaces' });
      const students = nav.getByRole('button', { name: 'Students', exact: true });
      const fees = nav.getByRole('button', { name: 'Fees & Payments', exact: true });
      const balanceLink = nav.getByRole('link', { name: 'Learner Balances', exact: true });
      await balanceLink.waitFor();
      assert.equal(await fees.getAttribute('aria-expanded'), 'true');
      assert.equal(await balanceLink.getAttribute('aria-current'), 'page');
      assert.equal(await students.getAttribute('aria-expanded'), 'false');
      assert.equal(await nav.getByRole('link', { name: 'Admissions & Students', exact: true }).count(), 0);
      await students.click();
      const admissions = nav.getByRole('link', { name: 'Admissions & Students', exact: true });
      await admissions.waitFor();
      const group = await students.getAttribute('aria-controls');
      assert.equal(await nav.locator(`#${group}`).getByRole('link', { name: 'Learner Balances', exact: true }).count(), 0);
      await admissions.click();
      await page.waitForURL('**/admissions');
      await open();
      await nav.locator('a[href="/admissions"][aria-current="page"]').waitFor();
      await students.click();
      await admissions.waitFor({ state: 'hidden' });
    } finally {
      await context.close();
    }
  });
}

async function sidebarGroup(nav, name) {
  const button = nav.getByRole('button', { name, exact: true });
  if (await button.getAttribute('aria-expanded') === 'false') await button.click();
  return nav.locator(`#${await button.getAttribute('aria-controls')}`);
}

test('the Head Teacher previews and confirms year-end promotion', async () => {
  const { context, page } = await workspace('HEAD_TEACHER', 390);
  const review = {
    fromYear: 2026, toYear: 2027, nextTermStarts: '2027-01-08', blockers: [],
    futureAdmissions: 0, staffingGaps: ['Playgroup'], token: 'a'.repeat(64),
    groups: [
      { classId: 'grade-8', className: 'Grade 8', destinationName: 'Grade 9', teacherName: 'Review Teacher', learners: 2, leavingSchool: false },
      { classId: 'grade-9', className: 'Grade 9', destinationName: null, teacherName: null, learners: 2, leavingSchool: true },
    ],
    graduationSummary: {
      clearedCount: 1,
      unpaidCount: 1,
      unpaidLearners: [
        {
          id: 'unpaid-1',
          fullName: 'Omar Balance',
          assessmentNumber: 'A00999',
          guardianName: 'Amina Parent',
          guardianPhone: '0712000111',
          outstandingBalance: '2500.00',
        },
      ],
    },
  };
  let submitted;
  try {
    await page.route('**/api/academic-terms/year-end-promotion', route => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { success: true, data: review } });
      submitted = route.request().postDataJSON();
      return route.fulfill({ json: { success: true, data: { promoted: 2, graduated: 1, pendingGraduation: 1, toYear: 2027 } } });
    });
    await page.goto(origin + '/settings');
    await page.getByRole('button', { name: 'Year-end promotion', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Year-end promotion' });
    await dialog.getByText('Grade 8 → Grade 9').waitFor();
    await dialog.getByText(/1 Grade 9 learner cleared & ready to graduate/).waitFor();
    await dialog.getByText(/1 with outstanding fees/).waitFor();
    await dialog.getByText('Omar Balance', { exact: true }).waitFor();
    const promote = dialog.getByRole('button', { name: 'Promote now' });
    assert(await promote.isDisabled());
    await dialog.getByRole('checkbox').check();
    assert.equal(await promote.isDisabled(), false);
    await promote.click();
    await page.getByText('2 promoted, 1 graduated, 1 held pending graduation fee clearance. Term 1, 2027 is now current.').waitFor();
    assert.deepEqual(submitted, { fromYear: 2026, token: review.token });
  } finally {
    await context.close();
  }
});

test('the Head Teacher reviews term-end items before switching the current term', async () => {
  const { context, page } = await workspace('HEAD_TEACHER', 390);
  const from = { id: 'term-1', year: 2026, termNumber: 1, startDate: '2026-01-01', endDate: '2026-04-30' };
  const to = { id: 'term-2', year: 2026, termNumber: 2, startDate: '2026-05-01', endDate: '2026-08-31' };
  const review = {
    from, to, beforeOutgoingEnds: false, beforeIncomingStarts: false,
    missedRegisters: [{ classId: cls.id, className: cls.name, date: '2026-04-29' }],
    openExams: [{ id: exam.id, title: exam.title, status: 'APPROVED' }],
    pendingCarryForwards: 1,
    requiresReason: true,
    reviewToken: 'a'.repeat(64),
  };
  let confirmation;
  try {
    await page.route('**/api/academic-terms?year=2026', route => route.fulfill({
      json: { success: true, data: [{ ...from, isCurrent: !confirmation }, { ...to, isCurrent: !!confirmation }] },
    }));
    await page.route('**/api/academic-terms/term-2/transition-review', route => route.fulfill({
      json: { success: true, data: review },
    }));
    await page.route('**/api/academic-terms/term-2', route => {
      assert.equal(route.request().method(), 'PUT');
      confirmation = route.request().postDataJSON();
      return route.fulfill({ json: { success: true, data: { ...to, isCurrent: true } } });
    });
    await page.goto(origin + '/settings');
    await page.getByRole('button', { name: 'Review transition' }).click();
    const dialog = page.getByRole('dialog', { name: 'Review term transition' });
    await dialog.getByText('Term 2, 2026', { exact: true }).waitFor();
    const confirm = dialog.getByRole('button', { name: 'Confirm term switch' });
    assert(await confirm.isDisabled());
    assert.equal(confirmation, undefined);
    assert.equal(await dialog.getByRole('link', { name: 'Review 1 pending request' }).getAttribute('href'), '/learner-balances?tab=carry');
    await dialog.getByLabel('Reason for proceeding').fill('Follow up on Friday.');
    await confirm.click();
    await page.getByRole('row', { name: /Term 2/ }).getByText('Active Term', { exact: true }).waitFor();
    assert.deepEqual(confirmation, { isCurrent: true, reviewToken: review.reviewToken, reason: 'Follow up on Friday.' });
  } finally {
    await context.close();
  }
});

test('Director of Studies sidebar follows the exam workflow and keeps teaching and CATs together in their own groups', async () => {
  const { context, page } = await workspace('DOS', 1366);
  try {
    await page.route('**/api/cats/teacher-allocations', route => route.fulfill({
      json: { success: true, data: { activeTerm: term, allocations: [] } },
    }));
    await page.goto(origin + '/marks-entry');
    const nav = page.getByRole('navigation', { name: 'Workspaces' });
    const schoolwideExams = await sidebarGroup(nav, 'Schoolwide Exams');
    const classExams = await sidebarGroup(nav, 'Class & Subject Exams');
    await classExams.getByRole('link', { name: 'Marksheet Entry', exact: true }).waitFor();
    const hrefs = group => group.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href')));
    assert.deepEqual(await hrefs(schoolwideExams), [
      '/exams', '/marking-allocations', '/mark-review', '/school-subject-results', '/school-results',
    ]);
    assert.deepEqual(await hrefs(classExams), [
      '/marks-entry', '/class-exam-progress', '/class-performance', '/student-reports',
    ]);
    assert.deepEqual(await hrefs(await sidebarGroup(nav, 'Classes & Teaching')), [
      '/timetable', '/class-register', '/my-learners',
    ]);
    const cats = await sidebarGroup(nav, 'Continuous Assessment');
    assert.deepEqual(await hrefs(cats), ['/cat-entry', '/cat-performance']);
    await cats.getByRole('link', { name: 'CAT Marksheet Entry', exact: true }).click();
    await page.getByRole('heading', { name: 'CAT Marksheet Entry', exact: true }).waitFor();
    assert.equal(await nav.locator('a[aria-current="page"]').getAttribute('href'), '/cat-entry');
    await page.goBack();
    await page.getByRole('heading', { name: 'Subject Marksheet Entry', exact: true }).waitFor();
    assert.equal(await nav.locator('a[aria-current="page"]').getAttribute('href'), '/marks-entry');
    await page.goto(origin + `/exam-timetables?examId=${exam.id}`);
    await page.waitForURL(origin + `/exams?examId=${exam.id}`);
    await page.getByRole('heading', { name: 'Exam Timetabling', exact: true }).waitFor();
  } finally {
    await context.close();
  }
});

test('published exam timetables show the teacher’s current duties and disappear after conclusion', async () => {
  const { context, page } = await workspace('TEACHER', 1366);
  let currentExam = { id: exam.id, title: exam.title };
  const duty = {
    id: 'assignment-1',
    subjectName: 'Mathematics',
    className: 'Grade 7',
    sessionDate: '2026-11-23',
    sessionTime: '08:30 - 09:30',
  };
  try {
    await page.route('**/api/exams?publishedOnly=true', route => route.fulfill({
      json: { success: true, data: currentExam ? [{ exam: currentExam, term }] : [] },
    }));
    await page.route('**/api/exams/my-invigilation', route => route.fulfill({
      json: {
        success: true,
        data: { exam: currentExam, assignments: currentExam?.id === exam.id ? [duty] : [] },
      },
    }));
    await page.goto(origin + '/exam-timetables?examId=previous-exam');
    await page.getByRole('tab', { name: /My Invigilation Duties/ }).click();
    const assignments = page.getByRole('region', { name: 'Invigilation assignments' });
    await assignments.getByRole('heading', { name: exam.title, exact: true }).waitFor();
    await assignments.getByText('Mathematics · Grade 7').waitFor();
    await assignments.getByText(/08:30 - 09:30 EAT/).waitFor();
    assert.equal(await assignments.getByRole('listitem').count(), 1);
    assert.equal(await assignments.getByRole('combobox').count(), 0);

    currentExam = null;
    await page.evaluate(() => window.dispatchEvent(new Event('exam-invigilation')));
    await page.waitForURL('**/overview');
    const nav = page.getByRole('navigation', { name: 'Workspaces' });
    const exams = await sidebarGroup(nav, 'Class & Subject Exams');
    assert.equal(await exams.getByRole('link', { name: 'Published Exam Timetables' }).count(), 0);

    currentExam = { id: 'new-exam', title: 'New published examination' };
    await page.evaluate(() => window.dispatchEvent(new Event('exam-invigilation')));
    await exams.getByRole('link', { name: 'Published Exam Timetables' }).click();
    await page.getByRole('tab', { name: /My Invigilation Duties/ }).click();
    await assignments.getByRole('heading', { name: currentExam.title, exact: true }).waitFor();
    await assignments.getByText('You have no invigilation assignments for this examination.').waitFor();
  } finally {
    await context.close();
  }
});

test('head teacher sees only their assigned class in exam progress from the mobile sidebar', async () => {
  const { context, page } = await workspace('HEAD_TEACHER');
  const otherClass = { ...cls, id: 'class-2', name: 'Grade 8' };
  try {
    await page.route('**/api/mark-submissions/classes-overview?*', route => {
      assert.equal(new URL(route.request().url()).searchParams.get('classId'), cls.id);
      return route.fulfill({
        json: { success: true, data: [
          { class: cls, papers: [{ ...paper, status: 'SUBMITTED' }] },
          { class: otherClass, papers: [{ ...paper, subjectName: 'Science' }] },
        ] },
      });
    });
    await page.goto(origin + '/marks-entry');
    await page.getByRole('button', { name: 'Toggle navigation menu' }).click();
    const nav = page.getByRole('navigation', { name: 'Workspaces' });
    const exams = await sidebarGroup(nav, 'Class & Subject Exams');
    await exams.getByRole('link', { name: /^Class Exam Progress/ }).click();
    const overview = page.getByRole('region', { name: 'Class submission overview' });
    await overview.getByText(cls.name, { exact: true }).waitFor();
    await page.getByText('Mathematics', { exact: true }).waitFor();
    assert.equal(await page.getByRole('combobox', { name: 'Class', exact: true }).count(), 0);
    assert.equal(await page.getByText('Science', { exact: true }).count(), 0);
    await overview.getByRole('combobox', { name: 'Examination', exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally {
    await context.close();
  }
});

test('marksheet first open renders learner rows, and a failed request can be retried', async () => {
  const { context, page } = await workspace();
  try {
    await page.route('**/api/mark-submissions/classes-overview?*', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [{ class: cls, papers: [{ ...paper, status: 'SUBMITTED' }] }],
        }),
      }),
    );
    await page.goto(origin + '/class-exam-progress');
    await page
      .getByRole('button', { name: 'Review marks', exact: true })
      .click();
    await page.getByText('Aisha Review', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    const pattern = '**/api/mark-submissions/entry-sheet?*';
    await page.route(pattern, (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          success: false,
          message: 'Temporary fixture outage',
        }),
      }),
    );
    await page
      .getByRole('button', { name: 'Review marks', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Try again', exact: true })
      .waitFor();
    assert.equal(
      await page.getByText('Aisha Review', { exact: true }).count(),
      0,
    );
    await page.unroute(pattern);
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await page.getByText('Aisha Review', { exact: true }).waitFor();
  } finally {
    await context.close();
  }
});

test('a malformed timetable payload displays an error instead of an empty schedule', async () => {
  const { context, page } = await workspace('DOS');
  try {
    await page.route('**/api/exams/*/sessions?*', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: { unexpected: 'payload' },
        }),
      }),
    );
    await page.goto(origin + '/exams');
    await page
      .getByRole('button', { name: 'Try again', exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole('heading', {
          name: 'No papers scheduled for this class',
          exact: true,
        })
        .count(),
      0,
    );
  } finally {
    await context.close();
  }
});

test('teaching timetable resolves the active term and requests the schedule once', async () => {
  const { context, page } = await workspace();
  const requests = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/timetable/teachers/test-user')
      requests.push(url);
  });
  try {
    const loaded = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
        '/api/timetable/teachers/test-user',
    );
    await page.goto(origin + '/timetable');
    await loaded;
    await page.waitForLoadState('networkidle');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].searchParams.get('term'), '3');
    assert.equal(requests[0].searchParams.get('academicYear'), '2026');
  } finally {
    await context.close();
  }
});

test('weekly timetable prints its schedule in an isolated landscape document', async () => {
  const { context, page } = await workspace();
  try {
    await page.route('**/api/timetable/teachers/test-user?**', (route) =>
      route.fulfill({
        json: {
          success: true,
          data: {
            academicYear: 2026,
            term: 3,
            config: { schoolDays: ['MONDAY'] },
            periodsGrid: {
              MONDAY: [{ periodIndex: 1, startTime: '08:00', endTime: '08:40' }],
            },
            slots: [{
              id: 'period-1',
              dayOfWeek: 'MONDAY',
              periodIndex: 1,
              startTime: '08:00',
              endTime: '08:40',
              subjectName: 'Mathematics',
              className: 'Grade 7',
            }],
          },
        },
      }),
    );
    await page.goto(origin + '/timetable');
    await page.getByRole('button', { name: 'A4 Print Preview' }).click();
    await page.evaluate(() => {
      window.print = () => { window.printedWorkspace = true; };
      const append = document.body.appendChild;
      document.body.appendChild = function (element) {
        const result = append.call(this, element);
        if (element instanceof HTMLIFrameElement) {
          element.contentWindow.print = () => {
            const sheet = element.contentDocument;
            window.printedSheet = {
              text: sheet.body.textContent,
              controls: sheet.querySelectorAll('button, nav, #root').length,
              pageRule: Array.from(sheet.querySelectorAll('style'), (style) => style.textContent)
                .find((css) => css.includes('@page')),
            };
            element.contentWindow.dispatchEvent(new Event('afterprint'));
          };
        }
        return result;
      };
    });
    await page.getByRole('button', { name: 'Print Timetable' }).click();
    await page.waitForFunction(() => window.printedSheet || window.printedWorkspace);
    const print = await page.evaluate(() => ({
      sheet: window.printedSheet,
      printedWorkspace: window.printedWorkspace,
      framePresent: Boolean(document.getElementById('sms-print-iframe')),
    }));
    assert.equal(print.printedWorkspace, undefined);
    assert.equal(print.framePresent, false);
    assert.match(print.sheet.text, /MONDAY.*Mathematics.*Grade 7/s);
    assert.equal(print.sheet.controls, 0);
    assert.match(print.sheet.pageRule, /size: A4 landscape; margin: 0/);
  } finally {
    await context.close();
  }
});

test('a failed examiner metadata request shows an error and supports retry', async () => {
  const { context, page } = await workspace('DOS');
  const pattern = '**/api/staff*';
  try {
    await page.route(pattern, (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          success: false,
          message: 'Staff directory unavailable',
        }),
      }),
    );
    await page.goto(origin + '/marking-allocations');
    await page
      .getByRole('button', { name: 'Try again', exact: true })
      .waitFor();
    await page.unroute(pattern);
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await page
      .getByRole('button', { name: 'Try again', exact: true })
      .waitFor({ state: 'hidden' });
  } finally {
    await context.close();
  }
});

test('the CAT search and create controls fit a tablet viewport', async () => {
  const { context, page } = await workspace('TEACHER', 768);
  try {
    await page.route('**/api/cats/teacher-allocations*', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            activeTerm: term,
            allocations: [
              {
                classId: 'grade-3',
                className: 'Grade 3',
                subjectId: paper.subjectId,
                subjectName: 'Mathematics Activities',
                subjectCode: 'MATH',
                totalStudents: 1,
                runningCatAverage: null,
                cats: [],
              },
            ],
          },
        }),
      }),
    );
    await page.route('**/api/cats', (route) => {
      assert.equal(route.request().postDataJSON().catNumber, 5);
      return route.fulfill({ json: { success: true, data: { id: 'new-cat' } } });
    });
    await page.route('**/api/cats/new-cat/marksheet', (route) => route.fulfill({ json: { success: true, data: {
      cat: { id: 'new-cat', className: 'Grade 3', subjectName: 'Mathematics Activities', catNumber: 5, maxMarks: 100 },
      learners: [{ studentId: 'learner-1', fullName: 'Aisha Review', marksObtained: null, remarks: '' }],
    } } }));
    await page.goto(origin + '/marks-entry?assessment=cat');
    await page.waitForURL('**/cat-entry');
    await page.getByRole('button', { name: 'New CAT', exact: true }).click();
    await page.getByRole('combobox', { name: /^CAT number/i }).selectOption('5');
    await page.getByRole('button', { name: 'Create CAT', exact: true }).click();
    await page.getByText('Aisha Review', { exact: true }).waitFor();
    assert.equal(await page.getByTitle('Print Marksheet').count(), 0);
    assert.equal(await page.getByText('NORMALIZED %', { exact: true }).count(), 0);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
  } finally {
    await context.close();
  }
});

test('a Friday paper can move to the morning only after an explicit valid time choice', async () => {
  const { context, page } = await workspace('DOS');
  let paper = {
    session: {
      id: 'paper-1',
      examId: exam.id,
      classId: cls.id,
      sessionDate: '2026-11-27',
      sessionTime: '14:30 - 15:15',
      durationMinutes: 45,
    },
    subject: { id: 'subject-1', name: 'Mathematics', code: 'MATH' },
  };
  const writes = [];
  try {
    await page.route('**/api/exams', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [{ exam: { ...exam, status: 'DRAFT' }, term }] }),
      }),
    );
    await page.route('**/api/exams/*/sessions?*', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [paper] }),
      }),
    );
    await page.route('**/api/exams/sessions/paper-1', (route) => {
      const body = route.request().postDataJSON();
      writes.push(body);
      paper = { ...paper, session: { ...paper.session, ...body } };
      return route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: paper.session }),
      });
    });
    await page.goto(origin + '/exams');
    await page
      .getByRole('button', { name: /Change date or time for Mathematics/i })
      .click();
    await page.getByLabel('Paper start time', { exact: true }).fill('10:15');
    assert.equal(
      await page
        .getByRole('button', { name: 'Save date & time', exact: true })
        .isDisabled(),
      true,
    );
    assert.equal(writes.length, 0);
    await page.getByLabel('Paper start time', { exact: true }).fill('08:00');
    assert.equal(writes.length, 0);
    await page
      .getByRole('button', { name: 'Save date & time', exact: true })
      .click();
    await page.getByText('08:00 - 08:45', { exact: true }).waitFor();
    assert.deepEqual(writes, [
      { sessionDate: '2026-11-27', sessionTime: '08:00 - 08:45' },
    ]);
  } finally {
    await context.close();
  }
});

test('concluded examinations have no reactivation or publishing controls', async () => {
  const { context, page } = await workspace('DOS');
  try {
    await page.route('**/api/exams', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [{ exam: { ...exam, status: 'LOCKED' }, term }],
        }),
      }),
    );
    await page.goto(origin + '/exams');
    await page.getByText('Deployed', { exact: true }).waitFor();
    assert.equal(
      await page
        .getByRole('button', { name: /Reactivate|Return to draft|^Publish$/i })
        .count(),
      0,
    );
    await page
      .getByRole('button', { name: 'New exam', exact: true })
      .waitFor();
  } finally {
    await context.close();
  }
});

function catReport() {
  const classId = 'grade-3',
    common = {
      classId,
      className: 'Grade 3',
      subjectId: 'math',
      subjectName: 'Mathematics',
      subjectCode: 'MATH',
      enrolled: 3,
    };
  const a = {
    ...common,
    id: 'cat-1',
    catNumber: 1,
    maxMarks: 50,
    mean: 25,
    scored: 2,
    missing: 1,
    needsSupport: 1,
    lowest: 0,
    highest: 50,
  };
  const b = {
    ...common,
    id: 'cat-2',
    catNumber: 2,
    maxMarks: 100,
    mean: 70,
    scored: 2,
    missing: 1,
    needsSupport: 1,
    lowest: 40,
    highest: 100,
  };
  const c = {
    ...common,
    id: 'cat-3',
    subjectId: 'science',
    subjectName: 'Science',
    catNumber: 1,
    maxMarks: 100,
    mean: 80,
    scored: 1,
    missing: 2,
    needsSupport: 0,
    lowest: 80,
    highest: 80,
  };
  return {
    terms: [{ id: 'term-1', year: 2026, termNumber: 3, isCurrent: true }],
    selectedTerm: { id: 'term-1' },
    filters: {
      classes: [{ id: classId, name: 'Grade 3' }],
      subjects: [
        { id: 'math', name: 'Mathematics', code: 'MATH' },
        { id: 'science', name: 'Science', code: 'SCI' },
      ],
      catNumbers: [1, 2],
    },
    summary: {
      enrolled: 3,
      assessments: 3,
      scored: 5,
      expected: 9,
      mean: 54,
      learnersAssessed: 2,
      needsSupport: 1,
      invalidScoreCount: 0,
    },
    grades: [
      {
        id: classId,
        name: 'Grade 3',
        mean: 54,
        assessments: 3,
        enrolled: 3,
        scored: 5,
        expected: 9,
        needsSupport: 1,
      },
    ],
    subjects: [
      {
        ...common,
        subjectId: 'science',
        subjectName: 'Science',
        mean: 80,
        scored: 1,
        missing: 2,
        needsSupport: 0,
        assessments: 1,
      },
      {
        ...common,
        mean: 47.5,
        scored: 4,
        missing: 2,
        needsSupport: 1,
        assessments: 2,
      },
    ],
    assessments: [a, b, c],
    supportLearners: [
      {
        studentId: 'learner-1',
        fullName: 'Aisha Review',
        classId,
        className: 'Grade 3',
        admissionNumber: 'A1',
        mean: 20,
        concerns: [
          {
            catId: 'cat-1',
            subjectName: 'Mathematics',
            catNumber: 1,
            percentage: 0,
          },
          {
            catId: 'cat-2',
            subjectName: 'Mathematics',
            catNumber: 2,
            percentage: 40,
          },
        ],
      },
    ],
  };
}
for (const width of [390, 768, 1366])
  test(`CAT analysis and learner results fit ${width}px and keep zero separate from missing`, async () => {
    const { context, page } = await workspace('DOS', width);
    const report = { ...catReport(), scope: 'SCHOOL', subjectLearners: [
      { studentId: 'learner-1', fullName: 'Aisha Review', assessmentNumber: 'A1', earned: 40, possible: 150, percentage: 26.67,
        results: [{ catId: 'cat-1', catNumber: 1, maxMarks: 50, marks: 0 }, { catId: 'cat-2', catNumber: 2, maxMarks: 100, marks: 40 }] },
      { studentId: 'learner-3', fullName: 'Caroline Review', assessmentNumber: 'A3', earned: 0, possible: 0, percentage: null,
        results: [{ catId: 'cat-1', catNumber: 1, maxMarks: 50, marks: null }] },
    ] };
    try {
      await page.route('**/api/cats/performance?*', (route) =>
        route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({ success: true, data: report }),
        }),
      );
      await page.route('**/api/cats/cat-1/marksheet*', (route) =>
        route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: {
              cat: { id: 'cat-1', maxMarks: 50 },
              learners: [
                {
                  studentId: 'learner-1',
                  fullName: 'Aisha Review',
                  marksObtained: 0,
                  percentage: 0,
                  rubric: 'BE',
                },
                {
                  studentId: 'learner-2',
                  fullName: 'Bilal Review',
                  marksObtained: 25,
                  percentage: 50,
                  rubric: 'ME',
                },
                {
                  studentId: 'learner-3',
                  fullName: 'Caroline Review',
                  marksObtained: null,
                  percentage: null,
                  rubric: null,
                },
              ],
            },
          }),
        }),
      );
      await page.goto(origin + '/cat-performance');
      await page
        .getByRole('heading', { name: 'CAT Performance', exact: true })
        .waitFor();
      assert.equal(await page.getByText('Mathematics', { exact: true }).count(), 0);
      await page.getByRole('button', { name: /^Grade 3/ }).click();
      await page.getByRole('button', { name: /^Mathematics/ }).click();
      await page.getByText('40 / 150', { exact: false }).waitFor();
      await page.getByRole('button', { name: 'Individual CATs', exact: true }).click();
      await page
        .getByRole('button', { name: 'View learners', exact: true })
        .first()
        .click();
      await page.getByText('0 / 50', { exact: true }).waitFor();
      await page
        .getByLabel('Filter CAT learner results', { exact: true })
        .selectOption('MISSING');
      await page.getByText('Caroline Review', { exact: true }).waitFor();
      assert.equal(
        await page.getByText('Aisha Review', { exact: true }).count(),
        0,
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page
        .getByRole('button', { name: 'Close dialog', exact: true })
        .click();
      await page.getByLabel('CAT learning area').selectOption('');
      await page.getByText('47.5%', { exact: true }).waitFor();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
    } finally {
      await context.close();
    }
  });

test('CAT performance failures have a retry instead of fabricated empty results', async () => {
  const { context, page } = await workspace('DOS');
  const pattern = '**/api/cats/performance?*';
  try {
    await page.route(pattern, (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          success: false,
          message: 'Temporary CAT outage',
        }),
      }),
    );
    await page.goto(origin + '/cat-performance');
    await page
      .getByRole('button', { name: 'Try again', exact: true })
      .waitFor();
    await page.unroute(pattern);
    await page.route(pattern, (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { ...catReport(), scope: 'SCHOOL' } }),
      }),
    );
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await page.getByRole('button', { name: /^Grade 3/ }).waitFor();
  } finally {
    await context.close();
  }
});

test('older timetables require confirmed hours and breaks before a paper is edited', async () => {
  const { context, page } = await workspace('DOS');
  let stored = { ...exam, status: 'DRAFT', scheduleConfig: null };
  const writes = [];
  try {
    await page.route('**/api/exams', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [{ exam: stored, term }] }),
      }),
    );
    await page.route('**/api/exams/exam-1', (route) => {
      const body = route.request().postDataJSON();
      writes.push(body);
      stored = { ...stored, ...body };
      return route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: stored }),
      });
    });
    await page.route('**/api/exams/*/sessions?*', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              session: {
                id: 'paper-old',
                examId: exam.id,
                classId: cls.id,
                sessionDate: '2026-11-27',
                sessionTime: '14:30 - 15:15',
                durationMinutes: 45,
              },
              subject: { name: 'Mathematics' },
            },
          ],
        }),
      }),
    );
    await page.goto(origin + '/exams');
    await page
      .getByRole('button', { name: /Change date or time for Mathematics/i })
      .click();
    await page
      .getByRole('heading', { name: 'Examination hours & breaks', exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole('button', { name: 'Save examination hours', exact: true })
        .isDisabled(),
      true,
    );
    assert.equal(writes.length, 0);
    await page.getByRole('checkbox').check();
    await page
      .getByRole('button', { name: 'Save examination hours', exact: true })
      .click();
    await page
      .getByRole('button', { name: /Change date or time for Mathematics/i })
      .waitFor();
    await page
      .getByRole('button', { name: /Change date or time for Mathematics/i })
      .click();
    await page.getByLabel('Paper start time', { exact: true }).waitFor();
    assert.equal(writes.length, 1);
  } finally {
    await context.close();
  }
});

function personalSubjectReport() {
  return {
    selectedExam: { ...exam, status: 'LOCKED' },
    examsList: [{ ...exam, status: 'LOCKED' }],
    selectedClass: { ...cls, levelCategory: 'UPPER_PRIMARY', isJunior: false },
    selectedSubject: { id: 'phe', name: 'Physical & Health Education (PHE)' },
    teacherAllocations: [
      {
        allocationId: 'class-1:phe',
        classId: cls.id,
        subjectId: 'phe',
        className: 'Grade 6',
        subjectName: 'Physical & Health Education (PHE)',
        subjectCode: 'PHE',
        averageScore: 75,
        rubricOrPointsLabel: 'ME',
        deltaScore: null,
        totalSat: 1,
        proficiencyRate: 100,
      },
    ],
    subjectMetrics: {
      totalSat: 1,
      totalEnrolled: 1,
      averageScore: 75,
      deltaScore: null,
      proficiencyRate: 100,
      remedialCount: 0,
      submissionStatus: 'LOCKED',
      rubricDistribution: { EE: 1 },
      rubricPercentages: { EE: 100 },
    },
    studentsMarksheet: [
      {
        studentId: 'learner-1',
        studentName: 'Aisha Review',
        assessmentNumber: 'KNEC-12345',
        marksObtained: 75,
        rank: 1,
        deltaRank: null,
        deltaMarks: null,
        rubric: 'EE',
        rubricLabel: 'Exceeding expectations',
        remarks: 'Good progress',
        isPending: false,
        isAbsent: false,
      },
    ],
  };
}

for (const width of [390, 768, 1366]) {
  test(`personal subject results show assessment numbers and fit ${width}px`, async () => {
    const { context, page } = await workspace('DEPUTY_HEAD', width);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      await page.route('**/api/dos/subject-performance?*', (route) =>
        route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: personalSubjectReport(),
          }),
        }),
      );
      await page.goto(origin + '/subject-performance');
      await page
        .getByText('KNEC-12345', { exact: true })
        .filter({ visible: true })
        .waitFor();
      if (process.env.UI_REVIEW_DIR)
        await page.screenshot({
          path: `${process.env.UI_REVIEW_DIR}/subject-results-${width}.png`,
          fullPage: true,
        });
      await page
        .getByRole('searchbox', { name: 'Search learner or assessment number' })
        .fill('KNEC-12345');
      await page
        .getByText('Aisha Review', { exact: true })
        .filter({ visible: true })
        .waitFor();
      assert.equal(await page.getByText('Adm:', { exact: false }).count(), 0);
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}

for (const role of ['HEAD_TEACHER', 'DEPUTY_HEAD']) {
  test(`${role} has no CAT performance navigation or direct-page access`, async () => {
    const { context, page } = await workspace(role, 1366);
    try {
      await page.route('**/api/cats/performance?*', (route) => route.fulfill({
        status: 403, json: { success: false, message: 'CAT performance access requires an assignment.' },
      }));
      await page.goto(origin + '/cat-performance');
      await page
        .getByRole('heading', { name: 'Permission Denied', exact: true })
        .waitFor();
      assert.equal(await page.locator('a[href="/cat-performance"]').count(), 0);
    } finally {
      await context.close();
    }
  });
}

test('subject teachers can open their scoped CAT report', async () => {
  const { context, page } = await workspace('TEACHER');
  try {
    await page.route('**/api/cats/performance?*', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: { ...catReport(), scope: 'SUBJECT_TEACHER' },
        }),
      }),
    );
    await page.goto(origin + '/cat-performance');
    await page
      .getByText('Follow CAT results for the subjects and classes you teach.', {
        exact: true,
      })
      .waitFor();
    await page.getByRole('button', { name: /^Mathematics/ }).click();
    await page.getByRole('button', { name: 'Individual CATs' }).click();
    await page.getByRole('button', { name: 'View learners', exact: true }).first().waitFor();
  } finally {
    await context.close();
  }
});

test('the marksheet closed warning follows the selected examination', async () => {
  const { context, page } = await workspace('DEPUTY_HEAD', 1366);
  try {
    await page.route('**/api/exams?publishedOnly=true', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            { exam, term },
            {
              exam: {
                ...exam,
                id: 'closed-exam',
                title: 'Previous examination',
                status: 'LOCKED',
              },
              term,
            },
          ],
        }),
      }),
    );
    await page.goto(origin + '/marks-entry');
    await page.locator('select').first().waitFor();
    assert.equal(
      await page
        .getByText('Examination Score Entry Closed', { exact: true })
        .count(),
      0,
    );
    await page.locator('select').first().selectOption('closed-exam');
    await page
      .getByText(
        'Results for this examination have been deployed. Its marksheets are read-only.',
        { exact: false },
      )
      .waitFor();
    await page.locator('select').first().selectOption(exam.id);
    await page
      .getByText('Examination Score Entry Closed', { exact: true })
      .waitFor({ state: 'hidden' });
  } finally {
    await context.close();
  }
});

test('the exam timetable print preview uses white paper in dark mode', async () => {
  const { context, page } = await workspace('DOS', 1366);
  try {
    await context.addInitScript(() => localStorage.setItem('sms_theme', 'dark'));
    await page.route('**/api/exams/exam-1/sessions?*', (route) =>
      route.fulfill({
        json: {
          success: true,
          data: [{
            session: {
              id: 'session-1',
              examId: exam.id,
              classId: cls.id,
              sessionDate: exam.startDate,
              sessionTime: '08:00 - 09:00',
              durationMinutes: 60,
            },
            subject: { name: paper.subjectName, code: paper.subjectCode },
          }],
        },
      }),
    );
    await page.goto(origin + '/exams');
    await page.getByRole('button', { name: 'Print', exact: true }).click();

    assert.equal(await page.locator('html.dark').count(), 1);
    const preview = page.locator('#printable-exam-timetable-sheet');
    await preview.getByRole('cell', { name: /Mathematics/ }).waitFor();
    assert.equal(
      await preview.evaluate((el) => getComputedStyle(el).backgroundColor),
      'rgb(255, 255, 255)',
    );
    assert.equal(
      await preview.getByRole('heading').evaluate((el) => getComputedStyle(el).color),
      'rgb(0, 0, 0)',
    );
    assert.equal(
      await preview.getByText('Class Invigilator:', { exact: true })
        .evaluate((el) => getComputedStyle(el).color),
      'rgb(64, 64, 64)',
    );
  } finally {
    await context.close();
  }
});

test('conclusion waits for publication and class forwarding', async () => {
  const { context: dosContext, page: dosPage } = await workspace('DOS', 768);
  try {
    await dosPage.goto(origin + '/exams');
    await dosPage.getByRole('heading', { name: 'Exam Timetabling', exact: true }).waitFor();
    assert.equal(
      await dosPage.getByRole('button', { name: 'Conclude examination', exact: true }).count(),
      0,
    );
  } finally {
    await dosContext.close();
  }

  const { context, page } = await workspace('DEPUTY_HEAD', 768);
  let allowed = false;
  try {
    await page.route('**/api/exams/exam-1/deploy-readiness', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            canDeploy: allowed,
            canConclude: allowed,
            pendingClassIds: allowed ? [] : ['class-1'],
            reason: allowed
              ? 'All class marksheets have been forwarded to the Deputy Head.'
              : 'Waiting for 1 class marksheet(s) to be forwarded to the Deputy Head.',
          },
        }),
      }),
    );
    await page.goto(origin + '/mark-review');
    const deployBtn = page.getByRole('button', { name: 'Deploy Results', exact: true });
    await deployBtn.waitFor();
    assert(await deployBtn.isDisabled());
    allowed = true;
    await page
      .getByRole('button', { name: 'Refresh exam mark review', exact: true })
      .click();
    await page.waitForFunction(() => {
      const btn = [...document.querySelectorAll('button')].find(
        (el) => el.textContent?.trim() === 'Deploy Results',
      );
      return Boolean(btn && !btn.disabled);
    });
    assert(await deployBtn.isEnabled());
  } finally {
    await context.close();
  }
});

for (const theme of ['light', 'dark']) {
  test(`assessment-number admission field follows grade selection in ${theme} mode`, async () => {
    const { context, page } = await workspace('HEAD_TEACHER', 390);
    try {
      await context.addInitScript((mode) => localStorage.setItem('sms_theme', mode), theme);
      await page.route('**/api/admissions/classes', (route) =>
        route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: [
              {
                id: 'grade3',
                name: 'Grade 3',
                numericOrder: 6,
                levelCategory: 'LOWER_PRIMARY',
              },
              {
                id: 'grade4',
                name: 'Grade 4',
                numericOrder: 7,
                levelCategory: 'UPPER_PRIMARY',
              },
              {
                id: 'grade5',
                name: 'Grade 5',
                numericOrder: 8,
                levelCategory: 'UPPER_PRIMARY',
              },
            ],
          }),
        }),
      );
      await page.goto(origin + '/admissions');
      await page
        .getByRole('button', { name: 'New Learner Admission', exact: true })
        .click();
      assert.equal(await page.getByPlaceholder('e.g. 26701004012').count(), 0);
      await page
        .getByRole('button', { name: '-- Select Placement --', exact: false })
        .click();
      await page.getByRole('button', { name: 'Grade 4', exact: false }).click();
      const assessment = page.getByRole('textbox', { name: 'KNEC Assessment Number' });
      await assessment.waitFor();
      assert.equal(await assessment.getAttribute('required'), '');
      assert.equal(await assessment.evaluate((input) => input === document.activeElement), true);
      const outline = await assessment.evaluate((input) => {
        const { outlineWidth, outlineStyle, outlineColor } = getComputedStyle(input);
        return { outlineWidth, outlineStyle, outlineColor };
      });
      assert.equal(outline.outlineWidth, '1px');
      assert.equal(outline.outlineStyle, 'solid');
      assert.notEqual(outline.outlineColor, 'rgba(0, 0, 0, 0)');
      await page.getByRole('button', { name: 'Grade 4', exact: false }).click();
      await page.getByRole('button', { name: 'Grade 5', exact: false }).press('Enter');
      assert.equal(await assessment.evaluate((input) => input === document.activeElement), true);
      await page.getByPlaceholder('Search class placement...').waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'Grade 5', exact: false }).click();
      await page.getByRole('button', { name: 'Grade 3', exact: false }).click();
      await assessment.waitFor({ state: 'hidden' });
    } finally {
      await context.close();
    }
  });
}

test('self-contained class teachers can explicitly forward their completed class', async () => {
  const { context, page } = await workspace('TEACHER', 390);
  const lower = {
    id: 'pp1',
    name: 'PP1',
    numericOrder: 2,
    levelCategory: 'PPE',
  };
  let forwarded = false;
  try {
    await page.route('**/api/teacher/workstation', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            classTeacher: {
              ...lower,
              classId: lower.id,
              className: lower.name,
            },
            subjectAllocations: [],
          },
        }),
      }),
    );
    await page.route('**/api/mark-submissions/classes-overview?*', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              class: lower,
              papers: [
                {
                  ...paper,
                  status: forwarded ? 'LOCKED' : 'SUBMITTED',
                  forwardedToDeputyAt: forwarded
                    ? '2026-11-22T08:00:00Z'
                    : null,
                },
              ],
            },
          ],
        }),
      }),
    );
    await page.route(
      '**/api/mark-submissions/classes/pp1/submit-to-deputy',
      (route) => {
        assert.equal(route.request().method(), 'PUT');
        assert.deepEqual(route.request().postDataJSON(), { examId: exam.id });
        forwarded = true;
        return route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({ success: true, data: [] }),
        });
      },
    );
    await page.goto(origin + '/class-exam-progress');
    const forward = page.getByRole('button', {
      name: 'Forward to Deputy Head',
      exact: true,
    });
    await page.getByText('Ready to forward', { exact: true }).waitFor();
    assert(await forward.isEnabled());
    await forward.click();
    await page
      .getByRole('button', { name: 'Confirm & forward', exact: true })
      .click();
    await page.getByText('Locked', { exact: true }).first().waitFor();
    assert(forwarded);
    await forward.waitFor({ state: 'detached' });
  } finally {
    await context.close();
  }
});

async function financeWorkspace(role = 'BURSAR', width = 390) {
  const setup = await workspace(role, width);
  const { page } = setup;
  const requests = [];
  const summary = {
    academicYear: 2026,
    termNumber: 1,
    totalCollected: 100,
    totalBilled: 200,
    totalPaidFromBills: 100,
    totalOutstanding: 100,
    totalCredits: 0,
    totalWaivers: 0,
    totalTransactions: 1,
    methodBreakdown: { CASH: { count: 1, total: 100 } },
    recentPayments: [],
  };
  const learner = {
    student: {
      id: 'learner-finance',
      firstName: 'Aisha',
      lastName: 'Finance',
      assessmentNumber: 'KNEC-FIN',
    },
    class: { name: 'Grade 6' },
    guardian: { fullName: 'Parent Finance' },
  };
  await page.route('**/api/bursar/options', route=>route.fulfill({json:{success:true,data:{school:{schoolName:'Review school',currentAcademicYear:2026},classes:[],categories:[],terms:[{id:'term-one',year:2026,termNumber:1,isCurrent:true},{id:'term-two',year:2026,termNumber:2}]}}}));
  await page.route('**/api/finance/**', (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    let data = {};
    if (url.pathname.endsWith('/summary')) data = summary;
    if (url.pathname.endsWith('/current-period')) data = { id: 'term-two', year: 2026, termNumber: 2 };
    if (url.pathname.endsWith('/learners')) data = [learner];
    if (url.pathname.endsWith('/statement')) data={student:{id:learner.student.id,fullName:'Aisha Finance',className:'Grade 6'},period:{academicYear:Number(url.searchParams.get('academicYear')),termNumber:Number(url.searchParams.get('termNumber')) || null},account:{billCount:1,expectedAmount:'200.00',paidAmount:'100.00',arrearsBroughtForward:'0.00',advanceBroughtForward:'0.00',outstanding:'100.00',advanceForNextTerm:'0.00'},summary:{totalBalance:100,ledgerReconciles:true},ledger:[],bills:[],payments:[]};
    if (url.pathname.endsWith('/billing-preview'))
      data = {
        eligible: 2,
        alreadyBilled: 2,
        newBills: 0,
        totalNewAmount: '0.00',
        missingFeeClasses: [],
        canGenerate: true,
      };
    if (url.pathname.endsWith('/reconciliation'))
      data = { mismatchCount: 0, unlinkedPayments: 0, items: [], limit: 50 };
    if (url.pathname.endsWith('/payments')) {
      const offset = Number(url.searchParams.get('offset') || 0),
        search = url.searchParams.get('search');
      data = {
        items: [
          {
            id: `payment-${offset}`,
            receiptNumber: search ? 'REC-MATCH' : `REC-PAGE-${offset}`,
            amountPaid: '100.00',
            paymentMethod: 'CASH',
            studentFirstName: 'Aisha',
            studentLastName: 'Finance',
            className: 'Grade 6',
            paymentDate: '2026-11-22T08:00:00Z',
            paidBy: 'Parent',
            recordedByFirstName: 'Bursar',
            recordedByLastName: 'Review',
          },
        ],
        total: search ? 1 : 51,
        limit: 25,
        offset,
      };
    }
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data }),
    });
  });
  await page.route('**/api/admissions/students', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: [learner] }),
    }),
  );
  return { ...setup, requests, learner };
}

for (const width of [390, 768, 1366])
  test(`finance filters and paginated ledger fit ${width}px`, async () => {
    const { context, page, requests } = await financeWorkspace('BURSAR', width);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      if (width === 1366) await context.addInitScript(() => localStorage.setItem('sms_theme', 'dark'));
      await page.goto(origin + '/finance');
      await page.getByText('REC-PAGE-0', { exact: true }).waitFor();
      assert.equal(await page.getByLabel('Finance term', { exact: true }).inputValue(), '2');
      assert.equal(await page.getByRole('button', { name: 'Financial Summary', exact: true }).count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Fee Statements', exact: true }).count(), 0);
      assert.equal(await page.getByRole('main').getByRole('link', { name: 'Record Fee Payment', exact: true }).count(), 0);
      assert.ok(!requests.some((url) => /\/(summary|reconciliation)$/.test(url.pathname)));
      if (process.env.UI_REVIEW_DIR) {
        await page.screenshot({
          path: `${process.env.UI_REVIEW_DIR}/finance-${width}.png`,
          fullPage: true,
        });
      }
      await page
        .getByRole('button', { name: 'Next payments', exact: true })
        .click();
      await page.getByText('REC-PAGE-25', { exact: true }).waitFor();
      await page
        .getByRole('searchbox', { name: 'Find payment' })
        .fill('match');
      await page.getByText('REC-MATCH', { exact: true }).waitFor();
      assert(requests.some((url) => url.searchParams.get('offset') === '25'));
      assert(
        requests.some(
          (url) =>
            url.searchParams.get('search') === 'match' &&
            url.searchParams.get('offset') === '0',
        ),
      );
      await page.getByLabel('Finance term', { exact: true }).selectOption('3');
      await page.getByText('REC-MATCH', { exact: true }).waitFor();
      assert(
        requests.some(
          (url) =>
            url.pathname.endsWith('/payments') &&
            url.searchParams.get('termNumber') === '3',
        ),
      );
      assert.equal(await page.getByRole('button', { name: /reversal/i }).count(), 0);
      assert.ok(!requests.some((url) => url.pathname.includes('/reversals')));
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });

test('head teacher saves fees without approval and bursar remains read-only', async () => {
  for (const width of [390, 768, 1366]) for (const role of ['BURSAR', 'HEAD_TEACHER']) {
    const { context, page } = await workspace(role, width);
    const approvals = [], writes = [];
    try {
      const rate = {
        id: 'rate-one',
        termId: 'term-one',
        levelCategory: 'PPE',
        totalAmount: '6000.00',
        className: null,
      };
      const cell = {
        id: 'rate-one',
        termId: 'term-one',
        amount: 6000,
        approved: false,
      };
      await page.route(/\/api\/fee-structures(?:\?.*)?$/, (route) =>
        route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: {
              year: 2026,
              terms: [{ id: 'term-one', year: 2026, termNumber: 1 }],
              savedRates: [rate],
              matrix: [
                {
                  levelCategory: 'PPE',
                  title: 'Pre-Primary',
                  term1: cell,
                  term2: {
                    id: null,
                    termId: null,
                    amount: null,
                    approved: false,
                  },
                  term3: {
                    id: null,
                    termId: null,
                    amount: null,
                    approved: false,
                  },
                },
              ],
            },
          }),
        }),
      );
      await page.route('**/api/fee-structures/batch', route => {
        writes.push(route.request().postDataJSON());
        rate.totalAmount = '6200.00'; cell.amount = 6200;
        return route.fulfill({json:{success:true,data:[]}});
      });
      await page.route(
        '**/api/fee-structures/terms/term-one/approve',
        (route) => {
          approvals.push(route.request().postDataJSON());
          return route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({ success: true, data: [] }),
          });
        },
      );
      await page.goto(origin + '/fee-structures');
      await page
        .getByLabel('Pre-Primary Term 1 fee', { exact: true })
        .waitFor();
      const approve = page.getByRole('button', {
        name: 'Review & approve Term 1',
        exact: true,
      });
      assert.equal(await page.getByLabel('Fee academic year', {exact:true}).count(),0);
      assert.equal(await page.getByText(/Needs approval|^Approved$/).count(),0);
      assert.deepEqual(approvals,[]);
      if (role === 'BURSAR') {
        assert.equal(await approve.count(), 0);
        assert.equal(await page.getByRole('spinbutton').count(),0);


        assert.equal(await page.getByRole('button',{name:'Save fee changes',exact:true}).count(),0);
        assert.deepEqual(writes,[]);
      } else {
        await page.getByLabel('Pre-Primary Term 1 fee',{exact:true}).fill('6200');
        await page.getByRole('button',{name:'Save fee changes',exact:true}).click();
        await page.getByRole('button',{name:'Confirm & save fees',exact:true}).click();
        await page.getByText('Fee changes saved. Current term balances updated automatically.',{exact:true}).waitFor();
        assert.deepEqual(writes,[{updates:[{id:'rate-one',totalAmount:'6200'}]}]);
        assert.equal(await approve.count(), 0);

      }
      if(process.env.UI_REVIEW_DIR)await page.screenshot({path:`${process.env.UI_REVIEW_DIR}/fee-structures-${role}-${width}.png`,fullPage:true});
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    } finally {
      await context.close();
    }
  }
});

test('finance has no manual bill generation step', async () => {
  const { context, page } = await financeWorkspace();
  const writes = [];
  try {
    await page.route('**/api/finance/billing', (route) => {
      writes.push(route.request().method());
      return route.fulfill({ json: { success: true, data: {} } });
    });
    await page.goto(origin + '/finance?section=checks');
    await page
      .getByRole('heading', { name: 'Internal balance checks', exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole('button', { name: 'Review term bills', exact: true })
        .count(),
      0,
    );
    assert.equal(
      await page
        .getByRole('button', { name: 'Confirm bill generation', exact: true })
        .count(),
      0,
    );
    assert.deepEqual(writes, []);
  } finally {
    await context.close();
  }
});

test('finance failures show retry states without inventing zero balances or missing rates', async () => {
  const { context, page } = await financeWorkspace();
  try {
    const pattern = '**/api/finance/reconciliation?*';
    await page.route(pattern, (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          success: false,
          message: 'Internal balance checks temporarily unavailable',
        }),
      }),
    );
    await page.goto(origin + '/finance?section=checks');
    await page
      .getByText('Internal balance checks temporarily unavailable', { exact: true })
      .waitFor();
    assert.equal(await page.getByText('Collected', { exact: true }).count(), 0);
    await page.unroute(pattern);
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await page.getByText('0 bill mismatch(es)', { exact: false }).waitFor();
    await page.route(/\/api\/fee-structures(?:\?.*)?$/, (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          success: false,
          message: 'Fee schedules temporarily unavailable',
        }),
      }),
    );
    await page.goto(origin + '/fee-structures');
    await page
      .getByText('Fee schedules temporarily unavailable', { exact: true })
      .waitFor();
    assert.equal(
      await page.getByText('Term not configured.', { exact: true }).count(),
      0,
    );
    assert.equal(
      await page.getByPlaceholder('Enter an explicit amount').count(),
      0,
    );
  } finally {
    await context.close();
  }
});

async function bursarWorkspace(role = 'BURSAR', width = 390) {
  const setup = await workspace(role, width, 'role');
  const opts = {
    classes: [
      { id: 'class-1', name: 'Grade 6', levelCategory: 'UPPER_PRIMARY' },
    ],
    categories: [{ id: 'category-1', name: 'Stationery' }, { id: 'miscellaneous', name: 'Miscellaneous' }],
    terms: [
      { id: 'term-1', year: 2026, termNumber: 1, isCurrent: true },
      { id: 'term-2', year: 2026, termNumber: 2, isCurrent: false },
    ],
    school: { schoolName: 'Test Academy', currentAcademicYear: 2026 },
  };
  const report = {
    collections: '200.00',
    otherIncome: '50.00',
    totalIncome: '250.00',
    totalExpenses: '75.00',
    netPosition: '175.00',
    cashCollections: '200.00',
    daily: [{ date: '2026-01-15', amount: '200.00', count: 1 }],
    methods: [{ method: 'CASH', amount: '200.00', count: 1 }],
    expenseCategories: [{ category: 'Stationery', amount: '75.00', count: 1 }],
    outstanding: { outstanding: '100.00', credits: '20.00', learners: 1 },
    basis: 'Recorded income less expenses.',
  };
  await setup.page.route('**/api/bursar/**', (route) => {
    const url = new URL(route.request().url());
    let data = { items: [], total: 0 };
    if (url.pathname.endsWith('/options')) data = opts;
    if (url.pathname.endsWith('/expenses') || url.pathname.endsWith('/income'))
      data = { ...data, period: { id: 'term-two', year: 2026, termNumber: 2 } };
    if (url.pathname.endsWith('/outstanding-fees/classes'))
      data = {
        period: { id: 'term-one', year: 2026, termNumber: 1 },
        classes: [{ ...opts.classes[0], learners: 3, withPayment: 2, full: 1, partial: 1, unpaid: 1, review: 0, collected: '500.00' }],
        collected: '500.00',
        expected: '900.00',
        missingRates: 0,
      };
    if (url.pathname.endsWith('/reports')) data = report;
    if (url.pathname.endsWith('/dashboard'))
      data = {
        ...report,
        today: '200.00',
        week: '200.00',
        month: '200.00',
        paymentsToday: 1,
        recentPayments: [],
        recentExpenses: [],
      };
    if (url.pathname.endsWith('/balances'))
      data = {
        period:{id:'term-one',year:2026,termNumber:1},
        items: [
          {
            id: 'learner-1',
            learnerName: 'Aisha Finance',
            assessmentNumber: 'KNEC-123',
            classId: 'class-1',
            className: 'Grade 6',
            guardianName: 'Parent Finance',
            expected: '300.00',
            paid: '200.00',
            outstanding: '100.00',
            credit: '0.00',
            status: 'ACTIVE',
            billCount: 1, balanceComplete:true,billPending:false,arrearsBroughtForward:'0.00',advanceBroughtForward:'0.00',advanceForNextTerm:'0.00',
          },
        ],
        total: 1,
      };
    return route.fulfill({ json: { success: true, data } });
  });
  return setup;
}
test('Head Teacher has read-only access to Finance and Reporting pages and keeps fee navigation', async () => {
  const { context, page } = await bursarWorkspace('HEAD_TEACHER', 1366);
  try {
    for (const [path, heading] of [
      ['/expenses', 'Expenses'],
      ['/other-income', 'Non-Fee Income'],
      ['/financial-reports', 'Financial Reports'],
      ['/finance-audit', 'Finance Audit'],
    ]) {
      await page.goto(origin + path);
      await page.getByRole('heading', { name: heading, exact: true, level: 1 }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Record expense', exact: true }).count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Record income', exact: true }).count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Manage categories', exact: true }).count(), 0);
    }
    const nav = page.getByRole('navigation', { name: 'Workspaces' });
    const feesGroup = nav.getByRole('button', { name: 'Fees & Payments', exact: true });
    await feesGroup.waitFor();
    await nav.getByRole('button', { name: 'Finance & Reporting', exact: true }).waitFor();
    await feesGroup.click();
    await nav.getByRole('link', { name: 'Learner Balances', exact: true }).click();
    await page.getByRole('heading', { name: 'Learner Balances', exact: true }).waitFor();
    await page.getByRole('table').getByText('KNEC-123', { exact: true }).waitFor();
  } finally {
    await context.close();
  }
});
test('Staff invitations show occupied office seats and keep teaching subjects visible', async () => {
  const { context, page } = await workspace('HEAD_TEACHER', 390);
  try {
    const roles = [
      { id: 'secretary', name: 'SECRETARY' },
      { id: 'bursar', name: 'BURSAR' },
      { id: 'dos', name: 'DOS' },
    ];
    await page.route('**/api/staff/roles', route => route.fulfill({ json: { success: true, data: roles } }));
    await page.route('**/api/staff', route => route.fulfill({ json: { success: true, data: [
      { id: 'existing', firstName: 'Grace', lastName: 'Office', roleName: 'SECRETARY', roleId: 'secretary', isActive: true },
    ] } }));
    await page.route('**/api/subjects', route => route.fulfill({ json: { success: true, data: [
      { id: 'math', name: 'Math', code: 'MATH', levelCategory: 'JUNIOR' },
    ] } }));
    await page.goto(origin + '/staff');
    await page.getByRole('button', { name: 'Invite Staff', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Invite New Staff' });
    await dialog.getByRole('button', { name: '-- Select a role --', exact: true }).click();
    const occupied = dialog.getByRole('button', { name: /Secretary.*Revoke their role first/ });
    await occupied.waitFor();
    assert.equal(await occupied.isDisabled(), true);
    await dialog.getByRole('button', { name: 'Bursar', exact: true }).click();
    await dialog.getByText('Subjects Qualified to Teach', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Bursar', exact: true }).click();
    await dialog.getByRole('button', { name: 'Director of Studies', exact: true }).click();
    await dialog.getByText('Subjects Qualified to Teach', { exact: true }).waitFor();
  } finally {
    await context.close();
  }
});

test('staff invitation recovers a saved record after the response is aborted', async () => {
  const { context, page } = await workspace('HEAD_TEACHER', 1366);
  const invite = {
    id: 'invite-1', firstName: 'Grace', lastName: 'Office', email: 'grace@example.test',
    roleName: 'TEACHER', roleId: 'teacher', isInvitation: true,
    invitationStatus: 'PENDING', emailDeliveryStatus: 'UNCONFIRMED',
  };
  let submissions = 0;
  try {
    await page.route('**/api/staff/roles', route => route.fulfill({ json: { success: true, data: [
      { id: invite.roleId, name: invite.roleName },
    ] } }));
    await page.route('**/api/subjects', route => route.fulfill({ json: { success: true, data: [
      { id: 'math', name: 'Math', code: 'MATH', levelCategory: 'JUNIOR' },
    ] } }));
    await page.route('**/api/staff', route => route.fulfill({
      json: { success: true, data: submissions ? [invite] : [] },
    }));
    await page.route('**/api/staff/invitations', async route => {
      assert.equal(route.request().method(), 'POST');
      const payload = route.request().postDataJSON();
      assert.equal(payload.email, invite.email);
      assert.equal(payload.tscNumber, '');
      assert.deepEqual(payload.subjectIds, ['math']);
      assert.equal(payload.salaryPaymentDay, 31);
      submissions++;
      await route.abort('aborted');
    });

    await page.goto(origin + '/staff');
    await page.getByRole('button', { name: 'Invite Staff', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Invite New Staff' });
    const field = label => dialog.getByText(label, { exact: true }).locator('..').getByRole('textbox');
    await field('First Name *').fill(invite.firstName);
    await field('Last Name *').fill(invite.lastName);
    await field('National ID / Passport *').fill('12345678');
    await field('Phone Number *').fill('0712345678');
    await field('Email Address * (For Invitation)').fill(invite.email);
    await dialog.getByRole('button', { name: '-- Select a role --' }).click();
    await dialog.getByRole('button', { name: 'TEACHER', exact: true }).click();
    await dialog.getByRole('button', { name: /Math/ }).click();
    const tscNumber = dialog.getByLabel('TSC Number (Optional, recommended for teachers)', { exact: true });
    assert.equal(await tscNumber.inputValue(), '');
    const paymentDay = dialog.getByRole('combobox', { name: 'Payment Day (1–31)' });
    assert.deepEqual(await paymentDay.locator('option').evaluateAll(options => options.map(option => option.value)), [
      '', ...Array.from({ length: 31 }, (_, index) => String(index + 1)),
    ]);
    await paymentDay.selectOption('31');
    await dialog.getByRole('button', { name: 'Send Invitation', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByText('Email unconfirmed', { exact: true }).filter({ visible: true }).waitFor();
    assert.equal(submissions, 1);
  } finally {
    await context.close();
  }
});

test('employment contract uses a continuous opening paragraph in preview and print', async () => {
  const { context, page } = await workspace('HEAD_TEACHER', 1366);
  try {
    await context.addInitScript(() => {
      const append = Node.prototype.appendChild;
      Node.prototype.appendChild = function (node) {
        const result = append.call(this, node);
        if (node instanceof HTMLIFrameElement && node.id === 'sms-print-iframe') {
          node.contentWindow.print = () => {
            window.printedContract = {
              paragraph: node.contentDocument.querySelector('#contract-document > p')?.textContent,
              stamp: node.contentDocument.querySelector('.stamp-box')?.textContent,
            };
            node.contentWindow.dispatchEvent(new Event('afterprint'));
          };
        }
        return result;
      };
    });
    await page.route('**/api/settings/public', route => route.fulfill({ json: { success: true, data: {
      schoolName: 'Review School', address: 'Pioneer Road, Eldoret.',
    } } }));
    await page.goto(origin + '/staff');
    await page.getByRole('button', { name: 'Invite Staff', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Invite New Staff' });
    await dialog.getByText('First Name *', { exact: true }).locator('..').getByRole('textbox').fill('Grace');
    await dialog.getByText('Last Name *', { exact: true }).locator('..').getByRole('textbox').fill('Office');
    await dialog.getByText('National ID / Passport *', { exact: true }).locator('..').getByRole('textbox').fill('12345678');
    await dialog.getByText('Address', { exact: true }).locator('..').getByRole('textbox').fill('Eldoret');
    await dialog.getByLabel('TSC Number (Optional, recommended for teachers)', { exact: true }).fill('TSC-123');
    await dialog.getByRole('button', { name: 'Preview Contract', exact: true }).click();
    const contract = page.locator('#contract-document');
    const opening = contract.locator('p').filter({ hasText: /^This employment contract is made on/ });
    await opening.filter({ hasText: 'Review School, located at Pioneer Road, Eldoret, and Grace Office' }).waitFor();
    const paragraph = await opening.textContent();
    assert.match(paragraph, / and Grace Office, National ID\/Passport No\. 12345678, residing at Eldoret, TSC No\. TSC-123\.$/);
    assert.equal(await opening.locator('br').count(), 0);
    const stamp = contract.locator('.stamp-box');
    assert.equal(await stamp.textContent(), '');
    assert.equal(await stamp.evaluate(el => getComputedStyle(el).borderTopStyle), 'dashed');
    await page.getByRole('button', { name: 'Print Contract', exact: true }).click();
    await page.waitForFunction(() => window.printedContract !== undefined);
    assert.deepEqual(await page.evaluate(() => window.printedContract), { paragraph, stamp: '' });
  } finally {
    await context.close();
  }
});

test('admission guardian search waits one second and reports no matches', async () => {
  const { context, page } = await workspace('SECRETARY', 390);
  const requests = [];
  try {
    await page.route('**/api/admissions/guardians/search?*', route => {
      requests.push(new URL(route.request().url()).searchParams.get('q'));
      return route.fulfill({ json: { success: true, data: [] } });
    });
    await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
    await page.goto(origin + '/admissions');
    await page.getByRole('button', { name: 'New Learner Admission' }).click();
    const search = page.getByRole('searchbox', { name: 'Search for an existing parent or guardian' });
    await search.waitFor();
    await page.clock.pauseAt(new Date('2026-12-12T09:01:00Z'));

    await search.fill('Mo');
    await page.clock.runFor(600);
    await search.fill('Moham');
    await page.clock.runFor(600);
    await search.fill('  Mohamed Adan  ');
    await page.clock.runFor(999);
    assert.deepEqual(requests, []);
    await page.clock.runFor(1);
    await page.getByRole('status').filter({ hasText: 'No matching parent or guardian found.' }).waitFor();
    assert.deepEqual(requests, ['Mohamed Adan']);

    await search.fill('Other parent');
    assert.equal(await page.getByText('No matching parent or guardian found.', { exact: false }).count(), 0);
    await page.clock.runFor(600);
    await search.clear();
    await page.clock.runFor(1500);
    assert.deepEqual(requests, ['Mohamed Adan']);
  } finally {
    await context.close();
  }
});

test('Head Teacher can preview and print an official letter', async () => {
  const { context, page } = await workspace('HEAD_TEACHER', 390);
  const letter = { id: 'letter-1', title: 'School meeting notice', body: 'Please attend the meeting.', letterDate: '2026-12-11' };
  try {
    await context.addInitScript(() => {
      const append = Node.prototype.appendChild;
      Node.prototype.appendChild = function (node) {
        const result = append.call(this, node);
        if (node instanceof HTMLIFrameElement && node.id === 'sms-print-iframe') {
          node.contentWindow.print = () => {
            window.printedLetter = node.contentDocument.querySelector('#official-letter-paper')?.textContent;
            node.contentWindow.dispatchEvent(new Event('afterprint'));
          };
        }
        return result;
      };
    });
    await page.route('**/api/official-letters', route => route.fulfill({
      json: { success: true, data: [letter] },
    }));
    await page.route('**/api/official-letters/letter-1/print', route => route.fulfill({
      json: { success: true, data: { letter, settings: { schoolName: 'Test School' } } },
    }));
    await page.goto(origin + '/letters');
    await page.getByRole('button', { name: 'Preview / Print' }).click();
    const preview = page.getByRole('dialog', { name: 'Official Letterhead Preview' });
    await preview.getByText(letter.body, { exact: true }).waitFor();
    await preview.getByRole('button', { name: 'Print A4 Letter' }).click();
    await page.waitForFunction(body => window.printedLetter?.includes(body), letter.body);
  } finally {
    await context.close();
  }
});

test('Secretary can manage admissions and cannot view official letters', async () => {
  const { context, page } = await workspace('SECRETARY', 390);
  const gradeThree = { id: 'grade-3', name: 'Grade 3', levelCategory: 'LOWER_PRIMARY', numericOrder: 6 };
  const guardian = { id: 'guardian-1', fullName: 'Parent Review', phoneNumber: '0712345678', idNumber: '100001' };
  const learners = [{
    student: { id: 'l-1', assessmentNumber: 'KNEC-123', firstName: 'Aisha', lastName: 'Review', status: 'ACTIVE', gender: 'FEMALE' },
    guardian, class: cls,
  }];
  const submissions = [{ id: 'pending-1', firstName: 'Amina', lastName: 'Review', className: gradeThree.name,
    admissionDate: '2026-12-10', status: 'PENDING', rejectionReason: null }];
  const retiredPolicyRequests = [];
  const letterRequests = [];
  try {
    page.on('request', request => {
      if (request.url().includes('/api/secretary-access')) retiredPolicyRequests.push(request.url());
      if (request.url().includes('/api/official-letters')) letterRequests.push(request.url());
    });
    await page.route('**/api/admissions/classes', route => route.fulfill({
      json: { success: true, data: [gradeThree, cls] },
    }));
    await page.route('**/api/admissions/students', route => {
      if (route.request().method() === 'POST') {
        const { student, guardian: selectedGuardian } = route.request().postDataJSON();
        assert.deepEqual(selectedGuardian, { existingGuardianId: guardian.id });
        assert.equal(student.classId, gradeThree.id);
        const application = { ...student, id: 'l-2', status: 'PENDING', className: gradeThree.name };
        submissions.unshift(application);
        return route.fulfill({ status: 201, json: { success: true, data: application, message: 'Student admission submitted for Head Teacher approval' } });
      }
      return route.fulfill({ json: { success: true, data: learners } });
    });
    await page.route('**/api/admissions/guardians/search?*', route => route.fulfill({
      json: { success: true, data: [guardian] },
    }));
    const version = '2026-12-12T08:00:00.000Z';
    await page.route('**/api/admissions/students/l-1/details', route => {
      const [row] = learners;
      if (route.request().method() === 'PATCH') {
        const edits = route.request().postDataJSON();
        assert.equal(edits.studentUpdatedAt, version);
        assert.equal(edits.guardianUpdatedAt, version);
        Object.assign(row.student, edits.student);
        Object.assign(row.guardian, edits.guardian);
        return route.fulfill({ json: { success: true } });
      }
      return route.fulfill({ json: { success: true, data: {
        student: { ...row.student, updatedAt: version },
        guardian: { ...row.guardian, updatedAt: version },
      } } });
    });
    await page.route('**/api/admissions/my-submissions', route => route.fulfill({
      json: { success: true, data: submissions },
    }));

    await page.goto(origin + '/overview');
    await page.getByRole('heading', { name: 'School Office', exact: true }).waitFor();
    const summary = page.locator('dl[aria-label="My admission summary"]');
    await summary.getByText('Awaiting review', { exact: true }).waitFor();
    assert.equal((await summary.getByText('Awaiting review', { exact: true }).locator('..').locator('dd').textContent()).trim(), '1');
    await page.getByRole('region', { name: 'Recent admissions' }).getByText('Amina Review', { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.getByRole('button', { name: 'Toggle navigation menu' }).click();
    const nav = page.getByRole('navigation', { name: 'Workspaces' });
    const communicationLinks = await sidebarGroup(nav, 'Communication');
    await communicationLinks.getByRole('link', { name: 'School Events', exact: true }).waitFor();
    assert.deepEqual(await communicationLinks.getByRole('link').allTextContents(), ['School Events', 'Parent Communication']);
    const administrationLinks = await sidebarGroup(nav, 'School Administration');
    await administrationLinks.getByRole('link', { name: 'Admissions', exact: true }).waitFor();
    assert.deepEqual(await administrationLinks.getByRole('link').allTextContents(), ['Staff & Subjects', 'Admissions', 'Visitor Logbook']);
    await administrationLinks.getByRole('link', { name: 'Admissions', exact: true }).click();
    await page.getByRole('heading', { name: 'Class directory', exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Lower Primary (1–3)', exact: true }).waitFor();
    const gradeSeven = page.getByRole('button', { name: 'Grade 7 1 learner', exact: true });
    await gradeSeven.press('Enter');
    const classRoster = page.getByRole('table', { name: 'Grade 7 roster', exact: true });
    await classRoster.getByRole('columnheader', { name: 'Parent / Guardian Name', exact: true }).waitFor();
    await classRoster.getByRole('columnheader', { name: 'Phone Number', exact: true }).waitFor();
    await classRoster.getByRole('cell', { name: guardian.fullName, exact: true }).waitFor();
    await classRoster.getByRole('cell', { name: guardian.phoneNumber, exact: true }).waitFor();
    const classSearch = page.getByRole('searchbox', { name: 'Search Grade 7 roster', exact: true });
    await classSearch.fill('Missing learner');
    await classRoster.getByText('No learners found matching "Missing learner".', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'All classes', exact: true }).click();
    const lookup = page.getByRole('searchbox', { name: 'Search learners across all classes' });
    await lookup.fill('  Aisha Review  ');
    await page.getByRole('row', { name: /KNEC-123.*Aisha Review.*Grade 7/ }).waitFor();
    await lookup.fill('KNEC-123');
    await page.getByRole('cell', { name: guardian.fullName, exact: true }).waitFor();
    await page.getByRole('cell', { name: guardian.phoneNumber, exact: true }).waitFor();

    await page.getByRole('button', { name: 'New Learner Admission' }).click();
    await page.getByPlaceholder('e.g. Brian', { exact: true }).fill('Bilal');
    await page.getByPlaceholder('e.g. Kemboi', { exact: true }).fill('Review');
    await page.getByRole('button', { name: '-- Select Placement --' }).click();
    await page.getByRole('button', { name: /Grade 3/ }).click();
    await page.getByRole('searchbox', { name: 'Search for an existing parent or guardian' }).fill(guardian.idNumber);
    await page.getByText(guardian.fullName, { exact: true }).click();
    await page.getByRole('button', { name: 'Submit for Head Teacher Approval' }).click();
    await page.getByText('Student admission submitted for Head Teacher approval', { exact: true }).waitFor();
    await page.getByRole('listitem').filter({ hasText: 'Bilal Review' }).getByText('Awaiting Head Teacher approval', { exact: true }).waitFor();
    await page.getByRole('button', { name: /Active Roster/ }).click();
    await lookup.fill('Bilal Review');
    await page.getByText('No learners found matching "Bilal Review".', { exact: true }).waitFor();
    await lookup.fill('Aisha Review');
    for (const name of ['Pending Approvals', 'Bulk CSV Import', 'Transfer', 'Expel']) {
      assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    await page.setViewportSize({ width: 1366, height: 844 });
    await page.getByRole('button', { name: 'Edit details for Aisha Review', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Edit learner details' });
    await editor.getByText('Guardian changes apply to every learner linked to this record.').waitFor();
    await editor.getByRole('textbox', { name: 'First name', exact: true }).fill('Aisha Updated');
    await editor.getByRole('textbox', { name: 'Primary phone number', exact: true }).fill('0701234567');
    await editor.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText('Learner details updated.', { exact: true }).waitFor();
    await lookup.fill('Aisha Updated');
    await page.getByRole('row', { name: /Aisha Updated Review.*0701234567/ }).waitFor();
    await page.getByRole('button', { name: /Active Roster/ }).click();
    await gradeSeven.click();
    await classRoster.getByRole('cell', { name: guardian.fullName, exact: true }).waitFor();
    const rosterScroller = page.getByRole('region', { name: 'Scrollable learner roster' });
    assert.ok(await rosterScroller.evaluate((element) => element.scrollWidth <= element.clientWidth));
    await page.goto(origin + '/overview');
    const shortcuts = page.getByRole('region', { name: 'Office shortcuts' });
    await shortcuts.getByRole('link', { name: /^Admissions & Learners/ }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await shortcuts.getByRole('link', { name: /^Print official letters/ }).count(), 0);
    await page.goto(origin + '/letters');
    await page.getByRole('heading', { name: 'Permission Denied', exact: true }).waitFor();
    assert.deepEqual(letterRequests, []);
    assert.deepEqual(retiredPolicyRequests, []);
  } finally {
    await context.close();
  }
});

test('Head Teacher searches across grades and approves pending admissions', async () => {
  const { context, page } = await workspace('HEAD_TEACHER', 1366);
  const gradeThree = { id: 'grade-3', name: 'Grade 3', levelCategory: 'LOWER_PRIMARY', numericOrder: 6 };
  const guardian = { fullName: 'Test Guardian', phoneNumber: '0700000001' };
  const learners = [{ student: { id: 'active-1', firstName: 'Aisha', lastName: 'Review', status: 'ACTIVE' }, guardian, class: cls }];
  const application = { student: { id: 'pending-1', firstName: 'Bilal', lastName: 'Applicant', status: 'PENDING' }, guardian, class: gradeThree };
  let pending = true;
  try {
    await page.route('**/api/admissions/classes', route => route.fulfill({ json: { success: true, data: [gradeThree, cls] } }));
    await page.route('**/api/admissions/students', route => route.fulfill({ json: { success: true, data: learners } }));
    await page.route('**/api/admissions/pending', route => route.fulfill({ json: { success: true, data: pending ? [application] : [] } }));
    await page.route('**/api/admissions/students/pending-1/approve', route => {
      assert.equal(route.request().method(), 'PUT');
      pending = false;
      learners.push({ ...application, student: { ...application.student, status: 'ACTIVE' } });
      return route.fulfill({ json: { success: true } });
    });
    await page.goto(origin + '/secretary-activities');
    await page.waitForURL('**/overview');
    const nav = page.getByRole('navigation', { name: 'Workspaces' });
    assert.equal(await nav.getByRole('link', { name: 'Secretary Activities' }).count(), 0);
    await page.goto(origin + '/admissions');
    const lookup = page.getByRole('searchbox', { name: 'Search learners across all classes' });
    await lookup.fill('Aisha Review');
    await page.getByRole('columnheader', { name: 'Grade / Class', exact: true }).waitFor();
    const matched = page.getByRole('row', { name: /Aisha Review/ });
    await matched.getByRole('cell', { name: 'Grade 7', exact: true }).waitFor();
    await matched.getByRole('button', { name: 'Edit details for Aisha Review' }).waitFor();
    await page.getByRole('button', { name: 'Bulk Excel Import' }).waitFor();
    await lookup.fill('Bilal Applicant');
    await page.getByText('No learners found matching "Bilal Applicant".', { exact: true }).waitFor();
    await page.getByRole('button', { name: /Pending Approvals/ }).click();
    await page.getByRole('row', { name: /Bilal Applicant/ }).getByRole('button', { name: 'Approve', exact: true }).click();
    await page.getByText('No pending admissions awaiting review.', { exact: true }).waitFor();
    await page.getByRole('button', { name: /Active Roster/ }).click();
    await lookup.fill('Bilal Applicant');
    await page.getByRole('row', { name: /Bilal Applicant/ }).getByRole('cell', { name: 'Grade 3', exact: true }).waitFor();
  } finally {
    await context.close();
  }
});

for (const width of [390, 768, 1366]) {
  test(`bursar dashboard, balances, expenses and reports fit ${width}px`, async () => {
    const { context, page } = await bursarWorkspace('BURSAR', width);
    try {
      await context.addInitScript((theme) => localStorage.setItem('sms_theme', theme), width === 768 ? 'light' : 'dark');
      for (const [path, title, content] of [
        ['/overview', 'Finance Dashboard', 'Selected period collections'],
        ['/learner-balances', 'Learner Balances', 'KNEC-123'],
        ['/outstanding-fees', 'Outstanding Fees', 'Class collections'],
        ['/expenses', 'Expenses', 'No records in this period.'],
        ['/other-income', 'Non-Fee Income', 'No records in this period.'],
        [
          '/financial-reports',
          'Financial Reports',
          'Income and Expense Report',
        ],
        ['/finance-audit', 'Finance Audit', 'No audit events.'],
      ]) {
        await page.goto(origin + path);
        await page
          .getByRole('heading', { name: title, exact: true, level: 1 })
          .waitFor();
        await page.getByText(content, { exact: true }).filter({visible:true}).first().waitFor();
        if (path === '/financial-reports' && process.env.UI_REVIEW_DIR)
          await page.screenshot({ path: `${process.env.UI_REVIEW_DIR}/financial-reports-${width}.png` });
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          `overflow on ${path}`,
        );
      }
      await page.route('**/api/bursar/expenses?*', (route) => route.fulfill({
        json: { success: true, data: {
          period: { id: 'term-two', year: 2026, termNumber: 2 },
          items: [{
            id: 'expense-1', number: 'VCH-TEST-1', title: 'Classroom supplies', date: '2026-04-24',
            amount: '1250.00', party: 'Test supplier', category: 'Stationery', paymentMethod: 'CASH',
            recordedBy: 'Test Bursar',
          }],
          total: 1,
        } },
      }));
      await page.goto(origin + '/expenses');
      await page.getByRole('heading', { name: 'Classroom supplies', exact: true }).waitFor();
      await page
        .getByRole('button', { name: 'Record expense', exact: true })
        .click();
      await page.getByRole('dialog').waitFor();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page
        .getByRole('button', { name: 'Close', exact: true })
        .last()
        .click();
      await page.getByRole('button', { name: 'Manage categories', exact: true }).click();
      const categories = page.getByRole('dialog', { name: 'Expense categories' });
      await categories.getByText('Miscellaneous', { exact: true }).waitFor();
      assert.equal(await categories.getByRole('button', { name: 'Archive Miscellaneous' }).count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await categories.getByRole('button', { name: 'Rename Stationery' }).click();
      await categories.getByRole('textbox', { name: 'Rename Stationery' }).waitFor();
      await categories.getByRole('button', { name: 'Cancel' }).click();
      await categories.getByRole('button', { name: 'Archive Stationery' }).click();
      await categories.getByRole('button', { name: 'Confirm archive' }).waitFor();
      await categories.getByRole('button', { name: 'Cancel' }).click();
      if (process.env.UI_REVIEW_DIR) {
        await categories.screenshot({ path: `${process.env.UI_REVIEW_DIR}/expense-categories-${width}.png` });
        await categories.getByRole('button', { name: 'Close dialog' }).click();
        await page.screenshot({ path: `${process.env.UI_REVIEW_DIR}/expenses-${width}.png` });
      }
    } finally {
      await context.close();
    }
  });
}
test('expense outcome failure retains request key and excludes private details from retry journal', async () => {
  const { context, page } = await bursarWorkspace();
  const keys = [];
  try {
    await page.route('**/api/bursar/expenses', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const body = route.request().postDataBuffer().toString();
      assert.match(body, /name="currentTermId"\r\n\r\nterm-two\r\n/);
      assert.doesNotMatch(body, /name="(?:academicYear|termNumber)"/);
      assert.doesNotMatch(body, /DRAFT-MPESA-REFERENCE/);
      assert.match(body, /name="attachment"; filename="expense-receipt.pdf"/);
      keys.push(body.match(/name="requestKey"\r\n\r\n([^\r]+)/)?.[1]);
      await route.fulfill({
        status: keys.length === 1 ? 503 : 201,
        json:
          keys.length === 1
            ? {
                success: false,
                message: 'Outcome uncertain. Retry the same request.',
              }
            : {
                success: true,
                data: { id: 'expense-1', number: 'VCH-TEST-1' },
              },
      });
    });
    await page.goto(origin + '/expenses');
    await page.getByText('Term 2 · 2026', { exact: true }).waitFor();
    assert.equal(await page.getByRole('combobox').count(), 0);
    assert.equal(await page.getByRole('button', { name: /export/i }).count(), 0);
    await page
      .getByRole('button', { name: 'Record expense', exact: true })
      .click();
    const method = page.getByRole('combobox', { name: 'Payment method', exact: true });
    const reference = page.getByLabel('M-Pesa reference', { exact: true });
    assert.deepEqual(await method.locator('option').allTextContents(), ['Cash', 'M-Pesa']);
    assert.equal(await reference.count(), 0);
    await method.selectOption('MANUAL_MPESA');
    await reference.fill('DRAFT-MPESA-REFERENCE');
    assert.equal(await reference.getAttribute('required'), '');
    await method.selectOption('CASH');
    assert.equal(await reference.count(), 0);
    await page
      .getByLabel('Description', { exact: true })
      .fill('Office supplies');
    await page.getByLabel('Amount (KES)', { exact: true }).fill('123.45');
    const supplier = page.getByLabel('Supplier / recipient (optional)', { exact: true });
    assert.equal(await supplier.getAttribute('required'), null);
    assert.equal(await supplier.inputValue(), '');
    await page.getByLabel('Notes', { exact: true }).fill('Private expense note');
    await page.getByRole('dialog').locator('input[type="file"]').setInputFiles({
      name: 'expense-receipt.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.7\nexpense receipt'),
    });
    await page
      .getByRole('combobox', { name: 'Category', exact: true })
      .selectOption({ label: 'Miscellaneous' });
    assert.equal(await page.getByLabel('Academic term', { exact: true }).count(), 0);
    await page
      .getByRole('button', { name: 'Record transaction', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Retry same transaction', exact: true })
      .waitFor();
    const journal = await page.evaluate(() =>
      sessionStorage.getItem('bursar-pending-expense'),
    );
    assert.ok(journal);
    assert.equal(journal.includes('Private expense note'), false);
    await page
      .getByRole('button', { name: 'Retry same transaction', exact: true })
      .click();
    await page.getByText('Recorded VCH-TEST-1', { exact: true }).waitFor();
    assert.equal(keys.length, 2);
    assert.ok(keys[0]);
    assert.equal(keys[0], keys[1]);
  } finally {
    await context.close();
  }
});

for (const width of [390, 768, 1366]) {
  test(`finance loading keeps one layout skeleton through metadata and dashboard requests (${width}px)`, async () => {
    const { context, page } = await bursarWorkspace('BURSAR', width);
    let releaseOptions, releaseDashboard;
    const optionsGate = new Promise(resolve => { releaseOptions = resolve; });
    const dashboardGate = new Promise(resolve => { releaseDashboard = resolve; });
    try {
      await page.route('**/api/bursar/options', async route => { await optionsGate; await route.fallback(); });
      await page.route('**/api/bursar/dashboard?*', async route => { await dashboardGate; await route.fallback(); });
      await page.goto(origin + '/overview');
      await page.getByRole('heading', { name: 'Finance Dashboard', exact: true }).waitFor();
      await page.locator('[data-skeleton-layout="dashboard"]').waitFor();
      await page.getByRole('link',{name:/^Record fee payment/}).waitFor();
      assert.equal(await page.getByRole('status', { name: 'Loading content' }).count(), 1);
      assert.equal(await page.getByText('Loading finance records…', { exact: true }).count(), 0);
      assert.equal(await page.locator('.animate-spin').count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.UI_REVIEW_DIR) await page.screenshot({path: `${process.env.UI_REVIEW_DIR}/loading-${width}.png`,fullPage:true});
      releaseOptions();
      await page.getByRole('combobox', { name: 'Academic year', exact: true }).waitFor();
      assert.equal(await page.getByRole('status', { name: 'Loading content' }).count(), 1);
      assert.equal(await page.getByRole('heading', { name: 'Finance Dashboard', exact: true }).count(), 1);
      releaseDashboard();
      await page.getByText('Selected period collections', { exact: true }).waitFor();
      assert.equal(await page.getByRole('status', { name: 'Loading content' }).count(), 0);
    } finally {
      releaseOptions(); releaseDashboard(); await context.close();
    }
  });
}

for (const [width, theme] of [[390, 'dark'], [768, 'light'], [1366, 'dark']]) {
  test(`outstanding fees loads learners only in the filtered class drawer (${width}px)`, async () => {
    const { context, page } = await bursarWorkspace('BURSAR', width);
    const requests = [];
    const period = { id: 'term-one', year: 2026, termNumber: 1 };
    const rows = [
      { id: 'unpaid', classId: 'class-1', learnerName: 'Aisha Unpaid', paymentStatus: 'unpaid', paid: '0.00', outstanding: '300.00' },
      { id: 'partial', classId: 'class-1', learnerName: 'Ali Partial', paymentStatus: 'partial', paid: '200.00', outstanding: '100.00', postedClosingBalance: '100.00', carryApproved: true },
      { id: 'full', classId: 'class-1', learnerName: 'Neema Full', paymentStatus: 'full', paid: '300.00', outstanding: '0.00' },
    ];
    try {
      await context.addInitScript((theme) => localStorage.setItem('sms_theme', theme), theme);
      await page.route('**/api/bursar/outstanding-fees/classes/*?*', (route) => {
        const url = new URL(route.request().url());
        const classId = url.pathname.split('/').at(-1);
        const paymentStatus = url.searchParams.get('paymentStatus');
        requests.push([classId, paymentStatus, url.searchParams.get('currentTermId')]);
        const items = rows.filter((row) => row.classId === classId && (paymentStatus === 'all' || row.paymentStatus === paymentStatus));
        return route.fulfill({ json: { success: true, data: { items, total: items.length, classId, paymentStatus, period } } });
      });
      await page.goto(origin + '/outstanding-fees');
      const open = page.getByRole('button', { name: 'View learners in Grade 6' });
      await open.waitFor();
      assert.deepEqual(requests, []);
      await page.getByText('KES 900.00', { exact: true }).waitFor();
      assert.equal(await page.getByRole('heading', { name: 'Previous-term carry-forwards' }).count(), 1);
      assert.equal(await page.getByText('Aisha Unpaid', { exact: true }).count(), 0);
      await page.getByText('66.7%', { exact: true }).waitFor();
      const summary = page.getByRole('list', { name: 'Class fee summaries' });
      await summary.getByText('KES 500.00', { exact: true }).waitFor();
      if (process.env.UI_REVIEW_DIR) await page.screenshot({ path: `${process.env.UI_REVIEW_DIR}/outstanding-summary-${width}.png` });
      await open.click();
      const dialog = page.getByRole('dialog', { name: 'Grade 6 fee payments' });
      const list = dialog.getByRole('list', { name: 'Grade 6 learners' });
      const filter = dialog.getByRole('combobox', { name: 'Payment status' });
      await list.getByText('Aisha Unpaid', { exact: true }).waitFor();
      assert.equal(await list.getByRole('listitem').count(), 3);
      if (process.env.UI_REVIEW_DIR) await page.screenshot({ path: `${process.env.UI_REVIEW_DIR}/outstanding-drawer-${width}.png` });
      for (const [status, name] of [['partial', 'Ali Partial'], ['full', 'Neema Full'], ['unpaid', 'Aisha Unpaid']]) {
        await filter.selectOption(status);
        await list.getByText(name, { exact: true }).waitFor();
        assert.equal(await list.getByRole('listitem').count(), 1);
        if (status === 'partial') await list.getByText('Carry-forward approved', { exact: true }).waitFor();
      }
      assert.deepEqual(requests, ['all', 'partial', 'full', 'unpaid'].map((status) => ['class-1', status, 'term-one']));
      await filter.selectOption('review');
      await dialog.getByText('No learners match this payment status.', { exact: true }).waitFor();
      assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.ok(await open.evaluate((el) => el === document.activeElement));
      await open.click();
      await dialog.getByRole('link', { name: 'Open learner balances' }).click();
      await page.getByRole('heading', { name: 'Learner Balances', exact: true }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get('classId'), 'class-1');
    } finally {
      await context.close();
    }
  });
}

for (const [termNumber, width] of [[2, 390], [3, 1366]]) {
  test(`outstanding fees shows incoming carried balances for Term ${termNumber}`, async () => {
    const { context, page } = await bursarWorkspace('BURSAR', width);
    const period = { id: `current-term-${termNumber}`, year: 2026, termNumber };
    const requests = [];
    try {
      await page.route('**/api/bursar/outstanding-fees/classes', (route) => route.fulfill({
        json: { success: true, data: { period, classes: [], expected: termNumber === 2 ? '1200000.00' : '1800000.00', collected: '300.00', missingRates: 0 } },
      }));
      await page.route('**/api/bursar/outstanding-fees/carry-forward?*', (route) => {
        requests.push(new URL(route.request().url()).searchParams.get('currentTermId'));
        const items = termNumber === 2 ? [{
          id: 'carried-learner', learnerName: 'Aisha Carry', className: 'Grade 6',
          approvedAmount: '3500.00', remainingAmount: '750.00',
        }] : [];
        return route.fulfill({ json: { success: true, data: { period, items, total: items.length } } });
      });
      await page.goto(origin + '/outstanding-fees');
      const open = page.getByRole('button', { name: 'View carried-forward learners' });
      await open.waitFor();
      assert.deepEqual(requests, []);
      await page.getByText(`Term ${termNumber} · 2026`, { exact: true }).waitFor();
      await page.getByText(termNumber === 2 ? 'KES 1,200,000.00' : 'KES 1,800,000.00', { exact: true }).waitFor();
      await open.click();
      const drawer = page.getByRole('dialog', { name: 'Previous-term carry-forwards' });
      await drawer.getByText(`Approved balances due in Term ${termNumber} · 2026`, { exact: true }).waitFor();
      if (termNumber === 2) {
        await drawer.getByRole('heading', { name: 'Aisha Carry' }).waitFor();
        await drawer.getByText('KES 3,500.00', { exact: true }).waitFor();
        await drawer.getByText('KES 750.00', { exact: true }).waitFor();
      } else {
        await drawer.getByText(`No unpaid balances were carried forward into Term ${termNumber}, 2026.`).waitFor();
      }
      assert.deepEqual(requests, [period.id]);
      assert.ok(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      if (process.env.UI_REVIEW_DIR) await page.screenshot({ path: `${process.env.UI_REVIEW_DIR}/incoming-carry-forward-${termNumber}.png` });
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      assert.ok(await open.evaluate((el) => el === document.activeElement));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    } finally {
      await context.close();
    }
  });
}

for (const [width, total, status, label, theme] of [[390, 30, 'unpaid', 'No payment', 'dark'], [1366, 65, 'partial', 'Partially paid', 'light']]) {
  test(`outstanding fees prints the complete selected category (${width}px)`, async () => {
    const { context, page } = await bursarWorkspace('BURSAR', width);
    const period = { id: 'term-two', termNumber: 2, year: 2026, schoolName: 'Review School' };
    const names = Array.from({ length: total }, (_, i) => ({
      id: `learner-${i}`,
      learnerName: `Amina Sample ${String(i + 1).padStart(2, '0')}`,
      outstanding: i === total - 1 ? '6250.50' : '6000.00',
      needsReview: false,
    }));
    const selectedRows = names.map((row) => ({
      ...row, classId: 'class-1', paymentStatus: status, paid: '200.00',
      assessmentNumber: 'PRIVATE-KNEC',
    }));
    const other = { ...selectedRows[0], id: 'other', learnerName: 'Learner Outside Category', paymentStatus: 'full' };
    const printRequests = [];
    try {
      await context.addInitScript((theme) => {
        localStorage.setItem('sms_theme', theme);
        const append = document.body?.appendChild ?? Node.prototype.appendChild;
        Node.prototype.appendChild = function (node) {
          const result = append.call(this, node);
          if (node instanceof HTMLIFrameElement && node.id === 'sms-print-iframe') {
            node.contentWindow.print = () => {
              const document = node.contentDocument;
              const color = (selector) => node.contentWindow.getComputedStyle(document.querySelector(selector));
              window.printedRoster = {
                html: document.documentElement.outerHTML,
                background: color('article').backgroundColor,
                text: color('article').color,
                tableHeading: color('th').backgroundColor,
              };
              node.contentWindow.dispatchEvent(new Event('afterprint'));
            };
          }
          return result;
        };
      }, theme);
      await page.route('**/api/bursar/outstanding-fees/classes', (route) => route.fulfill({
        json: { success: true, data: { period, expected: '6750.00', collected: '500.00', missingRates: 0, classes: [{
          id: 'class-1', name: 'Grade 6', learners: total + 1, withPayment: status === 'partial' ? total + 1 : 1,
          full: 1, partial: 0, unpaid: 0, review: 0, [status]: total, collected: '500.00',
        }] } },
      }));
      await page.route('**/api/bursar/outstanding-fees/classes/class-1?*', (route) => {
        const params = new URL(route.request().url()).searchParams;
        const paymentStatus = params.get('paymentStatus');
        const offset = Number(params.get('offset'));
        const items = paymentStatus === status ? selectedRows : [other, ...selectedRows];
        return route.fulfill({ json: { success: true, data: {
          items: items.slice(offset, offset + 25), total: items.length, classId: 'class-1', paymentStatus, period,
        } } });
      });
      await page.route('**/api/bursar/outstanding-fees/classes/class-1/print-list?*', (route) => {
        const params = new URL(route.request().url()).searchParams;
        printRequests.push(Object.fromEntries(params));
        return route.fulfill({ json: { success: true, data: {
          items: params.get('paymentStatus') === status ? names : [other], paymentStatus: params.get('paymentStatus'), classId: 'class-1', period,
        } } });
      });
      await page.goto(origin + '/outstanding-fees');
      await page.getByRole('button', { name: 'View learners in Grade 6' }).click();
      const dialog = page.getByRole('dialog', { name: 'Grade 6 fee payments' });
      const filter = dialog.getByRole('combobox', { name: 'Payment status' });
      await filter.selectOption(status);
      await dialog.getByRole('button', { name: 'Next', exact: true }).click();
      await dialog.getByText(names[25].learnerName, { exact: true }).waitFor();
      assert.deepEqual(printRequests, []);
      const printTrigger = dialog.getByRole('button', { name: 'Print learner list' });
      await printTrigger.click();
      const preview = dialog.getByRole('region', { name: 'Learner list print preview' });
      const table = preview.getByRole('table', { name: 'Names in the selected payment category' });
      await table.getByText(names.at(-1).learnerName, { exact: true }).waitFor();
      assert.equal(await table.getByRole('row').count(), total + 1);
      await table.getByRole('columnheader', { name: 'Balance (KES)', exact: true }).waitFor();
      const lastBalance = table.getByRole('row').last().getByRole('cell').last();
      assert.equal(await lastBalance.innerText(), '6,250.50');
      assert.equal(await lastBalance.evaluate((el) => getComputedStyle(el).textAlign), 'right');
      await preview.getByText('Grade 6 · Term 2 · 2026', { exact: true }).waitFor();
      await preview.getByText(`${label} · ${total} learners`, { exact: true }).waitFor();
      assert.deepEqual(printRequests, [{ currentTermId: period.id, paymentStatus: status }]);
      assert.ok(await preview.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      const palette = await preview.locator('article').evaluate((el) => ({
        background: getComputedStyle(el).backgroundColor,
        text: getComputedStyle(el).color,
        tableHeading: getComputedStyle(el.querySelector('thead')).backgroundColor,
      }));
      assert.deepEqual(palette, theme === 'dark'
        ? { background: 'rgb(9, 19, 38)', text: 'rgb(248, 250, 252)', tableHeading: 'rgb(12, 24, 48)' }
        : { background: 'rgb(255, 255, 255)', text: 'rgb(15, 23, 42)', tableHeading: 'rgb(248, 250, 252)' });
      if (process.env.UI_REVIEW_DIR)
        await page.screenshot({ path: `${process.env.UI_REVIEW_DIR}/learner-print-preview-${width}.png` });
      await preview.getByRole('button', { name: 'Print / Save PDF' }).click();
      const print = await page.waitForFunction(() => window.printedRoster);
      const { html, ...printPalette } = await print.jsonValue();
      assert.deepEqual(printPalette, {
        background: 'rgb(255, 255, 255)',
        text: 'rgb(15, 23, 42)',
        tableHeading: 'rgb(241, 245, 249)',
      });
      assert.match(html, /size: A4 portrait/);
      assert.ok(html.includes(`${label} · ${total} learners`));
      assert.ok(names.every(({ learnerName }) => html.includes(learnerName)));
      assert.match(html, /Balance \(KES\)/);
      assert.match(html, /6,250\.50/);
      assert.doesNotMatch(html, /PRIVATE-KNEC|Learner Outside Category|Back to learners|Open learner balances/);
      if (process.env.UI_REVIEW_DIR) {
        const proof = await context.newPage();
        try {
          await proof.setContent(html, { waitUntil: 'load' });
          await proof.pdf({ path: `${process.env.UI_REVIEW_DIR}/learner-roster-${total}.pdf`, preferCSSPageSize: true, printBackground: true });
        } finally {
          await proof.close();
        }
      }
      await preview.getByRole('button', { name: 'Back to learners' }).click();
      assert.equal(await filter.inputValue(), status);
      await dialog.getByText(names[25].learnerName, { exact: true }).waitFor();
      await page.waitForFunction(() => document.activeElement?.textContent.includes('Print learner list'));
    } finally {
      await context.close();
    }
  });
}

test('non-fee income records against the active period with no selectors or export', async () => {
  const { context, page } = await bursarWorkspace();
  try {
    const items = [];
    await page.route('**/api/bursar/income?*', (route) => route.fulfill({
      json: { success: true, data: {
        items, total: items.length, period: { id: 'term-two', year: 2026, termNumber: 2 },
      } },
    }));
    await page.route('**/api/bursar/income', async (route) => {
      assert.equal(route.request().method(), 'POST');
      const data = route.request().postDataJSON();
      items.push({
        ...data, id: 'income-1', number: 'INC-TEST-1', date: data.entryDate,
        recordedBy: 'Test Bursar',
      });
      await route.fulfill({ status: 201, json: {
        success: true, data: { id: 'income-1', number: 'INC-TEST-1' },
      } });
    });
    await page.goto(origin + '/other-income');
    await page.getByText('Term 2 · 2026', { exact: true }).waitFor();
    assert.equal(await page.getByRole('combobox').count(), 0);
    assert.equal(await page.getByRole('button', { name: /export/i }).count(), 0);
    await page.getByRole('button', { name: 'Record non-fee income', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Record non-fee income' });
    await dialog.getByText('Term 2 · 2026', { exact: true }).waitFor();
    assert.equal(await dialog.getByRole('combobox').count(), 1);
    await dialog.getByRole('combobox', { name: 'Payment method' }).waitFor();
    await dialog.getByLabel('Description', { exact: true }).fill('Hall hire');
    await dialog.getByLabel('Received from', { exact: true }).fill('Community group');
    await dialog.getByLabel('Amount (KES)', { exact: true }).fill('500.00');
    await dialog.getByLabel('Date received', { exact: true }).fill('2026-01-15');
    const submitted = page.waitForRequest((request) =>
      request.method() === 'POST' && new URL(request.url()).pathname === '/api/bursar/income',
    );
    await dialog.getByRole('button', { name: 'Record transaction', exact: true }).click();
    const payload = (await submitted).postDataJSON();
    assert.equal(payload.currentTermId, 'term-two');
    assert.equal(payload.entryDate, '2026-01-15');
    assert.ok(!('academicYear' in payload) && !('termNumber' in payload));
    await page.getByText('Recorded INC-TEST-1', { exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Hall hire', exact: true }).waitFor();
    if (process.env.UI_REVIEW_DIR)
      await page.screenshot({ path: `${process.env.UI_REVIEW_DIR}/other-income-390.png` });
    await page.getByRole('button', { name: 'View receipt', exact: true }).click();
    await page.getByRole('dialog', { name: 'Non-fee income receipt' }).getByText('Community group', { exact: false }).waitFor();
  } finally {
    await context.close();
  }
});

test('non-fee income submits a selected supporting document', async () => {
  const { context, page } = await bursarWorkspace();
  try {
    const items = [];
    const file = Buffer.from('%PDF-1.7\nreceipt');
    await page.route('**/api/bursar/income?*', (route) => route.fulfill({
      json: { success: true, data: {
        items, total: items.length, period: { id: 'term-two', year: 2026, termNumber: 2 },
      } },
    }));
    await page.route('**/api/bursar/income/income-2/attachment', (route) =>
      route.fulfill({ contentType: 'application/pdf', body: file }),
    );
    await page.route('**/api/bursar/income', async (route) => {
      items.push({
        id: 'income-2', number: 'INC-TEST-2', title: 'Hall hire', date: '2026-01-15',
        amount: '500.00', party: 'Community group', hasAttachment: true,
      });
      await route.fulfill({ status: 201, json: {
        success: true, data: { id: 'income-2', number: 'INC-TEST-2' },
      } });
    });
    await page.goto(origin + '/other-income');
    await page.getByRole('button', { name: 'Record non-fee income', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Record non-fee income' });
    const method = dialog.getByRole('combobox', { name: 'Payment method', exact: true });
    assert.deepEqual(await method.locator('option').allTextContents(), ['Cash', 'M-Pesa']);
    await method.selectOption('MANUAL_MPESA');
    await dialog.getByLabel('M-Pesa reference', { exact: true }).fill('QK12TEST89');
    await dialog.getByLabel('Description', { exact: true }).fill('Hall hire');
    await dialog.getByLabel('Received from', { exact: true }).fill('Community group');
    await dialog.getByLabel('Amount (KES)', { exact: true }).fill('500.00');
    await dialog.getByLabel('Date received', { exact: true }).fill('2026-01-15');
    const attachment = dialog.locator('input[type="file"]');
    assert.equal(await attachment.getAttribute('required'), null);
    await attachment.setInputFiles({
      name: 'income-receipt.pdf', mimeType: 'application/pdf', buffer: file,
    });
    const submitted = page.waitForRequest((request) =>
      request.method() === 'POST' && new URL(request.url()).pathname === '/api/bursar/income',
    );
    await dialog.getByRole('button', { name: 'Record transaction', exact: true }).click();
    const request = await submitted;
    assert.match(request.headers()['content-type'], /^multipart\/form-data/);
    const multipart = request.postDataBuffer().toString();
    assert.match(multipart, /name="attachment"; filename="income-receipt.pdf"/);
    assert.match(multipart, /name="reference"\r\n\r\nQK12TEST89\r\n/);
    assert.match(multipart, /%PDF-1.7\r?\nreceipt/);
    await page.getByText('Recorded INC-TEST-2', { exact: true }).waitFor();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download attachment', exact: true }).click();
    assert.equal((await download).suggestedFilename(), 'INC-TEST-2-attachment.pdf');
  } finally {
    await context.close();
  }
});

test('finance metadata placeholders match each destination layout', async () => {
  for (const [path, title, layout] of [
    ['/learner-balances', 'Learner Balances', 'table'],
    ['/outstanding-fees', 'Outstanding Fees', 'table'],
    ['/expenses', 'Expenses', 'cards'],
    ['/other-income', 'Non-Fee Income', 'cards'],
    ['/financial-reports', 'Financial Reports', 'report'],
    ['/finance-audit', 'Finance Audit', 'audit'],
  ]) {
    const {context, page} = await bursarWorkspace();
    let release;
    const gate = new Promise(resolve => {release = resolve;});
    try {
      const endpoint = path === '/outstanding-fees' ? 'outstanding-fees/classes' :
        path === '/expenses' ? 'expenses?*' :
        path === '/finance-audit' ? 'audit?*' :
        path === '/other-income' ? 'income?*' : 'options';
      await page.route(`**/api/bursar/${endpoint}`, async route => {await gate; await route.fallback().catch(() => {});});
      await page.goto(origin + path);
      await page.getByRole('heading', {name:title, exact:true, level:1}).waitFor();
      await page.locator(`[data-skeleton-layout="${layout}"]`).waitFor();
      assert.equal(await page.getByRole('status', {name:'Loading content'}).count(), 1);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      release();
      if (path === '/outstanding-fees') await page.getByRole('heading', {name:'Class collections', exact:true}).waitFor();
      else if (path === '/expenses' || path === '/other-income') await page.getByText('Term 2 · 2026', { exact: true }).waitFor();
      else if (path === '/financial-reports') await page.getByRole('combobox', { name: 'Term', exact: true }).waitFor();
      else if (path === '/finance-audit') await page.getByText('No audit events.', { exact: true }).waitFor();
      else await page.getByRole('combobox', {name:path==='/learner-balances'?'Grade':'Academic year', exact:true}).waitFor();
    } finally {release(); await context.close();}
  }
});

test('finance audit shows the staff action, Nairobi timestamp and readable field changes', async () => {
  const { context, page } = await bursarWorkspace('BURSAR', 390);
  try {
    await page.route('**/api/bursar/audit?*', (route) => route.fulfill({
      json: { success: true, data: { total: 2, items: [{
        id: 'audit-1', actor: 'Grace Bursar', actorId: 'staff-1', action: 'Saved a fee rate',
        subject: 'Fee structure', target: 'Pre-primary', reference: null, entityId: 'fee-1',
        date: '2026-12-09T07:15:28Z', amount: 'KES 6,000.00',
        details: [{ label: 'Academic period', value: 'Term 1 · 2026' }],
        changes: [{ label: 'Fee rate', before: 'KES 5,000.00', after: 'KES 6,000.00' }],
      }, {
        id: 'audit-2', actor: 'Grace Bursar', actorId: 'staff-1', action: 'Recorded non-fee income',
        subject: 'Non-fee income', target: 'Community fundraiser', reference: 'INC-2026-001',
        entityId: 'income-id-1', date: '2026-12-09T07:00:00Z', amount: 'KES 200.00',
        details: [], changes: [],
      }] } },
    }));
    await page.goto(origin + '/finance-audit?academicYear=2026');
    const row = page.getByRole('button', { name: /Grace Bursar.*Saved a fee rate/ });
    await row.waitFor();
    assert.equal(await page.getByRole('button', { name: /reversal/i }).count(), 0);
    assert.match(await row.innerText(), /10:15:28 EAT/);
    const request = page.waitForRequest((req) => new URL(req.url()).searchParams.get('area') === 'fees');
    const activityType = page.getByRole('combobox', { name: 'Activity type' });
    assert.equal(await activityType.getByRole('option', { name: 'Non-fee income', exact: true }).count(), 1);
    await activityType.selectOption('fees');
    assert.equal(new URL((await request).url()).searchParams.get('academicYear'), '2026');
    if (process.env.UI_REVIEW_DIR) await page.screenshot({ path: `${process.env.UI_REVIEW_DIR}/finance-audit-390.png` });
    await row.click();
    const dialog = page.getByRole('dialog', { name: 'Saved a fee rate' });
    await dialog.getByText('Grace Bursar', { exact: true }).waitFor();
    await dialog.getByText('KES 5,000.00', { exact: true }).waitFor();
    await dialog.getByText('KES 6,000.00', { exact: true }).waitFor();
    assert.equal(await dialog.locator('pre').count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.UI_REVIEW_DIR) await dialog.screenshot({ path: `${process.env.UI_REVIEW_DIR}/finance-audit-details-390.png` });
    await dialog.getByRole('button', { name: 'Close dialog' }).click();
    await page.getByRole('button', { name: /Grace Bursar.*Recorded non-fee income/ }).click();
    const incomeDetails = page.getByRole('dialog', { name: 'Recorded non-fee income' });
    await incomeDetails.getByText('INC-2026-001', { exact: true }).waitFor();
    assert.equal(await incomeDetails.getByText('Record ID', { exact: true }).count(), 0);
    assert.equal(await incomeDetails.getByText('income-id-1', { exact: true }).count(), 0);
  } finally {
    await context.close();
  }
});

test('financial reports apply custom dates explicitly and export filtered transaction details', async () => {
  const { context, page } = await bursarWorkspace();
  const exports = [];
  try {
    await context.addInitScript(() => {
      const append = Node.prototype.appendChild;
      Node.prototype.appendChild = function (node) {
        const result = append.call(this, node);
        if (node instanceof HTMLIFrameElement && node.id === 'sms-print-iframe') {
          node.contentWindow.print = () => {
            window.printedFinancialReport = node.contentDocument.body.innerText;
            node.contentWindow.dispatchEvent(new Event('afterprint'));
          };
        }
        return result;
      };
    });
    await page.route('**/api/bursar/reports/**', (route) => {
      const url = new URL(route.request().url());
      exports.push(url.searchParams);
      const items = url.pathname.endsWith('/collections')
        ? [{ date: '2026-05-15', payer: 'Parent Sample', learner: 'Learner Sample', method: 'MANUAL_MPESA', amount: '200.00' }]
        : [{ date: '2026-05-16', category: 'Stationery', description: 'Classroom paper', amount: '75.00' }];
      return route.fulfill({ json: { success: true, data: { items } } });
    });
    await page.goto(origin + '/financial-reports');
    await page.getByRole('heading', { name: 'Income and Expense Report' }).waitFor();
    await page.getByText('Non-fee income', { exact: true }).waitFor();
    const term = page.getByRole('combobox', { name: 'Term', exact: true });
    assert.equal(await term.inputValue(), 'term-1');
    assert.equal(await page.getByLabel('From date').isVisible(), false);
    await term.selectOption('term-2');
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await page.getByLabel('From date').fill('2026-05-01');
    await page.getByLabel('To date').fill('2026-05-31');
    await page.getByRole('combobox', { name: 'Collection grouping' }).selectOption('monthly');
    if (process.env.UI_REVIEW_DIR)
      await page.screenshot({ path: `${process.env.UI_REVIEW_DIR}/financial-report-filters.png` });
    const filtered = page.waitForRequest((request) => new URL(request.url()).searchParams.get('from') === '2026-05-01');
    await page.getByRole('button', { name: 'Apply filters' }).click();
    assert.equal(new URL((await filtered).url()).searchParams.get('termNumber'), '2');
    assert.equal(await page.getByLabel('From date').isVisible(), false);
    for (const [section, dialogName, expected] of [
      ['Fee collections', 'Export fee collections', ['2026-05-15', 'Parent Sample', 'Learner Sample', 'M-Pesa', '200.00']],
      ['Expenses by category', 'Export expenses', ['2026-05-16', 'Stationery', 'Classroom paper', '75.00']],
    ]) {
      await page.getByRole('region', { name: section, exact: true }).getByRole('button', { name: 'Export details' }).click();
      const dialog = page.getByRole('dialog', { name: dialogName });
      const downloaded = page.waitForEvent('download');
      await dialog.getByRole('button', { name: 'Download CSV' }).click();
      const chunks = [];
      for await (const chunk of await (await downloaded).createReadStream()) chunks.push(chunk);
      const csv = Buffer.concat(chunks).toString();
      assert.ok(csv.includes(expected.map((cell) => `"${cell}"`).join(',')));
      await page.evaluate(() => { window.printedFinancialReport = undefined; });
      await dialog.getByRole('button', { name: 'Print / Save PDF' }).click();
      await page.waitForFunction(() => Boolean(window.printedFinancialReport));
      const printed = await page.evaluate(() => window.printedFinancialReport);
      for (const cell of expected) assert.ok(printed.includes(cell));
      await dialog.getByRole('button', { name: 'Close dialog' }).click();
    }
    assert.equal(exports.length, 2);
    for (const query of exports) {
      assert.equal(query.get('termNumber'), '2');
      assert.equal(query.get('from'), '2026-05-01');
      assert.equal(query.get('to'), '2026-05-31');
    }
  } finally {
    await context.close();
  }
});

for (const width of [390, 768, 1366]) {
  for (const theme of ['light', 'dark']) {
    test(`bursar overview shortcuts precede compact stats (${width}px, ${theme})`, async () => {
      const {context, page} = await bursarWorkspace('BURSAR', width);
      try {
        await context.addInitScript(theme => localStorage.setItem('sms_theme', theme), theme);
        await page.route('**/api/bursar/dashboard?*', route => route.fulfill({json:{success:true,data:{
          collections:'12345678.90',today:'100.00',week:'200.00',month:'300.00',totalExpenses:'6000.00',netPosition:'-12345678.90',paymentsToday:2,
          outstanding:{outstanding:'23456789.10',learners:103,credits:'500.00'},
          recentPayments:[{id:'recent-payment',title:'Aisha Finance',number:'REC-TEST',date:'2026-11-26',amount:'100.00'}],
          recentExpenses:[{id:'recent-expense',title:'Teaching supplies',number:'VCH-TEST',date:'2026-11-26',amount:'50.00'}],
        }}}));
        await page.goto(origin + '/overview');
        await page.getByRole('heading',{name:'Financial position',exact:true}).waitFor();
        assert.equal(await page.getByRole('definition').count(), 8);
        const actions=page.getByRole('region',{name:'Finance shortcuts',exact:true});
        const stats=page.getByRole('region',{name:'Financial position',exact:true});
        const expenses = stats.getByText('Total expenses', { exact: true }).locator('..');
        assert.equal(await expenses.getByRole('definition').innerText(), 'KES 6,000.00');
        assert.equal(await stats.getByText('Learner credits', { exact: true }).count(), 0);
        const actionBox=await actions.boundingBox(), statBox=await stats.boundingBox();
        assert.ok(actionBox.y+actionBox.height<=statBox.y, 'Shortcuts must appear before the financial stats');
        for (const [label,href] of [
          ['Record fee payment','/fee-payments'],['Record expense','/expenses'],
          ['Find learner balance','/learner-balances'],['View reports','/financial-reports'],
          ['Outstanding fees','/outstanding-fees'],['Non-fee income','/other-income'],
          ['Fee structures','/fee-structures'],['Finance audit','/finance-audit'],
        ]) assert.equal(await actions.getByRole('link',{name:new RegExp(`^${label}`)}).getAttribute('href'),href);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        assert.equal(await page.locator('html').evaluate(el=>el.classList.contains('dark')),theme==='dark');
        if(process.env.UI_REVIEW_DIR)await page.screenshot({path:`${process.env.UI_REVIEW_DIR}/bursar-overview-${width}-${theme}.png`,fullPage:true});
        await actions.getByRole('link',{name:/^Non-fee income/}).click();
        await page.getByRole('heading',{name:'Non-Fee Income',exact:true,level:1}).waitFor();
        assert.equal(new URL(page.url()).pathname,'/other-income');
      } finally {await context.close();}
    });
  }
}

async function learnerAccountWorkspace(width, theme = "dark", pending = false, role = "BURSAR") {
  const setup = await bursarWorkspace(role, width);
  const { page, context } = setup;
  const requests = [];
  await context.addInitScript(
    (theme) => localStorage.setItem("sms_theme", theme),
    theme,
  );
  const options = {
    school: {
      schoolName: "Review school",
      currentAcademicYear: 2026,
      address: "Print-only school address",
      logoUrl: "/logo.svg",
    },
    classes: [
      { id: "pg", name: "Playgroup" },
      { id: "pp1", name: "PP1" },
      { id: "g4", name: "Grade 4" },
    ],
    categories: [],
    terms: [
      { id: "t1", year: 2026, termNumber: 1 },
      { id: "t2", year: 2026, termNumber: 2, isCurrent: true },
    ],
  };
  await page.route("**/api/bursar/options", (route) =>
    route.fulfill({ json: { success: true, data: options } }),
  );
  await page.route('**/api/finance/current-period',route=>route.fulfill({json:{success:true,data:{id:'t2',year:2026,termNumber:2}}}));
  const rowFor = (classId) => ({
    id: `learner-${classId}`,
    classId,
    className: classId === "pp1" ? "PP1" : "Grade 4",
    learnerName: classId === "pp1" ? "Aisha Account" : "Ali Account",
    assessmentNumber: classId === "pp1" ? "KNEC-PP1" : "KNEC-G4",
    guardianName: "Parent Account",
    guardianPhone: "0700000000",
    expected: classId === "pp1" ? "6000.00" : "7500.00",
    paid: classId === "pp1" ? "1000.00" : "6000.00",
    outstanding: classId === "pp1" ? "3000.00" : "7000.00",
    arrearsBroughtForward: classId === "pp1" ? "0.00" : "5500.00",
    advanceBroughtForward: classId === "pp1" ? "2000.00" : "0.00",
    advanceForNextTerm: "0.00",
    balanceComplete: true,
    feeFromStructure: pending,
    billCount: pending ? 0 : 1,
    status: "ACTIVE",
  });
  await page.route("**/api/bursar/balances?*", (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const classId = url.searchParams.get("classId");
    return route.fulfill({
      json: {
        success: true,
        data: {
          items: classId ? [rowFor(classId)] : [],
          total: classId ? 1 : 0,
          period:{id:"t2",year:2026,termNumber:2},
        },
      },
    });
  });
  await page.route("**/api/finance/students/*/statement?*", (route) => {
    const url = new URL(route.request().url());
    const id = url.pathname.split("/")[4];
    const account = rowFor(id === "learner-pp1" ? "pp1" : "g4");
    return route.fulfill({
      json: {
        success: true,
        data: {
          student: {
            id,
            fullName: account.learnerName,
            assessmentNumber: account.assessmentNumber,
            className: account.className,
          },
          period: { academicYear: 2026, termNumber: 2 },
          account: {
            ...account,
            expectedAmount: account.expected,
            paidAmount: account.paid,
            openingBalance: "-2000.00",
            appliedToTerm: "3000.00",
            paidToArrears: "0.00",
          },
          summary: {
            totalBilled: 6000,
            totalPaid: 1000,
            totalBalance: 3000,
            ledgerReconciles: true,
          },
          openingSources: [
            {
              year: 2026,
              termNumber: 1,
              charges: "6000.00",
              paid: "8000.00",
              closingBalance: "-2000.00",
            },
          ],
          bills: [],
          payments: [],
          ledger: [
            {
              id: "opening",
              date: "2026-05-01",
              description: "Advance brought forward",
              debit: 0,
              credit: 2000,
              balance: -2000,
            },
            {
              id: "bill",
              date: "2026-05-01",
              description: "Term 2 fee",
              debit: 5500,
              credit: 0,
              balance: 3500,
            },
            {
              id: "bill:activity",
              date: "2026-05-02",
              description: "Activity fee",
              debit: 500,
              credit: 0,
              balance: 4000,
            },
            {
              id: "payment:receipt",
              date: "2026-05-10T12:00:00+03:00",
              description: "REC-ACCOUNT · MANUAL_MPESA",
              allocations: [{ termNumber: 2, year: 2026, amount: "1000.00" }],
              debit: 0,
              credit: 1000,
              balance: 3000,
            },
            {
              id: "carry-forward:one",
              date: "2026-05-11",
              description: "Carried forward to Term 2 / 2026",
              carryForward: { amount: "1250.00", sourceTerm: 1, sourceYear: 2026 },
              debit: 0,
              credit: 0,
              balance: 3000,
            },
          ],
        },
      },
    });
  });
  return { ...setup, requests };
}
for (const width of [390, 768, 1366])
  for (const theme of ["light", "dark"]) {
    test(`learner balances group one grade and show compact carry-forward statements (${width}px, ${theme})`, async () => {
      const { context, page, requests } = await learnerAccountWorkspace(
        width,
        theme,
      );
      try {
        await page.setViewportSize({ width, height: 650 });
        await page.goto(origin + "/learner-balances");
        await page
          .getByText("KNEC-PP1", { exact: true })
          .filter({ visible: true })
          .first()
          .waitFor();
        assert.equal(
          await page
            .getByRole("combobox", { name: "Grade", exact: true })
            .inputValue(),
          "pp1",
        );
        assert.equal(
          await page
            .getByRole("combobox", { name: "Academic year", exact: true })
            .count(),
          0,
        );
        assert.equal(
          await page
            .getByRole("combobox", { name: "Term", exact: true })
            .count(),
          0,
        );
        assert.equal(
          await page
            .getByRole("combobox", { name: "Level", exact: true })
            .count(),
          0,
        );
        assert.ok(
          requests.length &&
            requests.every((url) => url.searchParams.get("classId") === "pp1"),
        );
        assert.equal(
          await page
            .getByRole("button", { name: /Print this page|^Refresh/ })
            .count(),
          0,
        );
        assert.equal(
          await page
            .getByText("Print-only school address", { exact: true })
            .count(),
          0,
        );
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        if (process.env.UI_REVIEW_DIR)
          await page.screenshot({
            path: `${process.env.UI_REVIEW_DIR}/learner-balances-${width}-${theme}.png`,
            fullPage: true,
          });
        await page
          .getByRole("button", { name: /^Statement(?: for .+)?$/ })
          .filter({ visible: true })
          .first()
          .click();
        const dialog = page.getByRole("dialog", {
          name: "Learner fee statement",
          exact: true,
        });
        await dialog
          .getByText("REC-ACCOUNT", { exact: true })
          .filter({ visible: true })
          .first()
          .waitFor();
        const carrySummary = dialog.getByRole("region", { name: "Approved carry-forwards" });
        await carrySummary.getByText("Carried forward to Term 2 / 2026", { exact: true }).waitFor();
        await carrySummary.getByText("1,250.00", { exact: true }).waitFor();
        await dialog.getByText("10 May 2026", { exact: true }).filter({ visible: true }).waitFor();
        await dialog.getByText(/^M-Pesa · Applied/).filter({ visible: true }).waitFor();
        await dialog.getByText("Dr = balance due · Cr = credit", { exact: true }).waitFor();

        const summary = dialog.getByRole("region", { name: "Account summary" });
        const opening = summary.getByText("Opening balance", { exact: true }).locator("..");
        assert.match(await opening.innerText(), /2,000\.00\s*Cr/);
        const closing = summary.getByText("Closing balance", { exact: true }).locator("..");
        assert.match(await closing.innerText(), /3,000\.00\s*Dr/);

        const charges = summary.getByText("Charges", { exact: true }).locator("..");
        const payments = summary.getByText("Payments", { exact: true }).locator("..");
        await charges.getByText("6,000.00", { exact: true }).waitFor();
        await payments.getByText("1,000.00", { exact: true }).waitFor();
        const transactionTable = dialog.getByRole("table");
        assert.equal(await transactionTable.getByRole("row").count(), 4);
        assert.ok(await transactionTable.evaluate((table) => table.scrollWidth <= table.parentElement.clientWidth));
        assert.ok(await dialog.getByText("Statement details", { exact: true }).evaluate((toggle) => !toggle.parentElement.open));
        if (process.env.UI_REVIEW_DIR)
          await dialog.screenshot({ path: `${process.env.UI_REVIEW_DIR}/statement-initial-${width}-${theme}.png` });
        assert.ok(await carrySummary.evaluate((section) => {
          const dialog = section.closest('[role="dialog"]');
          return section.getBoundingClientRect().bottom <= dialog.getBoundingClientRect().bottom;
        }), "the complete short statement fits in the initial dialog view");

        if (width >= 768) {
          const table = dialog.getByRole("table");
          for (const label of ["Charges (KES)", "Paid (KES)", "Balance (KES)"]) {
            const header = table.getByRole("columnheader", { name: label, exact: true });
            assert.equal(await header.evaluate((el) => getComputedStyle(el).textAlign), "right");
          }
          const paid = table.getByRole("row").filter({ hasText: "REC-ACCOUNT" }).getByRole("cell").nth(3);
          assert.equal(await paid.innerText(), "1,000.00");
          assert.equal(await paid.evaluate((el) => getComputedStyle(el).fontVariantNumeric), "tabular-nums");
          assert.equal(await table.getByText(/Carried forward to/).count(), 0);
          assert.equal(await table.getByText(/Advance brought forward/).count(), 0);
        }

        if (width === 390 && theme === "dark") {
          await page.evaluate(() => {
            const append = document.body.appendChild;
            document.body.appendChild = function (element) {
              const result = append.call(this, element);
              if (element instanceof HTMLIFrameElement) {
                element.contentWindow.print = () => {
                  const sheet = element.contentDocument;
                  window.printedLedger = {
                    transactions: sheet.querySelector("tbody").textContent,
                    approvals: sheet.querySelector('[aria-label="Approved carry-forwards"]').textContent,
                    headers: sheet.querySelector("thead").textContent,
                  };
                  element.contentWindow.dispatchEvent(new Event("afterprint"));
                };
              }
              return result;
            };
          });
          await dialog.getByRole("button", { name: "Print statement / Save PDF" }).click();
          const printed = await page.waitForFunction(() => window.printedLedger);
          const ledger = await printed.jsonValue();
          assert.match(ledger.headers, /Paid \(KES\)/);
          assert.match(ledger.transactions, /REC-ACCOUNT/);
          assert.doesNotMatch(ledger.transactions, /KES|Carried forward to/);
          assert.match(ledger.approvals, /Carried forward to Term 2.*1,250\.00/s);
        }
        assert.equal(
          await dialog.getByRole("img", { name: "School logo" }).count(),
          0,
        );
        assert.equal(
          await dialog
            .getByText("Print-only school address", { exact: true })
            .isVisible(),
          false,
        );
        await dialog.getByText("Statement details", { exact: true }).click();
        await dialog.getByText("2026 · Term 1", { exact: true }).waitFor();
        await dialog.getByText("Statement details", { exact: true }).click();
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        if (process.env.UI_REVIEW_DIR)
          await page.screenshot({
            path: `${process.env.UI_REVIEW_DIR}/learner-statement-${width}-${theme}.png`,
            fullPage: true,
          });
        await dialog
          .getByRole("button", { name: "Close dialog", exact: true })
          .click();
        await page
          .getByRole("combobox", { name: "Grade", exact: true })
          .selectOption("g4");
        await page
          .getByText("KNEC-G4", { exact: true })
          .filter({ visible: true })
          .first()
          .waitFor();
        assert.equal(
          await page.getByText("KNEC-PP1", { exact: true }).count(),
          0,
        );
        assert.equal(requests.at(-1).searchParams.get("classId"), "g4");
      } finally {
        await context.close();
      }
    });
  }

test("finance history preserves the selected accounting period", async () => {
  const { context, page, requests } = await financeWorkspace("BURSAR", 390);
  try {
    await page.goto(origin + "/finance?section=checks&academicYear=2025&termNumber=2");
    await page
      .getByRole("heading", { name: "Internal balance checks", exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole("spinbutton", { name: "Finance academic year", exact: true })
        .inputValue(),
      "2025",
    );
    assert.equal(
      await page
        .getByRole("combobox", { name: "Finance term", exact: true })
        .inputValue(),
      "2",
    );
    assert.ok(
      requests.some(
        (url) =>
          url.pathname.endsWith("/reconciliation") &&
          url.searchParams.get("academicYear") === "2025" &&
          url.searchParams.get("termNumber") === "2",
      ),
    );
    await page.getByRole("button", { name: "Payments Ledger", exact: true }).click();
    await page.getByText("REC-PAGE-0", { exact: true }).waitFor();
    assert.ok(requests.some((url) =>
      url.pathname.endsWith("/payments") &&
      url.searchParams.get("academicYear") === "2025" &&
      url.searchParams.get("termNumber") === "2"
    ));
  } finally {
    await context.close();
  }
});

test("learner balances opens historical statements in the selected term", async () => {
  const { context, page, requests } = await financeWorkspace("BURSAR", 390);
  try {
    await page.goto(origin + "/learner-balances");
    await page.getByRole("button", { name: "Statement history", exact: true }).click();
    await page.getByRole("combobox", { name: "Statement term", exact: true }).selectOption("1");
    await page.getByRole("searchbox", { name: "Find learner", exact: true }).fill("Aisha");
    await page.getByRole("list", { name: "Matching learners" }).getByRole("button", { name: /Aisha Finance/ }).click();
    const statement = page.getByRole("dialog", { name: "Learner fee statement" });
    await statement.getByRole("heading", { name: "Aisha Finance" }).waitFor();
    assert.ok(requests.some((url) =>
      url.pathname.endsWith("/statement") && url.searchParams.get("termNumber") === "1"
    ));
  } finally {
    await context.close();
  }
});

test("Head Teacher can view historical receipts in the finance ledger without reversal actions", async () => {
  const { context, page, requests } = await financeWorkspace("HEAD_TEACHER", 768);
  try {
    await page.route("**/api/finance/receipts/payment-0", (route) => route.fulfill({
      json: { success: true, data: { receiptNumber: "REC-PAGE-0", studentName: "Aisha Finance", paymentDate: "2026-11-22T08:00:00Z", amountPaid: "100.00", paymentMethod: "CASH", isReversed: true } },
    }));
    await page.goto(origin + "/finance?section=reversals");
    await page.getByRole("button", { name: "View receipt", exact: true }).click();
    const receipt = page.getByRole("dialog", { name: "Official Fee Payment Receipt" });
    await receipt.getByText("REC-PAGE-0", { exact: true }).waitFor();
    assert.equal(await receipt.getByText(/reversed/i).count(), 0);
    await receipt.getByRole("button", { name: "Close dialog", exact: true }).click();
    assert.equal(await page.getByRole("button", { name: /reversal/i }).count(), 0);
    assert.ok(!requests.some((url) => url.pathname.includes("/reversals")));
  } finally {
    await context.close();
  }
});

test('current fee balances and statements need no billing controls', async () => {
  const { context, page } = await learnerAccountWorkspace(390, 'light', true);
  try {
    await page.goto(origin + '/learner-balances');
    await page
      .getByText('Aisha Account', { exact: true })
      .filter({ visible: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole('link', { name: 'Review term bills', exact: true })
        .count(),
      0,
    );
    assert.equal(await page.getByText(/Bill pending/).count(), 0);
    await page
      .getByRole('button', { name: /^Statement(?: for .+)?$/ })
      .filter({ visible: true })
      .first()
      .click();
    const dialog = page.getByRole('dialog', {
      name: 'Learner fee statement',
      exact: true,
    });
    await dialog
      .getByText('Term 2 fee', { exact: true })
      .filter({ visible: true })
      .waitFor();
    assert.equal(await dialog.getByText(/bill pending|preview/i).count(), 0);
  } finally {
    await context.close();
  }
});

async function parentPaymentWorkspace(role = 'BURSAR', width = 390) {
  const setup = await financeWorkspace(role, width);
  const { page } = setup;
  const term = {
    id: 'term-one',
    year: 2026,
    termNumber: 1,
    schoolName: 'Review school',
    poBox: 'P.O. Box 7768 - 30100, Eldoret',
    contactPhone: '0700 581 843',
  };
  const parent = {
    id: 'parent-one',
    fullName: 'Parent Finance',
    phone: '0700000000',
    childCount: 2,
  };
  const children = [
    {
      id: 'learner-finance',
      learnerName: 'Aisha Finance',
      className: 'Grade 6',
      assessmentNumber: 'KNEC-FIN',
      previousBalance: '3000.00',
      currentBalance: '7000.00',
      outstanding: '10000.00',
      maxPayable: '10000.00',
      recordsConsistent: true,
      billCount: 2,
    },
    {
      id: 'learner-sibling',
      learnerName: 'Ali Finance',
      className: 'Grade 4',
      assessmentNumber: 'KNEC-SIB',
      previousBalance: '2000.00',
      currentBalance: '7000.00',
      outstanding: '9000.00',
      maxPayable: '9000.00',
      recordsConsistent: true,
      billCount: 2,
    },
  ];
  await page.route('**/api/finance/current-period', (route) =>
    route.fulfill({ json: { success: true, data: term } }),
  );
  await page.route('**/api/finance/parents?*', (route) =>
    route.fulfill({ json: { success: true, data: [parent] } }),
  );
  await page.route('**/api/finance/parents/*/payment-context', (route) =>
    route.fulfill({
      json: { success: true, data: { parent, term, children } },
    }),
  );
  const result = (payload) => ({
    id: 'family-payment',
    parentId: parent.id,
    parentName: parent.fullName,
    term,
    amount: payload.entries
      .reduce((n, e) => n + Number(e.amountPaid), 0)
      .toFixed(2),
    receipts: payload.entries.map((e, i) => {
      const child = children.find((c) => c.id === e.studentId);
      const prior = Math.min(
        Number(child.previousBalance),
        Number(e.amountPaid),
      );
      return {
        id: 'receipt-' + i,
        receiptNumber: 'REC-FAMILY-' + i,
        studentId: e.studentId,
        studentName: child.learnerName,
        className: child.className,
        recordedByName: 'Review Bursar',
        assessmentNumber: child.assessmentNumber,
        paidBy: parent.fullName,
        amountPaid: e.amountPaid,
        balanceAfterPayment: (Number(child.outstanding) - Number(e.amountPaid)).toFixed(2),
        paymentMethod: payload.paymentMethod,
        mpesaRefCode: payload.mpesaRefCode,
        paymentDate: payload.paymentDate,
        academicYear: term.year,
        termNumber: term.termNumber,
        allocations: [
          { year: 2025, termNumber: 3, amount: prior.toFixed(2) },
          ...(Number(e.amountPaid) > prior
            ? [
                {
                  year: 2026,
                  termNumber: 1,
                  amount: (Number(e.amountPaid) - prior).toFixed(2),
                },
              ]
            : []),
        ],
      };
    }),
  });
  const open = async () => {
    await page.goto(origin + '/fee-payments');
    await page
      .getByRole('textbox', { name: 'Parent name or phone', exact: true })
      .fill('Parent');
    await page.getByRole('button', { name: /^Parent Finance/ }).click();
    await page
      .getByRole('spinbutton', {
        name: 'Amount for Aisha Finance (KES)',
        exact: true,
      })
      .waitFor();
  };
  return { ...setup, term, parent, children, result, open };
}
for (const width of [390, 768, 1366])
  for (const method of ['CASH', 'MANUAL_MPESA'])
    test(`parent payment modal records ${method} with separate sibling receipts (${width}px)`, async () => {
      const { context, page, result, open } = await parentPaymentWorkspace(
        'BURSAR',
        width,
      );
      const writes = [];
      try {
        await page.route('**/api/finance/parent-payments', (route) => {
          const payload = route.request().postDataJSON();
          writes.push(payload);
          return route.fulfill({
            json: { success: true, data: result(payload) },
          });
        });
        if (process.env.UI_REVIEW_DIR && method === 'CASH') {
          await page.goto(origin + '/fee-payments');
          await page
            .getByRole('textbox', { name: 'Parent name or phone' })
            .waitFor();
          await page.screenshot({
            path: `${process.env.UI_REVIEW_DIR}/record-fee-payment-${width}.png`,
            fullPage: true,
          });
        }
        await open();
        const dialog = page.getByRole('dialog', {
          name: 'Parent fee payment',
          exact: true,
        });
        assert.equal(
          await dialog
            .getByRole('textbox', { name: 'Payer name', exact: true })
            .count(),
          0,
        );
        assert.equal(
          await page
            .getByRole('combobox', { name: /Academic year|Payment term/ })
            .count(),
          0,
        );
        const select = dialog.getByRole('combobox', {
          name: 'Payment method',
          exact: true,
        });
        assert.deepEqual(await select.locator('option').allTextContents(), [
          'Cash',
          'M-Pesa',
        ]);
        const a = dialog.getByRole('spinbutton', {
          name: 'Amount for Aisha Finance (KES)',
          exact: true,
        });
        await a.fill('10000.01');
        await dialog.getByText(/overpayment credit carried forward to next term/).waitFor();
        assert.equal(
          await dialog
            .getByRole('button', {
              name: 'Confirm payment & issue receipts',
              exact: true,
            })
            .isDisabled(),
          false,
        );
        await a.fill('4000.00');
        await dialog
          .getByRole('spinbutton', {
            name: 'Amount for Ali Finance (KES)',
            exact: true,
          })
          .fill('2000.00');
        await select.selectOption(method);
        if (method === 'MANUAL_MPESA') {
          await dialog
            .getByRole('button', {
              name: 'Confirm payment & issue receipts',
              exact: true,
            })
            .click();
          assert.equal(writes.length, 0);
          await dialog
            .getByRole('textbox', {
              name: 'M-Pesa transaction code',
              exact: true,
            })
            .fill(' family123 ');
        }
        assert.ok(
          await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
        );
        if (process.env.UI_REVIEW_DIR)
          await page.screenshot({
            path: `${process.env.UI_REVIEW_DIR}/parent-payment-${method}-${width}.png`,
            fullPage: true,
          });
        await dialog
          .getByRole('button', {
            name: 'Confirm payment & issue receipts',
            exact: true,
          })
          .click();
        await page
          .getByRole('heading', {
            name: 'Separate learner receipts',
            exact: true,
          })
          .waitFor();
        assert.equal(writes.length, 1);
        assert.ok(writes[0].requestKey);
        assert.equal(writes[0].parentId, 'parent-one');
        assert.equal(writes[0].currentTermId, 'term-one');
        assert.equal(writes[0].entries.length, 2);
        assert.equal(writes[0].paidBy, undefined);
        assert.equal(
          writes[0].mpesaRefCode,
          method === 'MANUAL_MPESA' ? 'FAMILY123' : undefined,
        );
        await page
          .getByRole('button', {
            name: 'View receipt for Aisha Finance',
            exact: true,
          })
          .click();
        const receipt = page.getByRole('dialog', {
          name: 'Official Fee Payment Receipt',
          exact: true,
        });
        await receipt.getByText('REC-FAMILY-0', { exact: true }).waitFor();
        await receipt.getByText('Term 3 / 2025', { exact: true }).waitFor();
        await receipt.getByText('Term 1 / 2026', { exact: true }).waitFor();
        assert.ok(
          await receipt.evaluate((el) => el.scrollWidth <= el.clientWidth),
        );
        await receipt
          .getByRole('columnheader', { name: 'Being payment of' })
          .waitFor();
        await receipt.getByText('P.O. Box 7768 - 30100, Eldoret').waitFor();
        await receipt
          .getByText('four thousand only', { exact: true })
          .waitFor();
        await receipt.getByText('M-Pesa reference', { exact: true }).waitFor();
        assert.equal(await receipt.getByText(/Cheque No/i).count(), 0);
        if (method === 'MANUAL_MPESA')
          await receipt.getByText('FAMILY123', { exact: true }).waitFor();
        if (width === 390 && method === 'MANUAL_MPESA') {
          if (process.env.UI_REVIEW_DIR) {
            await receipt.screenshot({
              path: `${process.env.UI_REVIEW_DIR}/school-fee-receipt.png`,
            });
          }
          await page.evaluate(() => {
            const append = document.body.appendChild;
            document.body.appendChild = function (element) {
              const result = append.call(this, element);
              if (element instanceof HTMLIFrameElement) {
                element.contentWindow.print = () => {
                  const sheet = element.contentDocument;
                  window.printedReceipt = {
                    text: sheet.body.textContent,
                    paperHeight: sheet
                      .querySelector('main')
                      .getBoundingClientRect().height,
                    controls:
                      sheet.querySelectorAll('button, nav, #root').length,
                    pageRule: Array.from(
                      sheet.querySelectorAll('style'),
                      (style) => style.textContent,
                    ).find((css) => css.includes('@page')),
                  };
                  element.contentWindow.dispatchEvent(new Event('afterprint'));
                };
              }
              return result;
            };
          });
          await receipt.getByRole('button', { name: 'Print Receipt' }).click();
          const print = await page.waitForFunction(() => window.printedReceipt);
          const sheet = await print.jsonValue();
          assert.match(sheet.pageRule, /size: A5 portrait/);
          assert.match(sheet.text, /M-Pesa referenceFAMILY123/);
          assert.match(sheet.text, /Balance \(Kshs\.\)6,000\.00/);
          assert.equal(sheet.controls, 0);
          assert.ok(sheet.paperHeight < (210 * 96) / 25.4);
        }
      } finally {
        await context.close();
      }
    });
for (const failure of ['NETWORK', 'SERVER'])
  test(`a failed parent payment (${failure}) retries with one key and one set of receipts`, async () => {
    const { context, page, result, open } = await parentPaymentWorkspace();
    const writes = [];
    try {
      await page.route('**/api/finance/parent-payments', (route) => {
        const payload = route.request().postDataJSON();
        writes.push(payload);
        if (writes.length === 1)
          return failure === 'NETWORK'
            ? route.abort('failed')
            : route.fulfill({
                status: 503,
                json: {
                  success: false,
                  message: 'Payment outcome unconfirmed.',
                },
              });
        return route.fulfill({
          json: { success: true, data: result(payload) },
        });
      });
      await open();
      await page
        .getByRole('spinbutton', {
          name: 'Amount for Aisha Finance (KES)',
          exact: true,
        })
        .fill('1000');
      await page
        .getByRole('button', {
          name: 'Confirm payment & issue receipts',
          exact: true,
        })
        .click();
      await page.getByText(/A payment attempt is unresolved/).waitFor();
      await page
        .getByRole('button', {
          name: 'Confirm payment & issue receipts',
          exact: true,
        })
        .click();
      await page
        .getByRole('heading', {
          name: 'Separate learner receipts',
          exact: true,
        })
        .waitFor();
      assert.equal(writes.length, 2);
      assert.equal(writes[0].requestKey, writes[1].requestKey);
      assert.deepEqual(writes[0].entries, writes[1].entries);
    } finally {
      await context.close();
    }
  });
test('wrong-parent context and missing receipt allocations cannot silently confirm a payment', async () => {
  const { context, page, parent, children, term, open } =
    await parentPaymentWorkspace();
  try {
    await page.route('**/api/finance/parents/*/payment-context', (route) =>
      route.fulfill({
        json: {
          success: true,
          data: { parent: { ...parent, id: 'wrong-parent' }, term, children },
        },
      }),
    );
    await page.goto(origin + '/fee-payments');
    await page
      .getByRole('textbox', { name: 'Parent name or phone', exact: true })
      .fill('Parent');
    await page.getByRole('button', { name: /^Parent Finance/ }).click();
    await page
      .getByText('The server returned an unexpected response. Please retry.', {
        exact: true,
      })
      .waitFor();
    assert.equal(await page.getByRole('spinbutton').count(), 0);
    await page.route('**/api/finance/parents/*/payment-context', (route) =>
      route.fulfill({
        json: { success: true, data: { parent, term, children } },
      }),
    );
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await page
      .getByRole('spinbutton', {
        name: 'Amount for Aisha Finance (KES)',
        exact: true,
      })
      .fill('1000');
    await page.route('**/api/finance/parent-payments', (route) => {
      const payload = route.request().postDataJSON();
      return route.fulfill({
        json: {
          success: true,
          data: {
            parentId: parent.id,
            term,
            amount: '1000.00',
            receipts: [
              {
                id: 'bad-receipt',
                receiptNumber: 'REC-BAD',
                studentId: 'learner-finance',
                paymentMethod: 'CASH',
                amountPaid: '1000.00',
                paymentDate: payload.paymentDate,
                allocations: [],
              },
            ],
          },
        },
      });
    });
    await page
      .getByRole('button', {
        name: 'Confirm payment & issue receipts',
        exact: true,
      })
      .click();
    await page.getByText(/A payment attempt is unresolved/).waitFor();
    assert.equal(
      await page
        .getByRole('heading', {
          name: 'Separate learner receipts',
          exact: true,
        })
        .count(),
      0,
    );
  } finally {
    await context.close();
  }
});
test('bursars request carry-forward and the Head Teacher can carry it directly or review requests', async () => {
  for (const role of ['BURSAR', 'HEAD_TEACHER']) {
    const { context, page } = await learnerAccountWorkspace(
      390,
      'dark',
      false,
      role,
    );
    let requested, decision;
    try {
      await page.route('**/api/finance/students/*/carry-options', (route) =>
        route.fulfill({
          json: {
            success: true,
            data: [
              {
                termId: 'prior-term',
                year: 2025,
                termNumber: 3,
                amount: '3000.00',
              },
            ],
          },
        }),
      );
      await page.route('**/api/finance/carry-forward?*', (route) =>
        route.fulfill({
          json: {
            success: true,
            data: {
              items: [
                {
                  id: 'request-one',
                  studentId: 'learner-pp1',
                  learnerName: 'Aisha Account',
                  parentName: 'Parent Account',
                  year: 2025,
                  termNumber: 3,
                  amount: '3000.00',
                  status: 'PENDING',
                },
                {
                  id: 'approved-request',
                  studentId: 'learner-pp1',
                  learnerName: 'Aisha Account',
                  parentName: 'Parent Account',
                  year: 2026,
                  termNumber: 1,
                  amount: '500.00',
                  status: 'APPROVED',
                  untilYear: 2026,
                  untilTerm: 2,
                },
              ],
              total: 2,
              currentTerm: { id: 't2', year: 2026, termNumber: 2 },
            },
          },
        }),
      );
      await page.route('**/api/finance/carry-forward', (route) => {
        requested = route.request().postDataJSON();
        return route.fulfill({ json: { success: true, data: { status: role === 'HEAD_TEACHER' ? 'APPROVED' : 'PENDING' } } });
      });
      await page.route('**/api/finance/carry-forward/*/decision', (route) => {
        decision = route.request().postDataJSON();
        return route.fulfill({ json: { success: true, data: {} } });
      });
      await page.goto(origin + '/learner-balances');
      await page
        .getByRole('button', { name: 'Carry-forward', exact: true })
        .filter({ visible: true })
        .first()
        .click();
      const dialog = page.getByRole('dialog', {
        name: role === 'HEAD_TEACHER' ? 'Carry balance forward' : 'Request carry-forward permission',
        exact: true,
      });
      await dialog
        .getByRole('button', { name: role === 'HEAD_TEACHER' ? 'Carry forward' : 'Request permission', exact: true })
        .click();
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(requested.reason, undefined);
      assert.equal(requested.currentTermId, 't2');
      assert.equal(decision, undefined);
      await page.getByText(
        role === 'HEAD_TEACHER'
          ? 'Balance carried forward to Term 3, 2026.'
          : 'Carry-forward request sent to the Head Teacher.',
        { exact: true },
      ).waitFor();
      await page.getByRole('button', {
        name: role === 'HEAD_TEACHER' ? 'Carry-forward review' : 'Carry-forward requests',
        exact: true,
      }).click();
      await page.getByText(/Aisha Account · Term 3/).waitFor();
      await page.getByText('Carried to Term 2 · 2026', { exact: true }).waitFor();
      if (role === 'HEAD_TEACHER') {
        assert.equal(requested.expectedAmount, '3000.00');
        await page
          .getByRole('button', { name: 'Approve carry-forward', exact: true })
          .click();
        await page
          .getByText('Carry-forward approved.', { exact: true })
          .waitFor();
        assert.equal(decision.approve, true);
        assert.equal(decision.reason, undefined);
        assert.equal(decision.currentTermId, 't2');
      } else
        assert.equal(
          await page
            .getByRole('button', { name: 'Approve carry-forward', exact: true })
            .count(),
          0,
        );
    } finally {
      await context.close();
    }
  }
});

test('a teacher cannot open parent fee payment entry', async () => {
  const { context, page } = await workspace('TEACHER', 390);
  try {
    await page.goto(origin + '/fee-payments');
    await page
      .getByRole('heading', { name: 'Permission Denied', exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole('link', { name: 'Record Fee Payment', exact: true })
        .count(),
      0,
    );
  } finally {
    await context.close();
  }
});

for (const width of [390, 768, 1366])
  test(`student search fills the linked parent and opens the selected child first (${width}px)`, async () => {
    const { context, page, parent, children, result } =
      await parentPaymentWorkspace('BURSAR', width);
    const searches = [],
      writes = [];
    try {
      await page.route('**/api/finance/learners?*', (route) => {
        searches.push(
          new URL(route.request().url()).searchParams.get('search'),
        );
        return route.fulfill({
          json: {
            success: true,
            data: [
              {
                student: {
                  id: children[1].id,
                  firstName: 'Ali',
                  lastName: 'Finance',
                  assessmentNumber: 'KNEC-SIB',
                },
                guardian: parent,
                class: { name: 'Grade 4' },
              },
            ],
          },
        });
      });
      await page.route('**/api/finance/parent-payments', (route) => {
        const payload = route.request().postDataJSON();
        writes.push(payload);
        return route.fulfill({
          json: { success: true, data: result(payload) },
        });
      });
      await page.goto(origin + '/fee-payments');
      await page
        .getByRole('button', {
          name: 'Search for the student instead',
          exact: true,
        })
        .click();
      await page
        .getByRole('textbox', {
          name: 'Student name or KNEC assessment number',
          exact: true,
        })
        .fill('KNEC-SIB');
      await page.getByRole('button', { name: /^Ali Finance/ }).click();
      assert.deepEqual(searches, ['KNEC-SIB']);
      assert.equal(
        await page
          .getByRole('textbox', { name: 'Parent name or phone', exact: true })
          .inputValue(),
        parent.fullName,
      );
      const dialog = page.getByRole('dialog', {
        name: 'Parent fee payment',
        exact: true,
      });
      await dialog.getByText('Selected student', { exact: true }).waitFor();
      assert.equal(
        await dialog
          .locator('article')
          .first()
          .getByRole('heading')
          .innerText(),
        'Ali Finance',
      );
      assert.equal(await dialog.getByRole('spinbutton').count(), 2);
      await dialog
        .getByRole('spinbutton', {
          name: 'Amount for Ali Finance (KES)',
          exact: true,
        })
        .fill('1000');
      assert.ok(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
      );
      if (process.env.UI_REVIEW_DIR)
        await page.screenshot({
          path: `${process.env.UI_REVIEW_DIR}/student-payment-${width}.png`,
          fullPage: true,
        });
      await dialog
        .getByRole('button', {
          name: 'Confirm payment & issue receipts',
          exact: true,
        })
        .click();
      await page
        .getByRole('heading', {
          name: 'Separate learner receipts',
          exact: true,
        })
        .waitFor();
      assert.equal(writes.length, 1);
      assert.equal(writes[0].parentId, parent.id);
      assert.deepEqual(writes[0].entries, [
        { studentId: children[1].id, amountPaid: '1000.00' },
      ]);
    } finally {
      await context.close();
    }
  });

test('student search rejects a stale family link and can switch back to parent search', async () => {
  const { context, page, parent } = await parentPaymentWorkspace();
  try {
    await page.route('**/api/finance/learners?*', (route) =>
      route.fulfill({
        json: {
          success: true,
          data: [
            {
              student: {
                id: 'no-longer-related',
                firstName: 'Moved',
                lastName: 'Student',
              },
              guardian: parent,
              class: { name: 'Grade 4' },
            },
          ],
        },
      }),
    );
    await page.goto(origin + '/fee-payments');
    await page
      .getByRole('button', {
        name: 'Search for the student instead',
        exact: true,
      })
      .click();
    await page
      .getByRole('textbox', {
        name: 'Student name or KNEC assessment number',
        exact: true,
      })
      .fill('Moved');
    await page.getByRole('button', { name: /^Moved Student/ }).click();
    const dialog = page.getByRole('dialog', {
      name: 'Parent fee payment',
      exact: true,
    });
    await dialog
      .getByText('The server returned an unexpected response. Please retry.', {
        exact: true,
      })
      .waitFor();
    assert.equal(await dialog.getByRole('spinbutton').count(), 0);
    await dialog
      .getByRole('button', { name: 'Close dialog', exact: true })
      .click();
    await page
      .getByRole('button', {
        name: 'Search for the student instead',
        exact: true,
      })
      .click();
    await page
      .getByRole('button', {
        name: 'Search for the parent instead',
        exact: true,
      })
      .click();
    assert.equal(
      await page
        .getByRole('textbox', { name: 'Parent name or phone', exact: true })
        .inputValue(),
      '',
    );
  } finally {
    await context.close();
  }
});

for (const mode of ['parent', 'student'])
  test(`fee ${mode} search waits for one idle second and cancels pending typing`, async () => {
    const { context, page, parent } = await parentPaymentWorkspace();
    const requests = [];
    try {
      const endpoint = mode === 'parent' ? 'parents' : 'learners';
      await page.route(`**/api/finance/${endpoint}?*`, (route) => {
        requests.push(
          new URL(route.request().url()).searchParams.get('search'),
        );
        return route.fulfill({
          json: {
            success: true,
            data:
              mode === 'parent'
                ? [parent]
                : [
                    {
                      student: {
                        id: 'learner-finance',
                        firstName: 'Aisha',
                        lastName: 'Finance',
                      },
                      guardian: parent,
                      class: { name: 'Grade 6' },
                    },
                  ],
          },
        });
      });
      await page.clock.install({time:new Date('2026-12-02T10:00:00Z')});
      await page.goto(origin + '/fee-payments');
      await page
        .getByRole('textbox', { name: 'Parent name or phone', exact: true })
        .waitFor();
      await page.clock.pauseAt(new Date('2026-12-02T10:01:00Z'));
      if (mode === 'student')
        await page
          .getByRole('button', {
            name: 'Search for the student instead',
            exact: true,
          })
          .click();
      const input = page.getByRole('textbox', {
        name:
          mode === 'parent'
            ? 'Parent name or phone'
            : 'Student name or KNEC assessment number',
        exact: true,
      });
      await input.fill('Pa');
      await page.clock.runFor(150);
      assert.deepEqual(requests, []);
      await input.fill('Pare');
      await page.clock.runFor(150);
      assert.deepEqual(requests, []);
      await input.fill('Parent');
      await page.clock.runFor(299);
      assert.deepEqual(requests, []);
      await page.clock.runFor(1);
      await page
        .getByRole('button', {
          name: mode === 'parent' ? /^Parent Finance/ : /^Aisha Finance/,
        })
        .waitFor();
      assert.deepEqual(requests, ['Parent']);
      await input.fill('Parent X');
      await page.clock.runFor(150);
      await input.fill('');
      await page.clock.runFor(500);
      assert.deepEqual(requests, ['Parent']);
    } finally {
      await context.close();
    }
  });

for (const width of [390, 768, 1366])
  test(`configured current fees can be paid without manual billing (${width}px)`, async () => {
    const { context, page, children, parent, result, open } =
      await parentPaymentWorkspace('BURSAR', width);
    const writes = [];
    children[0] = {
      ...children[0],
      previousBalance: '0.00',
      currentBalance: '7000.00',
      outstanding: '7000.00',
      maxPayable: '7000.00',
      billCount: 0,
      feeFromStructure: true,
    };
    try {
      await page.route('**/api/finance/parent-payments', (route) => {
        const payload = route.request().postDataJSON();
        writes.push(payload);
        const value = result(payload);
        value.receipts[0].allocations = [
          { year: 2026, termNumber: 1, amount: '1000.00' },
        ];
        return route.fulfill({ json: { success: true, data: value } });
      });
      await open();
      const dialog = page.getByRole('dialog', {
        name: 'Parent fee payment',
        exact: true,
      });
      const input = dialog.getByRole('spinbutton', {
        name: 'Amount for Aisha Finance (KES)',
        exact: true,
      });
      assert.equal(await input.isEnabled(), true);
      assert.equal(
        await dialog
          .getByText(/not yet billed|posted balance|Review term bills/)
          .count(),
        0,
      );
      await input.fill('1000');
      assert.ok(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
      );
      if (process.env.UI_REVIEW_DIR)
        await page.screenshot({
          path: `${process.env.UI_REVIEW_DIR}/automatic-fees-${width}.png`,
          fullPage: true,
        });
      await dialog
        .getByRole('button', {
          name: 'Confirm payment & issue receipts',
          exact: true,
        })
        .click();
      await page
        .getByRole('heading', {
          name: 'Separate learner receipts',
          exact: true,
        })
        .waitFor();
      assert.equal(writes.length, 1);
      assert.equal(writes[0].parentId, parent.id);
    } finally {
      await context.close();
    }
  });

for (const width of [390, 768, 1366])
  test(`fee payment date is required, editable and sent to the API (${width}px)`, async () => {
    const { context, page, result, open } = await parentPaymentWorkspace(
      'BURSAR',
      width,
    );
    const writes = [];
    try {
      await page.route('**/api/finance/parent-payments', (route) => {
        const payload = route.request().postDataJSON();
        writes.push(payload);
        return route.fulfill({
          json: { success: true, data: result(payload) },
        });
      });
      await open();
      const dialog = page.getByRole('dialog', {
        name: 'Parent fee payment',
        exact: true,
      });
      await dialog
        .getByRole('spinbutton', {
          name: 'Amount for Aisha Finance (KES)',
          exact: true,
        })
        .fill('1000');
      const date = dialog.getByLabel('Payment date', { exact: true });
      assert.equal(await date.getAttribute('required'), '');
      assert.ok(await date.inputValue());
      await date.fill('');
      assert.equal(await date.evaluate((el) => el.validity.valueMissing), true);
      const submit = dialog.getByRole('button', {
        name: 'Confirm payment & issue receipts',
        exact: true,
      });
      assert.equal(await submit.isDisabled(), true);
      assert.equal(writes.length, 0);
      await date.fill('2026-12-01');
      if(process.env.UI_REVIEW_DIR){await date.scrollIntoViewIfNeeded();await page.screenshot({path:`${process.env.UI_REVIEW_DIR}/required-date-${width}.png`,fullPage:true});}
      assert.equal(await submit.isEnabled(), true);
      await submit.click();
      await page
        .getByRole('heading', {
          name: 'Separate learner receipts',
          exact: true,
        })
        .waitFor();
      assert.equal(writes[0].paymentDate, '2026-12-01T12:00:00+03:00');
    } finally {
      await context.close();
    }
  });

test('a changed family with no eligible learners offers retry without an empty payment form', async () => {
  const { context, page, parent, term, children } =
    await parentPaymentWorkspace();
  try {
    await page.route('**/api/finance/parents/*/payment-context', (route) =>
      route.fulfill({
        json: { success: true, data: { parent, term, children: [] } },
      }),
    );
    await page.goto(origin + '/fee-payments');
    await page
      .getByRole('textbox', { name: 'Parent name or phone', exact: true })
      .fill('Parent');
    await page.getByRole('button', { name: /^Parent Finance/ }).click();
    const dialog = page.getByRole('dialog', {
      name: 'Parent fee payment',
      exact: true,
    });
    await dialog.getByText(/No eligible learner accounts were found/).waitFor();
    assert.equal(
      await dialog
        .getByRole('button', {
          name: 'Confirm payment & issue receipts',
          exact: true,
        })
        .count(),
      0,
    );
    assert.equal(
      await dialog.getByLabel('Payment date', { exact: true }).count(),
      0,
    );
    await page.route('**/api/finance/parents/*/payment-context', (route) =>
      route.fulfill({
        json: { success: true, data: { parent, term, children } },
      }),
    );
    await dialog
      .getByRole('button', { name: 'Try again', exact: true })
      .click();
    await dialog
      .getByRole('spinbutton', {
        name: 'Amount for Aisha Finance (KES)',
        exact: true,
      })
      .waitFor();
  } finally {
    await context.close();
  }
});

for (const wrong of ['missing', 'different'])
  test(`an unverified ${wrong} receipt date cannot silently confirm a payment`, async () => {
    const { context, page, result, open } = await parentPaymentWorkspace();
    try {
      await page.route('**/api/finance/parent-payments', (route) => {
        const payload = route.request().postDataJSON();
        const value = result(payload);
        value.receipts[0].paymentDate =
          wrong === 'missing' ? undefined : '2026-01-01T12:00:00+03:00';
        return route.fulfill({ json: { success: true, data: value } });
      });
      await open();
      await page
        .getByRole('spinbutton', {
          name: 'Amount for Aisha Finance (KES)',
          exact: true,
        })
        .fill('1000');
      await page
        .getByRole('button', {
          name: 'Confirm payment & issue receipts',
          exact: true,
        })
        .click();
      await page.getByText(/A payment attempt is unresolved/).waitFor();
      assert.equal(
        await page
          .getByRole('heading', {
            name: 'Separate learner receipts',
            exact: true,
          })
          .count(),
        0,
      );
    } finally {
      await context.close();
    }
  });

test('a partial payment offers carry-forward without leaving the receipts page', async () => {
  const { context, page, result, open } = await parentPaymentWorkspace(
    'BURSAR',
    390,
  );
  const requests = [];
  const options = [
    {
      studentId: 'learner-finance',
      termId: 'term-one',
      year: 2026,
      termNumber: 1,
      amount: '2500.00',
    },
    {
      studentId: 'learner-sibling',
      termId: 'term-one',
      year: 2026,
      termNumber: 1,
      amount: '3000.00',
    },
  ];
  let payments = 0;
  try {
    await page.route('**/api/finance/parent-payments', (route) => {
      payments++;
      return route.fulfill({
        json: {
          success: true,
          data: {
            ...result(route.request().postDataJSON()),
            carryForwardOptions: options,
          },
        },
      });
    });
    await page.route(
      '**/api/finance/parent-payments/family-payment/carry-forward',
      (route) => {
        if (route.request().method() === 'GET') {
          return route.fulfill({
            json: {
              success: true,
              data: [{ ...options[0], amount: '2000.00' }, options[1]],
            },
          });
        }
        requests.push(route.request().postDataJSON());
        if (requests.length === 1) {
          return route.fulfill({
            status: 400,
            json: {
              success: false,
              message: 'A balance changed. Refresh the remaining fees.',
            },
          });
        }
        return route.fulfill({
          json: { success: true, data: { requested: 1 } },
        });
      },
    );
    await open();
    await page
      .getByLabel('Amount for Aisha Finance (KES)', { exact: true })
      .fill('7500');
    await page
      .getByLabel('Amount for Ali Finance (KES)', { exact: true })
      .fill('6000');
    await page
      .getByRole('button', { name: 'Confirm payment & issue receipts' })
      .click();
    const prompt = page.getByRole('dialog', {
      name: 'Request carry-forward for remaining fees?',
    });
    assert.equal(await prompt.count(), 0);
    assert.equal(requests.length, 0);
    await page
      .getByRole('button', { name: 'Request carry-forward', exact: true })
      .click();
    await prompt.waitFor();
    if (process.env.UI_REVIEW_DIR) {
      await page.screenshot({ path: `${process.env.UI_REVIEW_DIR}/post-payment-carry-forward.png` });
    }
    await prompt.getByRole('button', { name: 'Not now' }).click();
    await page
      .getByRole('button', { name: 'Request carry-forward', exact: true })
      .click();
    await prompt.getByRole('checkbox', { name: /Ali Finance/ }).uncheck();
    await prompt.getByLabel('Reason (optional)').fill('Family request');
    await prompt
      .getByRole('button', { name: 'Send request to Head Teacher' })
      .click();
    await prompt
      .getByRole('alert')
      .getByText(/A balance changed/)
      .waitFor();
    await prompt
      .getByRole('button', { name: 'Refresh remaining fees' })
      .click();
    await prompt.getByText('KES 2,000.00').waitFor();
    await prompt
      .getByRole('button', { name: 'Send request to Head Teacher' })
      .click();
    await prompt.waitFor({ state: 'hidden' });
    assert.deepEqual(
      requests,
      ['2500.00', '2000.00'].map((expectedAmount) => ({
        selections: [
          { studentId: 'learner-finance', termId: 'term-one', expectedAmount },
        ],
        reason: 'Family request',
      })),
    );
    assert.equal(payments, 1);
    await page
      .getByRole('button', { name: 'View receipt for Aisha Finance' })
      .click();
    await page
      .getByRole('dialog', { name: 'Official Fee Payment Receipt' })
      .waitFor();
  } finally {
    await context.close();
  }
});

test('a fully paid learner goes straight to the receipt', async () => {
  const { context, page, result, open } = await parentPaymentWorkspace();
  try {
    await page.route('**/api/finance/parent-payments', (route) =>
      route.fulfill({
        json: {
          success: true,
          data: {
            ...result(route.request().postDataJSON()),
            carryForwardOptions: [],
          },
        },
      }),
    );
    await open();
    await page
      .getByLabel('Amount for Aisha Finance (KES)', { exact: true })
      .fill('10000');
    await page
      .getByRole('button', { name: 'Confirm payment & issue receipts' })
      .click();
    await page
      .getByRole('button', { name: 'View receipt for Aisha Finance' })
      .waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.equal(
      await page
        .getByRole('button', { name: 'Request carry-forward', exact: true })
        .count(),
      0,
    );
  } finally {
    await context.close();
  }
});

test('Secretary reviews, submits and checks delivery of a parent SMS', async () => {
  const { context, page } = await workspace('SECRETARY', 390);
  const recipient = {
    studentId: 'learner-1', studentName: 'Aisha Review', studentStatus: 'ACTIVE', className: 'Grade 7',
    guardianId: 'guardian-1', guardianName: 'Guardian Review', phoneNumber: '0712345678',
  };
  const messages = [];
  try {
    await page.route('**/api/parent-communication/learners?*', route => {
      const query = new URL(route.request().url()).searchParams;
      assert.equal(query.get('q'), 'Aisha');
      assert.equal(query.get('reason'), 'FEES');
      return route.fulfill({ json: { success: true, data: { learners: [recipient], schoolName: 'Review school' } } });
    });
    await page.route('**/api/parent-communication/learners/learner-1/messages', route => route.fulfill({ json: { success: true, data: messages } }));
    await page.route('**/api/parent-communication/messages', route => {
      const input = route.request().postDataJSON();
      assert.equal(input.studentId, recipient.studentId);
      assert.equal(input.guardianId, recipient.guardianId);
      assert.equal(input.phoneNumber, recipient.phoneNumber);
      assert.equal(input.reason, 'FEES');
      assert.equal(input.message, 'Please contact the bursar about term fees.');
      assert.match(input.requestId, /^[0-9a-f-]{36}$/);
      messages.push({ id: 'message-1', ...input, guardianName: recipient.guardianName, status: 'SENT', deliveryStatus: null, createdAt: '2026-12-13T10:00:00Z', sentByName: 'Office Staff' });
      return route.fulfill({ json: { success: true, data: { id: 'message-1', status: 'SENT' } } });
    });
    await page.route('**/api/parent-communication/messages/message-1/check-delivery', route => {
      messages[0].deliveryStatus = 'DELIVERED';
      return route.fulfill({ json: { success: true, data: null } });
    });
    await page.goto(origin + '/overview');
    await page.getByRole('region', { name: 'Office shortcuts' }).getByRole('link', { name: /^Parent Communication/ }).click();
    const reason = page.getByLabel('Reason for contacting');
    await reason.waitFor();
    assert.equal(await reason.locator('option').count(), 5);
    await reason.selectOption('FEES');
    await page.getByRole('searchbox', { name: 'Find a learner or guardian' }).fill('Aisha');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByRole('button', { name: /Aisha Review.*Grade 7.*Guardian Review/ }).click();
    const message = page.getByRole('textbox', { name: 'Message', exact: true });
    await message.fill('A'.repeat(161));
    await page.getByText('Shorten this message to fit one SMS.', { exact: false }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Review SMS' }).isDisabled(), true);
    await message.fill('Please contact the bursar about term fees.');
    await page.getByRole('button', { name: 'Review SMS' }).click();
    const review = page.getByRole('dialog', { name: 'Confirm parent SMS' });
    await review.getByText('Guardian Review', { exact: true }).waitFor();
    assert.equal(messages.length, 0);
    await review.getByRole('button', { name: 'Send SMS', exact: true }).click();
    const history = page.getByRole('region', { name: 'Recent messages' });
    await history.getByText('Submitted for delivery', { exact: true }).waitFor();
    await history.getByRole('button', { name: 'Check delivery', exact: true }).click();
    await history.getByText('Delivered', { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally {
    await context.close();
  }
});

test('Class teacher keeps the learner profile and cannot open parent communication', async () => {
  const { context, page } = await workspace('TEACHER', 390);
  const learner = { studentId: 'learner-1', id: 'learner-1', fullName: 'Aisha Review', guardianName: 'Guardian Review', guardianPhone: '0712345678', gender: 'FEMALE', attendance: { attendanceRate: 100, presentDays: 1, totalDays: 1 }, academicAverage: null };
  try {
    await page.route('**/api/teacher/class-learners', route => route.fulfill({ json: { success: true, data: { class: cls, learners: [learner], totalLearners: 1 } } }));
    await page.route('**/api/teacher/learners/learner-1/performance', route => route.fulfill({ json: { success: true, data: { student: learner, examHistory: [] } } }));
    await page.goto(origin + '/my-learners?studentId=learner-1&panel=contact');
    await page.getByRole('region', { name: 'Academic profile' }).getByText('Guardian Review', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: /contact guardian|send sms/i }).count(), 0);
    await page.goto(origin + '/parent-communication');
    await page.getByRole('heading', { name: 'Permission Denied' }).waitFor();
  } finally {
    await context.close();
  }
});

test('Head Teacher queues concluded exam results and follows sequential grade progress', async () => {
  const { context, page } = await workspace('HEAD_TEACHER', 390);
  const pp1 = { classId: 'pp1', className: 'PP1', total: 2, submitted: 1, skipped: 0, unconfirmed: 0 };
  const pp2 = { classId: 'pp2', className: 'PP2', total: 1, submitted: 0, skipped: 0, unconfirmed: 0 };
  let queued = 0;
  let nextGrade = false;
  try {
    await page.route('**/api/examinations/schoolwide-overview?*', route => route.fulfill({
      json: { success: true, data: { selectedExam: { ...exam, status: 'LOCKED' }, availableExams: [{ id: exam.id, label: exam.title }] } },
    }));
    await page.route(`**/api/examinations/schoolwide-overview/exams/${exam.id}/result-sms`, route => {
      if (route.request().method() === 'POST') queued++;
      const progress = !queued ? null : nextGrade
        ? { state: 'RUNNING', activeClassId: pp2.classId, issues: [], grades: [{ ...pp1, submitted: 2 }, pp2] }
        : { state: 'RUNNING', activeClassId: pp1.classId, issues: [], grades: [pp1, pp2] };
      return route.fulfill({ json: { success: true, data: progress } });
    });
    await page.goto(origin + '/school-results');
    const panel = page.getByRole('region', { name: 'Exam results SMS' });
    await panel.getByRole('button', { name: 'Send results to guardians' }).click();
    const confirm = page.getByRole('dialog', { name: 'Send exam results by SMS' });
    assert.equal(queued, 0);
    await confirm.getByRole('button', { name: 'Start dispatch' }).click();
    const grades = panel.getByRole('list', { name: 'Progress by grade' }).getByRole('listitem');
    await grades.nth(0).getByText('Dispatched 1/2 messages', { exact: true }).waitFor();
    await grades.nth(0).getByText('Sending', { exact: true }).waitFor();
    await grades.nth(1).getByText('Waiting', { exact: true }).waitFor();
    nextGrade = true;
    await page.evaluate((id) => window.dispatchEvent(new CustomEvent('staff-sms-progress', { detail: id })), exam.id);
    await grades.nth(0).getByText('Complete', { exact: true }).waitFor();
    await grades.nth(1).getByText('Sending', { exact: true }).waitFor();
    assert.equal(queued, 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally {
    await context.close();
  }
});

test('Deputy can view concluded results without parent SMS controls', async () => {
  const { context, page } = await workspace('DEPUTY_HEAD', 1366);
  const examSmsRequests = [];
  try {
    page.on('request', request => {
      if (request.url().includes('/result-sms')) examSmsRequests.push(request.url());
    });
    await page.route('**/api/examinations/schoolwide-overview?*', route => route.fulfill({
      json: { success: true, data: { selectedExam: { ...exam, status: 'LOCKED' }, availableExams: [{ id: exam.id, label: exam.title }] } },
    }));
    await page.goto(origin + '/school-results');
    await page.getByRole('heading', { name: 'Schoolwide Performance' }).waitFor();
    await page.getByRole('option', { name: `Exam: ${exam.title}`, exact: true }).waitFor({ state: 'attached' });
    assert.equal(await page.getByRole('region', { name: 'Exam results SMS' }).count(), 0);
    assert.deepEqual(examSmsRequests, []);
    await page.goto(origin + '/parent-communication');
    await page.getByRole('heading', { name: 'Permission Denied' }).waitFor();
  } finally {
    await context.close();
  }
});

test('class learner rows open performance and switch between recorded exams', async () => {
  const { context, page } = await workspace('TEACHER', 1366);
  const learner = { studentId: 'learner-1', id: 'learner-1', fullName: 'Aisha Review', className: 'Grade 7',
    guardianName: 'Guardian Example', guardianPhone: '0712345678', gender: 'FEMALE',
    attendance: { attendanceRate: 100, presentDays: 1, totalDays: 1 }, academicAverage: 82 };
  const history = [
    { examId: 'current', examTitle: 'Term 3 Examination', isJunior: true, averageMark: 82, subjectCount: 1,
      scores: [{ subjectId: 'math', subjectName: 'Mathematics', subjectCode: 'MAT', marksObtained: 41, maxMarks: 50, juniorPoints: 7 }] },
    { examId: 'previous', examTitle: 'Term 2 Examination', isJunior: false, averageMark: 68, subjectCount: 1,
      scores: [{ subjectId: 'english', subjectName: 'English', subjectCode: 'ENG', marksObtained: 68, maxMarks: 100, cbcRubricLevel: 'ME' }] },
  ];
  try {
    await page.route('**/api/teacher/class-learners', route => route.fulfill({ json: { success: true, data: { class: cls, learners: [learner], totalLearners: 1 } } }));
    await page.route('**/api/teacher/learners/learner-1/performance', route => route.fulfill({ json: { success: true, data: { student: learner, isJunior: true, examHistory: history } } }));
    await page.goto(origin + '/my-learners');
    const row = page.getByRole('row', { name: /Aisha Review.*Guardian Example/ });
    await row.getByRole('cell', { name: /Guardian Example/ }).click();
    const drawer = page.getByRole('dialog', { name: 'Aisha Review' });
    await drawer.getByRole('cell', { name: /Mathematics/ }).waitFor();
    const select = drawer.getByRole('combobox', { name: 'Examination', exact: true });
    assert.equal(await select.inputValue(), 'current');
    await select.selectOption('previous');
    await drawer.getByRole('cell', { name: /English/ }).waitFor();
    await drawer.getByRole('columnheader', { name: 'CBC Rubric', exact: true }).waitFor();
    assert.equal(await drawer.getByRole('cell', { name: /Mathematics/ }).count(), 0);
    assert.equal(await drawer.getByText('68%', { exact: true }).count(), 1);
    await page.keyboard.press('Escape');
    await drawer.waitFor({ state: 'hidden' });
    const learnerButton = row.getByRole('button', { name: 'Aisha Review', exact: true });
    assert.equal(await learnerButton.evaluate((button) => button === document.activeElement), true);
    await learnerButton.press('Enter');
    await drawer.getByRole('cell', { name: /Mathematics/ }).waitFor();
  } finally {
    await context.close();
  }
});

for (const width of [390, 1366]) test(`Secretary reviews staff, selected parents and all parents for an event (${width}px)`, async () => {
  const { context, page } = await workspace('SECRETARY', width);
  const staff = { id: 'staff-1', kind: 'STAFF', name: 'Staff Review', phone: '+254712398761', context: 'TEACHER' };
  const excluded = { ...staff, id: 'staff-2', name: 'Staff Away', phone: '+254712398760' };
  const parent = { id: 'parent-1', kind: 'PARENT', name: 'Parent Review', phone: '+254712398762' };
  const external = { id: 'external-1', kind: 'EXTERNAL_STAFF', name: 'External Review', phone: '+254712398763' };
  const fingerprint = 'a'.repeat(64);
  const plainMessage = 'Lets all meet at the school hall.';
  let events = [];
  let savedExternal = [];
  let savedGroups = [];
  let parentSearches = 0;
  const queued = [];
  try {
    await page.route('**/api/school-events', route => {
      if (route.request().method() === 'POST') {
        const event = route.request().postDataJSON();
        assert.equal(event.title, 'School meeting');
        assert.equal(event.eventDate, '2026-12-18');
        events = [event];
        return route.fulfill({ status: 201, json: { success: true, data: event } });
      }
      return route.fulfill({ json: { success: true, data: events } });
    });
    await page.route('**/api/school-events/contacts?*', route => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get('kind') === 'PARENT') {
        parentSearches++;
        assert.equal(params.get('q'), 'Parent Review');
      }
      const data = { STAFF: [staff, excluded], PARENT: [parent], EXTERNAL_STAFF: savedExternal }[params.get('kind')];
      return route.fulfill({ json: { success: true, data } });
    });
    await page.route('**/api/school-events/parent-groups', route => {
      if (route.request().method() === 'POST') {
        assert.deepEqual(route.request().postDataJSON(), { name: 'Parent committee', guardianIds: [parent.id] });
        savedGroups = [{ id: 'committee', name: 'Parent committee', memberCount: 1 }];
        return route.fulfill({ status: 201, json: { success: true, data: savedGroups[0] } });
      }
      return route.fulfill({ json: { success: true, data: savedGroups } });
    });
    await page.route('**/api/school-events/parent-groups/committee', route => route.fulfill({
      json: { success: true, data: { contacts: [parent], unavailableCount: 0, sharedMobileCount: 0 } },
    }));
    const parentAudience = { fingerprint, guardianCount: 231, total: 1, missingMobile: 230, sharedMobile: 0 };
    await page.route('**/api/school-events/parent-audience', route => {
      if (route.request().method() === 'POST') {
        assert.deepEqual(route.request().postDataJSON().contacts.map(({ id }) => id), [staff.id]);
        return route.fulfill({ json: { success: true, data: { parents: parentAudience, total: 2, sharedWithStaff: 0 } } });
      }
      return route.fulfill({ json: { success: true, data: parentAudience } });
    });
    await page.route('**/api/school-events/external-staff', route => {
      assert.deepEqual(route.request().postDataJSON(), { name: 'External Review', phone: '0712398763' });
      savedExternal = [external];
      return route.fulfill({ status: 201, json: { success: true, data: external } });
    });
    await page.route('**/api/school-events/*/notices', route => {
      if (route.request().method() === 'POST') {
        const entry = route.request().postDataJSON();
        assert.equal(entry.message, plainMessage);
        queued.push(entry);
        return route.fulfill({ status: 202, json: { success: true, data: { id: `notice-${queued.length}` } } });
      }
      const data = queued.map((entry, i) => {
        const total = entry.allParents ? 2 : entry.contacts?.length ?? 0;
        return { id: `notice-${i+1}`, total, pending: 0, submitted: total, issues: 0, createdAt: '2026-12-13T09:00:00Z' };
      }).reverse();
      return route.fulfill({ json: { success: true, data } });
    });
    await page.route('**/api/school-events/notices/*/messages?*', route => {
      const id = Number(route.request().url().match(/notice-(\d+)/)?.[1]);
      return route.fulfill({ json: { success: true, data: (queued[id-1]?.contacts ?? [])
        .map(contact => ({ ...contact, message: plainMessage, state: 'SUBMITTED', deliveryStatus: null })) } });
    });

    await page.goto(origin + '/overview');
    await page.getByRole('region', { name: 'Office shortcuts' }).getByRole('link', { name: /^School Events/ }).click();
    await page.getByRole('button', { name: 'Create event', exact: true }).click();
    const eventForm = page.getByRole('dialog', { name: 'Create school event' });
    await eventForm.getByLabel('Event title').fill('School meeting');
    await eventForm.getByLabel('Event date').fill('2026-12-18');
    await eventForm.getByLabel('Start time (EAT)').fill('09:30');
    await eventForm.getByLabel('Venue').fill('School hall');
    await eventForm.getByRole('button', { name: 'Save event' }).click();
    const composer = page.getByRole('region', { name: 'Announce event' });
    const staffDirectory = composer.getByRole('list', { name: 'Staff directory' });
    await staffDirectory.getByRole('checkbox', { name: /^Staff Review/ }).waitFor();
    assert.equal(await staffDirectory.getByRole('checkbox', { name: /^Staff Review/ }).isChecked(), false);
    await composer.getByRole('button', { name: 'Select all staff' }).click();
    await staffDirectory.getByRole('checkbox', { name: /^Staff Away/ }).uncheck();
    await composer.getByRole('button', { name: 'Add external staff' }).click();
    const externalForm = page.getByRole('dialog', { name: 'Add external staff' });
    await externalForm.getByLabel('Full name').fill('External Review');
    await externalForm.getByLabel('Mobile number').fill('0712398763');
    await externalForm.getByRole('button', { name: 'Save and select' }).click();
    await externalForm.waitFor({ state: 'hidden' });

    const message = composer.getByRole('textbox', { name: 'SMS message' });
    assert.ok(!(await message.inputValue()).includes('{name}'));
    const reviewButton = composer.getByRole('button', { name: 'Review announcement' });
    await message.fill('A'.repeat(161));
    assert.ok(await reviewButton.isDisabled());
    await message.fill(plainMessage);
    await reviewButton.click();
    const review = page.getByRole('dialog', { name: 'Confirm event announcement' });
    await review.getByText(plainMessage, { exact: true }).waitFor();
    assert.equal(await review.getByText('Staff Away').count(), 0);
    assert.equal(queued.length, 0);
    const send = review.getByRole('button', { name: 'Send SMS announcement' });
    await send.click();
    await composer.getByText('Announcement queued for 2 recipients.', { exact: true }).waitFor();
    assert.deepEqual(queued[0].contacts.map(({ id }) => id), [staff.id, external.id]);

    await composer.getByRole('checkbox', { name: 'Parents', exact: true }).check();
    await composer.getByRole('searchbox', { name: 'Find parents' }).fill('Parent Review');
    await composer.getByRole('button', { name: 'Search', exact: true }).click();
    await composer.getByRole('checkbox', { name: /^Parent Review/ }).check();
    const groupPicker = composer.getByRole('region', { name: 'Saved parent groups' });
    await groupPicker.getByRole('button', { name: 'Save as group' }).click();
    await groupPicker.getByLabel('Group name').fill('Parent committee');
    await groupPicker.getByRole('button', { name: 'Save group', exact: true }).click();
    await groupPicker.getByText('Saved Parent committee.').waitFor();
    await composer.getByRole('button', { name: 'Remove Parent Review', exact: true }).click();
    await composer.getByRole('checkbox', { name: 'Parents', exact: true }).uncheck();
    await groupPicker.waitFor({ state: 'hidden' });
    await composer.getByRole('checkbox', { name: 'Parents', exact: true }).check();
    await groupPicker.getByRole('combobox', { name: 'Parent group' }).selectOption('committee');
    await groupPicker.getByRole('button', { name: 'Add group to recipients' }).click();
    await groupPicker.getByText('Group loaded into the recipient list.').waitFor();
    assert.equal(parentSearches, 1);
    await reviewButton.click();
    await review.getByText('Parent Review', { exact: true }).waitFor();
    await send.click();
    await composer.getByText('Announcement queued for 1 recipient.', { exact: true }).waitFor();
    assert.deepEqual(queued[1].contacts.map(({ id }) => id), [parent.id]);

    await composer.getByRole('radio', { name: 'All parents', exact: true }).check();
    await composer.getByRole('button', { name: 'Select all staff', exact: true }).click();
    await composer.getByRole('button', { name: 'Clear staff', exact: true }).click();
    await composer.getByRole('button', { name: 'Select all staff', exact: true }).click();
    await staffDirectory.getByRole('checkbox', { name: /^Staff Away/ }).uncheck();
    const deliverySummary = composer.getByRole('region', { name: 'Delivery summary' });
    await deliverySummary.getByText('Linked parent contacts').waitFor();
    await deliverySummary.getByText('231', { exact: true }).waitFor();
    await deliverySummary.getByText('230', { exact: true }).waitFor();
    await reviewButton.click();
    await review.getByText('2 recipients', { exact: true }).waitFor();
    assert.equal(queued.length, 2);
    await send.click();
    await composer.getByText('Announcement queued for 2 recipients.', { exact: true }).waitFor();
    assert.equal(queued[2].allParents, fingerprint);
    assert.deepEqual(queued[2].contacts.map(({ id }) => id), [staff.id]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally {
    await context.close();
  }
});

test('fee intake shows learner payment history and tracks new submissions separately', async () => {
  const { context, page } = await workspace('SECRETARY', 390);
  const learner = { id: 'intake-learner', learnerName: 'Aisha Intake', className: 'Grade 7', assessmentNumber: 'ASSESS-7' };
  const balance = { learner, term: { id: 'term-1', year: 2026, termNumber: 1 }, outstanding: '5000.00',
    previousBalance: '1000.00', currentBalance: '4000.00', recordsConsistent: true, balanceComplete: true,
    openingBalance: '2000.00', expectedAmount: '4500.00', paidAmount: '1500.00', advanceForNextTerm: '0.00',
    carryForwards: [{ id: 'approved-1', amount: '2000.00', sourceYear: 2025, sourceTerm: 3, destinationYear: 2026, destinationTerm: 1 }] };
  let submitted;
  await page.route('**/api/fee-intake/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let data = [];
    if (path.endsWith('/learners')) data = [learner];
    if (path.endsWith('/balance')) data = balance;
    if (path.endsWith('/payments')) data = [
      { id: 'posted-1', receiptNumber: 'RCT-123', amountPaid: '1500.00', paymentMethod: 'BANK_DEPOSIT',
        paymentDate: '2026-03-05', academicYear: 2026, termNumber: 1,
        allocations: [{ year: 2025, termNumber: 3, amount: '1000.00' }, { year: 2026, termNumber: 1, amount: '500.00' }] },
    ];
    if (path.endsWith('/submissions')) {
      submitted = route.request().postDataJSON();
      data = { id: submitted.requestId, status: 'PENDING' };
    }
    if (path.endsWith('/mine') && submitted) data = [{
      ...learner, ...submitted, id: submitted.requestId, status: 'PENDING', termYear: 2026, termNumber: 1,
    }];
    await route.fulfill({ json: { success: true, data } });
  });
  try {
    await page.goto(origin + '/fee-intake');
    await page.getByLabel('Find a learner').fill('Aisha');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByRole('button', { name: /Aisha Intake · Grade 7/ }).click();
    await page.getByRole('heading', { name: learner.learnerName, exact: true }).waitFor();
    const history = page.getByRole('region', { name: 'Scrollable payment history' });
    await history.getByRole('row', { name: /RCT-123.*Bank deposit.*Term 3, 2025.*1,000.*Term 1, 2026.*500/ }).waitFor();
    await page.getByRole('region', { name: 'Approved carry-forwards' }).getByText(/Term 3, 2025 to Term 1, 2026/).waitFor();
    await page.getByText('How this balance was calculated').click();
    await page.getByText('Opening arrears', { exact: true }).waitFor();
    await page.getByText('Payments recorded this term', { exact: true }).waitFor();
    assert.equal(await history.getByRole('columnheader', { name: 'Status' }).count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.getByRole('button', { name: 'Submit payment details', exact: true }).click();
    await page.getByLabel('Amount (KES)').fill('1250');
    await page.getByLabel('M-Pesa reference').fill('TEST123');
    await page.getByRole('button', { name: 'Submit for bursar review' }).click();
    await page.getByRole('button', { name: 'View my submissions' }).click();
    await page.getByText('Awaiting bursar review', { exact: true }).waitFor();
    assert.equal(submitted.studentId, learner.id);
    assert.equal(submitted.reference, 'TEST123');
    assert.equal(await page.getByRole('button', { name: 'Open official receipt' }).count(), 0);
    await page.getByRole('button', { name: 'Learner Account' }).click();
    await history.getByRole('row', { name: /RCT-123/ }).waitFor();
    assert.equal(await history.getByText('TEST123').count(), 0);
  } finally {
    await context.close();
  }
});

test('fee intake requires bursar verification before posting', async () => {
  const { context, page } = await workspace('BURSAR', 1366);
  const learner = { id: 'intake-learner', learnerName: 'Aisha Intake', className: 'Grade 7', assessmentNumber: null };
  const pending = { ...learner, id: 'intake-1', studentId: learner.id, amount: '1250.00', paymentMethod: 'CASH',
    paymentDate: '2026-03-05', termYear: 2026, termNumber: 1, proofDetails: 'Cash handover verified in office', status: 'PENDING' };
  let decision;
  await page.route('**/api/fee-intake/**', async (route) => {
    const url = new URL(route.request().url());
    let data = [];
    if (url.pathname.endsWith('/balance')) data = { learner, term: { id: 'term-1', year: 2026, termNumber: 1 },
      outstanding: '5000.00', previousBalance: '0.00', currentBalance: '5000.00', recordsConsistent: true, balanceComplete: true };
    if (url.pathname.endsWith('/review')) {
      if (!decision) data = [pending];
      else if (url.searchParams.get('status') === 'POSTED') data = [
        { ...pending, status: 'POSTED', receiptId: 'receipt-1', receiptNumber: 'R-1' },
      ];
    }
    if (url.pathname.endsWith('/intake-1')) {
      decision = route.request().postDataJSON();
      data = { id: pending.id, status: 'POSTED', receiptId: 'receipt-1' };
    }
    await route.fulfill({ json: { success: true, data } });
  });
  try {
    await page.goto(origin + '/fee-intake-review');
    await page.getByRole('button', { name: 'Verify and post', exact: true }).click();
    await page.getByText('Outstanding balance', { exact: true }).waitFor();
    const post = page.getByRole('button', { name: 'Post payment', exact: true });
    assert.equal(await post.isDisabled(), true);
    await page.getByRole('checkbox', { name: /I verified the payment/ }).check();
    await post.click();
    await page.getByText('Payment posted. Official receipt is ready.').waitFor();
    assert.deepEqual(decision, { decision: 'POST', verified: true });
    await page.getByLabel('Filter intake status').selectOption('POSTED');
    await page.getByRole('button', { name: 'Open official receipt' }).waitFor();
  } finally {
    await context.close();
  }
});

for (const width of [390, 1366]) {
  test(`notification bell opens the inbox and marks a notification read at ${width}px`, async () => {
    const { context, page } = await workspace('TEACHER', width);
    const fixture = {
      id: 'notice-1', category: 'teaching', title: 'Class teacher assigned',
      message: 'You have been assigned as the Grade 7 class teacher.', href: '/my-learners',
      createdAt: '2026-12-14T06:00:00Z', readAt: null,
    };
    let loads = 0;
    let marksRead = 0;
    try {
      await page.route('**/api/notifications', (route) => {
        loads++;
        return route.fulfill({ json: { success: true, data: { items: [fixture], unread: fixture.readAt ? 0 : 1, nextBefore: null } } });
      });
      await page.route('**/api/notifications/notice-1/read', (route) => {
        assert.equal(route.request().method(), 'PATCH');
        marksRead++;
        fixture.readAt = fixture.createdAt;
        return route.fulfill({ status: 204 });
      });
      await page.goto(origin + '/overview');
      const bell = page.getByRole('button', { name: 'Notifications, 1 unread', exact: true });
      await bell.waitFor();
      assert.equal(loads, 1);
      await bell.click();
      const inbox = page.getByRole('dialog', { name: 'Notifications', exact: true });
      await inbox.getByText(fixture.message, { exact: true }).waitFor();
      const anchor = await bell.boundingBox();
      const panel = await inbox.boundingBox();
      assert.ok(panel.y >= anchor.y + anchor.height);
      if (width < 640) assert.equal(panel.width, width);
      else assert.ok(Math.abs(panel.x + panel.width - anchor.x - anchor.width) <= 2);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.keyboard.press('Escape');
      await inbox.waitFor({ state: 'hidden' });
      assert.equal(await bell.evaluate((element) => document.activeElement === element), true);
      await bell.click();
      await inbox.getByRole('button', { name: /Class teacher assigned/ }).click();
      await page.waitForURL('**/my-learners');
      await page.getByRole('button', { name: 'Notifications', exact: true }).waitFor();
      assert.equal(marksRead, 1);
    } finally {
      await context.close();
    }
  });
}

for (const width of [390, 1366]) {
  test(`staff chat opens an office conversation and sends a message at ${width}px`, async () => {
    const { context, page } = await workspace('SECRETARY', width);
    const contacts = [
      { id: 'head', name: 'Aisha Review', role: 'HEAD_TEACHER', unread: 1, lastMessage: 'Can we talk?' },
      { id: 'deputy', name: 'Sam Review', role: 'DEPUTY_HEAD', unread: 0, lastMessage: null },
      { id: 'bursar', name: 'Alex Review', role: 'BURSAR', unread: 0, lastMessage: null },
    ];
    const items = [{ id: 'incoming', senderId: 'head', body: 'Can we talk?', createdAt: '2026-12-14T07:15:00Z', readAt: null }];
    let sends = 0;
    try {
      await page.route('**/api/staff-chat/contacts', (route) => route.fulfill({ json: { success: true, data: contacts } }));
      await page.route('**/api/staff-chat/threads/head', (route) => {
        if (route.request().method() === 'POST') {
          sends++;
          const { body } = route.request().postDataJSON();
          const outgoing = { id: 'sent', senderId: 'test-user', body, createdAt: '2026-12-14T07:17:00Z', readAt: null };
          items.unshift(outgoing);
          return route.fulfill({ json: { success: true, data: outgoing } });
        }
        return route.fulfill({ json: { success: true, data: { items, nextBefore: null } } });
      });
      await page.route('**/api/staff-chat/threads/head/read', (route) => {
        contacts[0].unread = 0;
        items.find((item) => item.id === 'incoming').readAt = '2026-12-14T07:16:00Z';
        return route.fulfill({ json: { success: true, data: { read: 1 } } });
      });
      await page.goto(origin + '/overview');
      await page.getByRole('button', { name: 'Staff Messages, 1 unread' }).click();
      const dialog = page.getByRole('dialog', { name: 'Staff Messages' });
      await dialog.getByRole('button', { name: /Aisha Review.*Head Teacher/ }).click();
      await dialog.getByRole('log').getByText('Can we talk?').waitFor();
      await dialog.getByRole('textbox', { name: 'Message' }).fill('A parent has arrived.');
      await dialog.getByRole('button', { name: 'Send message' }).click();
      await dialog.getByRole('log').getByText('A parent has arrived.').waitFor();
      assert.equal(sends, 1);
      await dialog.getByText('Sent', { exact: true }).waitFor();
      items.find((item) => item.id === 'sent').readAt = new Date(Date.now() - 3 * 60_000).toISOString();
      items.unshift({ id: 'reply', senderId: 'head', body: 'I will be there shortly.', createdAt: '2026-12-14T07:18:00Z', readAt: null });
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('staff-chat', { detail: 'head' })));
      await dialog.getByRole('log').getByText('I will be there shortly.').waitFor();
      await dialog.getByText('Seen 3 minutes ago', { exact: true }).waitFor();
      if (width < 640) await dialog.getByRole('button', { name: 'Back to contacts' }).click();
      await dialog.getByRole('button', { name: /Alex Review.*Bursar/ }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    } finally {
      await context.close();
    }
  });
}

for (const width of [390, 1366]) {
  test(`staff chat edits and unsends outgoing messages at ${width}px`, async () => {
    const { context, page } = await workspace('SECRETARY', width);
    const contact = { id: 'head', name: 'Aisha Review', role: 'HEAD_TEACHER', unread: 0, lastMessage: null };
    const incoming = { id: 'incoming', senderId: 'head', body: 'Please visit the office.', createdAt: '2026-12-14T08:00:00Z', readAt: '2026-12-14T08:00:10Z', editedAt: null };
    let sent = { id: 'outgoing', senderId: 'test-user', body: 'I will come at nine.', createdAt: '2026-12-14T08:02:00Z', readAt: '2026-12-14T08:02:10Z', editedAt: null };
    let incomingDeleted = false;
    let outgoingDeleted = false;
    try {
      await page.route('**/api/staff-chat/contacts', route => route.fulfill({ json: { success: true, data: [contact] } }));
      await page.route('**/api/staff-chat/threads/head', route => route.fulfill({
        json: { success: true, data: { items: [...(outgoingDeleted ? [] : [sent]), ...(incomingDeleted ? [] : [incoming])], nextBefore: null } },
      }));
      await page.route('**/api/staff-chat/threads/head/messages/incoming', route => route.fulfill({ json: { success: true, data: incoming } }));
      await page.route('**/api/staff-chat/threads/head/messages/outgoing', route => {
        if (route.request().method() === 'PATCH') {
          sent = { ...sent, body: route.request().postDataJSON().body, editedAt: '2026-12-14T08:05:00Z' };
          return route.fulfill({ json: { success: true, data: sent } });
        }
        assert.equal(route.request().method(), 'DELETE');
        outgoingDeleted = true;
        return route.fulfill({ json: { success: true, data: null } });
      });
      await page.goto(origin + '/overview');
      await page.getByRole('button', { name: 'Staff Messages', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Staff Messages' });
      await dialog.getByRole('button', { name: /Aisha Review/ }).click();
      const log = dialog.getByRole('log', { name: 'Messages' });
      const sentBubble = log.getByRole('button', { name: 'Message actions for I will come at nine.', exact: true });
      if (width < 640) await sentBubble.click();
      else await sentBubble.hover();
      assert.equal(await log.getByRole('button', { name: /Message actions for Please visit/ }).count(), 0);
      await log.getByRole('button', { name: 'Edit', exact: true }).click();
      await dialog.getByRole('textbox', { name: 'Edit message' }).fill('I will come at ten.');
      await dialog.getByRole('button', { name: 'Save edit', exact: true }).click();
      await log.getByText('I will come at ten.', { exact: true }).waitFor();
      await log.getByText('Edited ·', { exact: true }).waitFor();
      await log.getByRole('button', { name: 'Message actions for I will come at ten.', exact: true }).click();
      await log.getByRole('button', { name: 'Unsend', exact: true }).click();
      await dialog.getByRole('button', { name: 'Unsend for everyone', exact: true }).click();
      await log.getByText('I will come at ten.', { exact: true }).waitFor({ state: 'hidden' });
      assert.equal(outgoingDeleted, true);

      incoming.body = 'Please visit the office tomorrow.';
      incoming.editedAt = '2026-12-14T08:06:00Z';
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('staff-chat', { detail: { peerId: 'head', messageId: 'incoming', deleted: false } })));
      await log.getByText(incoming.body, { exact: true }).waitFor();
      incomingDeleted = true;
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('staff-chat', { detail: { peerId: 'head', messageId: 'incoming', deleted: true } })));
      await log.getByText(incoming.body, { exact: true }).waitFor({ state: 'hidden' });
    } finally {
      await context.close();
    }
  });
}

test('staff chat is hidden from a teacher workspace', async () => {
  const { context, page } = await workspace('TEACHER');
  try {
    await page.goto(origin + '/overview');
    await page.getByRole('button', { name: 'Notifications', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: /Staff Messages/ }).count(), 0);
  } finally {
    await context.close();
  }
});

test('leadership messages to teachers are labelled as notification delivery', async () => {
  const { context, page } = await workspace('DEPUTY_HEAD', 390);
  const contact = { id: 'teacher', name: 'Noor Review', role: 'TEACHER', unread: 0, lastMessage: null, notificationOnly: true };
  try {
    await page.route('**/api/staff-chat/contacts', (route) => route.fulfill({ json: { success: true, data: [contact] } }));
    await page.route('**/api/staff-chat/threads/teacher', (route) => route.fulfill({ json: {
      success: true,
      data: { items: [{ id: 'notice', senderId: 'test-user', body: 'Please visit the office.', createdAt: new Date().toISOString(), readAt: new Date().toISOString() }], nextBefore: null },
    } }));
    await page.goto(origin + '/overview');
    await page.getByRole('button', { name: 'Staff Messages', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Search staff' }).fill('Noor');
    await page.getByRole('button', { name: /Noor Review/ }).click();
    await page.getByText('Messages appear in this staff member’s notifications.').waitFor();
    await page.getByText('Seen just now').waitFor();
  } finally {
    await context.close();
  }
});

test('staff chat keeps older messages in view and offers a jump when a message arrives', async () => {
  const { context, page } = await workspace('BURSAR', 1366);
  const contact = { id: 'secretary', name: 'Mariam Review', role: 'SECRETARY', unread: 0, lastMessage: null, notificationOnly: false };
  const start = Date.parse('2026-12-14T08:00:00Z');
  const items = Array.from({ length: 24 }, (_, index) => ({
    id: 'message-' + index,
    senderId: 'test-user',
    body: `Office update ${index + 1}`,
    createdAt: new Date(start + index * 60_000).toISOString(),
    readAt: null,
  })).reverse();
  try {
    await page.route('**/api/staff-chat/contacts', (route) => route.fulfill({ json: { success: true, data: [contact] } }));
    await page.route('**/api/staff-chat/threads/secretary', (route) => route.fulfill({ json: {
      success: true, data: { items, nextBefore: null },
    } }));
    await page.goto(origin + '/overview');
    await page.getByRole('button', { name: 'Staff Messages', exact: true }).click();
    await page.getByRole('button', { name: /Mariam Review/ }).click();
    const log = page.getByRole('log', { name: 'Messages' });
    await log.getByText('Office update 24', { exact: true }).waitFor();
    await log.evaluate((element) => { element.scrollTop = 0; });
    await log.getByText('Office update 1', { exact: true }).hover();
    items.unshift({
      id: 'new-message', senderId: 'secretary', body: 'A visitor has arrived.', createdAt: new Date(start + 25 * 60_000).toISOString(), readAt: null,
    });
    await page.route('**/api/staff-chat/threads/secretary/read', (route) => route.fulfill({ json: { success: true, data: { read: 1 } } }));
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('staff-chat', { detail: 'secretary' })));
    const jump = page.getByRole('button', { name: 'New messages', exact: true });
    await jump.waitFor();
    assert.equal(await log.evaluate((element) => element.scrollTop), 0);
    await jump.click();
    await jump.waitFor({ state: 'hidden' });
    assert.ok(await log.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop < 3));
  } finally {
    await context.close();
  }
});


test('the secretary cannot open exam timetables or results directly', async () => {
  const { context, page } = await workspace('SECRETARY', 1366);
  let examRequests = 0;
  try {
    await page.route('**/api/teacher/workstation', (route) => route.fulfill({
      json: { success: true, data: { classTeacher: null, managedClasses: [], subjectAllocations: [] } },
    }));
    await page.route('**/api/exams**', (route) => {
      examRequests++;
      return route.fulfill({ json: { success: true, data: [] } });
    });
    await page.goto(origin + '/exam-timetables');
    await page.getByRole('heading', { name: 'Permission Denied' }).waitFor();
    assert.equal(await page.getByText('Published Exam Timetables', { exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Exams', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Schoolwide Exams', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Class & Subject Exams', exact: true }).count(), 0);
    await page.goto(origin + '/subject-performance');
    await page.getByRole('heading', { name: 'Permission Denied' }).waitFor();
    assert.equal(examRequests, 0);
  } finally {
    await context.close();
  }
});
