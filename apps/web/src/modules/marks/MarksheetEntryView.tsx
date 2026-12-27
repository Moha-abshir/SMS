import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  BookOpen,
  CheckCircle2,
  AlertCircle,
  FileText,
  Lock,
  ArrowRight,
  Calendar,
  Clock,
  Search,
  Award,
  Layers,
} from 'lucide-react';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { toast } from 'react-toastify';
import { apiClient } from '../../lib/apiClient';
import { MarksheetEntrySlideOver } from './MarksheetEntrySlideOver';
import { isJuniorSecondaryClass } from '@school/shared/types';
import { PageLoadingWrapper } from '../../components/PageLoadingProgress';

interface SubjectMarkTask {
  examId: string;
  examTitle: string;
  classId: string;
  className: string;
  levelCategory?: string;
  numericOrder?: number;
  subjectId: string;
  subjectName: string;
  subjectCode?: string;
  submissionId?: string | null;
  status: 'NOT_STARTED' | 'DRAFT' | 'SUBMITTED' | 'UNDER_REVIEW' | 'CORRECTION_REQUESTED' | 'APPROVED' | 'LOCKED';
  correctionReason?: string | null;
  isUnlockedForCorrection?: boolean;
  scoredStudents: number;
  totalStudents: number;
  isComplete: boolean;
}

export const MarksheetEntryView: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [workstation, setWorkstation] = useState<any>(null);
  const [exams, setExams] = useState<any[]>([]);
  const [schoolSettings, setSchoolSettings] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<'subject_papers' | 'tracker'>('subject_papers');

  const [searchParams, setSearchParams] = useSearchParams();
  const [searchQuery, setSearchQuery] = useState('');

  // Selected exam ID
  const [selectedExamId, setSelectedExamId] = useState<string>('');

  const selectedExamStatus = exams.find(e => e.id === selectedExamId)?.status;

  // Active slide-over state
  const activeExamIdParam = searchParams.get('examId');
  const activeClassIdParam = searchParams.get('classId');
  const activeSubjectIdParam = searchParams.get('subjectId');

  const isSlideOverOpen = Boolean(activeExamIdParam && activeClassIdParam && activeSubjectIdParam);

  // Fetch workstation & exam data
  const fetchData = async (showLoading = false) => {
    try {
      if (showLoading) setLoading(true);
      const [wsRes, examsRes, settingsRes] = await Promise.all([
        apiClient.get('/api/teacher/workstation').catch((err) => {
          console.warn('[Marksheet] Failed to load workstation:', err);
          return { data: { data: null } };
        }),
        apiClient.get('/api/exams?publishedOnly=true').catch((err) => {
          console.warn('[Marksheet] Failed to load exams:', err);
          return { data: { data: [] } };
        }),
        apiClient.get('/api/settings/public').catch(() => ({ data: { data: null } })),
      ]);

      const ws = wsRes?.data?.data || wsRes?.data || null;
      const rawExams = Array.isArray(examsRes?.data?.data)
        ? examsRes.data.data
        : Array.isArray(examsRes?.data)
        ? examsRes.data
        : [];

      const normalizedExams = rawExams.map((e: any) => {
        const examObj = e.exam || e;
        const termObj = typeof e.term === 'object' && e.term !== null ? e.term : null;
        const termNum = termObj?.termNumber ?? (typeof e.term === 'number' ? e.term : (examObj?.termNumber ?? examObj?.term ?? 1));
        const acadYear = termObj?.year ?? examObj?.academicYear ?? e.academicYear ?? 2026;
        return {
          id: examObj?.id || e.id,
          title: examObj?.title || e.title || examObj?.name || 'Examination',
          academicYear: typeof acadYear === 'object' ? 2026 : Number(acadYear) || 2026,
          term: typeof termNum === 'object' ? 1 : Number(termNum) || 1,
          status: examObj?.status || e.status || 'ACTIVE',
          excludedClassIds: Array.isArray(examObj?.excludedClassIds) ? examObj.excludedClassIds : [],
        };
      });

      setWorkstation(ws);
      setExams(normalizedExams);
      setSchoolSettings(settingsRes?.data?.data || settingsRes?.data || null);

      // Select default exam (honoring ?examId= deep link if present)
      if (!selectedExamId) {
        if (normalizedExams.length > 0) {
          const linked = activeExamIdParam
            ? normalizedExams.find((ex: any) => ex.id === activeExamIdParam)
            : null;
          const approved = normalizedExams.find((ex: any) => ex.status === 'APPROVED' || ex.status === 'ACTIVE');
          setSelectedExamId(linked ? linked.id : approved ? approved.id : normalizedExams[0].id);
        } else if (ws?.markEntryTasks?.length > 0 && ws.markEntryTasks[0].examId) {
          setSelectedExamId(ws.markEntryTasks[0].examId);
        }
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to load marksheet data');
    } finally {
      if (showLoading) setLoading(false);
    }
  };

  useEffect(() => {
    fetchData(true);
  }, []);

  useEffect(() => {
    if (activeExamIdParam && exams.some((e) => e.id === activeExamIdParam) && selectedExamId !== activeExamIdParam) {
      setSelectedExamId(activeExamIdParam);
    }
  }, [activeExamIdParam, exams, selectedExamId]);

  // Include ALL assigned examination papers for the selected exam (both PP1-Grade 3 self-contained and Grades 4-9 subject papers)
  const allocatedTasks: SubjectMarkTask[] = useMemo(() => {
    const rawTasks: SubjectMarkTask[] = workstation?.markEntryTasks || [];

    // Filter strictly by selected examination — never fall back across exams
    const forExam = selectedExamId
      ? rawTasks.filter((t) => t.examId === selectedExamId)
      : rawTasks;

    // Sort by grade order (Playgroup -> Grade 9), then alphabetically by subject
    return [...forExam].sort((a, b) => {
      const orderA = typeof a.numericOrder === 'number' ? a.numericOrder : 99;
      const orderB = typeof b.numericOrder === 'number' ? b.numericOrder : 99;
      if (orderA !== orderB) return orderA - orderB;
      return (a.subjectName || '').localeCompare(b.subjectName || '');
    });
  }, [workstation, selectedExamId]);

  // Search filtered tasks (Summative)
  const filteredTasks = useMemo(() => {
    if (!searchQuery.trim()) return allocatedTasks;
    const q = searchQuery.toLowerCase();
    return allocatedTasks.filter(
      (t) =>
        t.className.toLowerCase().includes(q) ||
        t.subjectName.toLowerCase().includes(q) ||
        (t.subjectCode && t.subjectCode.toLowerCase().includes(q))
    );
  }, [allocatedTasks, searchQuery]);

  // Open slide-over for a specific subject allocation
  const handleOpenSlideOver = (task: SubjectMarkTask) => {
    const newParams = new URLSearchParams(searchParams);
    newParams.set('examId', task.examId);
    newParams.set('classId', task.classId);
    newParams.set('subjectId', task.subjectId);
    setSearchParams(newParams);
  };

  // Close slide-over
  const handleCloseSlideOver = () => {
    const newParams = new URLSearchParams(searchParams);
    newParams.delete('examId');
    newParams.delete('classId');
    newParams.delete('subjectId');
    setSearchParams(newParams);
  };

  const activeExam = exams.find((e) => e.id === selectedExamId);

  // Active selected task for instant drawer skeleton & header caching
  const activeTask = useMemo(() => {
    if (!activeExamIdParam || !activeClassIdParam || !activeSubjectIdParam) return null;
    return (
      allocatedTasks.find(
        (t) =>
          t.examId === activeExamIdParam &&
          t.classId === activeClassIdParam &&
          t.subjectId === activeSubjectIdParam
      ) ||
      (workstation?.markEntryTasks || []).find(
        (t: any) =>
          t.examId === activeExamIdParam &&
          t.classId === activeClassIdParam &&
          t.subjectId === activeSubjectIdParam
      ) ||
      null
    );
  }, [allocatedTasks, workstation, activeExamIdParam, activeClassIdParam, activeSubjectIdParam]);

  return (
    <PageLoadingWrapper
      isLoading={loading}
      title="Academic Marksheet Entry"
      subtitle="Loading assigned subject papers, CBC rubrics, and marking targets..."
      icon={Award}
    >
      <div className="space-y-4 max-w-6xl mx-auto pb-12">
        <WorkspaceHeader icon={Award} title="Subject Marksheet Entry" description="Record marks for your assigned examination papers.">
          {exams.length > 0 && <label className="block min-w-0 text-xs font-semibold">
            Examination
            <select aria-label="Examination" className="workspace-input mt-1 w-full" value={selectedExamId}
              onChange={(event) => setSelectedExamId(event.target.value)}>
              {exams.map((exam) => <option key={exam.id} value={exam.id}>{exam.title}</option>)}
            </select>
          </label>}
        </WorkspaceHeader>
        {selectedExamId && selectedExamStatus !== 'APPROVED' && (
          <div className="p-3.5 rounded-xl bg-amber-500/10 dark:bg-amber-950/30 border border-amber-500/20 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5 shadow-xs">
            <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <h4 className="font-bold text-xs text-amber-950 dark:text-amber-100">
                Examination Score Entry Closed
              </h4>
              <p className="mt-0.5 text-amber-800 dark:text-amber-300">
                {selectedExamStatus === 'LOCKED' ? 'Results for this examination have been deployed. Its marksheets are read-only.' : 'Select a published examination to enter marks.'}
              </p>
            </div>
          </div>
        )}

        <section className="workspace-panel space-y-3" aria-label="Assigned examination papers">
            {/* Section Header with Search Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-2">
                  <Layers className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  My Assigned Examination Papers ({allocatedTasks.length})
                </h2>
              </div>

              <div className="relative min-w-0 sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="search"
                  aria-label="Search examination papers"
                  placeholder="Search grade or subject..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-white dark:bg-[#091326] border border-slate-200 dark:border-[#162b4d] rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-800 dark:text-slate-200 placeholder-slate-400 outline-none focus:border-sky-500 transition-colors"
                />
              </div>
            </div>

            {/* Papers List */}
            {filteredTasks.length === 0 ? (
              <div className="p-8 sm:p-12 text-center bg-white dark:bg-[#091326] rounded-xl border border-slate-200 dark:border-[#162b4d] space-y-3">
                <div className="w-12 h-12 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 flex items-center justify-center mx-auto shadow-xs">
                  <BookOpen className="w-6 h-6" />
                </div>
                <div className="max-w-md mx-auto">
                  <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
                    No Examination Papers Found
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                    {activeExam?.excludedClassIds?.length
                      ? 'You have no participating papers in this examination. Your class may be excluded from this Term 3 examination.'
                      : 'You do not have any assigned examination papers for the selected examination.'}
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredTasks.map((task) => {
                  const percent =
                    task.totalStudents > 0
                      ? Math.round((task.scoredStudents / task.totalStudents) * 100)
                      : 0;

                  // Derive prefix tag, e.g. UP-, JSS-, LP-
                  const prefix =
                    task.subjectCode && task.subjectCode.includes('-')
                      ? task.subjectCode.split('-')[0] + '-'
                      : task.levelCategory === 'JUNIOR' || /Grade\s*[789]/i.test(task.className)
                      ? 'JSS-'
                      : task.levelCategory === 'UPPER_PRIMARY' || /Grade\s*[456]/i.test(task.className)
                      ? 'UP-'
                      : task.levelCategory === 'LOWER_PRIMARY' || /Grade\s*[123]/i.test(task.className)
                      ? 'LP-'
                      : '';

                  return (
                    <div
                      key={`${task.examId}-${task.classId}-${task.subjectId}`}
                      onClick={() => handleOpenSlideOver(task)}
                      className="group p-3.5 bg-white dark:bg-[#091326] rounded-xl border border-slate-200 dark:border-[#162b4d] hover:border-sky-300 dark:hover:border-sky-500 hover:shadow-md transition-all cursor-pointer"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        {/* Left: Code badge + Grade & Subject + Progress Subtext */}
                        <div className="flex items-center gap-3">
                          <span className="px-2 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200/60 dark:border-sky-900/60 text-[11px] font-black tracking-wider shrink-0 font-mono">
                            {prefix || (task.subjectCode ? task.subjectCode.substring(0, 3) : 'SB')}
                          </span>
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors">
                                {task.className} · {task.subjectName}
                              </h3>
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              {task.scoredStudents} of {task.totalStudents} learners scored ({percent}%)
                            </p>
                          </div>
                        </div>

                        {/* Right: Progress Bar + Status Badge + Action Button */}
                        <div className="flex items-center gap-3 shrink-0">
                          <div className="w-24 hidden md:block">
                            <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full transition-all ${
                                  task.isComplete
                                    ? 'bg-emerald-500'
                                    : task.scoredStudents > 0
                                    ? 'bg-sky-500'
                                    : 'bg-slate-200 dark:bg-slate-700'
                                }`}
                                style={{ width: `${percent}%` }}
                              />
                            </div>
                          </div>

                          {/* Status Badge */}
                          <div className="shrink-0">
                            {task.status === 'LOCKED' ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                                <Lock className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                <span>Permanently Locked</span>
                              </span>
                            ) : task.status === 'APPROVED' ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                <span>Approved</span>
                              </span>
                            ) : task.status === 'SUBMITTED' ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                                <Lock className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                                <span>Submitted</span>
                              </span>
                            ) : task.status === 'CORRECTION_REQUESTED' ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                                <Clock className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                                <span>Unlock Requested</span>
                              </span>
                            ) : Boolean(task.isUnlockedForCorrection) || (task.status === 'DRAFT' && Boolean(task.correctionReason)) ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700 animate-pulse">
                                <AlertCircle className="w-3 h-3 text-amber-600" />
                                <span>Fix Required</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                <FileText className="w-3 h-3 text-slate-400" />
                                <span>Pending Submission</span>
                              </span>
                            )}
                          </div>

                          {/* Action Button: "Enter Marks ->" */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenSlideOver(task);
                            }}
                            className="h-9 px-4 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer shrink-0"
                          >
                            <span>
                              {selectedExamStatus === 'LOCKED'
                                ? 'View Marks'
                                : task.status === 'LOCKED'
                                ? 'View Locked'
                                : task.status === 'APPROVED'
                                ? 'View Approved'
                                : task.status === 'SUBMITTED'
                                ? 'View Submitted'
                                : task.status === 'CORRECTION_REQUESTED'
                                ? 'View Request'
                                : task.isUnlockedForCorrection || (task.status === 'DRAFT' && Boolean(task.correctionReason))
                                ? 'Fix Corrections'
                                : task.status === 'DRAFT' && task.scoredStudents > 0
                                ? 'Continue Draft'
                                : 'Enter Marks'}
                            </span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
        </section>


        {/* ========================================================================= */}
        {/* Summative Slide-over Sheet Drawer */}
        <MarksheetEntrySlideOver
          key={`${activeExamIdParam}_${activeClassIdParam}_${activeSubjectIdParam}`}
          isOpen={isSlideOverOpen}
          onClose={handleCloseSlideOver}
          examId={activeExamIdParam}
          classId={activeClassIdParam}
          subjectId={activeSubjectIdParam}
          schoolSettings={schoolSettings}
          onSaved={() => fetchData(false)}
          onSubmitted={() => fetchData(false)}
          initialTaskInfo={
            activeTask
              ? {
                  className: activeTask.className,
                  subjectName: activeTask.subjectName,
                  subjectCode: activeTask.subjectCode,
                  examTitle: activeTask.examTitle || activeExam?.title,
                  totalStudents: activeTask.totalStudents,
                  status: activeTask.status,
                  levelCategory: activeTask.levelCategory,
                }
              : null
          }
        />

      </div>
    </PageLoadingWrapper>
  );
};

export default MarksheetEntryView;
