import { useMemo, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, KeyRound, Plus, RefreshCw, Search, ShieldCheck, UsersRound, X } from 'lucide-react';
import editIcon from '@/assets/client-actions/edit.png';
import deleteIcon from '@/assets/client-actions/delete.png';
import {
  getListPrismUsersQueryKey,
  useListPrismUsers,
  useSavePrismUser,
  useArchivePrismEmployee,
  type ManagedWebUser,
} from '@workspace/api-client-react';
import { Chip, EmptyState, inputCls } from '@/components/common';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useAuth } from '@/mock/store';
import { ListPagination } from '@/components/list-pagination';
import { useListPagination } from '@/hooks/use-list-pagination';

const SECTIONS = [
  { key: 'workspace', label: 'Workspace' },
  { key: 'enquiries', label: 'Enquiries' },
  { key: 'quotes', label: 'Quotes' },
  { key: 'clients', label: 'Clients' },
  { key: 'contacts', label: 'Contacts' },
  { key: 'projects', label: 'Projects' },
  { key: 'users', label: 'Users' },
] as const;
const ALL = SECTIONS.map((section) => section.key);
const ACTIONS = ['create', 'edit', 'delete'] as const;
const ACTION_LABEL: Record<string, string> = { create: 'Create', edit: 'Edit', delete: 'Delete' };
const isProtectedDelete = (section: string, action: string) =>
  action === 'delete' && (section === 'workspace' || section === 'users');
const VALID = new Set(ALL.flatMap((section) =>
  ACTIONS.filter((action) => !isProtectedDelete(section, action)).map((action) => `${section}:${action}`),
));
const SECTION_DEPENDENCIES: Record<string, string[]> = {
  contacts: ['clients'],
  projects: ['clients', 'contacts'],
  workspace: ['clients', 'contacts'],
  enquiries: ['workspace'],
  quotes: ['workspace'],
};

type Draft = {
  id: number;
  accountId: number | null;
  employeeId?: number;
  employeeOnly: boolean;
  employeeProfileEditable: boolean;
  hasWebAccount: boolean;
  contactNumber: string;
  loginId: string;
  name: string;
  admin: boolean;
  active: boolean;
  sections: string[];
  permissions: string[];
  password: string;
  confirm: string;
};

const blankEmployee = (): Draft => ({
  id: 0,
  accountId: null,
  employeeOnly: true,
  employeeProfileEditable: true,
  hasWebAccount: false,
  contactNumber: '',
  loginId: '',
  name: '',
  admin: false,
  active: true,
  sections: [],
  permissions: [],
  password: '',
  confirm: '',
});

const blankAccount = (): Draft => ({
  ...blankEmployee(),
  employeeOnly: false,
});

function errMessage(error: unknown): string {
  if (error && typeof error === 'object') {
    const data = (error as { data?: unknown }).data;
    if (data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string') {
      return (data as { error: string }).error;
    }
    if ('message' in error && typeof (error as { message: unknown }).message === 'string') {
      return (error as { message: string }).message;
    }
  }
  return 'Something went wrong.';
}

export default function UserManagement() {
  const queryClient = useQueryClient();
  const { user: currentUser } = useAuth();
  const { toast } = useToast();
  const { data, isLoading, isError, error, refetch, isFetching } = useListPrismUsers({
    query: { queryKey: [...getListPrismUsersQueryKey(), currentUser?.UserId, currentUser?.CompanyId] },
  });
  const save = useSavePrismUser();
  const archive = useArchivePrismEmployee();
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [resetPassword, setResetPassword] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const activeRows = useMemo(() => {
    const search = query.trim().toLowerCase();
    return (data ?? [])
      .filter((row) => !row.employeeArchived)
      .filter((row) => !search || row.name.toLowerCase().includes(search) || row.loginId.toLowerCase().includes(search))
      .sort((left, right) => left.name.localeCompare(right.name));
  }, [data, query]);
  const pagination = useListPagination(activeRows, query);
  const accountCandidates = useMemo(
    () => (data ?? []).filter((row) => !row.employeeOnly && !row.hasWebAccount && row.active),
    [data],
  );

  const openEmployee = () => {
    setFormError(null);
    setResetPassword(false);
    setDraft(blankEmployee());
  };
  const openAccount = () => {
    setFormError(null);
    setResetPassword(false);
    setDraft(blankAccount());
  };
  const openExisting = (row: ManagedWebUser) => {
    setFormError(null);
    setResetPassword(false);
    setDraft({
      id: row.id,
      accountId: row.accountId ?? null,
      employeeId: row.employeeId,
      employeeOnly: row.employeeOnly,
      employeeProfileEditable: row.employeeProfileEditable,
      hasWebAccount: row.hasWebAccount,
      contactNumber: row.contactNumber ?? '',
      loginId: row.loginId,
      name: row.name,
      admin: row.admin,
      active: row.active,
      sections: [...row.sections],
      permissions: row.permissions?.filter((permission) => VALID.has(permission)) ?? [],
      password: '',
      confirm: '',
    });
  };

  const isNew = draft?.id === 0;
  const needsInitialPassword = Boolean(draft && !draft.employeeOnly && !draft.hasWebAccount);
  const passwordRequired = needsInitialPassword || resetPassword;
  const set = (patch: Partial<Draft>) => setDraft((current) => current ? { ...current, ...patch } : current);

  const chooseAccount = (value: string) => {
    const candidate = accountCandidates.find((row) => String(row.accountId) === value);
    if (!candidate) {
      set({ accountId: null, loginId: '', name: '', admin: false, contactNumber: '' });
      return;
    }
    set({
      accountId: candidate.accountId ?? candidate.id,
      employeeProfileEditable: candidate.employeeProfileEditable,
      loginId: candidate.loginId,
      name: candidate.name,
      admin: candidate.admin,
      active: true,
      contactNumber: candidate.contactNumber ?? '',
      sections: [],
      permissions: [],
    });
  };

  const toggleSection = (key: string) => setDraft((current) => {
    if (!current || current.employeeOnly) return current;
    if (current.sections.includes(key)) {
      const removed = new Set([key]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const [dependent, dependencies] of Object.entries(SECTION_DEPENDENCIES)) {
          if (!removed.has(dependent) && dependencies.some((dependency) => removed.has(dependency))) {
            removed.add(dependent);
            changed = true;
          }
        }
      }
      return {
        ...current,
        sections: current.sections.filter((section) => !removed.has(section)),
        permissions: current.permissions.filter((permission) =>
          ![...removed].some((section) => permission.startsWith(`${section}:`)),
        ),
      };
    }
    const needed = new Set<string>();
    const include = (section: string) => {
      if (needed.has(section)) return;
      needed.add(section);
      for (const dependency of SECTION_DEPENDENCIES[section] ?? []) include(dependency);
    };
    include(key);
    return { ...current, sections: [...new Set([...current.sections, ...needed])] };
  });

  const toggleAction = (section: string, action: string) => setDraft((current) => {
    if (!current || current.employeeOnly || isProtectedDelete(section, action)) return current;
    const permission = `${section}:${action}`;
    const permissions = current.permissions.includes(permission)
      ? current.permissions.filter((item) => item !== permission)
      : [...current.permissions, permission];
    return { ...current, permissions };
  });

  const close = () => {
    if (!save.isPending) setDraft(null);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const name = draft.name.trim();
    if (!name || name.length > 200) return setFormError('Name is required (up to 200 characters).');
    if (draft.employeeProfileEditable && (!draft.contactNumber.trim() || draft.contactNumber.trim().length > 30)) {
      return setFormError('Employee contact number is required (up to 30 characters).');
    }
    if (!draft.employeeOnly && !draft.accountId) return setFormError('Select an existing dbo.mUser account.');
    if (!draft.employeeOnly && (!draft.loginId.trim() || draft.loginId.trim().length > 20)) {
      return setFormError('The legacy login ID must contain 1 to 20 characters.');
    }
    if (passwordRequired) {
      if (draft.password.length < 12 || draft.password.length > 256) {
        return setFormError('Password must be 12 to 256 characters.');
      }
      if (draft.password !== draft.confirm) return setFormError('Passwords do not match.');
    }
    setFormError(null);
    save.mutate(
      {
        data: {
          id: draft.id,
          accountId: draft.employeeOnly ? null : draft.accountId,
          employeeOnly: draft.employeeOnly,
          loginId: draft.employeeOnly ? '' : draft.loginId.trim(),
          name,
          admin: draft.admin,
          marketing: true,
          active: draft.active,
          sections: draft.employeeOnly ? [] : ALL.filter((section) => draft.sections.includes(section)),
          permissions: draft.employeeOnly ? [] : draft.permissions.filter((permission) =>
            VALID.has(permission) && draft.sections.includes(permission.split(':')[0]!),
          ),
          contactNumber: draft.contactNumber.trim(),
          ...(passwordRequired ? { password: draft.password } : {}),
        },
      },
      {
        onSuccess: (saved) => {
          void queryClient.invalidateQueries({ queryKey: getListPrismUsersQueryKey() });
          toast({
            title: draft.employeeOnly ? 'Employee saved' : saved.hasWebAccount ? 'Account saved' : 'Sign-in enabled',
            description: draft.employeeOnly
              ? `${saved.name} is listed as an employee without a sign-in.`
              : `${saved.name} uses the existing dbo.mUser account.`,
          });
          setDraft(null);
        },
        onError: (mutationError) => setFormError(errMessage(mutationError)),
      },
    );
  };

  const archiveEmployee = (row: ManagedWebUser) => {
    if (row.employeeId == null) return;
    if (!window.confirm(`Move ${row.name} to Archive? A linked web sign-in will be disabled until restored.`)) return;
    archive.mutate({ data: { id: row.employeeId, operation: 'archive' } }, {
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: getListPrismUsersQueryKey() });
        toast({ title: 'Employee moved to Archive', description: row.name });
      },
      onError: (mutationError) => toast({
        title: 'Employee could not be archived',
        description: errMessage(mutationError),
        variant: 'destructive',
      }),
    });
  };

  return (
    <div className="clients-page h-full overflow-y-auto bg-white text-slate-900">
      <div className="mx-auto max-w-7xl px-4 py-6 md:px-8">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">Users &amp; employees</h1>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
              dbo.mUser supplies account names and AdminFlg. Every employee profile lives in mkt.Employee;
              a profile can have a PRISM sign-in or no credentials.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={openAccount} className="inline-flex items-center gap-2 rounded-lg border bg-card px-4 py-2 text-sm font-semibold hover-elevate" data-testid="button-enable-user">
              <Plus className="h-4 w-4" aria-hidden /> Enable legacy account
            </button>
            <button onClick={openEmployee} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover-elevate active-elevate-2" data-testid="button-new-employee">
              <Plus className="h-4 w-4" aria-hidden /> Add employee only
            </button>
          </div>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
            <input aria-label="Search users and employees" className={cn(inputCls, 'pl-9')} placeholder="Search name or login ID" value={query} onChange={(event) => setQuery(event.target.value)} data-testid="input-search-users" />
          </div>
          <button onClick={() => refetch()} disabled={isFetching} className="inline-flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm font-medium hover-elevate disabled:opacity-60" data-testid="button-refresh-users">
            <RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} aria-hidden /> Refresh
          </button>
        </div>

        {isLoading ? (
          <div className="space-y-2" aria-busy="true" aria-label="Loading users and employees">
            {Array.from({ length: 5 }).map((_, index) => <div key={index} className="h-16 animate-pulse rounded-xl border bg-card" />)}
          </div>
        ) : isError ? (
          <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-5">
            <div className="flex items-center gap-2 font-semibold text-destructive"><AlertTriangle className="h-4 w-4" aria-hidden /> Could not load users or employees</div>
            <p className="text-sm text-muted-foreground">{errMessage(error)}</p>
            <button onClick={() => refetch()} className="rounded-lg border bg-card px-3 py-1.5 text-sm font-medium hover-elevate" data-testid="button-retry-users">Try again</button>
          </div>
        ) : activeRows.length === 0 ? (
          <EmptyState
            icon={<UsersRound className="h-6 w-6" />}
            title={query ? 'No records match your search' : 'No user or employee records'}
            body={query ? 'Try a different name or login ID.' : 'Enable a legacy account or add an employee without credentials.'}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">Existing dbo.mUser accounts and mkt.Employee profiles</caption>
                <thead className="hidden border-b text-left text-xs uppercase tracking-wider text-muted-foreground md:table-header-group">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Person</th>
                    <th className="px-4 py-2.5 font-semibold">Record type</th>
                    <th className="px-4 py-2.5 font-semibold">Access</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {pagination.rows.map((row) => (
                    <tr key={row.id} className="entry-in flex flex-col gap-2 p-4 transition-colors hover:bg-accent/50 md:table-row md:p-0" data-testid={`row-user-${row.id}`}>
                      <td className="md:px-4 md:py-3">
                        <div className="font-semibold" data-testid={`text-user-name-${row.id}`}>{row.name}</div>
                        {row.employeeOnly
                          ? <div className="text-xs text-muted-foreground">No login ID or account credentials</div>
                          : <div className="num text-xs text-muted-foreground">{row.loginId} · dbo.mUser #{row.accountId}</div>}
                        {row.employeeId != null && <div className="text-xs text-muted-foreground">Employee #{row.employeeId} · {row.contactNumber}</div>}
                      </td>
                      <td className="md:px-4 md:py-3">
                        <div className="flex flex-wrap gap-1">
                          {row.employeeOnly && <Chip tone="teal">Employee only</Chip>}
                          {!row.employeeOnly && row.employeeId != null && <Chip tone="teal">Employee with account</Chip>}
                          {!row.employeeOnly && row.employeeId == null && <Chip>Legacy account</Chip>}
                          {row.admin && <Chip tone="primary">Admin · password changes</Chip>}
                        </div>
                      </td>
                      <td className="md:px-4 md:py-3">
                        {row.employeeOnly
                          ? <span className="text-xs text-muted-foreground">Reference only; cannot sign in or be assigned work</span>
                          : row.hasWebAccount
                            ? <div className="flex flex-wrap gap-1">
                              {row.sections.map((section) => <span key={section} className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium">{SECTIONS.find((item) => item.key === section)?.label ?? section}</span>)}
                              {row.sections.length === 0 && <span className="text-xs text-muted-foreground">No sections</span>}
                            </div>
                            : <span className="text-xs text-muted-foreground">Legacy account; PRISM sign-in not set up</span>}
                      </td>
                      <td className="md:px-4 md:py-3">
                        {row.active ? <Chip tone="teal">{row.hasWebAccount || row.employeeOnly ? 'Active' : 'Legacy active'}</Chip> : <Chip tone="red">Inactive</Chip>}
                      </td>
                      <td className="md:px-4 md:py-3 md:text-right">
                        <button onClick={() => openExisting(row)} aria-label={`Edit ${row.name}`} title="Edit" className="inline-flex h-9 w-9 items-center justify-center rounded-lg hover:bg-accent" data-testid={`button-edit-user-${row.id}`}>
                          <img src={editIcon} className="h-4 w-4" alt="" />
                        </button>
                        {row.employeeId != null && <button type="button" disabled={archive.isPending} onClick={() => archiveEmployee(row)} aria-label={`Archive ${row.name}`} title="Archive employee" className="inline-flex h-9 w-9 items-center justify-center rounded-lg hover:bg-destructive/10 disabled:opacity-60" data-testid={`button-delete-employee-${row.id}`}>
                          <img src={deleteIcon} className="h-4 w-4" alt="" />
                        </button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ListPagination
              label="people"
              page={pagination.page}
              pageSize={pagination.pageSize}
              pageSizeOptions={pagination.pageSizeOptions}
              totalCount={pagination.totalCount}
              totalPages={pagination.totalPages}
              onPageChange={pagination.setPage}
              onPageSizeChange={pagination.setPageSize}
              testId="users"
            />
          </>
        )}
      </div>

      <Dialog open={!!draft} onOpenChange={(open) => !open && close()}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-h-[94dvh] overflow-y-auto p-5 sm:max-w-5xl sm:p-8">
          <DialogHeader>
            <DialogTitle>
              {draft?.employeeOnly
                ? isNew ? 'Add employee without an account' : 'Edit employee profile'
                : needsInitialPassword ? 'Enable an existing account' : 'Edit account access'}
            </DialogTitle>
            <DialogDescription>
              {draft?.employeeOnly
                ? 'This employee is stored only in mkt.Employee. They will not have credentials or appear in account-required assignments.'
                : 'Account identity and AdminFlg come from dbo.mUser. PRISM stores a separate hashed web password and section permissions.'}
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <form onSubmit={submit} className="space-y-5" noValidate>
              {!draft.employeeOnly && isNew && (
                <label className="block text-sm">
                  <span className="mb-1 block font-medium">Existing dbo.mUser account <span className="text-destructive">*</span></span>
                  <select
                    className={inputCls}
                    value={draft.accountId == null ? '' : String(draft.accountId)}
                    onChange={(event) => chooseAccount(event.target.value)}
                    required
                    data-testid="select-legacy-user-account"
                  >
                    <option value="">Select a legacy account</option>
                    {accountCandidates.map((candidate) => (
                      <option key={candidate.accountId} value={candidate.accountId ?? ''}>
                        {candidate.name} · {candidate.loginId} · #{candidate.accountId}
                      </option>
                    ))}
                  </select>
                  {accountCandidates.length === 0 && <span className="mt-1 block text-xs text-muted-foreground">No active dbo.mUser accounts are available without a PRISM sign-in.</span>}
                </label>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                {!draft.employeeOnly && (
                  <label className="block text-sm">
                    <span className="mb-1 block font-medium">Legacy login ID</span>
                    <input className={cn(inputCls, 'num')} value={draft.loginId} maxLength={20} readOnly />
                  </label>
                )}
                <label className="block text-sm">
                  <span className="mb-1 block font-medium">{draft.employeeOnly ? 'Employee name' : 'Name from dbo.mUser'} <span className="text-destructive">*</span></span>
                  <input className={inputCls} value={draft.name} maxLength={200} required readOnly={!draft.employeeOnly} onChange={(event) => set({ name: event.target.value })} data-testid="input-user-name" />
                </label>
                <label className="block text-sm sm:col-span-2">
                  <span className="mb-1 block font-medium">Employee contact number {draft.employeeProfileEditable && <span className="text-destructive">*</span>}</span>
                  <input type="tel" className={inputCls} value={draft.contactNumber} maxLength={30} required={draft.employeeProfileEditable} disabled={!draft.employeeProfileEditable} onChange={(event) => set({ contactNumber: event.target.value })} data-testid="input-employee-contact" />
                </label>
                {!draft.employeeProfileEditable && <p className="text-xs text-muted-foreground sm:col-span-2">Another manager owns this employee profile. You can change account access, but not their employee details.</p>}
              </div>

              {draft.employeeOnly ? (
                <div className="rounded-lg border bg-muted/40 p-4 text-sm">
                  <p className="font-semibold">No account credentials</p>
                  <p className="mt-1 text-muted-foreground">This employee can appear in reference-only employee lists. Account assignment options will continue to require an active PRISM sign-in.</p>
                </div>
              ) : (
                <>
                  <fieldset className="space-y-2">
                    <legend className="mb-1 text-sm font-medium">Account status</legend>
                    {draft.admin && <p className="text-xs text-muted-foreground">AdminFlg is Y in dbo.mUser. It grants password-change authority only; section permissions below control app access.</p>}
                    <label className="flex cursor-pointer items-start gap-3 rounded-lg border p-4 hover-elevate">
                      <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" checked={draft.active} onChange={(event) => set({ active: event.target.checked })} data-testid="checkbox-user-active" />
                      <span className="block text-sm font-semibold">Allow PRISM sign-in</span>
                    </label>
                  </fieldset>

                  <fieldset>
                    <legend className="mb-1 flex items-center gap-1.5 text-sm font-medium"><ShieldCheck className="h-4 w-4 text-primary" aria-hidden /> Section permissions</legend>
                    <p className="mb-2 text-xs text-muted-foreground">AdminFlg does not grant any sections or actions.</p>
                    <ul className="divide-y overflow-hidden rounded-lg border" role="list">
                      {SECTIONS.map((section) => {
                        const enabled = draft.sections.includes(section.key);
                        return (
                          <li key={section.key} className={cn('px-4 py-3 transition-colors', enabled ? 'bg-accent/60' : 'bg-card')} data-testid={`tree-section-${section.key}`}>
                            <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
                              <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={enabled} onChange={() => toggleSection(section.key)} data-testid={`checkbox-section-${section.key}`} />
                              {section.label}
                              <span className="ml-auto text-[11px] font-medium text-muted-foreground">{enabled ? 'View' : 'No access'}</span>
                            </label>
                            {enabled && (
                              <div className="ml-[7px] mt-1.5 flex flex-wrap gap-1.5 border-l-2 border-primary/30 pl-4" role="group" aria-label={`${section.label} actions`}>
                                {ACTIONS.map((action) => {
                                  const protectedDelete = isProtectedDelete(section.key, action);
                                  const hasPermission = draft.permissions.includes(`${section.key}:${action}`);
                                  const reason = section.key === 'workspace'
                                    ? 'Conversation history is retained and cannot be deleted.'
                                    : 'User accounts are deactivated to preserve audit history.';
                                  return (
                                    <label key={action} title={protectedDelete ? reason : undefined} className={cn(
                                      'flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium',
                                      protectedDelete ? 'cursor-not-allowed bg-muted/50 text-muted-foreground/70' : 'cursor-pointer bg-card',
                                      hasPermission && 'border-primary/40 text-accent-foreground',
                                    )}>
                                      <input type="checkbox" disabled={protectedDelete} className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" checked={hasPermission} onChange={() => toggleAction(section.key, action)} data-testid={`checkbox-perm-${section.key}-${action}`} />
                                      {ACTION_LABEL[action]}{protectedDelete && <span className="text-[10px]">Protected</span>}
                                    </label>
                                  );
                                })}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </fieldset>
                </>
              )}

              {!draft.employeeOnly && !needsInitialPassword && !resetPassword && currentUser?.AdminFlg === 'Y' && (
                <button type="button" onClick={() => setResetPassword(true)} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium hover-elevate" data-testid="button-reset-password">
                  <KeyRound className="h-4 w-4" aria-hidden /> Change PRISM password
                </button>
              )}

              {passwordRequired && (
                <fieldset className="rounded-lg border bg-muted/40 p-3">
                  <legend className="flex items-center gap-2 px-1 text-sm font-medium">
                    {needsInitialPassword ? 'Initial PRISM password' : 'New PRISM password'}
                    {!needsInitialPassword && <button type="button" onClick={() => { setResetPassword(false); set({ password: '', confirm: '' }); }} aria-label="Cancel password change" className="rounded p-0.5 text-muted-foreground hover:text-foreground"><X className="h-3.5 w-3.5" /></button>}
                  </legend>
                  <p className="mb-2 text-xs text-muted-foreground">This password is stored as a hash in PRB_WebLogin, not in dbo.mUser.UserPwd.</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm">
                      <span className="mb-1 block text-xs text-muted-foreground">At least 12 characters</span>
                      <input type="password" autoComplete="new-password" className={inputCls} value={draft.password} minLength={12} maxLength={256} onChange={(event) => set({ password: event.target.value })} data-testid="input-user-password" />
                    </label>
                    <label className="block text-sm">
                      <span className="mb-1 block text-xs text-muted-foreground">Confirm</span>
                      <input type="password" autoComplete="new-password" className={inputCls} value={draft.confirm} maxLength={256} onChange={(event) => set({ confirm: event.target.value })} data-testid="input-user-password-confirm" />
                    </label>
                  </div>
                </fieldset>
              )}

              {formError && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive" data-testid="text-user-form-error">{formError}</p>}
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={close} disabled={save.isPending} className="rounded-lg border px-4 py-2 text-sm font-medium hover-elevate disabled:opacity-60" data-testid="button-cancel-user">Cancel</button>
                <button type="submit" disabled={save.isPending || (!draft.employeeOnly && isNew && accountCandidates.length === 0)} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover-elevate disabled:opacity-60" data-testid="button-save-user">
                  {save.isPending && <RefreshCw className="h-4 w-4 animate-spin" aria-hidden />}
                  {save.isPending ? 'Saving' : draft.employeeOnly ? isNew ? 'Add employee' : 'Save employee' : needsInitialPassword ? 'Enable sign-in' : 'Save account'}
                </button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
