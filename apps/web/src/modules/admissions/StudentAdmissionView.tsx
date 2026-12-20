import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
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
  XCircle,
  AlertTriangle,
  UserX,
  Clock,
  Pencil,
  Archive,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiClient } from '../../lib/apiClient';
import { Modal } from '../../components/Modal';
import { SearchableSelect } from '../../components/SearchableSelect';
import { PageLoadingWrapper } from '../../components/PageLoadingProgress';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { RequestError } from '../../components/RequestError';
import { useApiResource } from '../../hooks/useApiResource';
import { EditLearnerDetailsDialog } from './EditLearnerDetailsDialog';
import { BulkExcelImportModal, downloadExcelAdmissionTemplate } from './BulkExcelImportModal';
import { LearnerExitModal, type PendingTransferRequestContext } from './LearnerExitModal';
import { SecretaryTransferRequestModal } from './SecretaryTransferRequestModal';
import { ArchivedLearnersPanel } from './ArchivedLearnersPanel';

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

const GUARDIAN_SEARCH_DELAY_MS = 1000;

export interface AdmissionSubmission {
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

export const StudentAdmissionView: React.FC<{ isSecretary?: boolean; canReview?: boolean }> = ({
  isSecretary = false,
  canReview = !isSecretary,
}) => {
  const [loading, setLoading] = useState(true);
  const [classesList, setClassesList] = useState<ClassItem[]>([]);
  const [studentsList, setStudentsList] = useState<any[]>([]);
  const pendingAdmissions = useApiResource<any[]>(canReview ? '/api/admissions/pending' : null, Array.isArray);
  const pendingList = pendingAdmissions.data ?? [];

  const [searchParams] = useSearchParams();
  const resolveTabFromParams = (tabParam: string | null) =>
    isSecretary && tabParam === 'submissions' ? 'submissions'
      : canReview && tabParam === 'pending' ? 'pending'
      : canReview && tabParam === 'transfers' ? 'transfers'
      : tabParam === 'archived' ? 'archived' : 'roster';
  const [activeTab, setActiveTab] = useState<'roster' | 'register' | 'pending' | 'transfers' | 'submissions' | 'archived'>(
    () => resolveTabFromParams(searchParams.get('tab')),
  );
  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam) {
      setActiveTab(resolveTabFromParams(tabParam));
    }
  }, [searchParams, isSecretary, canReview]);
  const [archivedRevision, setArchivedRevision] = useState(0);
  const submissions = useApiResource<AdmissionSubmission[]>(
    isSecretary && activeTab === 'submissions' ? '/api/admissions/my-submissions' : null,
    Array.isArray,
  );
  const pendingTransfers = useApiResource<any[]>(
    canReview ? '/api/admissions/transfer-requests/pending' : null,
    Array.isArray,
  );
  const pendingTransferList = pendingTransfers.data ?? [];
  const myTransferRequests = useApiResource<any[]>(
    isSecretary && activeTab === 'submissions' ? '/api/admissions/transfer-requests/my-submissions' : null,
    Array.isArray,
  );
  const [secretaryTransferStudent, setSecretaryTransferStudent] = useState<any | null>(null);
  const [activeTransferRequest, setActiveTransferRequest] = useState<PendingTransferRequestContext | null>(null);
  const [rejectTransferTarget, setRejectTransferTarget] = useState<any | null>(null);
  const [rejectTransferReason, setRejectTransferReason] = useState('');
  const [rejectingTransfer, setRejectingTransfer] = useState(false);

  // Active Roster state: null = show all grade cards; string = specific class ID
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const [rosterSearchQuery, setRosterSearchQuery] = useState('');

  // Guardian Autocomplete state
  const [guardianQuery, setGuardianQuery] = useState('');
  const [debouncedGuardianQuery, setDebouncedGuardianQuery] = useState('');
  const [selectedGuardian, setSelectedGuardian] = useState<GuardianItem | null>(null);
  const guardianSearchTerm = guardianQuery.trim();
  const canSearchGuardians = activeTab === 'register' && !selectedGuardian && guardianSearchTerm.length >= 2;
  const guardianLookup = useApiResource<GuardianItem[]>(
    canSearchGuardians && debouncedGuardianQuery === guardianQuery
      ? `/api/admissions/guardians/search?q=${encodeURIComponent(guardianSearchTerm)}`
      : null,
    Array.isArray,
  );
  const guardianSearchMessage = guardianLookup.loading ? 'Searching…'
    : guardianLookup.error ? 'Could not search for parents or guardians.'
    : guardianLookup.data?.length === 0 ? 'No matching parent or guardian found. Try another search or enter their details below.'
    : '';

  // Transfer / Expulsion Modal state
  const [transferModalStudent, setTransferModalStudent] = useState<any | null>(null);
  const [expelModalStudent, setExpelModalStudent] = useState<any | null>(null);

  // Rejection Modal state (for pending admissions)
  const [rejectModalStudent, setRejectModalStudent] = useState<any | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Bulk Excel Import Modal state
  const [bulkModalOpen, setBulkModalOpen] = useState(false);

  const [processingAction, setProcessingAction] = useState(false);
  const [approvingStudentId, setApprovingStudentId] = useState<string | null>(null);
  const [editingLearnerId, setEditingLearnerId] = useState<string | null>(null);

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
  const assessmentInputId = useId();
  const assessmentInput = useRef<HTMLInputElement>(null);
  const [assessmentFocusRequest, requestAssessmentFocus] = useState(0);
  useLayoutEffect(() => {
    if (assessmentFocusRequest) assessmentInput.current?.focus();
  }, [assessmentFocusRequest]);

  const requiresAssessmentNumber = (classId: string) =>
    (classesList.find((schoolClass) => schoolClass.id === classId)?.numericOrder ?? 0) > 6;

  const handleClassPlacement = (classId: string) => {
    setStudentForm((form) => ({ ...form, classId }));
    if (requiresAssessmentNumber(classId)) requestAssessmentFocus((request) => request + 1);
  };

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
      const [clsRes, stdRes] = await Promise.all([
        apiClient.get('/api/admissions/classes'),
        apiClient.get('/api/admissions/students'),
      ]);

      if (clsRes?.data.data) setClassesList(clsRes.data.data);
      if (stdRes?.data.data) setStudentsList(stdRes.data.data);
    } catch (error: any) {
      toast.error('Failed to fetch admissions directory');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  useEffect(() => {
    if (!canSearchGuardians) return;
    const timer = setTimeout(() => setDebouncedGuardianQuery(guardianQuery), GUARDIAN_SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [canSearchGuardians, guardianQuery]);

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
    setDebouncedGuardianQuery('');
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
    if (submitting) return;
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
      toast.success(res.data.message || (isSecretary ? 'Admission submitted for Head Teacher approval' : 'Student admitted successfully'));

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
      setActiveTab(isSecretary ? 'submissions' : 'roster');
      setSelectedClassId(null);
      setRosterSearchQuery('');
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
      pendingAdmissions.refresh();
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
      pendingAdmissions.refresh();
      fetchData();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to reject admission');
    } finally {
      setProcessingAction(false);
    }
  };

  const handleDownloadTemplate = async () => {
    try {
      await downloadExcelAdmissionTemplate();
      toast.success('Excel template downloaded successfully');
    } catch {
      toast.error('Failed to download Excel template');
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

  // Selected class details and learners
  const tabClass = (tab: typeof activeTab) =>
    `flex shrink-0 items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all ${activeTab === tab
      ? 'bg-sky-500 text-white shadow-glass'
      : 'text-slate-600 hover:bg-sky-50/70 hover:text-sky-700'}`;

  const selectedClass = classesList.find((c) => c.id === selectedClassId);
  const rosterQuery = rosterSearchQuery.trim().toLowerCase();
  const searchingAllClasses = selectedClassId === null && Boolean(rosterQuery);
  const showGradeColumn = isSecretary || searchingAllClasses;
  const showRosterTable = Boolean(selectedClass) || searchingAllClasses;
  const classesByLevel = new Map<string, ClassItem[]>();
  for (const schoolClass of classesList) {
    const levelClasses = classesByLevel.get(schoolClass.levelCategory) ?? [];
    levelClasses.push(schoolClass);
    classesByLevel.set(schoolClass.levelCategory, levelClasses);
  }
  const enrollmentByClass = new Map<string, number>();
  for (const { class: { id } } of activeStudents) {
    enrollmentByClass.set(id, (enrollmentByClass.get(id) ?? 0) + 1);
  }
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
          : 'Find active learners and submit new admissions for Head Teacher approval.'}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="px-3.5 py-2 bg-white border border-sky-200 hover:bg-sky-50 text-slate-700 font-bold text-xs rounded-xl flex items-center gap-1.5 transition-colors shadow-xs"
            title="Download Excel Template"
          >
            <Download className="w-3.5 h-3.5 text-sky-600" />
            Excel Template
          </button>
          <button
            type="button"
            onClick={() => setBulkModalOpen(true)}
            className="workspace-button-primary"
          >
            <Upload className="w-3.5 h-3.5" />
            Bulk Excel Import
          </button>
        </div>
      </WorkspaceHeader>

      <div className="flex items-center gap-2 p-1.5 bg-white border border-slate-200 rounded-lg shadow-xs overflow-x-auto max-w-full overscroll-x-contain workspace-table-scroll" role="region" aria-label="Page sections" tabIndex={0}>
        <button
          type="button"
          onClick={() => {
            setActiveTab('roster');
            setSelectedClassId(null);
            setRosterSearchQuery('');
          }}
          aria-pressed={activeTab === 'roster'}
          className={tabClass('roster')}
        >
          <Users className="w-4 h-4" />
          Active Roster ({activeStudents.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('register')}
          aria-pressed={activeTab === 'register'}
          className={tabClass('register')}
        >
          <UserPlus className="w-4 h-4" />
          New Learner Admission
        </button>

        {canReview ? (
          <>
            <button
              type="button"
              aria-pressed={activeTab === 'pending'}
              onClick={() => {
                pendingAdmissions.refresh();
                setActiveTab('pending');
              }}
              className={tabClass('pending')}
            >
              <Clock className="w-4 h-4" />
              Pending Approvals
              {pendingList.length > 0 && (
                <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-black text-sky-700">
                  {pendingList.length}
                </span>
              )}
            </button>
            <button
              type="button"
              aria-pressed={activeTab === 'transfers'}
              onClick={() => {
                pendingTransfers.refresh();
                setActiveTab('transfers');
              }}
              className={tabClass('transfers')}
            >
              <ArrowRightLeft className="w-4 h-4" />
              Pending Transfers
              {pendingTransferList.length > 0 && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-black text-amber-800">
                  {pendingTransferList.length}
                </span>
              )}
            </button>
          </>
        ) : (
          <button
            type="button"
            aria-pressed={activeTab === 'submissions'}
            onClick={() => setActiveTab('submissions')}
            className={tabClass('submissions')}
          >
            <Clock className="w-4 h-4" />
            My Submissions
          </button>
        )}

        <button
          type="button"
          aria-pressed={activeTab === 'archived'}
          onClick={() => setActiveTab('archived')}
          className={tabClass('archived')}
        >
          <Archive className="w-4 h-4" />
          Transferred &amp; Expelled
        </button>
      </div>

      {activeTab === 'archived' && <ArchivedLearnersPanel revision={archivedRevision} />}

      {canReview && activeTab === 'transfers' && (
        <section className="workspace-panel space-y-3" aria-busy={pendingTransfers.loading}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">Pending Student Transfer Requests</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Review transfer requests submitted by the Secretary. Approving opens fee clearance verification.
              </p>
            </div>
            <button
              type="button"
              className="workspace-button-secondary"
              onClick={pendingTransfers.refresh}
              disabled={pendingTransfers.loading}
            >
              Refresh
            </button>
          </div>
          {pendingTransfers.error && <RequestError message={pendingTransfers.error} onRetry={pendingTransfers.refresh} />}
          {pendingTransfers.loading && <ContentSkeleton layout="cards" rows={2} />}
          {!pendingTransfers.loading && pendingTransferList.length === 0 && (
            <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
              No transfer requests are awaiting approval.
            </p>
          )}
          {pendingTransferList.length > 0 && (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {pendingTransferList.map((req) => (
                <li key={req.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-xs">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-slate-100">{req.studentName}</span>
                      <span className="rounded bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                        {req.className}
                      </span>
                      {Number(req.outstandingBalance) > 0 ? (
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900 dark:bg-amber-950/60 dark:text-amber-300">
                          Balance: KES {Number(req.outstandingBalance).toLocaleString()}
                        </span>
                      ) : (
                        <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                          Fees cleared
                        </span>
                      )}
                    </div>
                    <p className="text-slate-700 dark:text-slate-300">
                      <strong>Reason:</strong> {req.reason}
                    </p>
                    {req.destinationSchool && (
                      <p className="text-slate-500 dark:text-slate-400">
                        Destination: <strong className="text-slate-700 dark:text-slate-200">{req.destinationSchool}</strong>
                      </p>
                    )}
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Requested by {req.requestedByName} · Guardian: {req.guardianName} ({req.guardianPhone})
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const [firstName, ...rest] = String(req.studentName).split(' ');
                        setActiveTransferRequest({
                          id: req.id,
                          reason: req.reason,
                          destinationSchool: req.destinationSchool,
                          requestedByName: req.requestedByName,
                        });
                        setTransferModalStudent({
                          student: {
                            id: req.studentId,
                            firstName: firstName || req.studentName,
                            lastName: rest.join(' '),
                            assessmentNumber: req.assessmentNumber,
                          },
                        });
                      }}
                      className="workspace-button-primary"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Approve Transfer
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRejectTransferTarget(req);
                        setRejectTransferReason('');
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 dark:border-rose-800 dark:bg-transparent dark:text-rose-400 dark:hover:bg-rose-950/40"
                    >
                      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      Decline
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {isSecretary && activeTab === 'submissions' && (
        <div className="space-y-4">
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

        <section className="workspace-panel space-y-3" aria-busy={myTransferRequests.loading}>
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">My transfer requests</h2>
            <button type="button" className="workspace-button-secondary" onClick={myTransferRequests.refresh} disabled={myTransferRequests.loading}>Refresh</button>
          </div>
          {myTransferRequests.error && <RequestError message={myTransferRequests.error} onRetry={myTransferRequests.refresh} />}
          {myTransferRequests.loading && <ContentSkeleton layout="cards" rows={2} />}
          {myTransferRequests.data?.length === 0 && <p className="text-sm text-slate-500">You have not submitted any transfer requests yet.</p>}
          {myTransferRequests.data && myTransferRequests.data.length > 0 && (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {myTransferRequests.data.map((req) => (
                <li key={req.id} className="space-y-1 py-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">{req.studentName}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      req.status === 'APPROVED'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : req.status === 'REJECTED'
                          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                    }`}>
                      {req.status === 'PENDING' ? 'Awaiting Head Teacher approval' : req.status === 'APPROVED' ? 'Approved' : 'Declined'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {req.className}{req.destinationSchool ? ` · To: ${req.destinationSchool}` : ''}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{req.reason}</p>
                  {req.decisionReason && (
                    <p className="text-xs font-medium text-rose-700 dark:text-rose-300">Decision note: {req.decisionReason}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
        </div>
      )}

      {/* TAB 1: ACTIVE ROSTER */}
      {activeTab === 'roster' && (
        <section className="workspace-panel space-y-4" aria-labelledby="roster-heading">
          <header className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
            <div className="min-w-0 space-y-1">
              {selectedClass && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedClassId(null);
                    setRosterSearchQuery('');
                  }}
                  className="mb-1 inline-flex min-h-8 items-center gap-1.5 rounded-md text-xs font-semibold text-sky-700 hover:text-sky-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:text-sky-300 dark:hover:text-sky-100"
                >
                  <ArrowLeft className="size-3.5" aria-hidden="true" />
                  All classes
                </button>
              )}
              <h2 id="roster-heading" className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
                <GraduationCap className="size-5 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                {selectedClass ? `${selectedClass.name} roster` : searchingAllClasses ? 'Learner search results' : 'Class directory'}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400" aria-live="polite">
                {showRosterTable
                  ? rosterQuery
                    ? `${filteredStudents.length} of ${rosterStudents.length} learners`
                    : `${rosterStudents.length} ${rosterStudents.length === 1 ? 'learner' : 'learners'}`
                  : `${classesList.length} ${classesList.length === 1 ? 'class' : 'classes'} · ${activeStudents.length} active learners`}
              </p>
            </div>
            <div className="relative w-full sm:max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              <input
                type="search"
                aria-label={selectedClass ? `Search ${selectedClass.name} roster` : 'Search learners across all classes'}
                placeholder="Search learner, assessment no. or parent"
                value={rosterSearchQuery}
                onChange={(event) => setRosterSearchQuery(event.target.value)}
                className="workspace-input w-full pl-9"
              />
            </div>
          </header>

          {showRosterTable ? (
            <div className="workspace-table-scroll border border-slate-200 dark:border-slate-800" role="region" aria-label="Scrollable learner roster" tabIndex={0}>
              <table className="w-full min-w-[43rem] text-left text-xs" aria-labelledby="roster-heading">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-300">
                  <tr>
                    <th scope="col" className="py-3 px-3 sm:px-4">Assessment No.</th>
                    <th scope="col" className="py-3 px-3 sm:px-4">Learner Name</th>
                    <th scope="col" className="py-3 px-3 sm:px-4">{showGradeColumn ? 'Grade / Class' : 'Gender'}</th>
                    <th scope="col" className="py-3 px-3 sm:px-4">Parent / Guardian Name</th>
                    <th scope="col" className="whitespace-nowrap px-3 py-3 sm:px-4">Phone Number</th>
                    <th scope="col" className="py-3 px-3 sm:px-4 text-center">Status</th>
                    <th scope="col" className="py-3 px-3 sm:px-4 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredStudents.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                        {rosterQuery
                          ? `No learners found matching "${rosterSearchQuery.trim()}".`
                          : `No learners enrolled in ${selectedClass?.name} yet.`}
                      </td>
                    </tr>
                  ) : (
                    filteredStudents.map((row) => (
                      <tr key={row.student.id} className="transition-colors hover:bg-sky-50/60 dark:hover:bg-sky-950/30">
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono font-medium text-sky-700 dark:text-sky-300 sm:px-4">
                          {row.student.assessmentNumber || '—'}
                        </td>
                        <td className="min-w-[8rem] px-3 py-2.5 font-semibold text-slate-900 dark:text-slate-100 sm:px-4">
                          {[row.student.firstName, row.student.middleName, row.student.lastName].filter(Boolean).join(' ')}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-600 dark:text-slate-400 sm:px-4">{showGradeColumn ? row.class.name : row.student.gender}</td>
                        <td className="min-w-[9rem] px-3 py-2.5 font-medium text-slate-800 dark:text-slate-200 sm:px-4">
                          {row.guardian.fullName || '—'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-slate-600 dark:text-slate-400 sm:px-4">
                          {row.guardian.phoneNumber || '—'}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              row.student.status === 'ACTIVE'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                : row.student.status === 'PENDING'
                                ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                                : row.student.status === 'EXPELLED'
                                ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                            } `}
                          >
                            {row.student.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-center">
                          <div className="flex items-center justify-center gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingLearnerId(row.student.id)}
                              aria-label={`Edit details for ${row.student.firstName} ${row.student.lastName}`}
                              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-50 focus-visible:outline focus-visible:outline-1 focus-visible:outline-sky-500 dark:border-slate-700 dark:text-sky-300 dark:hover:bg-sky-950/40"
                            >
                              <Pencil className="size-3" aria-hidden="true" /> Edit
                            </button>
                            {isSecretary && row.student.status === 'ACTIVE' && (
                              <button
                                type="button"
                                onClick={() => setSecretaryTransferStudent(row)}
                                className="px-2.5 py-1 bg-white border border-sky-200 hover:bg-sky-50 text-slate-700 hover:text-sky-700 font-bold text-xs rounded-lg flex items-center gap-1 transition-colors shadow-xs"
                                title="Request student transfer"
                              >
                                <ArrowRightLeft className="w-3 h-3 text-sky-600" /> Request Transfer
                              </button>
                            )}
                            {canReview && row.student.status === 'ACTIVE' && (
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
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : classesList.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400">No active classes are configured.</p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {[...classesByLevel].map(([level, levelClasses]) => (
                <section key={level} className="min-w-0 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
                  <h3 className="border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-700 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-300">
                    {formatLevelTag(level)}
                  </h3>
                  <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                    {levelClasses.map((schoolClass) => {
                      const count = enrollmentByClass.get(schoolClass.id) ?? 0;
                      return (
                        <li key={schoolClass.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedClassId(schoolClass.id);
                              setRosterSearchQuery('');
                            }}
                            className="group flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-sky-50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-500 dark:hover:bg-sky-950/40"
                          >
                            <span className="min-w-0 flex-1 text-sm font-semibold text-slate-900 dark:text-slate-100">{schoolClass.name}</span>
                            <span className="shrink-0 text-xs tabular-nums text-slate-600 dark:text-slate-400">
                              {count} {count === 1 ? 'learner' : 'learners'}
                            </span>
                            <ChevronRight className="size-4 shrink-0 text-slate-400 group-hover:text-sky-600 dark:group-hover:text-sky-300" aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </section>
      )}

      {editingLearnerId && (
        <EditLearnerDetailsDialog
          key={editingLearnerId}
          studentId={editingLearnerId}
          onClose={() => setEditingLearnerId(null)}
          onSaved={() => {
            setEditingLearnerId(null);
            void fetchData();
          }}
        />
      )}

      {/* TAB 2: REGISTER NEW LEARNER */}
      {activeTab === 'register' && (
        <form onSubmit={handleSubmit} className="admission-form min-w-0 space-y-4">
          {/* Section 1: Learner Basic Details */}
          <div className="workspace-panel space-y-4 min-w-0">
            <h3 className="text-sm font-bold text-slate-700 flex items-center gap-2">
              <GraduationCap className="w-4 h-4 text-sky-600" />
              1. Learner Profile & KNEC Assessment Record
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 sm:gap-4">
              {requiresAssessmentNumber(studentForm.classId) && <div>
                <label htmlFor={assessmentInputId} className="block text-xs font-semibold text-slate-700 mb-1">
                  KNEC Assessment Number *
                </label>
                <input
                  id={assessmentInputId}
                  ref={assessmentInput}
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
                  onChange={handleClassPlacement}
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
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" aria-hidden="true" />
                  <input
                    type="search"
                    aria-label="Search for an existing parent or guardian"
                    placeholder="Name, ID or phone number"
                    value={guardianQuery}
                    onChange={(event) => {
                      setDebouncedGuardianQuery('');
                      setGuardianQuery(event.target.value);
                    }}
                    className="w-full pl-8 bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
                  />
                  <p role="status" className={`text-xs text-slate-600 dark:text-slate-400 ${guardianSearchMessage ? 'mt-1.5' : ''}`}>
                    {guardianSearchMessage}
                  </p>

                  {guardianLookup.data && guardianLookup.data.length > 0 && (
                    <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-sky-200 rounded-xl shadow-lg z-20 max-h-48 overflow-y-auto">
                      {guardianLookup.data.map((guardian) => (
                        <button
                          type="button"
                          key={guardian.id}
                          onClick={() => handleSelectExistingGuardian(guardian)}
                          className="block w-full p-2.5 text-left hover:bg-sky-50 cursor-pointer border-b border-sky-50 last:border-0"
                        >
                          <span className="block text-xs font-bold text-slate-800">{guardian.fullName}</span>
                          <span className="block text-[10px] text-slate-500">ID: {guardian.idNumber} | Tel: {guardian.phoneNumber}</span>
                        </button>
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
              {submitting ? 'Submitting…' : isSecretary ? 'Submit for Head Teacher Approval' : 'Complete Student Admission'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: PENDING SECRETARY ADMISSIONS QUEUE */}
      {canReview && activeTab === 'pending' && (
        <div className="workspace-panel space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
                <Clock className="size-4 text-sky-600" />
                Pending Admissions Queue
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Approve after meeting the parent or guardian. Approval enrolls the learner in the selected class.
              </p>
            </div>
            <button type="button" className="workspace-button-secondary" onClick={pendingAdmissions.refresh} disabled={pendingAdmissions.loading}>
              Refresh
            </button>
          </div>

          {pendingAdmissions.loading ? <ContentSkeleton layout="table" rows={3} />
          : pendingAdmissions.error ? <RequestError message={pendingAdmissions.error} onRetry={pendingAdmissions.refresh} />
          : pendingList.length === 0 ? (
            <div className="py-12 text-center text-slate-400">
              <CheckCircle className="w-8 h-8 text-sky-500 mx-auto mb-2 opacity-60" />
              <p className="font-semibold text-xs text-slate-600">No pending admissions awaiting review.</p>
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

      {/* Bulk Excel Import Modal */}
      <BulkExcelImportModal
        isOpen={bulkModalOpen}
        onClose={() => setBulkModalOpen(false)}
        onCompleted={() => {
          fetchData();
          if (canReview) pendingAdmissions.refresh();
        }}
      />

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

      {/* Expel / Transfer Student Modals with exact-balance fee settlement */}
      <LearnerExitModal
        mode="expel"
        studentRow={expelModalStudent}
        onClose={() => setExpelModalStudent(null)}
        onCompleted={() => {
          setArchivedRevision((rev) => rev + 1);
          fetchData();
        }}
      />

      <LearnerExitModal
        mode="transfer"
        studentRow={transferModalStudent}
        transferRequest={activeTransferRequest}
        onClose={() => {
          setTransferModalStudent(null);
          setActiveTransferRequest(null);
        }}
        onCompleted={() => {
          setArchivedRevision((rev) => rev + 1);
          pendingTransfers.refresh();
          fetchData();
        }}
      />

      <SecretaryTransferRequestModal
        studentRow={secretaryTransferStudent}
        onClose={() => setSecretaryTransferStudent(null)}
        onSubmitted={() => {
          myTransferRequests.refresh();
        }}
      />

      {rejectTransferTarget && (
        <Modal
          isOpen
          onClose={() => {
            if (!rejectingTransfer) setRejectTransferTarget(null);
          }}
          preventClose={rejectingTransfer}
          title={`Decline Transfer: ${rejectTransferTarget.studentName}`}
          maxWidth="max-w-md"
        >
          <div className="space-y-3 text-xs">
            <p className="text-slate-600 dark:text-slate-300">
              Provide a reason for declining the transfer request for <strong>{rejectTransferTarget.studentName}</strong>. The Secretary will be notified.
            </p>
            <textarea
              rows={3}
              value={rejectTransferReason}
              onChange={(e) => setRejectTransferReason(e.target.value)}
              placeholder="Enter reason for declining…"
              disabled={rejectingTransfer}
              className="workspace-input w-full"
            />
            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setRejectTransferTarget(null)}
                disabled={rejectingTransfer}
                className="workspace-button-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={rejectingTransfer || rejectTransferReason.trim().length < 3}
                onClick={async () => {
                  setRejectingTransfer(true);
                  try {
                    await apiClient.put(`/api/admissions/transfer-requests/${rejectTransferTarget.id}/reject`, {
                      reason: rejectTransferReason.trim(),
                    });
                    toast.success('Transfer request declined.');
                    setRejectTransferTarget(null);
                    pendingTransfers.refresh();
                  } catch (error: any) {
                    toast.error(error.response?.data?.message || 'Could not decline transfer request.');
                  } finally {
                    setRejectingTransfer(false);
                  }
                }}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {rejectingTransfer ? 'Declining…' : 'Confirm Decline'}
              </button>
            </div>
          </div>
        </Modal>
      )}
      </div>
    </PageLoadingWrapper>
  );
};
