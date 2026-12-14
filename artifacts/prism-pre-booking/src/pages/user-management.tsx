import { useMemo, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Info, KeyRound, Pencil, Plus, RefreshCw, Search, ShieldCheck, UsersRound, X } from 'lucide-react';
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

const SECTIONS = [
  { key: 'workspace', label: 'Workspace' },
  { key: 'enquiries', label: 'Enquiries' },
  { key: 'quotes', label: 'Quotes' },
  { key: 'clients', label: 'Clients' },
  { key: 'contacts', label: 'Contacts' },
  { key: 'projects', label: 'Projects' },
  { key: 'users', label: 'Users' },
] as const;
const ALL = SECTIONS.map((s) => s.key) as string[];
const MARKETING_DEFAULT = ALL.filter((s) => s !== 'users');
const ACTIONS = ['create', 'edit', 'delete'] as const;
const SECTION_DEPENDENCIES: Record<string, string[]> = {
  contacts: ['clients'],
  projects: ['clients', 'contacts'],
  workspace: ['clients', 'contacts'],
  enquiries: ['workspace'],
  quotes: ['workspace'],
};
const ACTION_LABEL: Record<string, string> = { create: 'Create', edit: 'Edit', delete: 'Delete' };
const isProtectedDelete = (section: string, action: string) => action === 'delete' && (section === 'workspace' || section === 'users');
const allPerms = (sections: string[]) => sections.flatMap((s) => ACTIONS.filter((a) => !isProtectedDelete(s, a)).map((a) => `${s}:${a}`));
const marketingPerms = (sections: string[]) => sections.flatMap((s) => [`${s}:create`, `${s}:edit`]);
const permsFor = (sections: string[], admin: boolean, marketing: boolean) => admin ? allPerms(sections) : marketing ? marketingPerms(sections) : [];
const VALID = new Set(ALL.flatMap((s) => ACTIONS.filter((a) => !isProtectedDelete(s, a)).map((a) => `${s}:${a}`)));

type Draft = { id: number; employeeId?: number; contactNumber: string; loginId: string; name: string; admin: boolean; marketing: boolean; active: boolean; sections: string[]; permissions: string[]; legacy: boolean; password: string; confirm: string };

const blank = (): Draft => ({ id: 0, contactNumber: '', loginId: '', name: '', admin: false, marketing: true, active: true, sections: [...MARKETING_DEFAULT], permissions: marketingPerms(MARKETING_DEFAULT), legacy: false, password: '', confirm: '' });

function errMessage(e: unknown): string {
  if (e && typeof e === 'object') {
    const d = (e as { data?: unknown }).data;
    if (d && typeof d === 'object' && 'error' in d && typeof (d as { error: unknown }).error === 'string') return (d as { error: string }).error;
    if ('message' in e && typeof (e as { message: unknown }).message === 'string') return (e as { message: string }).message;
  }
  return 'Something went wrong.';
}

export default function UserManagement() {
  const qc = useQueryClient();
  const { user: currentUser } = useAuth();
  const { toast } = useToast();
  const { data, isLoading, isError, error, refetch, isFetching } = useListPrismUsers({
    query: { queryKey: [...getListPrismUsersQueryKey(), currentUser?.UserId, currentUser?.CompanyId] },
  });
  const save = useSavePrismUser();
  const archive = useArchivePrismEmployee();
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [resetPw, setResetPw] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const rows = useMemo(() => {
    const t = query.trim().toLowerCase();
    return (data ?? []).filter((u) => !u.employeeArchived && (!t || u.name.toLowerCase().includes(t) || u.loginId.toLowerCase().includes(t))).sort((a, b) => a.name.localeCompare(b.name));
  }, [data, query]);

  const migrationMissing = (data ?? []).some((u) => !u.permissions);
  const open = (u?: ManagedWebUser) => {
    setFormError(null);
    setResetPw(false);
    setDraft(u ? { id: u.id, employeeId: u.employeeId, contactNumber: u.contactNumber ?? '', loginId: u.loginId, name: u.name, admin: u.admin, marketing: u.marketing, active: u.active, sections: [...u.sections], permissions: u.permissions ? u.permissions.filter((p) => VALID.has(p)) : [], legacy: !u.permissions, password: '', confirm: '' } : { ...blank(), legacy: migrationMissing });
  };
  const close = () => { if (!save.isPending) setDraft(null); };
  const isNew = draft?.id === 0;
  const needPw = isNew || resetPw;

  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const toggleSection = (key: string) => setDraft((d) => {
    if (!d) return d;
    if (d.sections.includes(key)) {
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
      return { ...d, sections: d.sections.filter((s) => !removed.has(s)), permissions: d.permissions.filter((p) => ![...removed].some((section) => p.startsWith(`${section}:`))) };
    }
    const needed = new Set<string>();
    const include = (section: string) => {
      if (needed.has(section)) return;
      needed.add(section);
      for (const dependency of SECTION_DEPENDENCIES[section] ?? []) include(dependency);
    };
    include(key);
    const added = [...needed].filter((section) => !d.sections.includes(section));
    const grantedActions = added.filter((section) => section === key || section === 'workspace' && (key === 'enquiries' || key === 'quotes'));
    const add = grantedActions.flatMap((section) => permsFor([section], d.admin, d.marketing));
    const permissions = [...d.permissions, ...add];
    if (key === 'contacts' && (permissions.includes('contacts:create') || permissions.includes('contacts:edit'))) permissions.push('clients:edit');
    return { ...d, sections: [...d.sections, ...added], permissions: Array.from(new Set(permissions)) };
  });
  const toggleAction = (key: string, action: string) => setDraft((d) => {
    if (!d) return d;
    if (isProtectedDelete(key, action) || (d.admin && action === 'delete')) return d;
    const p = `${key}:${action}`;
    const disabling = d.permissions.includes(p);
    let permissions = disabling ? d.permissions.filter((x) => x !== p) : [...d.permissions, p];
    if (key === 'clients' && action === 'edit' && disabling) {
      permissions = permissions.filter((x) => x !== 'contacts:create' && x !== 'contacts:edit');
    }
    if (key === 'contacts' && ['create', 'edit'].includes(action) && !disabling) {
      permissions = [...permissions, 'clients:edit'];
    }
    return { ...d, permissions: Array.from(new Set(permissions)) };
  });
  const setAdmin = (v: boolean) => setDraft((d) => {
    if (!d) return d;
    const sections = v ? [...ALL] : [...MARKETING_DEFAULT];
    return { ...d, admin: v, marketing: !v, sections, permissions: permsFor(sections, v, !v) };
  });
  const setMarketing = (v: boolean) => setDraft((d) => {
    if (!d) return d;
    const sections = v ? [...MARKETING_DEFAULT] : [...ALL];
    return { ...d, marketing: v, admin: !v, sections, permissions: permsFor(sections, !v, v) };
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const loginId = draft.loginId.trim();
    const name = draft.name.trim();
    if (!loginId || loginId.length > 80) return setFormError('Login ID is required (up to 80 characters).');
    if (!name || name.length > 200) return setFormError('Name is required (up to 200 characters).');
    if ((isNew && draft.marketing || draft.employeeId) && !draft.contactNumber.trim()) return setFormError('Employee contact number is required.');
    if (needPw) {
      if (draft.password.length < 12 || draft.password.length > 256) return setFormError('Password must be 12 to 256 characters.');
      if (draft.password !== draft.confirm) return setFormError('Passwords do not match.');
    }
    setFormError(null);
    save.mutate(
      { data: { id: draft.id, loginId, name, admin: draft.admin, marketing: draft.marketing, active: draft.active, sections: ALL.filter((s) => draft.sections.includes(s)), ...((isNew && draft.marketing || draft.employeeId) ? { contactNumber: draft.contactNumber.trim() } : {}), ...(draft.legacy ? {} : { permissions: draft.permissions.filter((p) => VALID.has(p) && draft.sections.includes(p.split(':')[0])) }), ...(needPw ? { password: draft.password } : {}) } },
      {
        onSuccess: (u) => {
          qc.invalidateQueries({ queryKey: getListPrismUsersQueryKey() });
          toast({ title: isNew ? 'User created' : 'User updated', description: `${u.name} (${u.loginId}) saved.` });
          setDraft(null);
        },
        onError: (err) => setFormError(errMessage(err)),
      },
    );
  };

  const archiveEmployee = (user: ManagedWebUser) => {
    if (!window.confirm(`Move ${user.name} to Archive? Their sign-in will be disabled until restored.`)) return;
    archive.mutate({ data: { id: user.id, operation: 'archive' } }, {
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: getListPrismUsersQueryKey() });
        toast({ title: 'Employee moved to Archive', description: user.name });
      },
      onError: (err) => toast({ title: 'Employee could not be archived', description: errMessage(err), variant: 'destructive' }),
    });
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-7xl px-4 py-6 md:px-8">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Administration</div>
            <h1 className="text-2xl font-extrabold tracking-tight">Users</h1>
            <p className="mt-1 text-sm text-muted-foreground">Manage web sign-ins and employees you created. Existing users remain unchanged.</p>
          </div>
          <button onClick={() => open()} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover-elevate active-elevate-2" data-testid="button-new-user">
            <Plus className="h-4 w-4" aria-hidden /> New user
          </button>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
            <input aria-label="Search users" className={cn(inputCls, 'pl-9')} placeholder="Search name or login ID" value={query} onChange={(e) => setQuery(e.target.value)} data-testid="input-search-users" />
          </div>
          <button onClick={() => refetch()} disabled={isFetching} className="inline-flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm font-medium hover-elevate disabled:opacity-60" data-testid="button-refresh-users">
            <RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} aria-hidden /> Refresh
          </button>
        </div>

        {isLoading ? (
          <div className="space-y-2" aria-busy="true" aria-label="Loading users">
            {Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-16 animate-pulse rounded-xl border bg-card" />)}
          </div>
        ) : isError ? (
          <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-5">
            <div className="flex items-center gap-2 font-semibold text-destructive"><AlertTriangle className="h-4 w-4" aria-hidden /> Could not load users</div>
            <p className="text-sm text-muted-foreground">{errMessage(error)}</p>
            <button onClick={() => refetch()} className="rounded-lg border bg-card px-3 py-1.5 text-sm font-medium hover-elevate" data-testid="button-retry-users">Try again</button>
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<UsersRound className="h-6 w-6" />}
            title={query ? 'No users match your search' : 'No web users yet'}
            body={query ? 'Try a different name or login ID.' : 'Create the first account to give a colleague access.'}
            action={!query ? <button onClick={() => open()} className="rounded-lg bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground">New user</button> : undefined}
          />
        ) : (
          <div className="overflow-hidden rounded-xl border bg-card">
            <table className="w-full text-sm">
              <caption className="sr-only">Web users and section access</caption>
              <thead className="hidden border-b bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground md:table-header-group">
                <tr><th className="px-4 py-2.5 font-semibold">User</th><th className="px-4 py-2.5 font-semibold">Role</th><th className="px-4 py-2.5 font-semibold">Sections</th><th className="px-4 py-2.5 font-semibold">Status</th><th className="px-4 py-2.5"><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((u) => (
                  <tr key={u.id} className="entry-in flex flex-col gap-2 p-4 md:table-row md:p-0" data-testid={`row-user-${u.id}`}>
                    <td className="md:px-4 md:py-3">
                      <div className="font-semibold" data-testid={`text-user-name-${u.id}`}>{u.name}</div>
                      <div className="num text-xs text-muted-foreground">{u.loginId}</div>
                      {u.employeeId != null && <div className="text-xs text-muted-foreground">Employee ID: {u.employeeId} · {u.contactNumber}</div>}
                    </td>
                    <td className="md:px-4 md:py-3"><div className="flex flex-wrap gap-1">{u.admin && <Chip tone="primary"><span>Management</span><span className="text-[9px] font-medium opacity-75">Admin</span></Chip>}{u.marketing && <Chip tone="teal">{u.employeeId ? 'Employee' : 'Existing user'}</Chip>}{!u.admin && !u.marketing && <Chip>Standard</Chip>}</div></td>
                    <td className="md:px-4 md:py-3">
                      <div className="flex flex-wrap gap-1" aria-label={`Sections: ${u.sections.join(', ') || 'none'}`}>
                        {u.sections.length === 0 ? <span className="text-xs text-muted-foreground">No access</span> : SECTIONS.filter((s) => u.sections.includes(s.key)).map((s) => <span key={s.key} className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium">{s.label}</span>)}
                      </div>
                    </td>
                    <td className="md:px-4 md:py-3">{u.active ? <Chip tone="teal">Active</Chip> : <Chip tone="red">Inactive</Chip>}</td>
                    <td className="md:px-4 md:py-3 md:text-right">
                      {(!u.admin || u.id === currentUser?.UserId) && <button onClick={() => open(u)} aria-label={`Edit ${u.name}`} className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium hover-elevate" data-testid={`button-edit-user-${u.id}`}>
                        <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
                      </button>}
                      {u.employeeId != null && <button type="button" disabled={archive.isPending} onClick={() => archiveEmployee(u)} aria-label={`Delete ${u.name}`} className="ml-2 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium text-destructive hover-elevate disabled:opacity-60" data-testid={`button-delete-employee-${u.id}`}>Delete</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Dialog open={!!draft} onOpenChange={(o) => !o && close()}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-h-[94dvh] overflow-y-auto p-5 sm:max-w-5xl sm:p-8">
          <DialogHeader>
            <DialogTitle>{isNew ? 'New user' : 'Edit user'}</DialogTitle>
            <DialogDescription>{isNew ? 'Set up sign-in details and section access.' : 'Passwords are never shown. Use reset to set a new one.'}</DialogDescription>
          </DialogHeader>
          {draft && (
            <form onSubmit={submit} className="space-y-5" noValidate>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm"><span className="mb-1 block font-medium">Login ID <span className="text-destructive">*</span></span>
                  <input className={cn(inputCls, 'num')} value={draft.loginId} maxLength={80} required autoComplete="off" onChange={(e) => set({ loginId: e.target.value })} data-testid="input-user-login" />
                </label>
                <label className="block text-sm"><span className="mb-1 block font-medium">{(isNew && draft.marketing) || draft.employeeId ? 'Employee name' : 'Name'} <span className="text-destructive">*</span></span>
                  <input className={inputCls} value={draft.name} maxLength={200} required onChange={(e) => set({ name: e.target.value })} data-testid="input-user-name" />
                </label>
                {((isNew && draft.marketing) || draft.employeeId) && <label className="block text-sm sm:col-span-2"><span className="mb-1 block font-medium">Employee contact number <span className="text-destructive">*</span></span>
                  <input type="tel" className={inputCls} value={draft.contactNumber} maxLength={30} required onChange={(e) => set({ contactNumber: e.target.value })} data-testid="input-employee-contact" />
                  <span className="mt-1 block text-xs text-muted-foreground">{draft.employeeId ? `Employee ID: ${draft.employeeId}` : 'An employee ID is assigned automatically when saved.'}</span>
                </label>}
              </div>

              <fieldset className="space-y-2">
                <legend className="mb-1 text-sm font-medium">Role and status</legend>
                {([
                  ['admin', 'Management', 'Defaults to every section and action. Choices stay editable.', draft.admin, setAdmin],
                  ['marketing', 'Employee', 'A user who can own enquiries. Employee and management roles are separate.', draft.marketing, setMarketing],
                  ['active', 'Active', 'Inactive users cannot sign in.', draft.active, (v: boolean) => set({ active: v })],
                ] as const).map(([k, label, hint, val, fn]) => (
                  <label key={k} className="flex cursor-pointer items-start gap-3 rounded-lg border p-4 hover-elevate">
                    <input type="checkbox" disabled={!isNew && (k === 'admin' || k === 'marketing')} className="mt-0.5 h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" checked={val} onChange={(e) => fn(e.target.checked)} data-testid={`checkbox-user-${k}`} />
                    <span><span className="block text-sm font-semibold">{label}{k === 'admin' && <span className="ml-1 text-[10px] font-medium text-muted-foreground">Admin</span>}</span><span className="block text-xs text-muted-foreground">{hint}</span></span>
                  </label>
                ))}
              </fieldset>

              <fieldset>
                <legend className="mb-1 flex items-center gap-1.5 text-sm font-medium"><ShieldCheck className="h-4 w-4 text-primary" aria-hidden /> Section permissions</legend>
                <p className="mb-2 text-xs text-muted-foreground">Enabling a section grants view. Choose what else this person can do inside it. Workspace history is retained; user accounts are deactivated rather than deleted.</p>
                <p className="mb-2 text-xs text-muted-foreground">Related access is added automatically: Contacts needs Clients; Projects and Workspace need Clients and Contacts; Enquiries and Quotes also need Workspace.</p>
                {draft.legacy && (
                  <div role="note" className="mb-2 flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200" data-testid="notice-permissions-premigration">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span><span className="font-semibold">Action permissions require the permissions migration.</span> It is not installed, so only section access is saved for this account. Create, edit and delete choices are unavailable until the migration runs.</span>
                  </div>
                )}
                <ul className="divide-y overflow-hidden rounded-lg border" role="list">
                  {SECTIONS.map((s) => {
                    const on = draft.sections.includes(s.key);
                    return (
                    <li key={s.key} className={cn('px-4 py-3 transition-colors', on ? 'bg-accent/60' : 'bg-card')} data-testid={`tree-section-${s.key}`}>
                        <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
                          <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={on} onChange={() => toggleSection(s.key)} data-testid={`checkbox-section-${s.key}`} />
                          {s.label}
                          <span className="ml-auto text-[11px] font-medium text-muted-foreground">{on ? 'View' : 'No access'}</span>
                        </label>
                        {on && !draft.legacy && (
                          <div className="panel-in ml-[7px] mt-1.5 flex flex-wrap gap-1.5 border-l-2 border-primary/30 pl-4" role="group" aria-label={`${s.label} actions`}>
                            {ACTIONS.map((a) => {
                              const has = draft.permissions.includes(`${s.key}:${a}`);
                              const protectedDelete = isProtectedDelete(s.key, a);
                              const protectedReason = s.key === 'workspace' ? 'Conversation history is retained and cannot be deleted.' : 'User accounts are deactivated to preserve their audit history.';
                              const adminDelete = draft.admin && a === 'delete' && !protectedDelete;
                              const disabled = protectedDelete || adminDelete;
                              return (
                                <label key={a} title={protectedDelete ? protectedReason : adminDelete ? 'Management users (Admin) have permanent-delete access in this section.' : undefined} className={cn('flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium', disabled ? 'cursor-not-allowed bg-muted/50 text-muted-foreground/70' : 'cursor-pointer', (has || adminDelete) && !protectedDelete ? 'border-primary/40 bg-card text-accent-foreground' : 'bg-card/60 text-muted-foreground')}>
                                  <input type="checkbox" disabled={disabled} className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" checked={(has || adminDelete) && !protectedDelete} onChange={() => toggleAction(s.key, a)} data-testid={`checkbox-perm-${s.key}-${a}`} />
                                  {ACTION_LABEL[a]}{(protectedDelete || adminDelete) && <span className="text-[10px]">{adminDelete ? 'Management' : 'Protected'}</span>}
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

              {!isNew && !resetPw ? (
                <button type="button" onClick={() => setResetPw(true)} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium hover-elevate" data-testid="button-reset-password">
                  <KeyRound className="h-4 w-4" aria-hidden /> Reset password
                </button>
              ) : (
                <fieldset className="rounded-lg border bg-muted/40 p-3">
                  <legend className="flex items-center gap-2 px-1 text-sm font-medium">{isNew ? 'Password' : 'New password'}
                    {!isNew && <button type="button" onClick={() => { setResetPw(false); set({ password: '', confirm: '' }); }} aria-label="Cancel password reset" className="rounded p-0.5 text-muted-foreground hover:text-foreground"><X className="h-3.5 w-3.5" /></button>}
                  </legend>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm"><span className="mb-1 block text-xs text-muted-foreground">At least 12 characters</span>
                      <input type="password" autoComplete="new-password" className={inputCls} value={draft.password} minLength={12} maxLength={256} onChange={(e) => set({ password: e.target.value })} data-testid="input-user-password" />
                    </label>
                    <label className="block text-sm"><span className="mb-1 block text-xs text-muted-foreground">Confirm</span>
                      <input type="password" autoComplete="new-password" className={inputCls} value={draft.confirm} maxLength={256} onChange={(e) => set({ confirm: e.target.value })} data-testid="input-user-password-confirm" />
                    </label>
                  </div>
                </fieldset>
              )}

              {formError && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive" data-testid="text-user-form-error">{formError}</p>}

              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={close} disabled={save.isPending} className="rounded-lg border px-4 py-2 text-sm font-medium hover-elevate disabled:opacity-60" data-testid="button-cancel-user">Cancel</button>
                <button type="submit" disabled={save.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover-elevate disabled:opacity-60" data-testid="button-save-user">
                  {save.isPending && <RefreshCw className="h-4 w-4 animate-spin" aria-hidden />}
                  {save.isPending ? 'Saving' : isNew ? 'Create user' : 'Save changes'}
                </button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
