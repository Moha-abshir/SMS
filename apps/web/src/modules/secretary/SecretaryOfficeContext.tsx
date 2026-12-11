import { createContext, useContext, type ReactNode } from 'react';
import type { SecretaryActivity, SecretaryActivityId, SecretarySelections } from '@school/shared/types';
import { Link } from 'react-router-dom';
import { useApiResource } from '../../hooks/useApiResource';
import { ContentSkeleton } from '../../components/ContentSkeleton';

type OfficeSettings = { activities: SecretaryActivity[]; selections: SecretarySelections; version: number };
const SecretaryOfficeContext = createContext<ReturnType<typeof useApiResource<OfficeSettings>> | null>(null);

export function SecretaryOfficeProvider({ active, children }: { active: boolean; children: ReactNode }) {
  const resource = useApiResource<OfficeSettings>(active ? '/api/secretary-access/mine' : null);
  return <SecretaryOfficeContext.Provider value={resource}>{children}</SecretaryOfficeContext.Provider>;
}

export function useSecretaryOffice() {
  return useContext(SecretaryOfficeContext);
}

export const admissionActivities = ['admissions.view', 'admissions.submit', 'admissions.import'] as const;

export function SecretaryActivityGate({ activities, children }: {
  activities?: readonly SecretaryActivityId[];
  children: (selections: SecretarySelections) => ReactNode;
}) {
  const office = useSecretaryOffice();
  if (office?.loading) return <ContentSkeleton layout="cards" />;
  if (office?.error) return (
    <div className="workspace-panel space-y-3" role="alert">
      <p>{office.error}</p>
      <button className="workspace-button-secondary" type="button" onClick={office.refresh}>Try again</button>
    </div>
  );
  const selections: SecretarySelections = office?.data?.selections ?? {};
  if (!activities || office?.data?.activities.some(({ id }) => activities.includes(id) && selections[id])) return <>{children(selections)}</>;
  return (
    <div className="workspace-panel space-y-3">
      <h1 className="text-base font-semibold">Activity unavailable</h1>
      <p className="text-sm text-slate-600 dark:text-slate-400">The Head Teacher controls access to this activity.</p>
      <Link className="workspace-button-secondary" to="/overview">Back to overview</Link>
    </div>
  );
}
