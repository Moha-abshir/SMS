import { isAxiosError } from 'axios';
import { Link2, Search, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { toast } from 'react-toastify';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { Modal } from '../../components/Modal';
import { RequestError } from '../../components/RequestError';
import { useApiResource } from '../../hooks/useApiResource';
import { apiClient } from '../../lib/apiClient';

interface LearnerDetails {
  student: {
    firstName: string;
    middleName: string | null;
    lastName: string;
    updatedAt: string;
  };
  guardian: {
    id?: string;
    idNumber?: string;
    fullName: string;
    phoneNumber: string;
    emergencyContact: string | null;
    address: string | null;
    relationship: string | null;
    updatedAt: string;
  };
  canManageGuardianIdentity?: boolean;
  linkedLearnerCount?: number;
}

interface GuardianSearchResult {
  id: string;
  fullName: string;
  phoneNumber: string;
  idNumber: string;
  relationship: string | null;
}

const learnerFields = [
  { name: 'firstName', label: 'First name', maxLength: 100, required: true },
  { name: 'middleName', label: 'Middle name', maxLength: 100, required: false },
  { name: 'lastName', label: 'Last name', maxLength: 100, required: true },
] as const;

const guardianFields = [
  { name: 'fullName', label: 'Parent or guardian name', maxLength: 150, required: true },
  { name: 'phoneNumber', label: 'Primary phone number', maxLength: 20, required: true, type: 'tel' },
  { name: 'emergencyContact', label: 'Emergency contact number', maxLength: 20, required: false, type: 'tel' },
  { name: 'relationship', label: 'Relationship', maxLength: 50, required: false },
  { name: 'address', label: 'Home address', maxLength: 500, required: false },
] as const;

export function EditLearnerDetailsDialog({ studentId, onClose, onSaved }: {
  studentId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const url = `/api/admissions/students/${studentId}/details`;
  const details = useApiResource<LearnerDetails>(url);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);

  // Head Teacher-only guardian re-linking state
  const [showRelink, setShowRelink] = useState(false);
  const [relinkQuery, setRelinkQuery] = useState('');
  const [relinkSearching, setRelinkSearching] = useState(false);
  const [relinkResults, setRelinkResults] = useState<GuardianSearchResult[]>([]);
  const [relinkSearched, setRelinkSearched] = useState(false);
  const [relinkTarget, setRelinkTarget] = useState<GuardianSearchResult | null>(null);

  const searchGuardians = async () => {
    const q = relinkQuery.trim();
    if (q.length < 2) {
      setError('Enter at least 2 characters (phone number, name, or ID number) to search guardians.');
      return;
    }
    setRelinkSearching(true);
    setError('');
    try {
      const res = await apiClient.get<{ data: GuardianSearchResult[] }>('/api/admissions/guardians/search', {
        params: { q },
      });
      const currentId = details.data?.guardian.id;
      const matches = (Array.isArray(res.data?.data) ? res.data.data : []).filter(
        (g) => g.id !== currentId,
      );
      setRelinkResults(matches);
      setRelinkSearched(true);
    } catch {
      setError('Could not search existing guardians. Please try again.');
    } finally {
      setRelinkSearching(false);
    }
  };

  const clearRelink = () => {
    setRelinkTarget(null);
    setRelinkResults([]);
    setRelinkSearched(false);
    setRelinkQuery('');
    setShowRelink(false);
  };

  const saveDetails = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !details.data) return;
    const fields = new FormData(event.currentTarget);
    const canManageIdentity = Boolean(details.data.canManageGuardianIdentity);

    const guardianPayload: Record<string, FormDataEntryValue | null> = Object.fromEntries(
      guardianFields.map(({ name }) => [name, relinkTarget ? (details.data!.guardian[name] ?? '') : fields.get(name)]),
    );
    if (canManageIdentity && !relinkTarget) {
      const idNumberValue = fields.get('idNumber');
      if (typeof idNumberValue === 'string') {
        guardianPayload.idNumber = idNumberValue;
      }
    }

    setSaving(true);
    setError('');
    try {
      await apiClient.patch(url, {
        studentUpdatedAt: details.data.student.updatedAt,
        guardianUpdatedAt: details.data.guardian.updatedAt,
        student: Object.fromEntries(learnerFields.map(({ name }) => [name, fields.get(name)])),
        guardian: guardianPayload,
        ...(relinkTarget ? { relinkGuardianId: relinkTarget.id } : {}),
      });
      toast.success(
        relinkTarget
          ? `Learner linked to ${relinkTarget.fullName}.`
          : 'Learner details updated.',
      );
      onSaved();
    } catch (cause) {
      const response = isAxiosError<{ message?: string }>(cause) ? cause.response : undefined;
      setError(response?.data?.message || 'Could not save the learner details. Please try again.');
      setConflict(response?.status === 409);
    } finally {
      setSaving(false);
    }
  };

  const reload = () => {
    setError('');
    setConflict(false);
    clearRelink();
    details.refresh();
  };

  const canManageIdentity = Boolean(details.data?.canManageGuardianIdentity);
  const linkedCount = details.data?.linkedLearnerCount ?? 1;

  return (
    <Modal isOpen title="Edit learner details" maxWidth="max-w-2xl" onClose={() => { if (!saving) onClose(); }}>
      {details.loading && <ContentSkeleton layout="form" rows={3} />}
      {details.error && <RequestError message={details.error} onRetry={details.refresh} />}
      {details.data && (
        <form onSubmit={saveDetails} className="admission-form space-y-4">
          <fieldset disabled={saving} className="min-w-0 space-y-2">
            <legend className="text-sm font-semibold">Learner name</legend>
            <div className="grid gap-2.5 sm:grid-cols-3">
              {learnerFields.map(({ name, label, ...attributes }) => (
                <label key={name} className="min-w-0 space-y-1 text-xs font-medium text-slate-700 dark:text-slate-200">
                  <span>{label}{attributes.required ? ' *' : ''}</span>
                  <input name={name} {...attributes} aria-label={label} defaultValue={details.data?.student[name] ?? ''} className="workspace-input block w-full" />
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset disabled={saving || Boolean(relinkTarget)} className="min-w-0 space-y-2">
            <legend className="text-sm font-semibold">Primary guardian</legend>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Guardian changes apply to every learner linked to this record
              {linkedCount > 1 ? ` (currently shared by ${linkedCount} learners)` : ''}.
            </p>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {canManageIdentity && (
                <label className="min-w-0 space-y-1 text-xs font-medium text-slate-700 dark:text-slate-200">
                  <span>National ID / Guardian ID *</span>
                  <input
                    name="idNumber"
                    maxLength={50}
                    required={!relinkTarget}
                    aria-label="National ID / Guardian ID"
                    defaultValue={details.data?.guardian.idNumber ?? ''}
                    className="workspace-input block w-full font-mono"
                  />
                </label>
              )}
              {guardianFields.map(({ label, name, ...attributes }) => (
                <label key={name} className="min-w-0 space-y-1 text-xs font-medium text-slate-700 dark:text-slate-200">
                  <span>{label}{attributes.required ? ' *' : ''}</span>
                  <input name={name} {...attributes} aria-label={label} defaultValue={details.data?.guardian[name] ?? ''} className="workspace-input block w-full" />
                </label>
              ))}
            </div>
          </fieldset>

          {canManageIdentity && (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/40">
              {relinkTarget ? (
                <div className="flex flex-wrap items-start justify-between gap-2 text-xs">
                  <div className="space-y-0.5">
                    <p className="font-bold text-sky-800 dark:text-sky-300">
                      This learner will be re-linked to:
                    </p>
                    <p className="text-slate-700 dark:text-slate-200">
                      <strong>{relinkTarget.fullName}</strong> · ID{' '}
                      <span className="font-mono">{relinkTarget.idNumber}</span> · {relinkTarget.phoneNumber}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      The previous guardian record will remain untouched for any other learners linked to it.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={clearRelink}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#0c1830] dark:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Cancel re-link
                  </button>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setShowRelink((open) => !open)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 hover:text-sky-800 dark:text-sky-400 dark:hover:text-sky-300"
                  >
                    <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {showRelink ? 'Hide guardian re-link tool' : 'Link to a different existing guardian'}
                  </button>
                  {showRelink && (
                    <div className="space-y-2 pt-1">
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">
                        Use this if a mistyped ID split siblings into separate parent records or attached this learner to the wrong guardian.
                      </p>
                      <div className="flex gap-2">
                        <input
                          type="search"
                          value={relinkQuery}
                          onChange={(e) => setRelinkQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void searchGuardians();
                            }
                          }}
                          placeholder="Search by phone number, ID number, or name…"
                          aria-label="Search existing guardians"
                          className="workspace-input min-w-0 flex-1 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => void searchGuardians()}
                          disabled={relinkSearching || saving}
                          className="workspace-button-secondary inline-flex shrink-0 items-center gap-1.5 text-xs"
                        >
                          <Search className="h-3.5 w-3.5" aria-hidden="true" />
                          {relinkSearching ? 'Searching…' : 'Search'}
                        </button>
                      </div>
                      {relinkSearched && relinkResults.length === 0 && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          No other matching guardian records found.
                        </p>
                      )}
                      {relinkResults.length > 0 && (
                        <ul className="max-h-36 divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-[#091326]">
                          {relinkResults.map((g) => (
                            <li key={g.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                              <div className="min-w-0">
                                <p className="truncate font-semibold text-slate-800 dark:text-slate-100">{g.fullName}</p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                  ID <span className="font-mono">{g.idNumber}</span> · {g.phoneNumber}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => setRelinkTarget(g)}
                                className="shrink-0 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-bold text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300"
                              >
                                Select
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {error && <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="workspace-button-secondary" disabled={saving} onClick={onClose}>Cancel</button>
            {conflict ? (
              <button type="button" className="workspace-button-primary" onClick={reload}>Reload details</button>
            ) : (
              <button type="submit" className="workspace-button-primary" disabled={saving}>
                {saving ? 'Saving…' : relinkTarget ? 'Save & re-link guardian' : 'Save changes'}
              </button>
            )}
          </div>
        </form>
      )}
    </Modal>
  );
}
