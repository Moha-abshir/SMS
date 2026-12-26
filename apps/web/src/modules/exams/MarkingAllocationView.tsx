import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Award,
  BookOpen,
  CheckCircle2,
  AlertCircle,
  Search,
  Users,
  Layers,
  ArrowRight,
  Sparkles,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiClient } from '../../lib/apiClient';
import { Modal } from '../../components/Modal';
import { RequestError } from '../../components/RequestError';
import { isSubjectTeacherClass } from '@school/shared/types';
import { ExamMarkingAllocationSlideOver } from './ExamMarkingAllocationSlideOver';
import { PageLoadingWrapper } from '../../components/PageLoadingProgress';

export const MarkingAllocationView: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [markingList, setMarkingList] = useState<any[]>([]);
  const [exams, setExams] = useState<any[]>([]);
  const [subjectsList, setSubjectsList] = useState<any[]>([]);
  const [classesList, setClassesList] = useState<any[]>([]);
  const [teachersList, setTeachersList] = useState<any[]>([]);

  // Search filter for grade cards
  const [searchGrade, setSearchGrade] = useState('');
  const [selectedExamId, setSelectedExamId] = useState('');
  const [autoAssigning, setAutoAssigning] = useState(false);
  const [autoAssignPrompt, setAutoAssignPrompt] = useState<{
    classId?: string;
    label: string;
    existingCount: number;
  } | null>(null);

  // Deep-linkable Slide-Over URL search params
  const [searchParams, setSearchParams] = useSearchParams();
  const activeClassId = searchParams.get('classId');

  const fetchData = async (showLoading = false) => {
    setLoadError(null);
    try {
      if (showLoading) setLoading(true);
      const [mrkRes, exRes, sbRes, clsRes, stfRes] = await Promise.all([
        apiClient.get('/api/academic-allocations/marking'),
        apiClient.get('/api/exams'),
        apiClient.get('/api/subjects'),
        apiClient.get('/api/admissions/classes'),
        apiClient.get('/api/staff'),
      ]);

      const staffData = stfRes.data.data;
      setMarkingList(mrkRes.data.data || []);
      setExams(exRes.data.data || []);
      setSubjectsList(sbRes.data.data || []);
      setClassesList(clsRes.data.data || []);
      setTeachersList(Array.isArray(staffData) ? staffData : (staffData?.staff || []));
    } catch (error: any) {
      setLoadError(error.response?.data?.message || 'Failed to load marking allocations');
    } finally {
      if (showLoading) setLoading(false);
    }
  };

  useEffect(() => {
    fetchData(true);
  }, []);

  // Determine active exam (selected by user, else APPROVED -> DRAFT -> LOCKED)
  const activeExam = useMemo(() => {
    if (exams.length === 0) return null;
    if (selectedExamId) {
      const chosen = exams.find((e: any) => (e.exam?.id || e.id) === selectedExamId);
      if (chosen) return chosen;
    }
    const approved = exams.find((e: any) => (e.exam?.status || e.status) === 'APPROVED');
    const draft = exams.find((e: any) => (e.exam?.status || e.status) === 'DRAFT');
    return approved || draft || exams[0];
  }, [exams, selectedExamId]);

  const activeExamStatus = activeExam?.exam?.status || activeExam?.status || '';
  const isExamLocked = !activeExam || activeExamStatus === 'LOCKED';
  const hasActiveExams = exams.some((e: any) => (e.exam?.status || e.status) === 'APPROVED');

  const activeExamId = activeExam?.exam?.id || activeExam?.id || '';
  const activeExamName = activeExam?.exam?.title || activeExam?.exam?.name || activeExam?.title || activeExam?.name || 'No Examination';
  const activeExamYear = activeExam?.term?.year || activeExam?.exam?.academicYear || activeExam?.academicYear || 2026;

  // Open slide-over for a grade
  const handleOpenSlideOver = (classId: string) => {
    const newParams = new URLSearchParams(searchParams);
    newParams.set('classId', classId);
    setSearchParams(newParams);
  };

  // Close slide-over
  const handleCloseSlideOver = () => {
    const newParams = new URLSearchParams(searchParams);
    newParams.delete('classId');
    setSearchParams(newParams);
  };

  // Assign examiner handler (with optimistic update)
  // Assign examiner handler (with optimistic update and seamless reassignment)
  const handleAssignExaminer = async (
    classId: string,
    subjectId: string,
    teacherId: string,
    previousAllocationId?: string
  ) => {
    if (!activeExamId) {
      toast.error('No active examination found');
      return;
    }
    if (isExamLocked) {
      toast.error('This examination is concluded and cannot be modified.');
      return;
    }

    const prevMarkingList = markingList;
    const targetTeacher = teachersList.find((t) => t.id === teacherId);
    const targetSubject = subjectsList.find((s) => s.id === subjectId);
    const targetClassRow = classesList.find((c) => (c.class?.id || c.id) === classId);
    const targetClass = targetClassRow?.class || targetClassRow;

    // Check for existing allocation
    const existingIndex = prevMarkingList.findIndex(
      (m) =>
        (m.class?.id || m.classId) === classId &&
        (m.subject?.id || m.subjectId) === subjectId &&
        (m.exam?.id || m.examId) === activeExamId
    );

    const existingAlloc = existingIndex >= 0 ? prevMarkingList[existingIndex] : null;
    const existingAllocId =
      previousAllocationId ||
      existingAlloc?.allocation?.id ||
      existingAlloc?.id;

    const tempId = existingAllocId || `temp-${Date.now()}`;

    const optimisticRecord = {
      allocation: {
        id: tempId,
        examId: activeExamId,
        subjectId,
        classId,
        teacherId,
      },
      exam: activeExam?.exam || activeExam,
      subject: targetSubject || { id: subjectId, name: 'Subject', code: '', levelCategory: '' },
      class: targetClass || { id: classId, name: 'Class', levelCategory: '' },
      teacher: {
        id: teacherId,
        firstName: targetTeacher?.firstName || 'Assigned',
        lastName: targetTeacher?.lastName || 'Teacher',
        email: targetTeacher?.email || '',
      },
    };

    let nextMarking = [...prevMarkingList];
    if (existingIndex >= 0) {
      nextMarking[existingIndex] = optimisticRecord;
    } else {
      nextMarking.push(optimisticRecord);
    }

    setMarkingList(nextMarking);

    try {
      await apiClient.post('/api/academic-allocations/marking', {
        examId: activeExamId,
        subjectId,
        classId,
        teacherId,
      });

      const teacherLabel = targetTeacher
        ? `${targetTeacher.firstName} ${targetTeacher.lastName}`
        : 'Examiner';
      const subjectLabel = targetSubject?.name || 'Subject';

      toast.success(`${subjectLabel}: Assigned to ${teacherLabel}`, { autoClose: 1500 });

      // Background refresh to sync DB ids
      await fetchData(false);
    } catch (err: any) {
      setMarkingList(prevMarkingList);
      toast.error(err.response?.data?.message || 'Failed to assign examiner');
      throw err;
    }
  };

  // Remove examiner handler (with optimistic update)
  const handleRemoveExaminer = async (allocationId: string) => {
    if (isExamLocked) {
      toast.error('This examination is concluded and cannot be modified.');
      return;
    }
    const prevMarkingList = markingList;
    const targetAlloc = prevMarkingList.find(
      (m) => (m.allocation?.id || m.id) === allocationId
    );

    setMarkingList((prev) =>
      prev.filter((m) => (m.allocation?.id || m.id) !== allocationId)
    );

    try {
      await apiClient.delete(`/api/academic-allocations/marking/${allocationId}`);
      toast.info(
        `${targetAlloc?.subject?.name || 'Subject'}: Examiner allocation removed`,
        { autoClose: 1500 }
      );
      await fetchData(false);
    } catch (err: any) {
      setMarkingList(prevMarkingList);
      toast.error(err.response?.data?.message || 'Failed to remove allocation');
      throw err;
    }
  };

  const executeAutoAssign = async (targetClassId: string | undefined, overwrite: boolean) => {
    if (!activeExamId || isExamLocked || autoAssigning) return;
    setAutoAssigning(true);
    setAutoAssignPrompt(null);
    try {
      const res = await apiClient.post('/api/academic-allocations/marking/auto-assign', {
        examId: activeExamId,
        classId: targetClassId,
        overwrite,
      });
      const summary = res.data?.message || 'Auto-assignment completed.';
      const result = res.data?.data;
      if (result?.skippedOnLeave > 0) {
        const leaveNames = (result.onLeaveDetails || [])
          .slice(0, 3)
          .map((d: any) => `${d.teacherName} (${d.className} ${d.subjectName})`)
          .join(', ');
        toast.warning(`${summary}${leaveNames ? ` — On leave: ${leaveNames}${result.onLeaveDetails.length > 3 ? '…' : ''}` : ''}`, { autoClose: 6000 });
      } else {
        toast.success(summary, { autoClose: 4500 });
      }
      await fetchData(false);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to auto-assign subject teachers');
    } finally {
      setAutoAssigning(false);
    }
  };

  const triggerAutoAssign = (targetClassId?: string) => {
    if (!activeExamId || isExamLocked || autoAssigning) return;
    const existingCount = markingList.filter((m) => {
      const cId = m.class?.id || m.classId;
      const exId = m.exam?.id || m.examId;
      if (exId !== activeExamId) return false;
      if (targetClassId) return cId === targetClassId;
      return isSubjectTeacherClass(m.class) && !excludedClassIds.includes(cId);
    }).length;
    if (existingCount > 0) {
      const clsRow = targetClassId ? classesList.find((c) => (c.class?.id || c.id) === targetClassId) : null;
      const clsName = clsRow?.class?.name || clsRow?.name || 'this class';
      setAutoAssignPrompt({
        classId: targetClassId,
        label: targetClassId ? clsName : activeExamName,
        existingCount,
      });
      return;
    }
    void executeAutoAssign(targetClassId, false);
  };

  const excludedClassIds: string[] = Array.isArray(activeExam?.exam?.excludedClassIds)
    ? activeExam.exam.excludedClassIds
    : [];

  // Filter upper primary and junior secondary classes (Grades 4-9), excluding Term 3 excluded cohorts
  const upperClasses = useMemo(() => {
    const list = classesList.filter((c) => {
      const cls = c.class || c;
      return isSubjectTeacherClass(cls) && !excludedClassIds.includes(cls.id);
    });
    if (!searchGrade.trim()) return list;
    const q = searchGrade.toLowerCase();
    return list.filter((c) => {
      const cls = c.class || c;
      return cls.name.toLowerCase().includes(q);
    });
  }, [classesList, searchGrade, excludedClassIds]);

  const excludedClassNames = useMemo(
    () =>
      classesList
        .map((c) => c.class || c)
        .filter((cls) => excludedClassIds.includes(cls.id))
        .map((cls) => cls.name),
    [classesList, excludedClassIds],
  );

  // Overall metrics for Upper Primary & Junior Secondary
  const totalUpperSubjects = useMemo(() => {
    let count = 0;
    classesList
      .filter((c) => {
        const cls = c.class || c;
        return isSubjectTeacherClass(cls) && !excludedClassIds.includes(cls.id);
      })
      .forEach((c) => {
        const cls = c.class || c;
        const subs = subjectsList.filter((s) => s.levelCategory === cls.levelCategory);
        count += subs.length;
      });
    return count;
  }, [classesList, subjectsList, excludedClassIds]);

  const eligibleUpperClasses = useMemo(
    () =>
      classesList.filter((c) => {
        const cls = c.class || c;
        return isSubjectTeacherClass(cls) && !excludedClassIds.includes(cls.id);
      }),
    [classesList, excludedClassIds],
  );

  const allocatedUpperSubjects = useMemo(() => {
    if (!activeExamId) return 0;
    return markingList.filter((m) => {
      const cls = m.class;
      const clsId = cls?.id || m.classId;
      const exId = m.exam?.id || m.examId;
      return isSubjectTeacherClass(cls) && exId === activeExamId && !excludedClassIds.includes(clsId);
    }).length;
  }, [markingList, activeExamId, excludedClassIds]);

  if (loadError && !loading) return <RequestError message={loadError} onRetry={() => fetchData(true)} />;

  return (
    <PageLoadingWrapper
      isLoading={loading}
      title="Examination Marking Allocations"
      subtitle="Loading examiner assignments, paper schedules, and marking quotas..."
      icon={Award}
    >
      <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="space-y-5 max-w-6xl mx-auto pb-12"
    >
      {/* 1. Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 sm:p-6 bg-white/85 dark:bg-[#091326]/90 backdrop-blur-xl border border-sky-100 dark:border-[#162b4d] rounded-2xl sm:rounded-3xl shadow-glass">
        <div>
          <div className="flex items-center gap-2 text-sky-600 dark:text-sky-400 font-bold text-xs uppercase tracking-widest mb-1">
            <Award className="w-4 h-4 text-sky-500" />
            Director of Studies • Academic Examination Management
          </div>
          <h2 className="text-xl sm:text-2xl font-black text-slate-800 dark:text-slate-100 tracking-tight">
            Exam Paper Marking Allocation
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-medium max-w-xl leading-relaxed">
            Assign and manage specialist subject examiners for Upper Primary & Junior Secondary grades (Grades 4–9) for the active examination period.
          </p>
          {excludedClassNames.length > 0 && (
            <p className="mt-2 inline-flex rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
              Excluded from {activeExamName} (national exams): {excludedClassNames.join(', ')}
            </p>
          )}
        </div>

        {/* Minimalist Summary Status Pill */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 p-3 sm:px-5 sm:py-3 bg-sky-50/70 dark:bg-[#0c1830] border border-sky-100 dark:border-[#162b4d] rounded-xl sm:rounded-2xl backdrop-blur-md w-full sm:w-auto shrink-0 shadow-xs">
          <div className="min-w-[180px]">
            <div className="flex items-center gap-1.5 mb-1">
              <span
                className={`w-2 h-2 rounded-full ${
                  activeExamStatus === 'APPROVED'
                    ? 'bg-emerald-500 animate-pulse'
                    : activeExamStatus === 'LOCKED'
                      ? 'bg-slate-400'
                      : 'bg-amber-500'
                }`}
              />
              <span className="text-[10px] font-bold tracking-wider text-sky-700 dark:text-sky-400 uppercase">
                {activeExamStatus === 'LOCKED'
                  ? 'Concluded (Read-Only)'
                  : activeExamStatus === 'APPROVED'
                    ? `Published (${activeExamYear})`
                    : activeExamStatus === 'DRAFT'
                      ? `Draft (${activeExamYear})`
                      : 'Examination'}
              </span>
            </div>
            <select
              aria-label="Select Examination"
              value={activeExamId}
              onChange={(e) => setSelectedExamId(e.target.value)}
              disabled={exams.length === 0}
              className="w-full bg-white dark:bg-[#091326] border border-sky-200 dark:border-[#162b4d] rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-100 outline-none focus:border-sky-500"
            >
              {exams.length === 0 && <option value="">No examinations</option>}
              {exams.map((row: any) => {
                const ex = row.exam || row;
                const statusTag = ex.status === 'LOCKED' ? 'Concluded' : ex.status === 'APPROVED' ? 'Published' : 'Draft';
                return (
                  <option key={ex.id} value={ex.id}>
                    {ex.title || ex.name} ({statusTag})
                  </option>
                );
              })}
            </select>
          </div>

          <div className="hidden sm:block w-[1px] h-10 bg-sky-200 dark:bg-[#162b4d]" />

          <div className="text-center">
            <span className="block text-lg sm:text-xl font-black text-sky-600 dark:text-sky-400 leading-none">
              {allocatedUpperSubjects} / {totalUpperSubjects}
            </span>
            <span className="text-[10px] font-bold tracking-wider text-slate-500 dark:text-slate-400 uppercase mt-1 block">
              Allocated
            </span>
          </div>
        </div>
      </div>

      {/* Standby / Read-Only Notice */}
      {(isExamLocked || (!hasActiveExams && activeExamStatus === 'DRAFT')) && (
        <div className="p-4 sm:p-5 rounded-2xl bg-amber-500/10 dark:bg-amber-950/30 border border-amber-500/20 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-3 shadow-xs">
          <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <h4 className="font-bold text-sm text-amber-950 dark:text-amber-100">
              {activeExamStatus === 'LOCKED'
                ? 'Concluded (Read-Only)'
                : activeExamStatus === 'DRAFT'
                  ? 'Draft Examination Selected'
                  : 'No Active Examination Period'}
            </h4>
            <p className="mt-0.5 text-amber-800 dark:text-amber-300">
              {activeExamStatus === 'LOCKED'
                ? `${activeExamName} has been concluded. Examiner allocations are shown for reference and cannot be edited.`
                : activeExamStatus === 'DRAFT'
                  ? `You can prepare examiner allocations for ${activeExamName} before publishing.`
                  : 'Paper marking allocations are only active during scheduled examination cycles. All current examinations have been concluded.'}
            </p>
          </div>
        </div>
      )}

      {/* 2. Upper Primary & Junior Secondary Grade-by-Grade List (Grades 4 – 9) */}
      <div className="p-4 sm:p-6 bg-white/85 dark:bg-[#091326]/90 backdrop-blur-md border border-sky-100 dark:border-[#162b4d] rounded-2xl sm:rounded-3xl space-y-4 shadow-glass">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-sky-100 dark:border-[#162b4d] pb-3">
          <div>
            <h3 className="text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-2">
              <Layers className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              Classes & Subject Examiner Allocations (Grades 4 – 9)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Click on any grade to slide open examiner assignments and allocate qualified subject specialists.
            </p>
          </div>

          {/* Search grade input & Auto-Assign */}
          <div className="flex items-center gap-2 flex-wrap">
            {!isExamLocked && activeExamId && (
              <button
                type="button"
                disabled={autoAssigning}
                onClick={() => triggerAutoAssign()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-xs font-bold shadow-xs transition-all cursor-pointer disabled:opacity-50"
                title="Automatically assign each active qualified subject teacher to the papers they teach"
              >
                <Sparkles className={`w-3.5 h-3.5 ${autoAssigning ? 'animate-spin' : ''}`} />
                <span>{autoAssigning ? 'Auto-Assigning...' : 'Auto-Assign Subject Teachers'}</span>
              </button>
            )}
            <div className="relative min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search grade..."
                value={searchGrade}
                onChange={(e) => setSearchGrade(e.target.value)}
                className="w-full bg-white dark:bg-[#091326] border border-sky-200 dark:border-[#162b4d] rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-800 dark:text-slate-200 outline-none focus:border-sky-500 transition-colors"
              />
            </div>
          </div>
        </div>

        {/* Grade Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-1">
          {upperClasses.length === 0 ? (
            <div className="col-span-2 py-8 text-center text-slate-400 text-xs italic">
              No upper primary or junior secondary grades found.
            </div>
          ) : (
            upperClasses.map((cRow) => {
              const cls = cRow.class || cRow;

              // Subject count for this grade's levelCategory
              const classSubjects = subjectsList.filter((s) => s.levelCategory === cls.levelCategory);
              const totalCount = classSubjects.length;

              // Marking allocations for this class in the active exam
              const classAllocations = markingList.filter((m) => {
                const cId = m.class?.id || m.classId;
                const exId = m.exam?.id || m.examId;
                return cId === cls.id && exId === activeExamId;
              });
              const allocatedCount = classAllocations.length;
              const isComplete = totalCount > 0 && allocatedCount >= totalCount;
              const percent = totalCount > 0 ? Math.round((allocatedCount / totalCount) * 100) : 0;
              const isCurrentActive = activeClassId === cls.id;

              return (
                <div
                  key={cls.id}
                  onClick={() => handleOpenSlideOver(cls.id)}
                  className={`p-4 rounded-2xl border transition-all cursor-pointer group ${
                    isCurrentActive
                      ? 'bg-sky-500/5 dark:bg-sky-500/10 border-sky-400 dark:border-sky-500 ring-2 ring-sky-400/30'
                      : 'bg-white dark:bg-[#091326] border-sky-100 dark:border-[#162b4d] hover:border-sky-300 dark:hover:border-sky-700 hover:shadow-md'
                  } shadow-xs space-y-3`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-2xl bg-sky-500 text-white font-black text-sm flex items-center justify-center shrink-0 shadow-xs group-hover:scale-105 transition-transform">
                        {cls.name[0] || 'G'}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h4 className="font-black text-sm text-slate-800 dark:text-slate-100 truncate group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors">
                            {cls.name}
                          </h4>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300 border border-sky-200 dark:border-sky-800 shrink-0">
                            {cls.levelCategory.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          <span>{totalCount} Examination Papers</span>
                        </div>
                      </div>
                    </div>

                    <span
                      className={`px-2.5 py-1 rounded-full text-[10px] font-bold shrink-0 ${
                        isComplete
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                          : 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300 border border-sky-200 dark:border-sky-800'
                      }`}
                    >
                      {isComplete ? 'Fully Allocated' : `${allocatedCount}/${totalCount} Subjects`}
                    </span>
                  </div>

                  {/* Coverage Progress Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <span>Examiner Coverage</span>
                      <span className="font-bold text-slate-700 dark:text-slate-300">
                        {allocatedCount}/{totalCount} ({percent}%)
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 rounded-full ${
                          isComplete ? 'bg-emerald-500' : 'bg-sky-500'
                        }`}
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>

                  {/* Action Link Footer */}
                  <div className="pt-2 flex items-center justify-between gap-2 border-t border-slate-100 dark:border-[#162b4d]">
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 font-medium">
                      {totalCount} Examination Papers
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenSlideOver(cls.id);
                      }}
                      className={`px-3 py-1 rounded-xl font-bold text-xs shadow-glass flex items-center gap-1.5 transition-all cursor-pointer group ${
                        isCurrentActive
                          ? 'bg-sky-600 text-white'
                          : 'bg-sky-500 hover:bg-sky-600 text-white'
                      }`}
                    >
                      <span>Allocate Examiners</span>
                      <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* 3. Slide-Over Panel for Selected Grade Marking Allocations */}
      <ExamMarkingAllocationSlideOver
        isOpen={Boolean(activeClassId) && !excludedClassIds.includes(activeClassId || '')}
        onClose={handleCloseSlideOver}
        classId={activeClassId}
        classes={eligibleUpperClasses}
        subjects={subjectsList}
        teachers={teachersList}
        markingAllocations={markingList}
        activeExam={activeExam}
        isExamLocked={isExamLocked}
        onAssignExaminer={handleAssignExaminer}
        onRemoveExaminer={handleRemoveExaminer}
        onAutoAssignClass={(cId) => triggerAutoAssign(cId)}
        autoAssigning={autoAssigning}
      />

      {/* Auto-Assign Overwrite Confirmation Modal (Option B) */}
      <Modal
        isOpen={Boolean(autoAssignPrompt)}
        onClose={() => setAutoAssignPrompt(null)}
        title="Existing Marking Allocations Found"
      >
        {autoAssignPrompt && (
          <div className="space-y-4">
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              <strong>{autoAssignPrompt.label}</strong> already has{' '}
              <strong>{autoAssignPrompt.existingCount}</strong> marking allocation(s). How would you like to auto-assign subject teachers?
            </p>
            <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl p-3">
              Teachers on approved unreturned leave during the exam dates are skipped automatically. Papers that already have entered marks are never overwritten.
            </p>
            <div className="flex flex-col sm:flex-row sm:justify-end gap-2">
              <button
                type="button"
                onClick={() => setAutoAssignPrompt(null)}
                className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={autoAssigning}
                onClick={() => void executeAutoAssign(autoAssignPrompt.classId, true)}
                className="px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white cursor-pointer disabled:opacity-50"
              >
                Reset &amp; Overwrite All
              </button>
              <button
                type="button"
                disabled={autoAssigning}
                onClick={() => void executeAutoAssign(autoAssignPrompt.classId, false)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-sky-500 hover:bg-sky-600 text-white cursor-pointer disabled:opacity-50"
              >
                Fill Unassigned Only
              </button>
            </div>
          </div>
        )}
      </Modal>
      </motion.div>
    </PageLoadingWrapper>
  );
};
