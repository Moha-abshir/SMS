import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import React, { useState, useEffect, useId } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  UserPlus,
  Search,
  UserCheck,
  ShieldCheck,
  Plus,
  CheckCircle,
  Users,
  ArrowRightLeft,
  Check,
  GraduationCap,
  ArrowLeft,
  ChevronRight,
  Filter,
  Download,
  Upload,
  FileSpreadsheet,
  XCircle,
  AlertTriangle,
  UserX,
  Clock,
  Lock,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { toast } from 'react-toastify';
import { apiClient } from '../../lib/apiClient';
import { Modal } from '../../components/Modal';
import { SearchableSelect } from '../../components/SearchableSelect';
import { PageLoadingWrapper } from '../../components/PageLoadingProgress';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { RequestError } from '../../components/RequestError';
import { useApiResource } from '../../hooks/useApiResource';
import { secretaryActivityDenial, type SecretarySelections } from '@school/shared/types';
import { useSecretaryOffice } from '../secretary/SecretaryOfficeContext';

interface ClassItem {
  id: string;
  name: string;
  levelCategory: string;
  numericOrder: number;
}

interface GuardianItem {
  id: string;
  fullName: string;
  phoneNumber: string;
  idNumber: string;
  address?: string;
}

interface AdmissionSubmission {
  id: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  className: string;
  admissionDate: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  rejectionReason: string | null;
}

const submissionLabels = {
  PENDING: 'Awaiting Head Teacher approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
};

function AdmissionActivity({ label, status, icon: Icon, locked, selected, onClick }: {
  label: string;
  status: string;
  icon: LucideIcon;
  locked?: boolean;
  selected?: boolean;
  onClick: () => void;
}) {
  const statusId = useId();
  return (
    <button
      type="button"
      aria-label={label}
      aria-describedby={statusId}
      aria-pressed={selected}
      onClick={onClick}
      className={`flex min-w-0 items-start gap-2.5 rounded-lg border p-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 ${selected
        ? 'border-sky-300 bg-sky-50 dark:border-sky-800 dark:bg-sky-950/40'
        : 'border-slate-200 bg-white hover:border-sky-400 dark:border-slate-800 dark:bg-[#0c1830]'}`}
    >
      {locked ? <Lock className="mt-0.5 size-4 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
        : <Icon className="mt-0.5 size-4 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />}
      <span>
        <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">{label}</span>
        <span id={statusId} className="mt-0.5 block text-xs text-slate-600 dark:text-slate-400">{status}</span>
      </span>
    </button>
  );
}

export const StudentAdmissionView: React.FC<{ secretaryAccess?: SecretarySelections }> = ({ secretaryAccess }) => {
  const office = useSecretaryOffice();
  const canReview = !secretaryAccess;
  const canViewRoster = canReview || Boolean(secretaryAccess?.['admissions.view']);
  const canSubmit = canReview || Boolean(secretaryAccess?.['admissions.submit']);
  const canImport = canReview || Boolean(secretaryAccess?.['admissions.import']);
  const canTrack = !canReview && (canViewRoster || canSubmit || canImport);
  const individualNeedsReview = secretaryAccess?.['admissions.submit'] === 'review';
  const importNeedsReview = secretaryAccess?.['admissions.import'] === 'review';
  const [loading, setLoading] = useState(true);
  const [classesList, setClassesList] = useState<ClassItem[]>([]);
  const [studentsList, setStudentsList] = useState<any[]>([]);
  const [pendingList, setPendingList] = useState<any[]>([]);

  const [searchParams] = useSearchParams();
  const opensSubmissions = canTrack && searchParams.get('tab') === 'submissions';
  const defaultTab = canViewRoster ? 'roster' : canSubmit ? 'register' : canTrack ? 'submissions' : null;
  const [activeTab, setActiveTab] = useState<'roster' | 'register' | 'pending' | 'submissions' | null>(
    opensSubmissions ? 'submissions' : defaultTab,
  );
  const [restrictedActivity, setRestrictedActivity] = useState<
    'admissions.view' | 'admissions.submit' | 'admissions.import' | 'submissions' | 'decision' | null
  >(null);
  const denialMessage = restrictedActivity === 'decision'
    ? 'Only the Head Teacher can approve or reject admissions.'
    : restrictedActivity === 'submissions'
      ? 'You are not allowed to view admission submissions.'
      : restrictedActivity ? secretaryActivityDenial(restrictedActivity) : '';
  const submissions = useApiResource<AdmissionSubmission[]>(
    canTrack && activeTab === 'submissions' ? '/api/admissions/my-submissions' : null,
    Array.isArray,
  );

  // Active Roster state: null = show all grade cards; string = specific class ID
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const [rosterSearchQuery, setRosterSearchQuery] = useState('');

  // Guardian Autocomplete state
  const [guardianQuery, setGuardianQuery] = useState('');
  const [guardianSearchResults, setGuardianSearchResults] = useState<GuardianItem[]>([]);
  const [searchingGuardian, setSearchingGuardian] = useState(false);
  const [selectedGuardian, setSelectedGuardian] = useState<GuardianItem | null>(null);

  // Transfer Modal state
  const [transferModalStudent, setTransferModalStudent] = useState<any | null>(null);
  const [transferReason, setTransferReason] = useState('');

  // Expulsion Modal state
  const [expelModalStudent, setExpelModalStudent] = useState<any | null>(null);
  const [expelReason, setExpelReason] = useState('');

  // Rejection Modal state (for pending admissions)
  const [rejectModalStudent, setRejectModalStudent] = useState<any | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Bulk CSV Import Modal state
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [csvFileName, setCsvFileName] = useState('');
  const [csvPreview, setCsvPreview] = useState<any[]>([]);
  const [importingCsv, setImportingCsv] = useState(false);

  const [processingAction, setProcessingAction] = useState(false);
  const [approvingStudentId, setApprovingStudentId] = useState<string | null>(null);

  const [studentForm, setStudentForm] = useState({
    assessmentNumber: '',
    firstName: '',
    middleName: '',
    lastName: '',
    gender: 'MALE' as 'MALE' | 'FEMALE',
    previousGrade: '',
    classId: '',
    admissionDate: new Date().toISOString().split('T')[0],
  });

  const [guardianForm, setGuardianForm] = useState({
    fullName: '',
    phoneNumber: '',
    idNumber: '',
    address: '',
    emergencyContact: '',
    relationship: 'Father',
  });

  const [submitting, setSubmitting] = useState(false);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [clsRes, stdRes, pndRes] = await Promise.all([
        canViewRoster || canSubmit ? apiClient.get('/api/admissions/classes') : null,
        canViewRoster ? apiClient.get('/api/admissions/students') : null,
        canReview ? apiClient.get('/api/admissions/pending').catch(() => ({ data: { data: [] } })) : null,
      ]);

      if (clsRes?.data.data) setClassesList(clsRes.data.data);
      if (stdRes?.data.data) setStudentsList(stdRes.data.data);
      if (pndRes?.data.data) setPendingList(pndRes.data.data);
    } catch (error: any) {
      toast.error('Failed to fetch admissions directory');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  // Guardian keystroke search
  useEffect(() => {
    if (!canSubmit || !guardianQuery || guardianQuery.trim().length < 2) {
      setGuardianSearchResults([]);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        setSearchingGuardian(true);
        const res = await apiClient.get(`/api/admissions/guardians/search?q=${encodeURIComponent(guardianQuery)}`, { signal: controller.signal });
        if (!controller.signal.aborted) setGuardianSearchResults(res.data.data || []);
      } catch (error) {
        if (!controller.signal.aborted) console.error('Guardian search failed', error);
      } finally {
        if (!controller.signal.aborted) setSearchingGuardian(false);
      }
    }, 300);

    return () => { clearTimeout(timer); controller.abort(); setSearchingGuardian(false); };
  }, [canSubmit, guardianQuery]);

  const handleSelectExistingGuardian = (guardian: GuardianItem) => {
    setSelectedGuardian(guardian);
    setGuardianForm({
      fullName: guardian.fullName,
      phoneNumber: guardian.phoneNumber,
      idNumber: guardian.idNumber,
      address: guardian.address || '',
      emergencyContact: '',
      relationship: 'Parent',
    });
    setGuardianQuery('');
    setGuardianSearchResults([]);
  };

  const handleClearSelectedGuardian = () => {
    setSelectedGuardian(null);
    setGuardianForm({
      fullName: '',
      phoneNumber: '',
      idNumber: '',
      address: '',
      emergencyContact: '',
      relationship: 'Father',
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || submitting) return;
    if (!studentForm.classId) {
      toast.error('Please select a class placement for the student');
      return;
    }

    try {
      setSubmitting(true);
      const payload = {
        student: studentForm,
        guardian: selectedGuardian
          ? { existingGuardianId: selectedGuardian.id }
          : guardianForm,
      };

      const res = await apiClient.post('/api/admissions/students', payload);
      toast.success(res.data.message || 'Student admitted successfully');

      // Reset form
      setStudentForm({
        assessmentNumber: '',
        firstName: '',
        middleName: '',
        lastName: '',
        gender: 'MALE',
        previousGrade: '',
        classId: classesList[0]?.id || '',
        admissionDate: new Date().toISOString().split('T')[0],
      });
      handleClearSelectedGuardian();
      setActiveTab(canReview ? 'roster' : 'submissions');
      fetchData();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Admission failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleApprovePending = async (studentId: string) => {
    if (!canReview || processingAction) return;
    try {
      setProcessingAction(true);
      setApprovingStudentId(studentId);
      await apiClient.put(`/api/admissions/students/${studentId}/approve`);
      toast.success('Student admission approved successfully');
      await fetchData();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to approve admission');
    } finally {
      setProcessingAction(false);
      setApprovingStudentId(null);
    }
  };

  const handleRejectPending = async () => {
    if (!canReview || !rejectModalStudent || processingAction) return;
    try {
      setProcessingAction(true);
      await apiClient.put(`/api/admissions/students/${rejectModalStudent.student.id}/reject`, {
        reason: rejectReason || 'Admission rejected by administrator',
      });
      toast.success('Student admission rejected');
      setRejectModalStudent(null);
      setRejectReason('');
      fetchData();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to reject admission');
    } finally {
      setProcessingAction(false);
    }
  };

  const handleConfirmTransfer = async () => {
    if (!transferModalStudent || processingAction) return;
    try {
      setProcessingAction(true);
      await apiClient.put(`/api/admissions/students/${transferModalStudent.student.id}/transfer`, {
        reason: transferReason || 'Transferred to another school',
      });
      toast.success('Student transfer recorded successfully');
      setTransferModalStudent(null);
      setTransferReason('');
      fetchData();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to process student transfer');
    } finally {
      setProcessingAction(false);
    }
  };

  const handleConfirmExpulsion = async () => {
    if (!expelModalStudent || processingAction) return;
    if (!expelReason.trim()) {
      toast.error('Expulsion reason is required');
      return;
    }
    try {
      setProcessingAction(true);
      await apiClient.put(`/api/admissions/students/${expelModalStudent.student.id}/expel`, {
        reason: expelReason,
      });
      toast.success('Student marked as expelled');
      setExpelModalStudent(null);
      setExpelReason('');
      fetchData();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to expel student');
    } finally {
      setProcessingAction(false);
    }
  };

  const handleDownloadTemplate = async () => {
    if (!canImport) return;
    try {
      const res = await apiClient.get('/api/admissions/template.csv', {
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(new Blob([res.data], { type: 'text/csv' }));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'student_admission_template.csv');
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      toast.success('CSV template downloaded successfully');
    } catch (error) {
      toast.error('Failed to download CSV template');
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvFileName(file.name);
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      setCsvText(text);
      // Parse quick preview
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length > 1) {
        const headers = lines[0].split(',').map((h) => h.trim().replace(/^["']|["']$/g, ''));
        const previewRows = lines.slice(1, 6).map((line) => {
          const vals = line.split(',').map((v) => v.trim().replace(/^["']|["']$/g, ''));
          const rowObj: any = {};
          headers.forEach((h, i) => {
            rowObj[h] = vals[i] || '';
          });
          return rowObj;
        });
        setCsvPreview(previewRows);
      }
    };
    reader.readAsText(file);
  };

  const handleExecuteBulkImport = async () => {
    if (!canImport || importingCsv) return;
    if (!csvText.trim()) {
      toast.error('Please upload or provide a valid CSV file');
      return;
    }
    try {
      setImportingCsv(true);
      const res = await apiClient.post('/api/admissions/bulk-import', csvText, {
        headers: { 'Content-Type': 'text/plain' },
      });
      toast.success(res.data.message || 'Students imported successfully');
      setBulkModalOpen(false);
      setCsvText('');
      setCsvFileName('');
      setCsvPreview([]);
      if (!canReview) {
        setActiveTab('submissions');
        submissions.refresh();
      }
      fetchData();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Bulk import failed');
    } finally {
      setImportingCsv(false);
    }
  };

  // Helper: Format Level Category tag text
  const formatLevelTag = (cat: string) => {
    switch (cat) {
      case 'PPE':
        return 'ECDE / Pre-Primary';
      case 'LOWER_PRIMARY':
        return 'Lower Primary (1–3)';
      case 'UPPER_PRIMARY':
        return 'Upper Primary (4–6)';
      case 'JUNIOR':
        return 'Junior Sec (7–9)';
      default:
        return cat;
    }
  };

  // Active learners (exclude expelled/transferred)
  const activeStudents = studentsList.filter((s) => s.student.status === 'ACTIVE');

  const selectedClass = classesList.find((c) => c.id === selectedClassId);
  const rosterQuery = rosterSearchQuery.trim().toLowerCase();
  const searchingAllClasses = !canReview && selectedClassId === null && Boolean(rosterQuery);
  const rosterStudents = selectedClassId
    ? studentsList.filter((row) => row.class.id === selectedClassId)
    : activeStudents;
  const filteredStudents = rosterStudents.filter(({ student, guardian }) => {
    if (!rosterQuery) return true;
    const fullName = [student.firstName, student.middleName, student.lastName].filter(Boolean).join(' ').toLowerCase();
    const assessmentNumber = student.assessmentNumber?.toLowerCase() ?? '';
    const guardianName = guardian.fullName?.toLowerCase() ?? '';
    return fullName.includes(rosterQuery) || assessmentNumber.includes(rosterQuery) || guardianName.includes(rosterQuery);
  });

  return (
    <PageLoadingWrapper
      isLoading={loading}
      title="Student Admissions & Directory"
      subtitle="Loading enrolled rosters, stream allocations, and applicant dossiers..."
      icon={UserPlus}
    >
      <div className="workspace-page">
        {/* Header Banner */}
      <WorkspaceHeader
        icon={UserPlus}
        title="Admissions & Learners"
        description={canReview
          ? 'Browse class rosters, admit learners, and review pending applications.'
          : 'View class rosters, prepare applications, and track Head Teacher decisions.'}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          {!canReview && <button type="button" className="workspace-button-secondary" onClick={office?.refresh}>Refresh access</button>}
          {canImport && <button
            type="button"
            onClick={handleDownloadTemplate}
            className="px-3.5 py-2 bg-white border border-sky-200 hover:bg-sky-50 text-slate-700 font-bold text-xs rounded-xl flex items-center gap-1.5 transition-colors shadow-xs"
            title="Download CSV Template"
          >
            <Download className="w-3.5 h-3.5 text-sky-600" />
            CSV Template
          </button>}
          {canReview && <button
            type="button"
            onClick={() => setBulkModalOpen(true)}
            className="workspace-button-primary"
          >
            <Upload className="w-3.5 h-3.5" />
            Bulk CSV Import
          </button>}
        </div>
      </WorkspaceHeader>

      {!canReview && (
        <section aria-label="Admissions activities" className="grid grid-cols-2 gap-2 lg:grid-cols-3 xl:grid-cols-5">
          <AdmissionActivity label="Class Roster" icon={Users} selected={activeTab === 'roster'}
            status={canViewRoster ? 'Read only' : 'Permission required'} locked={!canViewRoster}
            onClick={() => {
              if (!canViewRoster) return setRestrictedActivity('admissions.view');
              setActiveTab('roster');
              setSelectedClassId(null);
            }}
          />
          <AdmissionActivity label="New Learner Admission" icon={UserPlus} selected={activeTab === 'register'}
            status={!canSubmit ? 'Permission required' : individualNeedsReview ? 'Head Teacher reviews submissions' : 'Automatically approved'}
            locked={!canSubmit}
            onClick={() => canSubmit ? setActiveTab('register') : setRestrictedActivity('admissions.submit')}
          />
          <AdmissionActivity label="Bulk CSV Import" icon={Upload}
            status={!canImport ? 'Permission required' : importNeedsReview ? 'Head Teacher reviews submissions' : 'Automatically approved'}
            locked={!canImport}
            onClick={() => canImport ? setBulkModalOpen(true) : setRestrictedActivity('admissions.import')}
          />
          <AdmissionActivity label="My Submissions" icon={Clock} selected={activeTab === 'submissions'}
            status={canTrack ? 'Track decisions' : 'Permission required'} locked={!canTrack}
            onClick={() => canTrack ? setActiveTab('submissions') : setRestrictedActivity('submissions')}
          />
          <AdmissionActivity label="Approve or Reject Admissions" icon={ShieldCheck} status="Head Teacher only" locked
            onClick={() => setRestrictedActivity('decision')}
          />
        </section>
      )}

      {canReview && <div className="flex items-center gap-2 p-1.5 bg-white border border-slate-200 rounded-lg shadow-xs overflow-x-auto max-w-full overscroll-x-contain workspace-table-scroll" role="region" aria-label="Page sections" tabIndex={0}>
        <button
          type="button"
          onClick={() => {
            setActiveTab('roster');
            setSelectedClassId(null);
          }}
          className={`px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-2 shrink-0 ${
            activeTab === 'roster'
              ? 'bg-sky-500 text-white shadow-glass'
              : 'text-slate-600 hover:text-sky-700 hover:bg-sky-50/70'
          } `}
        >
          <Users className="w-4 h-4" />
          Active Roster ({activeStudents.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('register')}
          className={`px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-2 shrink-0 ${
            activeTab === 'register'
              ? 'bg-sky-500 text-white shadow-glass'
              : 'text-slate-600 hover:text-sky-700 hover:bg-sky-50/70'
          } `}
        >
          <UserPlus className="w-4 h-4" />
          New Learner Admission
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('pending')}
          className={`px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-2 shrink-0 ${
            activeTab === 'pending'
              ? 'bg-sky-500 text-white shadow-glass'
              : 'text-slate-600 hover:text-sky-700 hover:bg-sky-50/70'
          } `}
        >
          <Clock className="w-4 h-4" />
          Pending Approvals
          {pendingList.length > 0 && (
            <span
              className={`px-2 py-0.5 text-[10px] font-black rounded-full ${
                activeTab === 'pending'
                  ? 'bg-white text-sky-600'
                  : 'bg-sky-100 text-sky-700'
              } `}
            >
              {pendingList.length}
            </span>
          )}
        </button>
      </div>}

      {canTrack && activeTab === 'submissions' && (
        <section className="workspace-panel space-y-3" aria-busy={submissions.loading}>
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">My admission submissions</h2>
            <button type="button" className="workspace-button-secondary" onClick={submissions.refresh} disabled={submissions.loading}>Refresh</button>
          </div>
          {submissions.error && <RequestError message={submissions.error} onRetry={submissions.refresh} />}
          {submissions.loading && <ContentSkeleton layout="cards" rows={3} />}
          {submissions.data?.length === 0 && <p className="text-sm text-slate-500">You have no admission submissions yet.</p>}
          {submissions.data && submissions.data.length > 0 && (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {submissions.data.map((row) => (
                <li key={row.id} className="space-y-1 py-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">{[row.firstName, row.middleName, row.lastName].filter(Boolean).join(' ')}</span>
                    <span className="text-xs font-medium">{submissionLabels[row.status]}</span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{row.className} · {row.admissionDate}</p>
                  {row.rejectionReason && <p className="text-xs text-slate-600 dark:text-slate-300">{row.rejectionReason}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <Modal isOpen={Boolean(restrictedActivity)} onClose={() => setRestrictedActivity(null)} title="Head Teacher permission required">
        <p className="text-sm" role="alert">{denialMessage}</p>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {restrictedActivity === 'decision'
            ? 'Use My Submissions to see decisions on the applications you submitted.'
            : 'Ask the Head Teacher to grant the relevant access under Secretary Activities.'}
        </p>
        <button type="button" className="workspace-button-secondary" onClick={() => setRestrictedActivity(null)}>Close</button>
      </Modal>

      {/* TAB 1: ACTIVE ROSTER */}
      {canViewRoster && activeTab === 'roster' && (
        <div className="workspace-panel space-y-4 sm:space-y-5 min-w-0">
          {!canReview && selectedClassId === null && (
            <div className="relative sm:max-w-sm">
              <Search className="absolute left-3 top-2.5 w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              <input
                type="search"
                aria-label="Search learners across all classes"
                placeholder="Search by learner name or assessment number"
                value={rosterSearchQuery}
                onChange={(event) => setRosterSearchQuery(event.target.value)}
                className="workspace-input w-full pl-8"
              />
            </div>
          )}
          {selectedClassId === null && !searchingAllClasses ? (
            /* LEVEL 1: GRADE CARDS DIRECTORY OVERVIEW */
            <div className="space-y-4 min-w-0">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                    <Users className="w-4.5 h-4.5 text-sky-600" />
                    Active School Roster ({classesList.length} Classes — {activeStudents.length} Active Learners)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {canReview
                      ? 'Select a grade to view enrolled learners, process transfers, or record disciplinary actions.'
                      : 'Select a grade to view enrolled learners.'}
                  </p>
                </div>
              </div>

              {classesList.length === 0 ? (
                <p className="text-xs text-slate-400 italic py-6 text-center">No active classes configured in system.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
                  {classesList.map((c) => {
                    const enrolledCount = studentsList.filter(
                      (s) => s.class.id === c.id && s.student.status === 'ACTIVE'
                    ).length;
                    return (
                      <div
                        key={c.id}
                        onClick={() => {
                          setSelectedClassId(c.id);
                          setRosterSearchQuery('');
                        }}
                        className="workspace-panel group cursor-pointer hover:border-sky-400 hover:bg-sky-50/40 hover:shadow-sm transition-all flex flex-col justify-between shadow-xs"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-sm text-slate-800 group-hover:text-sky-600 transition-colors">
                              {c.name}
                            </span>
                            <span className="px-2 py-0.5 bg-sky-50 text-sky-700 text-[10px] font-bold rounded-md border border-slate-200">
                              {formatLevelTag(c.levelCategory)}
                            </span>
                          </div>

                          <div className="pt-2 flex items-baseline gap-1.5">
                            <span className="text-3xl font-black text-sky-600">
                              {enrolledCount}
                            </span>
                            <span className="text-xs font-semibold text-slate-500">
                              {enrolledCount === 1 ? 'Learner' : 'Learners'}
                            </span>
                          </div>
                        </div>

                        <div className="mt-4 pt-3 border-t border-slate-200 flex items-center justify-between text-xs font-bold text-sky-600">
                          <span>View Class Roster</span>
                          <ChevronRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* LEVEL 2: DRILL-DOWN ENROLLED LEARNERS TABLE FOR SELECTED GRADE */
            <div className="space-y-4 min-w-0">
              {/* Header & Back Action */}
              {selectedClass && <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedClassId(null);
                      setRosterSearchQuery('');
                    }}
                    className="px-3 py-1.5 bg-white border border-sky-200 hover:bg-sky-50 text-slate-700 hover:text-sky-700 font-bold text-xs rounded-xl flex items-center gap-1.5 transition-colors shrink-0 min-h-[36px]"
                  >
                    <ArrowLeft className="w-4 h-4" /> Back to All Grades
                  </button>

                  <div>
                    <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                      <GraduationCap className="w-5 h-5 text-sky-600" />
                      {selectedClass?.name} Roster
                      <span className="px-2.5 py-0.5 bg-sky-50 text-sky-700 border border-slate-200 text-xs font-bold rounded-full">
                        {rosterStudents.length} {rosterStudents.length === 1 ? 'Learner' : 'Learners'}
                      </span>
                    </h3>
                  </div>
                </div>

                {/* Class Filter / Search Bar */}
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder={`Search ${selectedClass?.name}...`}
                    value={rosterSearchQuery}
                    onChange={(e) => setRosterSearchQuery(e.target.value)}
                    className="w-full pl-8 bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
                  />
                </div>
              </div>}

              {/* Students Table */}
              <div className="overflow-x-auto max-w-full overscroll-x-contain workspace-table-scroll" role="region" aria-label="Scrollable table" tabIndex={0}>
                <table className="w-full text-left text-xs min-w-[760px]">
                  <thead className="bg-sky-50/80 text-sky-900 font-bold uppercase tracking-wider border-b border-slate-200">
                    <tr>
                      <th className="py-3 px-3 sm:px-4">KNEC Assessment No</th>
                      <th className="py-3 px-3 sm:px-4">Student Name</th>
                      <th className="py-3 px-3 sm:px-4">{!canReview ? 'Class' : 'Gender'}</th>
                      <th className="py-3 px-3 sm:px-4">Primary Parent / Phone</th>
                      <th className="py-3 px-3 sm:px-4 text-center">Status</th>
                      {canReview && <th className="py-3 px-3 sm:px-4 text-center">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredStudents.length === 0 ? (
                      <tr>
                        <td colSpan={canReview ? 6 : 5} className="py-8 text-center text-slate-400 italic">
                          {rosterQuery
                            ? `No learners found matching "${rosterSearchQuery.trim()}".`
                            : `No learners enrolled in ${selectedClass?.name} yet.`}
                        </td>
                      </tr>
                    ) : (
                      filteredStudents.map((row) => (
                        <tr key={row.student.id} className="hover:bg-sky-50/40 transition-colors">
                          <td className="py-3 px-4 font-mono font-bold text-sky-600">
                            {row.student.assessmentNumber}
                          </td>
                          <td className="py-3 px-4 font-bold text-slate-800">
                            {row.student.firstName} {row.student.middleName || ''} {row.student.lastName}
                          </td>
                          <td className="py-3 px-4 text-slate-500">{!canReview ? row.class.name : row.student.gender}</td>
                          <td className="py-3 px-4 text-slate-600">
                            <p className="font-semibold">{row.guardian.fullName}</p>
                            <p className="text-[10px] text-slate-400">{row.guardian.phoneNumber}</p>
                          </td>
                          <td className="py-3 px-4 text-center">
                            <span
                              className={`px-2.5 py-0.5 text-[10px] font-extrabold rounded-full ${
                                row.student.status === 'ACTIVE'
                                  ? 'bg-sky-50 border border-sky-200 text-sky-700'
                                  : row.student.status === 'PENDING'
                                  ? 'bg-amber-50 border border-amber-200 text-amber-700'
                                  : row.student.status === 'EXPELLED'
                                  ? 'bg-rose-50 border border-rose-200 text-rose-700'
                                  : 'bg-slate-100 border border-slate-200 text-slate-600'
                              } `}
                            >
                              {row.student.status}
                            </span>
                          </td>
                          {canReview && <td className="py-3 px-4 text-center">
                            <div className="flex items-center justify-center gap-2">
                              {row.student.status === 'ACTIVE' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setTransferModalStudent(row)}
                                    className="px-2.5 py-1 bg-white border border-sky-200 hover:bg-sky-50 text-slate-700 hover:text-sky-700 font-bold text-xs rounded-lg flex items-center gap-1 transition-colors shadow-xs"
                                    title="Transfer student"
                                  >
                                    <ArrowRightLeft className="w-3 h-3 text-sky-600" /> Transfer
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setExpelModalStudent(row)}
                                    className="px-2.5 py-1 bg-white border border-rose-200 hover:bg-rose-50 text-rose-600 font-bold text-xs rounded-lg flex items-center gap-1 transition-colors shadow-xs"
                                    title="Expel student"
                                  >
                                    <UserX className="w-3 h-3" /> Expel
                                  </button>
                                </>
                              )}
                            </div>
                          </td>}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: REGISTER NEW LEARNER */}
      {canSubmit && activeTab === 'register' && (
        <form onSubmit={handleSubmit} className="space-y-4 min-w-0">
          {/* Section 1: Learner Basic Details */}
          <div className="workspace-panel space-y-4 min-w-0">
            <h3 className="text-sm font-bold text-slate-700 flex items-center gap-2">
              <GraduationCap className="w-4 h-4 text-sky-600" />
              1. Learner Profile & KNEC Assessment Record
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 sm:gap-4">
              {(classesList.find((cls: any) => cls.id === studentForm.classId)?.numericOrder ?? 0) > 6 && <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  KNEC Assessment Number *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. 26701004012"
                  value={studentForm.assessmentNumber}
                  onChange={(e) => setStudentForm({ ...studentForm, assessmentNumber: e.target.value })}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
                />
              </div>}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  First Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Brian"
                  value={studentForm.firstName}
                  onChange={(e) => setStudentForm({ ...studentForm, firstName: e.target.value })}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Middle Name
                </label>
                <input
                  type="text"
                  placeholder="e.g. Kiprono"
                  value={studentForm.middleName}
                  onChange={(e) => setStudentForm({ ...studentForm, middleName: e.target.value })}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Last Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Kemboi"
                  value={studentForm.lastName}
                  onChange={(e) => setStudentForm({ ...studentForm, lastName: e.target.value })}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Gender *
                </label>
                <select
                  value={studentForm.gender}
                  onChange={(e) => setStudentForm({ ...studentForm, gender: e.target.value as any })}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
                >
                  <option value="MALE">Male</option>
                  <option value="FEMALE">Female</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Class Placement *
                </label>
                <SearchableSelect
                  required
                  value={studentForm.classId}
                  onChange={(val) => setStudentForm({ ...studentForm, classId: val })}
                  placeholder="-- Select Placement --"
                  searchPlaceholder="Search class placement..."
                  options={classesList.map((c) => ({
                    value: c.id,
                    label: c.name,
                    badge: formatLevelTag(c.levelCategory),
                  }))}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Previous Grade / Level
                </label>
                <input
                  type="text"
                  placeholder="e.g. PP2 or Grade 3"
                  value={studentForm.previousGrade}
                  onChange={(e) => setStudentForm({ ...studentForm, previousGrade: e.target.value })}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Admission Date *
                </label>
                <input
                  type="date"
                  required
                  value={studentForm.admissionDate}
                  onChange={(e) => setStudentForm({ ...studentForm, admissionDate: e.target.value })}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Guardian Information */}
          <div className="workspace-panel space-y-4 min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-700 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-sky-600" />
                  2. Primary Parent or Guardian Information
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Link an existing registered guardian or capture a new guardian profile.
                </p>
              </div>

              {selectedGuardian ? (
                <div className="flex items-center gap-2 px-3 py-1.5 bg-sky-50 border border-sky-200 rounded-xl">
                  <UserCheck className="w-3.5 h-3.5 text-sky-600" />
                  <span className="text-xs font-bold text-sky-800">{selectedGuardian.fullName} linked</span>
                  <button
                    type="button"
                    onClick={handleClearSelectedGuardian}
                    className="text-[10px] text-rose-500 hover:text-rose-700 underline font-semibold ml-2 cursor-pointer"
                  >
                    Change
                  </button>
                </div>
              ) : (
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="Search existing guardian by ID/Phone..."
                    value={guardianQuery}
                    onChange={(e) => setGuardianQuery(e.target.value)}
                    className="w-full pl-8 bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
                  />
                  {searchingGuardian && (
                    <div className="absolute right-3 top-2.5 text-[10px] text-slate-400">Searching...</div>
                  )}

                  {guardianSearchResults.length > 0 && (
                    <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-sky-200 rounded-xl shadow-lg z-20 max-h-48 overflow-y-auto">
                      {guardianSearchResults.map((g) => (
                        <div
                          key={g.id}
                          onClick={() => handleSelectExistingGuardian(g)}
                          className="p-2.5 hover:bg-sky-50 cursor-pointer border-b border-sky-50 last:border-0"
                        >
                          <p className="text-xs font-bold text-slate-800">{g.fullName}</p>
                          <p className="text-[10px] text-slate-500">ID: {g.idNumber} | Tel: {g.phoneNumber}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {!selectedGuardian && (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5 sm:gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Guardian Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Mary Kemboi"
                    value={guardianForm.fullName}
                    onChange={(e) => setGuardianForm({ ...guardianForm, fullName: e.target.value })}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    National ID / Passport Number *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 29481920"
                    value={guardianForm.idNumber}
                    onChange={(e) => setGuardianForm({ ...guardianForm, idNumber: e.target.value })}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Primary Phone Number *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 0712345678"
                    value={guardianForm.phoneNumber}
                    onChange={(e) => setGuardianForm({ ...guardianForm, phoneNumber: e.target.value })}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Relationship to Learner
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Father, Mother, Guardian"
                    value={guardianForm.relationship}
                    onChange={(e) => setGuardianForm({ ...guardianForm, relationship: e.target.value })}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Home Address / Residence
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Eldoret West"
                    value={guardianForm.address}
                    onChange={(e) => setGuardianForm({ ...guardianForm, address: e.target.value })}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Emergency Contact Number
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 0723456789"
                    value={guardianForm.emergencyContact}
                    onChange={(e) => setGuardianForm({ ...guardianForm, emergencyContact: e.target.value })}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="w-full sm:w-auto px-6 py-3 bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs rounded-xl shadow-sm flex items-center justify-center gap-2 transition-all disabled:opacity-50 disabled:cursor-not-allowed min-h-[44px] cursor-pointer"
            >
              {submitting ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin shrink-0" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              {submitting ? 'Submitting…' : individualNeedsReview ? 'Submit for Head Teacher approval' : 'Complete Student Admission'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: PENDING SECRETARY ADMISSIONS QUEUE */}
      {canReview && activeTab === 'pending' && (
        <div className="workspace-panel space-y-4 min-w-0">
          <div className="border-b border-slate-200 pb-3">
            <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Clock className="w-4.5 h-4.5 text-sky-600" />
              Pending Secretary Admissions Queue ({pendingList.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Review and approve draft student enrolments submitted by the Front Office Secretary before they are activated.
            </p>
          </div>

          {pendingList.length === 0 ? (
            <div className="py-12 text-center text-slate-400">
              <CheckCircle className="w-8 h-8 text-sky-500 mx-auto mb-2 opacity-60" />
              <p className="font-semibold text-xs text-slate-600">No pending admissions awaiting review.</p>
              <p className="text-[11px] text-slate-400 mt-0.5">All student admissions are up-to-date and active.</p>
            </div>
          ) : (
            <div className="overflow-x-auto max-w-full overscroll-x-contain workspace-table-scroll" role="region" aria-label="Scrollable table" tabIndex={0}>
              <table className="w-full text-left text-xs min-w-[760px]">
                <thead className="bg-sky-50/80 text-sky-900 font-bold uppercase tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-3 sm:px-4">KNEC Assessment No</th>
                    <th className="py-3 px-3 sm:px-4">Learner Name</th>
                    <th className="py-3 px-3 sm:px-4">Placement Class</th>
                    <th className="py-3 px-3 sm:px-4">Guardian / Phone</th>
                    <th className="py-3 px-3 sm:px-4">Admission Date</th>
                    <th className="py-3 px-3 sm:px-4 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pendingList.map((row) => (
                    <tr key={row.student.id} className="hover:bg-sky-50/40 transition-colors">
                      <td className="py-3 px-4 font-mono font-bold text-sky-600">
                        {row.student.assessmentNumber}
                      </td>
                      <td className="py-3 px-4 font-bold text-slate-800">
                        {row.student.firstName} {row.student.middleName || ''} {row.student.lastName}
                        <span className="text-[10px] text-slate-400 block font-normal">{row.student.gender}</span>
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-700">
                        {row.class.name}
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        <p className="font-semibold">{row.guardian.fullName}</p>
                        <p className="text-[10px] text-slate-400">{row.guardian.phoneNumber}</p>
                      </td>
                      <td className="py-3 px-4 text-slate-500">
                        {row.student.admissionDate}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleApprovePending(row.student.id)}
                            disabled={processingAction}
                            className="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-1 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {approvingStudentId === row.student.id ? (
                              <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin shrink-0" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            <span>{approvingStudentId === row.student.id ? 'Approving...' : 'Approve'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setRejectModalStudent(row)}
                            disabled={processingAction}
                            className="px-3 py-1.5 bg-white border border-rose-200 hover:bg-rose-50 text-rose-600 font-bold text-xs rounded-xl flex items-center gap-1 transition-colors"
                          >
                            <XCircle className="w-3.5 h-3.5" /> Reject
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Bulk CSV Import Modal */}
      {canImport && bulkModalOpen && (
        <Modal
          isOpen={bulkModalOpen}
          onClose={() => setBulkModalOpen(false)}
          title="Bulk CSV Learner & Guardian Import"
        >
          <div className="space-y-4 min-w-0">
            <p className="text-xs text-slate-600">
              Upload a comma-separated CSV file containing learner records and guardian details. The system will automatically validate assessment numbers and resolve classes atomically.
            </p>

            <div className="flex items-center justify-between p-3 bg-sky-50/70 border border-slate-200 rounded-xl">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-sky-600" />
                <span className="text-xs font-semibold text-slate-700">Need the standardized template?</span>
              </div>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="px-3 py-1 bg-white border border-sky-200 hover:bg-sky-50 text-sky-700 font-bold text-xs rounded-lg transition-colors flex items-center gap-1"
              >
                <Download className="w-3 h-3" /> Download Template
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Choose CSV File
              </label>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileUpload}
                className="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-sky-500 file:text-white hover:file:bg-sky-600 file:cursor-pointer cursor-pointer border border-slate-200 rounded-xl p-2 bg-white"
              />
              {csvFileName && (
                <p className="text-[11px] text-sky-700 font-semibold mt-1">Loaded: {csvFileName}</p>
              )}
            </div>

            {csvPreview.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Data Preview (First {csvPreview.length} Rows)
                </h4>
                <div className="overflow-x-auto max-h-44 border border-slate-200 rounded-xl bg-white max-w-full overscroll-x-contain workspace-table-scroll" role="region" aria-label="Scrollable table" tabIndex={0}>
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-sky-50 text-sky-900 font-bold">
                      <tr>
                        <th className="p-2">Assessment No</th>
                        <th className="p-2">Name</th>
                        <th className="p-2">Class</th>
                        <th className="p-2">Guardian</th>
                        <th className="p-2">Phone</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {csvPreview.map((r, i) => (
                        <tr key={i}>
                          <td className="p-2 font-mono text-sky-600">{r.assessmentNumber || r.assessment_number}</td>
                          <td className="p-2">{r.firstName || r.first_name} {r.lastName || r.last_name}</td>
                          <td className="p-2">{r.className || r.class_name}</td>
                          <td className="p-2">{r.guardianFullName || r.guardian_full_name}</td>
                          <td className="p-2">{r.guardianPhoneNumber || r.guardian_phone_number}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setBulkModalOpen(false)}
                className="px-4 py-2 bg-white border border-sky-200 hover:bg-sky-50 text-slate-700 font-bold text-xs rounded-xl transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecuteBulkImport}
                disabled={importingCsv || !csvText}
                className="px-5 py-2 bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {importingCsv ? (
                  <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin shrink-0" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                {importingCsv ? 'Submitting…' : importNeedsReview ? 'Submit for Head Teacher approval' : 'Import Students'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Reject Pending Admission Modal */}
      {rejectModalStudent && (
        <Modal
          isOpen={!!rejectModalStudent}
          onClose={() => setRejectModalStudent(null)}
          title={`Reject Admission: ${rejectModalStudent.student.firstName} ${rejectModalStudent.student.lastName}`}
        >
          <div className="space-y-4 min-w-0">
            <p className="text-xs text-slate-600">
              Are you sure you want to reject this pending admission for{' '}
              <strong className="text-slate-800">
                {rejectModalStudent.student.firstName} {rejectModalStudent.student.lastName}
              </strong>{' '}
              (Assessment No: {rejectModalStudent.student.assessmentNumber})?
            </p>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Reason for Rejection
              </label>
              <textarea
                rows={3}
                placeholder="Specify reason for rejecting admission..."
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-xl p-3 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
              />
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setRejectModalStudent(null)}
                className="px-4 py-2 bg-white border border-sky-200 hover:bg-sky-50 text-slate-700 font-bold text-xs rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleRejectPending}
                disabled={processingAction}
                className="px-4 py-2 bg-rose-500 hover:bg-rose-600 text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {processingAction && <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin shrink-0" />}
                {processingAction ? 'Rejecting...' : 'Confirm Rejection'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Expel Student Modal */}
      {expelModalStudent && (
        <Modal
          isOpen={!!expelModalStudent}
          onClose={() => setExpelModalStudent(null)}
          title={`Expel Student: ${expelModalStudent.student.firstName} ${expelModalStudent.student.lastName}`}
        >
          <div className="space-y-4 min-w-0">
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="text-xs text-rose-800">
                <p className="font-bold">Permanent Disciplinary Action</p>
                <p className="mt-0.5">
                  Expelling a learner sets their status to EXPELLED, terminates active billing allocations, and requires administrative re-admission.
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Expulsion Reason / Board Resolution *
              </label>
              <textarea
                rows={3}
                required
                placeholder="Specify the reason for student expulsion (disciplinary grounds, board decision, etc.)..."
                value={expelReason}
                onChange={(e) => setExpelReason(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-xl p-3 text-xs text-slate-800 outline-none focus:border-rose-500 transition-colors"
              />
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setExpelModalStudent(null)}
                className="px-4 py-2 bg-white border border-sky-200 hover:bg-sky-50 text-slate-700 font-bold text-xs rounded-xl transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmExpulsion}
                disabled={processingAction || !expelReason.trim()}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {processingAction && <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin shrink-0" />}
                {processingAction ? 'Expelling...' : 'Confirm Expulsion'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Transfer Student Modal */}
      {transferModalStudent && (
        <Modal
          isOpen={!!transferModalStudent}
          onClose={() => setTransferModalStudent(null)}
          title={`Transfer Student: ${transferModalStudent.student.firstName} ${transferModalStudent.student.lastName}`}
        >
          <div className="space-y-4 min-w-0">
            <p className="text-xs text-slate-600">
              Confirm transfer of student <strong className="text-slate-800">{transferModalStudent.student.firstName} {transferModalStudent.student.lastName}</strong> (Assessment No: <span className="font-mono font-bold text-sky-600">{transferModalStudent.student.assessmentNumber}</span>) to another institution.
            </p>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Reason / Destination School details
              </label>
              <textarea
                rows={3}
                placeholder="Specify transfer reason or destination school..."
                value={transferReason}
                onChange={(e) => setTransferReason(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-xl p-3 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
              />
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setTransferModalStudent(null)}
                className="px-4 py-2 bg-white border border-sky-200 hover:bg-sky-50 text-slate-700 font-bold text-xs rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmTransfer}
                disabled={processingAction}
                className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {processingAction && <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin shrink-0" />}
                {processingAction ? 'Transferring...' : 'Confirm Transfer'}
              </button>
            </div>
          </div>
        </Modal>
      )}
      </div>
    </PageLoadingWrapper>
  );
};
