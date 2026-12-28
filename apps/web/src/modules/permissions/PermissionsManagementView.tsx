import React, { useMemo, useState } from 'react';
import {
  Check,
  Loader2,
  Lock,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { toast } from 'react-toastify';
import {
  isDelegablePermissionRestrictedForRole,
  type DelegablePermissionCategory,
  type DelegablePermissionCode,
  type DelegablePermissionDefinition,
} from '@school/shared/types';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { RequestError } from '../../components/RequestError';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { useApiResource } from '../../hooks/useApiResource';
import { apiClient } from '../../lib/apiClient';

interface StaffPermissionMember {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  roleName: string;
  defaultPermissions: DelegablePermissionCode[];
  delegatedPermissions: DelegablePermissionCode[];
}

interface PermissionsPayload {
  catalog: DelegablePermissionDefinition[];
  nonDelegableAreas: string[];
  staff: StaffPermissionMember[];
}

function formatRoleLabel(roleName: string) {
  return roleName
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

function setsEqual(a: string[], b: string[]) {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((val, i) => val === sb[i]);
}

export const PermissionsManagementView: React.FC = () => {
  const resource = useApiResource<PermissionsPayload>(
    '/api/permissions/staff',
    (data): data is PermissionsPayload =>
      Boolean(data && typeof data === 'object' && Array.isArray((data as PermissionsPayload).staff)),
    true,
  );

  const [search, setSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [draftByUser, setDraftByUser] = useState<Record<string, DelegablePermissionCode[]>>({});
  const [saving, setSaving] = useState(false);

  const staffList = resource.data?.staff ?? [];
  const catalog = resource.data?.catalog ?? [];
  const nonDelegableAreas = resource.data?.nonDelegableAreas ?? [];

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return staffList;
    return staffList.filter((m) =>
      `${m.firstName} ${m.lastName} ${m.email} ${m.roleName.replace(/_/g, ' ')}`
        .toLowerCase()
        .includes(q),
    );
  }, [staffList, search]);

  const selectedMember = useMemo(() => {
    if (selectedUserId) {
      const match = staffList.find((m) => m.id === selectedUserId);
      if (match) return match;
    }
    return filteredStaff[0] ?? staffList[0] ?? null;
  }, [selectedUserId, staffList, filteredStaff]);

  const groupedCatalog = useMemo(() => {
    const groups = new Map<DelegablePermissionCategory, DelegablePermissionDefinition[]>();
    for (const def of catalog) {
      const list = groups.get(def.category) ?? [];
      list.push(def);
      groups.set(def.category, list);
    }
    return [...groups.entries()];
  }, [catalog]);

  const currentDraft: DelegablePermissionCode[] = selectedMember
    ? (draftByUser[selectedMember.id] ?? selectedMember.delegatedPermissions)
    : [];

  const isDirty = selectedMember
    ? !setsEqual(currentDraft, selectedMember.delegatedPermissions)
    : false;

  const togglePermission = (code: DelegablePermissionCode) => {
    if (!selectedMember) return;
    if (selectedMember.defaultPermissions.includes(code)) return;
    if (isDelegablePermissionRestrictedForRole(selectedMember.roleName, code)) return;

    const existing = draftByUser[selectedMember.id] ?? selectedMember.delegatedPermissions;
    const next = existing.includes(code)
      ? existing.filter((item) => item !== code)
      : [...existing, code];

    setDraftByUser((prev) => ({ ...prev, [selectedMember.id]: next }));
  };

  const handleDiscard = () => {
    if (!selectedMember) return;
    setDraftByUser((prev) => {
      const next = { ...prev };
      delete next[selectedMember.id];
      return next;
    });
  };

  const handleSave = async () => {
    if (!selectedMember || saving || !isDirty) return;
    setSaving(true);
    try {
      const res = await apiClient.put(`/api/permissions/staff/${selectedMember.id}`, {
        permissions: currentDraft,
      });
      const savedPermissions: DelegablePermissionCode[] = res.data?.data?.delegatedPermissions ?? currentDraft;

      toast.success(
        `Updated permissions for ${selectedMember.firstName} ${selectedMember.lastName}.`,
      );

      // If the Head Teacher updated their own delegated permissions, refresh the active session immediately.
      try {
        const authUserRaw = localStorage.getItem('auth_user');
        if (authUserRaw) {
          const authUser = JSON.parse(authUserRaw);
          if (authUser?.id === selectedMember.id) {
            const updatedUser = { ...authUser, delegatedPermissions: savedPermissions };
            localStorage.setItem('auth_user', JSON.stringify(updatedUser));
            window.dispatchEvent(new Event('auth-user-updated'));
          }
        }
      } catch {}

      setDraftByUser((prev) => {
        const next = { ...prev };
        delete next[selectedMember.id];
        return next;
      });
      resource.refresh();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Could not save staff permissions.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="workspace-page mx-auto max-w-7xl space-y-4">
      <WorkspaceHeader
        icon={ShieldCheck}
        title="Staff Permissions"
        description="Grant or revoke extra delegated permissions for individual staff members while keeping each role's default baseline intact."
      />

      {/* Non-delegable protections summary */}
      <section
        aria-label="Protected Head Teacher areas"
        className="rounded-xl border border-sky-200 bg-sky-50/70 p-3.5 text-xs text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-200"
      >
        <div className="flex items-start gap-2.5">
          <Lock className="mt-0.5 size-4 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
          <div className="space-y-1.5">
            <p className="font-bold">Protected Head Teacher-Only Areas (Cannot Be Delegated)</p>
            <div className="flex flex-wrap gap-1.5">
              {(nonDelegableAreas.length > 0
                ? nonDelegableAreas
                : [
                    'School Settings & Academic Terms',
                    'Staff Management',
                    'Staff Permissions',
                    'Year-End Promotion & Grade 9 Graduation',
                    'Official Letters',
                  ]
              ).map((area) => (
                <span
                  key={area}
                  className="inline-flex rounded-md border border-sky-200/80 bg-white/80 px-2 py-0.5 font-medium text-sky-800 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-200"
                >
                  {area}
                </span>
              ))}
            </div>
          </div>
        </div>
      </section>

      {resource.loading && !resource.data && <ContentSkeleton layout="cards" rows={2} />}
      {resource.error && <RequestError message={resource.error} onRetry={resource.refresh} />}

      {resource.data && (
        <div className="grid gap-4 lg:grid-cols-[minmax(17rem,0.9fr)_minmax(0,2fr)] items-start">
          {/* Left Panel: Staff list */}
          <section className="workspace-panel space-y-3" aria-label="Staff members">
            <div className="flex items-center gap-2">
              <Users className="size-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Active Staff ({filteredStaff.length})
              </h2>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, email, or role…"
                className="workspace-input w-full pl-8"
              />
            </div>

            {filteredStaff.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No matching staff members found.
              </p>
            ) : (
              <ul className="max-h-[34rem] space-y-1 overflow-y-auto pr-0.5">
                {filteredStaff.map((member) => {
                  const isSelected = selectedMember?.id === member.id;
                  const extraCount = (draftByUser[member.id] ?? member.delegatedPermissions).length;
                  const hasPendingEdits = Boolean(
                    draftByUser[member.id] && !setsEqual(draftByUser[member.id], member.delegatedPermissions),
                  );
                  return (
                    <li key={member.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedUserId(member.id)}
                        aria-pressed={isSelected}
                        className={`flex w-full items-start justify-between gap-2 rounded-lg border p-2.5 text-left transition-colors ${
                          isSelected
                            ? 'border-sky-300 bg-sky-50/90 dark:border-sky-800 dark:bg-sky-950/50'
                            : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                            {member.firstName} {member.lastName}
                          </p>
                          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {formatRoleLabel(member.roleName)}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          {extraCount > 0 && (
                            <span className="inline-flex rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                              +{extraCount} extra
                            </span>
                          )}
                          {hasPendingEdits && (
                            <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                              Unsaved
                            </span>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Right Panel: Selected staff member permissions */}
          <section className="workspace-panel space-y-4" aria-label="Permission assignments">
            {!selectedMember ? (
              <p className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                Select a staff member on the left to manage their delegated permissions.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
                  <div className="min-w-0">
                    <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {selectedMember.firstName} {selectedMember.lastName}
                    </h2>
                    <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                      {selectedMember.email}
                    </p>
                  </div>
                  <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-semibold text-sky-700 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300">
                    {formatRoleLabel(selectedMember.roleName)}
                  </span>
                </div>

                {selectedMember.roleName === 'HEAD_TEACHER' && (
                  <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-300">
                    Deputy operational pages (Allocations, Timetable, Inventory, Leave-Outs) stay hidden from the
                    Head Teacher sidebar by default to keep navigation focused. Enable any of them below if you
                    personally need direct access.
                  </p>
                )}

                <div className="space-y-4">
                  {groupedCatalog.map(([category, items]) => (
                    <fieldset key={category} className="space-y-2">
                      <legend className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        {category}
                      </legend>
                      <div className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                        {items.map((perm) => {
                          const includedByRole = selectedMember.defaultPermissions.includes(perm.code);
                          const restricted =
                            !includedByRole &&
                            isDelegablePermissionRestrictedForRole(selectedMember.roleName, perm.code);
                          const isGranted = includedByRole || (!restricted && currentDraft.includes(perm.code));

                          return (
                            <label
                              key={perm.code}
                              className={`flex items-start gap-3 p-3 transition-colors ${
                                includedByRole || restricted
                                  ? 'cursor-default bg-slate-50/70 dark:bg-slate-900/40'
                                  : 'cursor-pointer hover:bg-sky-50/40 dark:hover:bg-slate-800/30'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isGranted}
                                disabled={includedByRole || restricted || saving}
                                onChange={() => togglePermission(perm.code)}
                                className="mt-0.5 size-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 disabled:opacity-60"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                                    {perm.label}
                                  </span>
                                  {includedByRole ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                      <Check className="size-2.5" aria-hidden="true" />
                                      Included by role
                                    </span>
                                  ) : restricted ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                      <Lock className="size-2.5" aria-hidden="true" />
                                      Blocked · use Fee Intake
                                    </span>
                                  ) : isGranted ? (
                                    <span className="inline-flex rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                                      Extra delegated
                                    </span>
                                  ) : null}
                                </div>
                                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                                  {perm.description}
                                </p>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>
                  ))}
                </div>

                {/* Sticky save bar when dirty */}
                {isDirty && (
                  <div className="sticky bottom-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 shadow-sm dark:border-amber-800/70 dark:bg-amber-950/80">
                    <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                      You have unsaved permission changes for {selectedMember.firstName}.
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleDiscard}
                        disabled={saving}
                        className="workspace-button-secondary"
                      >
                        <RotateCcw className="size-3.5" aria-hidden="true" />
                        Discard
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSave()}
                        disabled={saving}
                        className="workspace-button-primary"
                      >
                        {saving ? (
                          <>
                            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                            Saving…
                          </>
                        ) : (
                          <>
                            <Save className="size-3.5" aria-hidden="true" />
                            Save permissions
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
