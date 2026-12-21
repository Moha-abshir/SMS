import { useSearchParams } from 'react-router-dom';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import React, { useState, useEffect, useRef } from 'react';
import {
  Calendar,
  Send,
  CheckCircle,
  AlertCircle,
  Phone,
  Users,
  Search,
  Eye,
  ShieldCheck,
  Lock,
  MessageSquare,
  ChevronLeft,
  ChevronRight,
  UserCheck,
  UserX,
  ClipboardCheck,
  Clock,
  User,
  Activity,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiClient } from '../../lib/apiClient';
import { RequestError } from '../../components/RequestError';
import { Modal } from '../../components/Modal';
import { PageLoadingWrapper } from '../../components/PageLoadingProgress';

interface ClassSummary {
  classId: string;
  className: string;
  gradeLevel?: string;
  stream?: string;
  totalStudents?: number;
  totalEnrolled?: number;
  submitted?: boolean;
  isSubmitted?: boolean;
  submittedAt?: string | null;
  submittedByTeacher?: string | null;
  classTeacherName?: string | null;
  presentCount: number;
  absentCount: number;
}

interface AbsentStudent {
  recordId: string;
  studentId: string;
  studentName: string;
  assessmentNumber?: string;
  className: string;
  guardianName: string;
  guardianPhone: string;
  guardianId: string | null;
  smsSentStatus: 'SENT' | 'FAILED' | 'PENDING' | string | null;
  remarks: string | null;
}

interface AttendanceRecord {
  studentId: string;
  admissionNumber: string;
  studentName: string;
  status: string;
  remarks: string;
}

const formatToDdMmYy = (iso: string) => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y.slice(2)}`;
};

const parseDdMmYyToIso = (val: string): string | null => {
  const cleaned = val.trim();
  const match = cleaned.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2}|\d{4})$/);
  if (!match) return null;
  const day = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  let year = parseInt(match[3], 10);
  if (match[3].length === 2) {
    year = 2000 + year;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return iso;
};

export const AttendanceOversightView: React.FC<{ canNotifyParents: boolean }> = ({ canNotifyParents }) => {
  const todayIso = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' });
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedDate = searchParams.get('date');
  const linkedTab = searchParams.get('tab');
  const initialDate =
    linkedDate && /^\d{4}-\d{2}-\d{2}$/.test(linkedDate) && linkedDate <= todayIso && Number.isFinite(Date.parse(linkedDate))
      ? linkedDate
      : todayIso;

  const [initialLoading, setInitialLoading] = useState(true);
  const [isFetching, setIsFetching] = useState(false);
  const [targetDate, setTargetDate] = useState(initialDate);
  const [dateInputValue, setDateInputValue] = useState(formatToDdMmYy(initialDate));
  const datePickerRef = useRef<HTMLInputElement>(null);

  const [activeTab, setActiveTab] = useState<'registers' | 'absentees'>(
    linkedTab === 'absentees' ? 'absentees' : 'registers'
  );
  const [absentFilter, setAbsentFilter] = useState<'ALL' | 'UNNOTIFIED' | 'SENT'>('ALL');

  const [data, setData] = useState<{
    date: string;
    totalClassesCount: number;
    registersSubmittedCount: number;
    totalPresent: number;
    totalAbsent: number;
    absentStudents: AbsentStudent[];
    classSummaries: ClassSummary[];
  }>({
    date: todayIso,
    totalClassesCount: 0,
    registersSubmittedCount: 0,
    totalPresent: 0,
    totalAbsent: 0,
    absentStudents: [],
    classSummaries: [],
  });

  const [sendingSmsId, setSendingSmsId] = useState<string | null>(null);
  const [bulkSendingSms, setBulkSendingSms] = useState(false);

  // Read-only register inspection modal state (submitted registers only)
  const [selectedClass, setSelectedClass] = useState<ClassSummary | null>(null);
  const [registerLoading, setRegisterLoading] = useState(false);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const registerRequest = useRef<AbortController | null>(null);
  useEffect(() => () => registerRequest.current?.abort(), []);
  const [registerRecords, setRegisterRecords] = useState<AttendanceRecord[]>([]);
  const [registerSearch, setRegisterSearch] = useState('');

  // Keep state synced when clicking notification links while already on /attendance
  useEffect(() => {
    if (linkedDate && /^\d{4}-\d{2}-\d{2}$/.test(linkedDate) && linkedDate <= todayIso && Number.isFinite(Date.parse(linkedDate))) {
      setTargetDate(linkedDate);
    }
    if (linkedTab === 'absentees') {
      setActiveTab('absentees');
    } else if (linkedTab === 'registers') {
      setActiveTab('registers');
    }
  }, [linkedDate, linkedTab, todayIso]);

  useEffect(() => {
    setDateInputValue(formatToDdMmYy(targetDate));
  }, [targetDate]);

  const handleSelectTab = (tab: 'registers' | 'absentees') => {
    setActiveTab(tab);
    const next = new URLSearchParams(searchParams);
    if (tab === 'absentees') next.set('tab', 'absentees');
    else next.delete('tab');
    setSearchParams(next, { replace: true });
  };

  const fetchAttendance = async (dateStr?: string) => {
    const fetchDate = dateStr || targetDate;
    try {
      setIsFetching(true);
      const res = await apiClient.get(`/api/attendance/school-wide?date=${fetchDate}`);
      if (res.data.data) {
        setData(res.data.data);
      }
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to load attendance oversight data');
    } finally {
      setIsFetching(false);
      setInitialLoading(false);
    }
  };

  useEffect(() => {
    fetchAttendance();
  }, [targetDate]);

  const handleCommitDateInput = () => {
    const parsedIso = parseDdMmYyToIso(dateInputValue);
    if (parsedIso) {
      if (parsedIso !== targetDate) {
        setTargetDate(parsedIso);
      }
    } else {
      toast.warning('Please enter date as DD/MM/YY (e.g. 06/10/26)');
      setDateInputValue(formatToDdMmYy(targetDate));
    }
  };

  const handleStepDate = (days: number) => {
    const d = new Date(targetDate);
    d.setDate(d.getDate() + days);
    const nextIso = d.toISOString().split('T')[0];
    setTargetDate(nextIso);
  };

  const isToday = targetDate === todayIso;

  const handleSendSms = async (student: AbsentStudent) => {
    if (sendingSmsId) return;
    try {
      setSendingSmsId(student.studentId);
      await apiClient.post('/api/attendance/notify-parent', {
        studentId: student.studentId,
        guardianId: student.guardianId,
        guardianPhone: student.guardianPhone,
        studentName: student.studentName,
      });
      toast.success(`SMS accepted for delivery to ${student.guardianName} (${student.guardianPhone})`);
      fetchAttendance();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to send SMS');
    } finally {
      setSendingSmsId(null);
    }
  };

  const handleNotifyAllAbsent = async () => {
    if (bulkSendingSms) return;
    const unnotified = data.absentStudents.filter(
      (s) => !s.smsSentStatus || s.smsSentStatus === 'PENDING' || s.smsSentStatus === 'FAILED'
    );
    if (unnotified.length === 0) {
      toast.info('No unnotified absent learners remaining for this date.');
      return;
    }

    const notedCount = unnotified.filter((s) => Boolean(s.remarks)).length;
    const confirmMessage =
      notedCount > 0
        ? `Send automated SMS notifications to all ${unnotified.length} parents of absent learners for ${targetDate}?\n\nNote: ${notedCount} learner(s) have absence reasons recorded. Review their reasons in the hub if needed.`
        : `Are you sure you want to send automated SMS notifications to all ${unnotified.length} parents of absent learners for ${targetDate}?`;

    if (!confirm(confirmMessage)) {
      return;
    }

    try {
      setBulkSendingSms(true);
      const res = await apiClient.post('/api/attendance/notify-all-absent', { date: targetDate });
      toast.success(res.data?.message || 'Absentee SMS request completed.');
      fetchAttendance();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to dispatch bulk SMS');
    } finally {
      setBulkSendingSms(false);
    }
  };

  const handleOpenInspectModal = async (cls: ClassSummary) => {
    if (!Boolean(cls.submitted ?? cls.isSubmitted)) return;
    registerRequest.current?.abort();
    const controller = new AbortController();
    registerRequest.current = controller;
    setRegisterRecords([]);
    setRegisterError(null);
    setSelectedClass(cls);
    setRegisterSearch('');
    try {
      setRegisterLoading(true);
      const res = await apiClient.get(`/api/attendance/classes/${cls.classId}/register?date=${targetDate}`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const rawRecords = res.data.data?.records || res.data.data?.students || [];
      const normalized: AttendanceRecord[] = rawRecords.map((r: any) => ({
        studentId: r.studentId,
        admissionNumber: r.admissionNumber || r.assessmentNumber || r.studentId?.slice(0, 8) || 'N/A',
        studentName: r.studentName || `${r.firstName || ''} ${r.lastName || ''}`.trim() || 'Unknown Learner',
        status: r.status || 'PRESENT',
        remarks: r.remarks || '',
      }));
      setRegisterRecords(normalized);

      if (res.data.data) {
        setSelectedClass((prev) =>
          prev
            ? {
                ...prev,
                isSubmitted: Boolean(res.data.data.isSubmitted ?? prev.isSubmitted),
                submittedAt: res.data.data.submittedAt || prev.submittedAt,
                submittedByTeacher: res.data.data.submittedBy || prev.submittedByTeacher,
              }
            : null
        );
      }
    } catch (error: any) {
      if (controller.signal.aborted) return;
      setRegisterError(error.response?.data?.message || 'Failed to load class register');
    } finally {
      if (!controller.signal.aborted) setRegisterLoading(false);
    }
  };

  const unnotifiedCount = data.absentStudents.filter(
    (s) => !s.smsSentStatus || s.smsSentStatus === 'PENDING' || s.smsSentStatus === 'FAILED'
  ).length;

  const filteredAbsentStudents = data.absentStudents.filter((s) => {
    if (absentFilter === 'UNNOTIFIED') {
      return !s.smsSentStatus || s.smsSentStatus === 'PENDING' || s.smsSentStatus === 'FAILED';
    }
    if (absentFilter === 'SENT') {
      return s.smsSentStatus === 'SENT';
    }
    return true;
  });

  const filteredRegisterRecords = registerRecords.filter(
    (r) =>
      r.studentName.toLowerCase().includes(registerSearch.toLowerCase()) ||
      r.admissionNumber.toLowerCase().includes(registerSearch.toLowerCase())
  );

  const modalPresentCount = registerRecords.filter((r) => r.status === 'PRESENT' || r.status === 'LATE').length;
  const modalAbsentCount = registerRecords.filter((r) => r.status === 'ABSENT').length;

  const submissionPct =
    data.totalClassesCount > 0 ? Math.round((data.registersSubmittedCount / data.totalClassesCount) * 100) : 0;
  const pendingRegisters = Math.max(data.totalClassesCount - data.registersSubmittedCount, 0);
  const markedTotal = data.totalPresent + data.totalAbsent;
  const attendanceRate = markedTotal > 0 ? Math.round((data.totalPresent / markedTotal) * 100) : null;
  const sentCount = data.absentStudents.filter((s) => s.smsSentStatus === 'SENT').length;
  const prettyDate = new Date(`${targetDate}T00:00:00`).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const initials = (name: string) =>
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || '?';

  const ringRadius = 22;
  const ringCircumference = 2 * Math.PI * ringRadius;

  return (
    <PageLoadingWrapper
      isLoading={initialLoading}
      title="Attendance Oversight"
      subtitle="Synchronizing school-wide class registers, roll call metrics, and absentee notifications..."
      icon={Users}
    >
      <div className="workspace-page !space-y-5">
        {/* Header Banner */}
        <WorkspaceHeader
          icon={Users}
          title="Attendance Oversight"
          description="Monitor class register submissions, review absence reasons, and notify parents."
        >
          <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto shrink-0">
            {/* DD/MM/YY Date Navigator */}
            <div className="flex items-center gap-1 p-1 rounded-full bg-white dark:bg-[#0a1528] border border-slate-200 dark:border-slate-800 shadow-sm">
              <button
                type="button"
                onClick={() => handleStepDate(-1)}
                className="flex items-center justify-center w-9 rounded-full text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                title="Previous Day"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-2 px-3">
                <button
                  type="button"
                  onClick={() => {
                    if (datePickerRef.current) {
                      if (datePickerRef.current.showPicker) datePickerRef.current.showPicker();
                      else datePickerRef.current.focus();
                    }
                  }}
                  className="flex items-center justify-center text-sky-500 hover:text-sky-400 cursor-pointer"
                  title="Click to pick date from calendar"
                >
                  <Calendar className="w-4 h-4" />
                </button>
                <input
                  type="text"
                  value={dateInputValue}
                  onChange={(e) => setDateInputValue(e.target.value)}
                  onBlur={handleCommitDateInput}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      handleCommitDateInput();
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                  placeholder="dd/mm/yy"
                  className="w-20 bg-transparent !text-sm font-semibold tabular-nums tracking-wide text-slate-800 dark:text-slate-100 outline-none text-center"
                  title="Date in dd/mm/yy format (Press Enter to apply)"
                />
                <input
                  type="date"
                  ref={datePickerRef}
                  value={targetDate}
                  onChange={(e) => {
                    if (e.target.value) setTargetDate(e.target.value);
                  }}
                  className="sr-only"
                  tabIndex={-1}
                />
                {isFetching && (
                  <div className="w-3.5 h-3.5 border-2 border-sky-500 border-t-transparent rounded-full animate-spin shrink-0" />
                )}
              </div>

              <button
                type="button"
                onClick={() => handleStepDate(1)}
                className="flex items-center justify-center w-9 rounded-full text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                title="Next Day"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              {!isToday && (
                <button
                  type="button"
                  onClick={() => setTargetDate(todayIso)}
                  className="px-3 text-xs font-semibold rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-300 hover:bg-sky-500/20 transition-colors cursor-pointer"
                  title="Jump to Today"
                >
                  Today
                </button>
              )}
            </div>

            {canNotifyParents && (
              <button
                onClick={handleNotifyAllAbsent}
                disabled={bulkSendingSms || unnotifiedCount === 0}
                className={`px-5 font-semibold text-sm rounded-full flex items-center gap-2 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  unnotifiedCount === 0 && data.absentStudents.length > 0
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/30'
                    : 'bg-gradient-to-r from-sky-500 to-indigo-500 hover:from-sky-400 hover:to-indigo-400 text-white shadow-lg shadow-sky-500/20'
                }`}
                title="Dispatch SMS notifications to all unnotified parents of absent learners"
              >
                {bulkSendingSms ? (
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : unnotifiedCount === 0 && data.absentStudents.length > 0 ? (
                  <CheckCircle className="w-4 h-4" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span>
                  {unnotifiedCount === 0 && data.absentStudents.length > 0
                    ? 'All SMS Sent'
                    : `Notify All Absent (${unnotifiedCount})`}
                </span>
              </button>
            )}
          </div>
        </WorkspaceHeader>

        {/* Summary */}
        <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {/* Registers progress */}
          <div className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0a1528] p-4 flex items-center gap-4">
            <div className="relative w-14 h-14 shrink-0">
              <svg viewBox="0 0 56 56" className="w-14 h-14 -rotate-90">
                <circle cx="28" cy="28" r={ringRadius} fill="none" strokeWidth="5" className="stroke-slate-100 dark:stroke-slate-800" />
                <circle
                  cx="28"
                  cy="28"
                  r={ringRadius}
                  fill="none"
                  strokeWidth="5"
                  strokeLinecap="round"
                  className="stroke-sky-500 transition-all duration-700"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringCircumference * (1 - submissionPct / 100)}
                />
              </svg>
              <span className="absolute inset-0 flex items-center justify-center text-[11px] font-bold tabular-nums text-slate-700 dark:text-slate-200">
                {submissionPct}%
              </span>
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Registers submitted</p>
              <p className="mt-0.5 text-2xl font-bold tabular-nums tracking-tight text-slate-900 dark:text-white">
                {data.registersSubmittedCount}
                <span className="text-base font-semibold text-slate-400 dark:text-slate-500"> / {data.totalClassesCount}</span>
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {pendingRegisters > 0 ? `${pendingRegisters} still pending` : 'All registers in'}
              </p>
            </div>
          </div>

          {/* Present */}
          <div className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0a1528] p-4">
            <div className="absolute -right-6 -top-6 w-24 h-24 rounded-full bg-emerald-500/10 blur-2xl" aria-hidden="true" />
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Present</p>
              <span className="flex items-center justify-center w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                <UserCheck className="w-4 h-4" />
              </span>
            </div>
            <p className="mt-1 text-2xl font-bold tabular-nums tracking-tight text-slate-900 dark:text-white">{data.totalPresent}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">Learners marked present</p>
          </div>

          {/* Absent */}
          <div className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0a1528] p-4">
            <div className="absolute -right-6 -top-6 w-24 h-24 rounded-full bg-rose-500/10 blur-2xl" aria-hidden="true" />
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Absent</p>
              <span className="flex items-center justify-center w-8 h-8 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
                <UserX className="w-4 h-4" />
              </span>
            </div>
            <p className="mt-1 text-2xl font-bold tabular-nums tracking-tight text-slate-900 dark:text-white">{data.totalAbsent}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {unnotifiedCount > 0 ? (
                <span className="text-amber-600 dark:text-amber-400 font-medium">{unnotifiedCount} awaiting parent SMS</span>
              ) : (
                'No pending parent SMS'
              )}
            </p>
          </div>

          {/* Attendance rate */}
          <div className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0a1528] p-4">
            <div className="absolute -right-6 -top-6 w-24 h-24 rounded-full bg-indigo-500/10 blur-2xl" aria-hidden="true" />
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Attendance rate</p>
              <span className="flex items-center justify-center w-8 h-8 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                <Activity className="w-4 h-4" />
              </span>
            </div>
            <p className="mt-1 text-2xl font-bold tabular-nums tracking-tight text-slate-900 dark:text-white">
              {attendanceRate === null ? '—' : `${attendanceRate}%`}
            </p>
            <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-sky-400 transition-all duration-700"
                style={{ width: `${attendanceRate ?? 0}%` }}
              />
            </div>
          </div>
        </section>

        {/* Tabs Switcher */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex w-full sm:w-auto p-1 rounded-2xl bg-slate-100 dark:bg-[#0a1528] border border-slate-200 dark:border-slate-800">
            <button
              onClick={() => handleSelectTab('registers')}
              className={`flex-1 sm:flex-none px-4 rounded-xl text-sm font-semibold transition-all cursor-pointer flex items-center justify-center gap-2 ${
                activeTab === 'registers'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <ClipboardCheck className="w-4 h-4" />
              <span>Class Registers</span>
              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-md bg-slate-200/70 dark:bg-slate-700/70 text-slate-600 dark:text-slate-300 tabular-nums">
                {data.classSummaries?.length || 0}
              </span>
            </button>

            <button
              onClick={() => handleSelectTab('absentees')}
              className={`flex-1 sm:flex-none px-4 rounded-xl text-sm font-semibold transition-all cursor-pointer flex items-center justify-center gap-2 ${
                activeTab === 'absentees'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Phone className="w-4 h-4" />
              <span>Absentee Parents</span>
              {unnotifiedCount > 0 ? (
                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-md bg-amber-500 text-white tabular-nums">
                  {unnotifiedCount}
                </span>
              ) : data.absentStudents.length > 0 ? (
                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center gap-0.5">
                  <CheckCircle className="w-2.5 h-2.5" /> Sent
                </span>
              ) : (
                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-md bg-slate-200/70 dark:bg-slate-700/70 text-slate-600 dark:text-slate-300 tabular-nums">
                  0
                </span>
              )}
            </button>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5" />
            {prettyDate}
          </p>
        </div>

        {/* TAB 1: Class Registers Oversight Grid (Read-Only) */}
        {activeTab === 'registers' && (
          <div className="min-w-0 space-y-3">
            {/* Legend */}
            <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500" /> Submitted ({data.registersSubmittedCount})
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-500" /> Pending ({pendingRegisters})
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-3">
              {data.classSummaries?.length === 0 ? (
                <div className="col-span-full flex flex-col items-center justify-center gap-2 py-14 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-slate-400">
                  <ClipboardCheck className="w-8 h-8 opacity-60" />
                  <p className="text-sm">No active classes found.</p>
                </div>
              ) : (
                data.classSummaries?.map((cls) => {
                  const isSubmitted = Boolean(cls.submitted ?? cls.isSubmitted);
                  const totalLearners = cls.totalStudents ?? cls.totalEnrolled ?? cls.presentCount + cls.absentCount;
                  const classMarked = cls.presentCount + cls.absentCount;
                  const presentPct = classMarked > 0 ? (cls.presentCount / classMarked) * 100 : 0;

                  return (
                    <div
                      key={cls.classId}
                      className={`group relative overflow-hidden rounded-2xl border bg-white dark:bg-[#0a1528] p-4 flex flex-col gap-4 transition-all duration-200 ${
                        isSubmitted
                          ? 'border-slate-200 dark:border-slate-800 hover:border-emerald-400/60 dark:hover:border-emerald-500/40 hover:shadow-lg hover:shadow-emerald-500/5'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <span
                        className={`absolute inset-x-0 top-0 h-0.5 ${isSubmitted ? 'bg-emerald-500' : 'bg-amber-500/70'}`}
                        aria-hidden="true"
                      />

                      {/* Top Row */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`flex items-center justify-center w-10 h-10 rounded-xl text-sm font-bold shrink-0 ${
                              isSubmitted
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : 'bg-slate-100 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {initials(cls.className)}
                          </span>
                          <div className="min-w-0">
                            <h4 className="text-sm font-semibold text-slate-900 dark:text-white truncate">{cls.className}</h4>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {totalLearners} {totalLearners === 1 ? 'learner' : 'learners'}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider rounded-md shrink-0 ${
                            isSubmitted
                              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                              : 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {isSubmitted ? <CheckCircle className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                          {isSubmitted ? 'Submitted' : 'Pending'}
                        </span>
                      </div>

                      {/* Body */}
                      {isSubmitted ? (
                        <div className="space-y-2">
                          <div className="flex items-baseline justify-between text-xs">
                            <span className="font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                              {cls.presentCount} present
                            </span>
                            <span
                              className={`tabular-nums ${
                                cls.absentCount > 0
                                  ? 'font-semibold text-rose-600 dark:text-rose-400'
                                  : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {cls.absentCount} absent
                            </span>
                          </div>
                          <div className="flex h-1.5 w-full rounded-full overflow-hidden bg-rose-500/20">
                            <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${presentPct}%` }} />
                          </div>
                          <p className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                            <User className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              {cls.submittedByTeacher || 'Class Teacher'}
                              {cls.submittedAt
                                ? ` · ${new Date(cls.submittedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                                : ''}
                            </span>
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800/80" />
                          <p className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                            <User className="w-3.5 h-3.5 shrink-0" />
                            <span
                              className={`truncate ${
                                cls.classTeacherName ? 'text-slate-700 dark:text-slate-300' : 'italic'
                              }`}
                            >
                              {cls.classTeacherName || 'No class teacher assigned'}
                            </span>
                          </p>
                        </div>
                      )}

                      {/* Footer Action: Read-only inspection only on submitted classes */}
                      {isSubmitted ? (
                        <button
                          type="button"
                          onClick={() => handleOpenInspectModal(cls)}
                          className="mt-auto w-full bg-slate-50 hover:bg-emerald-500 dark:bg-slate-800/60 dark:hover:bg-emerald-500 text-slate-700 hover:text-white dark:text-slate-200 font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                          title="Inspect submitted register records"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Inspect Register</span>
                        </button>
                      ) : (
                        <p className="mt-auto text-[11px] text-slate-400 dark:text-slate-500">Awaiting roll call submission</p>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* TAB 2: Absentee Roster & Parent SMS Action Table */}
        {activeTab === 'absentees' && (
          <div className="min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0a1528] overflow-hidden">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Absentee Learners &amp; Parent Alerts</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Showing {filteredAbsentStudents.length} of {data.absentStudents.length}
                </p>
              </div>

              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
                {(
                  [
                    ['ALL', `All`, data.absentStudents.length],
                    ['UNNOTIFIED', 'Unnotified', unnotifiedCount],
                    ['SENT', 'SMS Sent', sentCount],
                  ] as const
                ).map(([key, label, count]) => (
                  <button
                    key={key}
                    onClick={() => setAbsentFilter(key)}
                    className={`px-3 rounded-lg font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                      absentFilter === key
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {label}
                    <span className="tabular-nums text-slate-400 dark:text-slate-500">{count}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto max-w-full overscroll-x-contain workspace-table-scroll !rounded-none" role="region" aria-label="Scrollable table" tabIndex={0}>
              <table className="w-full text-left text-xs min-w-[760px]">
                <thead className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 bg-slate-50/60 dark:bg-slate-900/40">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Student</th>
                    <th className="py-3 px-4 font-semibold">Absence Reason</th>
                    <th className="py-3 px-4 font-semibold">Parent / Guardian</th>
                    <th className="py-3 px-4 font-semibold">SMS Status</th>
                    {canNotifyParents && <th className="py-3 px-4 font-semibold text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {filteredAbsentStudents.length === 0 ? (
                    <tr>
                      <td colSpan={canNotifyParents ? 5 : 4} className="py-14">
                        <div className="flex flex-col items-center gap-2 text-slate-400 dark:text-slate-500">
                          <UserCheck className="w-8 h-8 opacity-60" />
                          <p className="text-sm">No absent learners match the selected filter.</p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredAbsentStudents.map((row) => (
                      <tr key={row.studentId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            <span className="flex items-center justify-center w-9 h-9 rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400 text-[11px] font-bold shrink-0">
                              {initials(row.studentName)}
                            </span>
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 dark:text-white truncate">{row.studentName}</p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">{row.className}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          {row.remarks ? (
                            <div
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-300 font-medium text-[11px] max-w-xs"
                              title={row.remarks}
                            >
                              <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{row.remarks}</span>
                            </div>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500 text-[11px]">No reason given</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-800 dark:text-slate-200">{row.guardianName || 'Parent / Guardian'}</p>
                          <p className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                            {row.guardianPhone || 'No phone registered'}
                          </p>
                        </td>
                        <td className="py-3 px-4">
                          {row.smsSentStatus === 'SENT' ? (
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                              <CheckCircle className="w-3.5 h-3.5" /> SMS Sent
                            </span>
                          ) : row.smsSentStatus === 'FAILED' ? (
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                              <AlertCircle className="w-3.5 h-3.5" /> Delivery Failed
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                              <span className="relative flex w-2 h-2">
                                <span className="absolute inline-flex w-full h-full rounded-full bg-amber-400 opacity-60 animate-ping" />
                                <span className="relative inline-flex w-2 h-2 rounded-full bg-amber-500" />
                              </span>
                              Awaiting SMS
                            </span>
                          )}
                        </td>
                        {canNotifyParents && (
                          <td className="py-3 px-4 text-right">
                            <button
                              onClick={() => handleSendSms(row)}
                              disabled={sendingSmsId === row.studentId || !row.guardianPhone}
                              className={`px-3.5 font-semibold text-xs rounded-xl inline-flex items-center gap-1.5 transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
                                row.smsSentStatus === 'SENT'
                                  ? 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300'
                                  : 'bg-sky-500 hover:bg-sky-400 text-white shadow-md shadow-sky-500/20'
                              }`}
                              title={row.smsSentStatus === 'SENT' ? 'Resend absentee SMS' : 'Send absentee SMS'}
                            >
                              {sendingSmsId === row.studentId ? (
                                <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin shrink-0" />
                              ) : (
                                <Send className="w-3.5 h-3.5" />
                              )}
                              {sendingSmsId === row.studentId ? 'Sending...' : row.smsSentStatus === 'SENT' ? 'Resend' : 'Send SMS'}
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Read-Only Register Inspection Modal (Submitted Classes Only) */}
        {selectedClass && (
          <Modal
            isOpen={!!selectedClass}
            onClose={() => {
              registerRequest.current?.abort();
              setSelectedClass(null);
            }}
            title={`Register: ${selectedClass.className} (${formatToDdMmYy(targetDate)})`}
            maxWidth="max-w-3xl"
          >
            <div className="space-y-4 min-w-0">
              <div className="flex items-center justify-between gap-3 p-3 bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 rounded-xl text-xs text-emerald-900 dark:text-emerald-200">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <div>
                    <div className="font-bold">Submitted Register</div>
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-300 mt-0.5">
                      Submitted by <strong className="text-emerald-950 dark:text-white">{selectedClass.submittedByTeacher || 'Class Teacher'}</strong>
                      {selectedClass.submittedAt && (
                        <span> at {new Date(selectedClass.submittedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      )}
                      . Read-only inspection mode.
                    </p>
                  </div>
                </div>
                <div className="shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 font-bold text-[10px] uppercase tracking-wider">
                  <Lock className="w-3 h-3" /> Read-Only
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl">
                <div className="flex items-center gap-3 text-xs font-semibold">
                  <span className="text-slate-700 dark:text-slate-300">
                    Total: <strong className="text-slate-900 dark:text-slate-100">{registerRecords.length}</strong>
                  </span>
                  <span className="text-emerald-700 dark:text-emerald-400">
                    Present: <strong>{modalPresentCount}</strong>
                  </span>
                  <span className="text-rose-700 dark:text-rose-400">
                    Absent: <strong>{modalAbsentCount}</strong>
                  </span>
                </div>
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 italic">
                  Immutable roll-call record
                </span>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search learner by name or admission number..."
                  value={registerSearch}
                  onChange={(e) => setRegisterSearch(e.target.value)}
                  className="w-full bg-white dark:bg-[#0c1830] border border-slate-200 dark:border-[#1a335a] rounded-xl pl-9 pr-3 py-2 text-xs text-slate-800 dark:text-slate-100 outline-none focus:border-sky-500 transition-colors"
                />
              </div>

              {registerError ? (
                <RequestError message={registerError} onRetry={() => selectedClass && handleOpenInspectModal(selectedClass)} />
              ) : registerLoading ? (
                <ContentSkeleton layout="table" rows={6} />
              ) : (
                <div className="max-h-96 overflow-y-auto border border-slate-200 dark:border-[#1a335a] rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-[#0c1830] text-slate-600 dark:text-slate-300 font-bold uppercase tracking-wider border-b border-slate-200 dark:border-[#1a335a] sticky top-0 z-10">
                      <tr>
                        <th className="py-2.5 px-3">Adm #</th>
                        <th className="py-2.5 px-3">Student Name</th>
                        <th className="py-2.5 px-3 text-center">Status</th>
                        <th className="py-2.5 px-3">Absence Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                      {filteredRegisterRecords.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-6 text-center text-slate-400 italic">
                            No students found in this class.
                          </td>
                        </tr>
                      ) : (
                        filteredRegisterRecords.map((r) => (
                          <tr key={r.studentId} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40 transition-colors">
                            <td className="py-2.5 px-3 font-mono font-semibold text-slate-600 dark:text-slate-400">
                              {r.admissionNumber}
                            </td>
                            <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-slate-100">
                              {r.studentName}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <span
                                className={`inline-flex items-center px-2.5 py-0.5 text-[11px] font-bold rounded-full ${
                                  r.status === 'ABSENT'
                                    ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                                    : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                                }`}
                              >
                                {r.status === 'LATE' ? 'PRESENT' : r.status}
                              </span>
                            </td>
                            <td className="py-2.5 px-3">
                              {r.remarks ? (
                                <span className="text-[11px] text-amber-800 dark:text-amber-300 font-medium">
                                  {r.remarks}
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-300 dark:text-slate-600 italic">—</span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex justify-end pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setSelectedClass(null)}
                  className="px-5 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs rounded-xl transition-colors cursor-pointer"
                >
                  Close Inspection
                </button>
              </div>
            </div>
          </Modal>
        )}
      </div>
    </PageLoadingWrapper>
  );
};
