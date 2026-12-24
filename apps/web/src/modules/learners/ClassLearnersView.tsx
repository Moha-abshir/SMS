import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Users, Search, Phone, ChevronRight, AlertTriangle, CheckCircle2,
  TrendingUp, Award, Filter, ArrowUpDown
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiClient } from '../../lib/apiClient';
import { LearnerSlideOver } from './LearnerSlideOver';
import { PageLoadingWrapper } from '../../components/PageLoadingProgress';

export const ClassLearnersView: React.FC<{ showExamResults?: boolean }> = ({ showExamResults = true }) => {
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [attendanceFilter, setAttendanceFilter] = useState<'ALL' | 'CHRONIC' | 'GOOD'>('ALL');
  const [sortBy, setSortBy] = useState<'NAME' | 'ATTENDANCE' | 'ACADEMIC'>('NAME');

  const [classInfo, setClassInfo] = useState<any>(null);
  const [managedClasses, setManagedClasses] = useState<any[]>([]);
  const [learners, setLearners] = useState<any[]>([]);
  const [summary, setSummary] = useState({
    totalLearners: 0,
    overallClassAverage: 0,
    chronicAbsenteeCount: 0,
  });
  const [notAssignedMessage, setNotAssignedMessage] = useState<string | null>(null);

  // URL-driven slide-over state (?studentId=xxx) & class switcher (?classId=xxx)
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedClassId = searchParams.get('classId') || undefined;
  const activeStudentId = showExamResults ? searchParams.get('studentId') : null;
  const openProfile = (event: React.MouseEvent<HTMLElement>, studentId: string) => {
    event.currentTarget.querySelector('button')?.focus();
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set('studentId', studentId);
      next.delete('panel');
      return next;
    });
  };

  const handleSelectClass = (classId: string) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set('classId', classId);
      next.delete('studentId');
      next.delete('panel');
      return next;
    });
  };

  useEffect(() => {
    const fetchLearners = async () => {
      setLoading(true);
      try {
        const res = await apiClient.get('/api/teacher/class-learners', {
          params: requestedClassId ? { classId: requestedClassId } : undefined,
        });
        const data = res.data?.data;
        if (data) {
          setClassInfo(data.class);
          setManagedClasses(data.managedClasses || []);
          setLearners(data.learners || []);
          setSummary({
            totalLearners: data.totalLearners,
            overallClassAverage: data.overallClassAverage,
            chronicAbsenteeCount: data.chronicAbsenteeCount,
          });
        }
      } catch (err: any) {
        if (err.response?.status === 400 && err.response?.data?.message?.includes('No class assigned')) {
          setNotAssignedMessage(err.response?.data?.message || 'No class assigned to you as Class Teacher');
        } else {
          toast.error(err.response?.data?.message || 'Failed to load class learners');
        }
      } finally {
        setLoading(false);
      }
    };

    fetchLearners();
  }, [requestedClassId]);

  // Filter and sort learners
  const filteredLearners = learners
    .filter((l) => {
      const q = searchQuery.toLowerCase();
      const matchesSearch =
        l.fullName.toLowerCase().includes(q) ||
        (l.assessmentNumber && l.assessmentNumber.toLowerCase().includes(q)) ||
        (l.admissionNumber && l.admissionNumber.toLowerCase().includes(q)) ||
        l.guardianName.toLowerCase().includes(q);

      if (!matchesSearch) return false;

      if (attendanceFilter === 'CHRONIC') return l.attendance.isChronicAbsent;
      if (attendanceFilter === 'GOOD') return !l.attendance.isChronicAbsent;
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'ATTENDANCE') {
        return (a.attendance.attendanceRate ?? Infinity) - (b.attendance.attendanceRate ?? Infinity);
      }
      if (sortBy === 'ACADEMIC') {
        return (b.academicAverage || 0) - (a.academicAverage || 0);
      }
      return a.fullName.localeCompare(b.fullName);
    });

  return (
    <PageLoadingWrapper
      isLoading={loading}
      title="Class Learners Directory"
      subtitle="Loading learner profiles, guardian contacts, and attendance..."
      icon={Users}
    >
      {notAssignedMessage ? (
        <div className="space-y-6 max-w-4xl mx-auto py-8">
          <div className="bg-white rounded-lg p-8 sm:p-12 border border-slate-200 shadow-sm text-center space-y-4 min-w-0">
            <div className="w-16 h-16 rounded-lg bg-sky-50 border border-slate-200 flex items-center justify-center mx-auto text-sky-600 shadow-xs">
              <Users className="w-8 h-8" />
            </div>
            <div className="max-w-md mx-auto space-y-2">
              <h2 className="text-xl font-bold text-slate-800 tracking-tight">No Class Assigned Yet</h2>
              <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
                You are currently not assigned as a Class Teacher to any class. The Deputy Head Teacher assigns class teachers via Class & Teacher Allocations.
              </p>
            </div>
            <div className="pt-2">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-sky-50 text-sky-700 text-xs font-semibold border border-slate-200">
                <span className="w-2 h-2 rounded-full bg-sky-600" />
                Role: Subject Specialist / Unassigned Class Teacher
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="workspace-page">
      {/* Top Header */}
      <WorkspaceHeader icon={Users} title="Class Learners" description="View learner profiles, attendance, and guardian contacts.">
        <span className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300">{classInfo?.name} · {learners.length} learners</span>
      </WorkspaceHeader>

      {managedClasses.length > 1 && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Switch managed class">
          {managedClasses.map((mc) => {
            const isSelected = classInfo?.id === mc.classId;
            return (
              <button
                key={mc.classId}
                type="button"
                onClick={() => handleSelectClass(mc.classId)}
                aria-pressed={isSelected}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  isSelected
                    ? mc.isStandingIn
                      ? 'border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                      : 'border-sky-400 bg-sky-50 text-sky-800 dark:border-sky-700 dark:bg-sky-950/50 dark:text-sky-300'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-sky-300 dark:border-slate-700 dark:bg-[#0c1830] dark:text-slate-300'
                }`}
              >
                <span>{mc.className}</span>
                <span className="text-[10px] font-bold uppercase opacity-75">
                  {mc.isStandingIn ? 'Standing In' : 'My Class'}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white dark:bg-[#091326]/90 p-3 rounded-lg border border-slate-200 dark:border-[#162b4d] shadow-xs">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by learner name, assessment number, or guardian..."
            className="w-full bg-slate-50/70 dark:bg-[#0c1830] border border-slate-200 dark:border-[#162b4d] rounded-xl pl-9 pr-3 py-1.5 text-xs sm:text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:bg-white dark:focus:bg-[#0f2042] focus:ring-2 focus:ring-sky-400 outline-hidden transition-all"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={attendanceFilter}
            onChange={(e) => setAttendanceFilter(e.target.value as any)}
            className="bg-sky-50 dark:bg-[#0c1830] text-xs font-bold text-slate-700 dark:text-slate-200 px-3 py-1.5 rounded-xl border border-sky-200 dark:border-[#162b4d] outline-hidden cursor-pointer"
          >
            <option value="ALL">All Attendance</option>
            <option value="CHRONIC">Chronic Absent (&lt;85%)</option>
            <option value="GOOD">Good Standing (≥85%)</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as any)}
            className="bg-sky-50 dark:bg-[#0c1830] text-xs font-bold text-slate-700 dark:text-slate-200 px-3 py-1.5 rounded-xl border border-sky-200 dark:border-[#162b4d] outline-hidden cursor-pointer"
          >
            <option value="NAME">Sort by Name</option>
            <option value="ATTENDANCE">Sort by Attendance Rate</option>
            {showExamResults && <option value="ACADEMIC">Sort by Academic Score</option>}
          </select>
        </div>
      </div>

      {/* Learners Table */}
      <div className="bg-white dark:bg-[#091326]/90 rounded-lg border border-slate-200 dark:border-[#162b4d] shadow-sm overflow-hidden">
        {filteredLearners.length === 0 ? (
          <div className="p-16 text-center text-slate-400 dark:text-slate-500 text-sm">
            No learners found matching the search criteria.
          </div>
        ) : (
          <>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 lg:hidden">
            {filteredLearners.map(learner => (
              <article key={learner.studentId} className={`space-y-3 p-3 ${showExamResults ? 'cursor-pointer hover:bg-sky-50/40 focus-within:bg-sky-50/60 dark:hover:bg-[#0f2042] dark:focus-within:bg-[#0f2042]' : ''}`} onClick={showExamResults ? (event) => openProfile(event, learner.studentId) : undefined}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold">
                      {showExamResults ? <button type="button" aria-haspopup="dialog" className="inline-flex items-center gap-1 rounded text-left text-sky-700 dark:text-sky-300">
                        {learner.fullName}<ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                      </button> : learner.fullName}
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500">{learner.assessmentNumber || learner.admissionNumber || 'No assessment number'}</p>
                  </div>
                  {learner.attendance.isChronicAbsent && <span className="rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Attendance concern</span>}
                </div>
                <dl className="grid grid-cols-2 gap-3 text-xs">
                  <div className="min-w-0"><dt className="text-slate-500">Guardian</dt><dd className="mt-1 break-words font-medium text-slate-800 dark:text-slate-200">{learner.guardianName}<span className="mt-0.5 block text-slate-500">{learner.guardianPhone}</span></dd></div>
                  <div><dt className="text-slate-500">Attendance</dt><dd className="mt-1 font-semibold text-slate-800 dark:text-slate-200">{learner.attendance.attendanceRate == null ? 'Not recorded' : `${learner.attendance.attendanceRate}%`} <span className="font-normal text-slate-500">({learner.attendance.presentDays}/{learner.attendance.totalDays} days)</span></dd>{showExamResults && <dd className="mt-1 text-slate-500">Academic average: <span className="font-semibold text-slate-800 dark:text-slate-200">{learner.academicAverage !== null ? `${learner.academicAverage}%` : 'Pending'}</span></dd>}</div>
                </dl>
              </article>
            ))}
          </div>
          <div className="hidden lg:block overflow-x-auto max-w-full overscroll-x-contain workspace-table-scroll" role="region" aria-label="Class learner directory" tabIndex={0}>
            <table className="w-full text-left text-xs min-w-[640px]">
              <thead className="bg-sky-50/60 dark:bg-[#0c1830] text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-[#162b4d] font-bold uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="py-3 px-3.5 w-10 text-center">#</th>
                  <th className="py-3 px-4">Learner Name</th>
                  <th className="py-3 px-3 w-28">Assess / Adm #</th>
                  <th className="py-3 px-4">Guardian Contact</th>
                  <th className="py-3 px-3 text-center w-28">Attendance Rate</th>
                  {showExamResults && <th className="py-3 px-3 text-center w-24">Academic Avg</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#162b4d] font-medium">
                {filteredLearners.map((learner, idx) => (
                  <tr
                    key={learner.studentId}
                    onClick={showExamResults ? (event) => openProfile(event, learner.studentId) : undefined}
                    className={`${showExamResults ? 'cursor-pointer hover:bg-sky-50/40 focus-within:bg-sky-50/60 dark:hover:bg-[#0f2042] dark:focus-within:bg-[#0f2042] transition-colors' : ''} ${
                      learner.attendance.isChronicAbsent ? 'bg-rose-50/20 dark:bg-rose-950/20' : ''
                    } `}
                  >
                    <td className="py-3 px-3.5 text-center text-slate-400 dark:text-slate-500 font-bold">
                      {idx + 1}
                    </td>

                    <td className="py-3 px-4">
                      {showExamResults ? <button type="button" aria-haspopup="dialog" className="inline-flex items-center gap-1.5 rounded text-left font-semibold text-sky-700 hover:underline dark:text-sky-300">
                        {learner.fullName}<ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      </button> : learner.fullName}
                      <div className="text-[10px] text-slate-400 dark:text-slate-500 capitalize">
                        {learner.gender?.toLowerCase()}
                      </div>
                    </td>

                    <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                      {learner.assessmentNumber || learner.admissionNumber || '—'}
                    </td>

                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">{learner.guardianName}</div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5">
                        <Phone className="w-3 h-3 text-sky-500" />
                        {learner.guardianPhone}
                      </div>
                    </td>

                    {/* Attendance Rate */}
                    <td className="py-3 px-3 text-center">
                      <div className="inline-flex items-center gap-1.5">
                        <span
                          className={`font-black text-xs ${
                            learner.attendance.isChronicAbsent ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-slate-200'
                          } `}
                        >
                          {learner.attendance.attendanceRate == null ? 'Not recorded' : `${learner.attendance.attendanceRate}%`}
                        </span>
                        {learner.attendance.isChronicAbsent && (
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-500" />
                        )}
                      </div>
                      <div className="text-[9px] text-slate-400 dark:text-slate-500">
                        {learner.attendance.presentDays} of {learner.attendance.totalDays} days
                      </div>
                    </td>

                    {/* Academic Average */}
                    {showExamResults && <td className="py-3 px-3 text-center">
                      {learner.academicAverage !== null ? (
                        <span
                          className={`font-black text-xs ${
                            learner.academicAverage >= 80
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : learner.academicAverage >= 65
                              ? 'text-sky-700 dark:text-sky-400'
                              : learner.academicAverage >= 50
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-rose-700 dark:text-rose-400'
                          } `}
                        >
                          {learner.academicAverage}%
                        </span>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500 text-xs">—</span>
                      )}
                    </td>}

                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {/* URL-Driven Responsive Slide-Over Sheet */}
      {showExamResults && <LearnerSlideOver
        key={activeStudentId ?? 'closed'}
        isOpen={Boolean(activeStudentId)}
        studentId={activeStudentId}
        onClose={() => {
          setSearchParams((prev) => {
            const next = new URLSearchParams(prev);
            next.delete('studentId');
            next.delete('panel');
            return next;
          });
        }}
        preloadedLearner={(() => {
          const found = learners.find((l) => l.studentId === activeStudentId);
          if (!found) return null;
          return {
            studentId: found.studentId,
            fullName: found.fullName,
            className: classInfo?.name,
            guardianName: found.guardianName,
            guardianPhone: found.guardianPhone,
            assessmentNumber: found.assessmentNumber,
            admissionNumber: found.admissionNumber,
            gender: found.gender,
          };
        })()}
      />}
    </div>
  )}
</PageLoadingWrapper>
  );
};
export default ClassLearnersView;
