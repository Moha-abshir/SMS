import { useSearchParams } from 'react-router-dom';
import React, { useState, useEffect } from 'react';
import {
  Award,
  ChevronDown,
  Lock,
  Clock,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiClient } from '../../lib/apiClient';
import { useApiResource } from '../../hooks/useApiResource';
import { RequestError } from '../../components/RequestError';
import { SchoolwideSummaryRibbon, SummaryRibbonData } from './components/SchoolwideSummaryRibbon';
import { GradePerformanceMatrix, GradeRowData } from './components/GradePerformanceMatrix';
import { GradeDrilldownDrawer } from './components/GradeDrilldownDrawer';
import { ExamResultSmsPanel } from './components/ExamResultSmsPanel';

export const SchoolResultsView: React.FC = () => {


  // Exam Selection & Baseline Selection
  const [searchParams] = useSearchParams();
  const [selectedExamId, setSelectedExamId] = useState<string>(searchParams.get('examId') || '');
  useEffect(() => {
    const id = searchParams.get('examId');
    if (id) setSelectedExamId(id);
  }, [searchParams]);
  const [compareExamId, setCompareExamId] = useState<string>('auto');

  // Level Filter Pills: ALL | PRIMARY | JUNIOR
  const [levelFilter, setLevelFilter] = useState<'ALL' | 'PRIMARY' | 'JUNIOR'>('ALL');

  // Drawer state
  const [selectedDrawerClassId, setSelectedDrawerClassId] = useState<string | null>(null);

  const { data: overview, loading, error, refresh: refreshOverview } = useApiResource<any>(
    `/api/examinations/schoolwide-overview?${new URLSearchParams({ ...(selectedExamId ? { examId: selectedExamId } : {}), compareExamId })}`
  );
  const deltaLoading = loading;
  const availableExams: Array<{ id: string; label: string }> = overview?.availableExams || [];
  const selectedExam = overview?.selectedExam;
  const compareExam = overview?.compareExam;
  const summaryRibbon: SummaryRibbonData | null = overview?.summaryRibbon || null;
  const primaryClasses: GradeRowData[] = overview?.primaryClasses || [];
  const juniorClasses: GradeRowData[] = overview?.juniorClasses || [];
  const allGradeRows: GradeRowData[] = overview?.allGradeRows || [];

  // Current logged in user info (to highlight assigned class and check permissions)
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [currentUserRole, setCurrentUserRole] = useState<string>('');
  const [assignedClassId, setAssignedClassId] = useState<string | null>(null);

  // Fetch logged in user & workstation info once
  useEffect(() => {
    try {
      const storedUser = localStorage.getItem('auth_user');
      if (storedUser) {
        const u = JSON.parse(storedUser);
        setCurrentUserId(u.id || null);
        setCurrentUserRole(u.roleName || u.role || '');
      }
      const storedWs = localStorage.getItem('teacher_workstation');
      if (storedWs) {
        const ws = JSON.parse(storedWs);
        if (ws?.classTeacher?.classId) {
          setAssignedClassId(ws.classTeacher.classId);
        }
      }
    } catch (e) {
      // fallback
    }

    apiClient
      .get('/api/teacher/workstation')
      .then((res) => {
        const ws = res.data?.data || res.data;
        if (ws?.classTeacher?.classId) {
          setAssignedClassId(ws.classTeacher.classId);
        }
      })
      .catch(() => {});
  }, []);

  const handleCompareChange = (newCompareId: string) => setCompareExamId(newCompareId);

  const allGradesList = allGradeRows.map((g) => ({ id: g.classId, name: g.gradeName }));
  const excludedCount = Array.isArray(selectedExam?.excludedClassIds) ? selectedExam.excludedClassIds.length : 0;

  return (
    <div className="min-w-0 max-w-7xl mx-auto space-y-4">
      {error && <RequestError message={error} onRetry={refreshOverview} />}
      {/* 1. Compact Header & Controls Bar (No extra CTAs) */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        {/* Left: Title & Subtitle */}
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-slate-100 tracking-tight flex items-center gap-2">
              <Award className="w-6 h-6 text-sky-500" />
              Schoolwide Performance
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Curriculum-aware CBC analytics: Pre-Primary & Primary 4-tier rubric and Junior Secondary 8-point scale
            {excludedCount > 0 && (
              <span className="ml-2 inline-flex rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                {excludedCount} national-exam class{excludedCount === 1 ? '' : 'es'} excluded
              </span>
            )}
          </p>
        </div>

        {/* Right: Selectors & Level Filter Pills */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Primary Exam Selector */}
          <div className="relative min-w-0 max-w-full">
            <label className="sr-only">Select Examination</label>
            <select
              value={selectedExamId || selectedExam?.id || ''}
              onChange={(e) => setSelectedExamId(e.target.value)}
              className="max-w-full appearance-none text-xs font-bold text-slate-900 dark:text-slate-100 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg pl-3 pr-8 py-2 cursor-pointer shadow-xs focus:ring-2 focus:ring-sky-500 focus:outline-hidden"
            >
              {availableExams.length === 0 ? (
                <option value="">No examinations available</option>
              ) : (
                availableExams.map((exam) => (
                  <option key={exam.id} value={exam.id}>
                    Exam: {exam.label}
                  </option>
                ))
              )}
            </select>
            <ChevronDown className="w-4 h-4 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          {/* Comparison Baseline Selector */}
          <div className="relative min-w-0 max-w-full">
            <label className="sr-only">Comparison Baseline</label>
            <select
              value={compareExamId}
              onChange={(e) => handleCompareChange(e.target.value)}
              className="max-w-full appearance-none text-xs font-bold text-slate-700 dark:text-slate-300 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg pl-3 pr-8 py-2 cursor-pointer shadow-xs focus:ring-2 focus:ring-sky-500 focus:outline-hidden"
            >
              <option value="auto">
                Compare: Auto (Preceding Exam)
                {compareExam ? ` [${compareExam.title}]` : ''}
              </option>
              <option value="none">Single Exam (No Comparison)</option>
              {availableExams
                .filter((e) => e.id !== selectedExamId)
                .map((exam) => (
                  <option key={exam.id} value={exam.id}>
                    vs: {exam.label}
                  </option>
                ))}
            </select>
            <ChevronDown className="w-4 h-4 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          {/* Level Filter Pills */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
            <button
              type="button"
              onClick={() => setLevelFilter('ALL')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all ${
                levelFilter === 'ALL'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-[#111827] dark:text-slate-100'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              All Levels
            </button>
            <button
              type="button"
              onClick={() => setLevelFilter('PRIMARY')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all ${
                levelFilter === 'PRIMARY'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-[#111827] dark:text-slate-100'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Primary (Rubric)
            </button>
            <button
              type="button"
              onClick={() => setLevelFilter('JUNIOR')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all ${
                levelFilter === 'JUNIOR'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-[#111827] dark:text-slate-100'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Junior School (8-Point)
            </button>
          </div>
        </div>
      </div>

      {!loading && !error && !selectedExam ? (
        <div className="workspace-panel mx-auto max-w-xl p-8 text-center space-y-2.5">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300">
            {overview?.pendingExam ? (
              <Clock className="h-5 w-5 text-amber-500" aria-hidden="true" />
            ) : (
              <Lock className="h-5 w-5" aria-hidden="true" />
            )}
          </div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {overview?.pendingExam
              ? `${overview.pendingExam.title} is being marked or under review`
              : 'No examination results yet'}
          </h2>
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            {overview?.pendingExam
              ? 'You will be notified once the Deputy Head deploys the results.'
              : 'Results will appear here once an examination is conducted and deployed by the Deputy Head.'}
          </p>
        </div>
      ) : (
        <>
          {/* 2. Minimalist Summary Ribbon (~52px height) */}
          <SchoolwideSummaryRibbon
            data={summaryRibbon}
            loading={loading}
            onFilterRemedial={() => {
              const classWithBe = allGradeRows.find(
                (c) => (c.rubricCounts && c.rubricCounts.BE > 0) || (c.pointCounts && (c.pointCounts[1] + c.pointCounts[2] > 0))
              );
              if (classWithBe) {
                setSelectedDrawerClassId(classWithBe.classId);
              } else {
                toast.info('No learners currently in Below Expectations (Remedial).');
              }
            }}
          />

          {currentUserRole === 'HEAD_TEACHER' && selectedExam?.status === 'LOCKED' && (
            <ExamResultSmsPanel key={selectedExam.id} examId={selectedExam.id} examTitle={selectedExam.title} />
          )}

          {/* 3. Unified Grade Performance Table (Section A: Primary, Section B: Junior Secondary) */}
          <GradePerformanceMatrix
            primaryClasses={primaryClasses}
            juniorClasses={juniorClasses}
            selectedLevelFilter={levelFilter}
            assignedClassId={assignedClassId}
            currentUserId={currentUserId}
            onInspectGrade={(classId) => setSelectedDrawerClassId(classId)}
            loading={loading}
            deltaLoading={deltaLoading}
          />
        </>
      )}

      {/* 4. Slide-Over Deep-Dive Drawer */}
      <GradeDrilldownDrawer
        isOpen={selectedDrawerClassId !== null}
        onClose={() => setSelectedDrawerClassId(null)}
        classId={selectedDrawerClassId}
        examId={selectedExamId}
        compareExamId={compareExamId}
        allGrades={allGradesList}
        onSelectGrade={(newClassId) => setSelectedDrawerClassId(newClassId)}
      />
    </div>
  );
};
