import { isAxiosError } from 'axios';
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
    fullName: string;
    phoneNumber: string;
    emergencyContact: string | null;
    address: string | null;
    relationship: string | null;
    updatedAt: string;
  };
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

  const saveDetails = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !details.data) return;
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    setError('');
    try {
      await apiClient.patch(url, {
        studentUpdatedAt: details.data.student.updatedAt,
        guardianUpdatedAt: details.data.guardian.updatedAt,
        student: Object.fromEntries(learnerFields.map(({ name }) => [name, fields.get(name)])),
        guardian: Object.fromEntries(guardianFields.map(({ name }) => [name, fields.get(name)])),
      });
      toast.success('Learner details updated.');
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
    details.refresh();
  };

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
          <fieldset disabled={saving} className="min-w-0 space-y-2">
            <legend className="text-sm font-semibold">Primary guardian</legend>
            <p className="text-xs text-slate-600 dark:text-slate-400">Guardian changes apply to every learner linked to this record.</p>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {guardianFields.map(({ label, name, ...attributes }) => (
                <label key={name} className="min-w-0 space-y-1 text-xs font-medium text-slate-700 dark:text-slate-200">
                  <span>{label}{attributes.required ? ' *' : ''}</span>
                  <input name={name} {...attributes} aria-label={label} defaultValue={details.data?.guardian[name] ?? ''} className="workspace-input block w-full" />
                </label>
              ))}
            </div>
          </fieldset>

          {error && <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="workspace-button-secondary" disabled={saving} onClick={onClose}>Cancel</button>
            {conflict ? (
              <button type="button" className="workspace-button-primary" onClick={reload}>Reload details</button>
            ) : (
              <button type="submit" className="workspace-button-primary" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
            )}
          </div>
        </form>
      )}
    </Modal>
  );
}
