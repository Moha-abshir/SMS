import { ContentSkeleton } from '../../components/ContentSkeleton';
import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X, ArrowLeft, Phone, User, TrendingUp, TrendingDown, Minus, Award
} from 'lucide-react';
import { useApiResource } from '../../hooks/useApiResource';
import { RequestError } from '../../components/RequestError';
import { isJuniorSecondaryClass } from '@school/shared/types';

interface LearnerSlideOverProps {
  isOpen: boolean;
  onClose: () => void;
  studentId: string | null;
  preloadedLearner?: {
    studentId: string;
    fullName: string;
    className?: string;
    guardianName: string;
    guardianPhone: string;
    assessmentNumber?: string;
    admissionNumber?: string;
    gender?: string;
  } | null;
}

export const LearnerSlideOver: React.FC<LearnerSlideOverProps> = ({
  isOpen,
  onClose,
  studentId,
  preloadedLearner,
}) => {
  const { data: profile, loading, error, refresh } = useApiResource<any>(
    isOpen && studentId ? `/api/teacher/learners/${studentId}/performance` : null,
    (value: any) => value?.student?.id === studentId && Array.isArray(value?.examHistory)
  );

  const [selectedExamId, setSelectedExamId] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const dialog = dialogRef.current;
    dialog?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
      }
      if (event.key === 'Tab' && dialog) {
        const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]',
        )).filter((element) => element.getClientRects().length > 0);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (!first) {
          event.preventDefault();
        } else if (document.activeElement === dialog || (event.shiftKey && document.activeElement === first) ||
          (!event.shiftKey && document.activeElement === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }
    };
    dialog?.addEventListener('keydown', handleKeyDown);
    return () => {
      dialog?.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  // Resolve learner details (from API profile or preloaded table row)
  const student = profile?.student || (preloadedLearner?.studentId === studentId ? preloadedLearner : null);
  const studentName = student?.fullName || 'Learner Profile';
  const className = student?.className || preloadedLearner?.className || 'Class';
  const assessNo = student?.assessmentNumber || preloadedLearner?.assessmentNumber || '—';
  const admNo = student?.admissionNumber || preloadedLearner?.admissionNumber || '—';
  const guardianName = student?.guardianName || preloadedLearner?.guardianName || 'Parent / Guardian';
  const guardianPhone = student?.guardianPhone || preloadedLearner?.guardianPhone || '';

  const examHistory = profile?.examHistory ?? [];
  const selectedExam = examHistory.find((exam: { examId: string }) => exam.examId === selectedExamId) ?? examHistory[0];
  const isJunior = selectedExam?.isJunior ?? profile?.isJunior ?? isJuniorSecondaryClass({ name: className });

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 overflow-hidden">
        {/* Backdrop overlay */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 bg-slate-950/60 transition-opacity"
        />

        <div className="fixed inset-y-0 right-0 max-w-full flex pl-0 sm:pl-10">
          {/* Responsive Slide-Over Sheet (Full screen on mobile, wide panel on monitor) */}
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="learner-performance-title"
            tabIndex={-1}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 30, stiffness: 320 }}
            className="w-screen h-full outline-none sm:max-w-2xl lg:max-w-3xl bg-white dark:bg-[#0c1830] border-l border-slate-200 dark:border-[#1a335a] shadow-2xl flex flex-col z-50"
          >
            {/* Top Navigation & Sticky Header */}
            <div className="p-4 border-b border-slate-200 dark:border-[#1a335a] bg-white/95 dark:bg-[#0c1830]/95 shrink-0 space-y-3">
              <div className="flex items-center justify-between gap-3">
                {/* Mobile Back button or Desktop Title */}
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={onClose}
                    className="sm:hidden p-2 -ml-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    title="Back to Learners"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>

                  <div className="w-10 h-10 rounded-lg bg-sky-600 text-white flex items-center justify-center font-black text-sm shrink-0 shadow-xs">
                    {studentName[0] || 'L'}
                  </div>

                  <div className="truncate min-w-0">
                    <h2 id="learner-performance-title" className="text-sm sm:text-base font-black text-slate-900 dark:text-slate-100 truncate">
                      {studentName}
                    </h2>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5 mt-0.5 truncate">
                      <span className="font-bold text-sky-600 dark:text-sky-400">{className}</span>
                      <span>•</span>
                      <span>Adm: {admNo}</span>
                      <span>•</span>
                      <span>Assess: {assessNo}</span>
                    </div>
                  </div>
                </div>

                {/* Close Button */}
                <button
                  type="button"
                  onClick={onClose}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                  title="Close Slide-Over (Esc)"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Scrollable Slide-Over Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {error && <RequestError message={error} onRetry={refresh} />}
              <section aria-label="Academic profile">
                <div className="space-y-4 min-w-0">
                  {loading ? (
                    <ContentSkeleton layout="dashboard" rows={4}/>
                  ) : !profile ? (
                    !error && <div className="p-12 text-center text-slate-400 text-sm">
                      No profile data available for this learner.
                    </div>
                  ) : (
                    <>
                      {/* Guardian details */}
                      <div className="p-3.5 bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                          <User className="w-4 h-4 text-sky-500 shrink-0" />
                          <span>Primary Guardian:</span>
                          <span className="font-bold text-slate-900 dark:text-slate-100">{guardianName}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-slate-600 dark:text-slate-400 flex items-center gap-1">
                            <Phone className="w-3.5 h-3.5 text-sky-500" />
                            {guardianPhone || 'No phone'}
                          </span>
                        </div>
                      </div>

                      {/* Examination results */}
                      <div className="space-y-3 pt-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-200">
                            <Award className="w-4 h-4 text-sky-500" aria-hidden="true" />
                            Examination results
                          </h3>
                          {profile.trend === 'IMPROVING' && <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300"><TrendingUp size={14} aria-hidden="true" /> Recent trend · Improving</span>}
                          {profile.trend === 'DECLINING' && <span className="inline-flex items-center gap-1 text-xs text-rose-700 dark:text-rose-300"><TrendingDown size={14} aria-hidden="true" /> Recent trend · Declining</span>}
                          {profile.trend === 'STABLE' && <span className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-400"><Minus size={14} aria-hidden="true" /> Recent trend · Stable</span>}
                        </div>

                        {!selectedExam ? (
                          <div className="p-8 text-center text-slate-500 dark:text-slate-400 text-xs border border-dashed border-sky-200 dark:border-slate-800 rounded-lg">
                            No recorded examination scores for this learner yet.
                          </div>
                        ) : (
                          <div className="workspace-panel shadow-xs space-y-3">
                            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
                              <label className="block w-full min-w-0 space-y-1 text-xs font-semibold sm:w-auto sm:min-w-56">
                                <span>Examination</span>
                                <select
                                  className="workspace-input w-full"
                                  value={selectedExam.examId}
                                  onChange={(event) => setSelectedExamId(event.target.value)}
                                >
                                  {examHistory.map((exam: { examId: string; examTitle: string; examDate?: string | null }) => (
                                    <option key={exam.examId} value={exam.examId}>{exam.examTitle}{exam.examDate ? ` · ${exam.examDate}` : ''}</option>
                                  ))}
                                </select>
                              </label>
                              <div className="text-right">
                                <span className="text-base font-bold text-sky-600 dark:text-sky-400">{selectedExam.averageMark}%</span>
                                <div className="text-xs text-slate-500 dark:text-slate-400">Exam average · {selectedExam.subjectCount} learning {selectedExam.subjectCount === 1 ? 'area' : 'areas'}</div>
                              </div>
                            </div>

                            {/* Subject scores table */}
                            <div className="overflow-x-auto max-w-full overscroll-x-contain workspace-table-scroll" role="region" aria-label="Scrollable table" tabIndex={0}>
                              <table className="w-full text-xs text-left min-w-[270px]">
                                <thead className="text-[10px] text-slate-400 font-bold uppercase border-b border-sky-50 dark:border-slate-800">
                                  <tr>
                                    <th className="py-2 px-2.5">Subject</th>
                                    <th className="py-2 px-2.5 text-center w-24">Score</th>
                                    <th className="py-2 px-2.5 text-center w-28">
                                      {isJunior ? 'Points (1–8)' : 'CBC Rubric'}
                                    </th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-50 dark:divide-slate-800/60 font-medium">
                                  {selectedExam.scores.map((sc: any) => (
                                    <tr key={sc.subjectId} className="hover:bg-sky-50/30 dark:hover:bg-sky-950/20">
                                      <td className="py-2 px-2.5 font-semibold text-slate-800 dark:text-slate-200">
                                        {sc.subjectName}{' '}
                                        <span className="text-[10px] text-slate-400">({sc.subjectCode})</span>
                                        {sc.teacherRemarks && <span className="block mt-1 text-xs font-normal text-slate-600 dark:text-slate-400">{sc.teacherRemarks}</span>}
                                      </td>
                                      <td className="py-2 px-2.5 text-center font-bold text-slate-900 dark:text-slate-100">
                                        {sc.marksObtained}{' '}
                                        <span className="text-[10px] text-slate-400 font-normal">/ {sc.maxMarks}</span>
                                      </td>
                                      <td className="py-2 px-2.5 text-center">
                                        {isJunior ? (
                                          sc.juniorPoints !== null && sc.juniorPoints !== undefined ? (
                                            <span
                                              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black border ${
                                                sc.juniorPoints === 8
                                                  ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                                                  : sc.juniorPoints === 7
                                                  ? 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/70 dark:text-sky-300'
                                                  : sc.juniorPoints === 6
                                                  ? 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300'
                                                  : sc.juniorPoints === 5
                                                  ? 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300'
                                                  : sc.juniorPoints === 4
                                                  ? 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300'
                                                  : sc.juniorPoints === 3
                                                  ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300'
                                                  : sc.juniorPoints === 2
                                                  ? 'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300'
                                                  : 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300'
                                              } `}
                                            >
                                              {sc.juniorPoints} pts
                                            </span>
                                          ) : (
                                            <span className="text-slate-300 dark:text-slate-600 text-xs">—</span>
                                          )
                                        ) : sc.cbcRubricLevel ? (
                                          <span
                                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black border ${
                                              sc.cbcRubricLevel === 'EE'
                                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                                : sc.cbcRubricLevel === 'ME'
                                                ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border-sky-200 dark:border-sky-800'
                                                : sc.cbcRubricLevel === 'AE'
                                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                                : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                                            } `}
                                          >
                                            {sc.cbcRubricLevel}
                                          </span>
                                        ) : (
                                          <span className="text-slate-300 dark:text-slate-600 text-xs">—</span>
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </section>
            </div>
          </motion.div>
        </div>
      </div>
    </AnimatePresence>
  );
};
export default LearnerSlideOver;
