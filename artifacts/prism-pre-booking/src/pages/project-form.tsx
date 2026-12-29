import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams, useSearch } from 'wouter';
import { ArrowLeft, ArrowRight, Info, Lock, MessagesSquare, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { AuditFooter, Chip, EditableList, EmptyState, FieldLabel, NativeSelect, SectionCard, TextField, YNToggle, inputCls } from '@/components/common';
import { CustomerPicker } from '@/components/customer-picker';
import { QuickClientDialog } from '@/components/quick-client-dialog';
import { ProjectQuoteHistory } from '@/components/project-quote-history';
import { useAuth, useDb, useUi } from '@/mock/store';
import { canPerformAction, isArchivedRecord, MKT_STATUSES, entryFlags, mktToDesktop, service, type Project, type ProjectLink } from '@/mock/live-data';
import { blankProject } from '@/lib/blank';
import { fmtINR } from '@/lib/format';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

const TABS = ['Basic', 'Marketing', 'Estimates & Quotes', 'Roles', 'Credits & Links'] as const;
type Tab = (typeof TABS)[number];

export default function ProjectForm() {
  const params = useParams<{ id?: string }>();
  const search = new URLSearchParams(useSearch());
  const isNew = !params.id || params.id === 'new';
  const id = isNew ? 0 : Number(params.id);
  const db = useDb();
  const { user: authUser } = useAuth();
  const ui = useUi();
  const [, navigate] = useLocation();
  const existing = db.projects.find((p) => p.ProjId === id);
  const studioAccounts = db.users;
  const studioAccountIdsKey = studioAccounts.map((user) => user.UserId).join(',');
  const signedInUser = db.users.find((user) => user.UserId === authUser?.UserId);
  const canManageTeam = canPerformAction('users', 'edit');
  const isEmployee = !canManageTeam && signedInUser?.EmployeeId != null;
  const employeeOptions = db.users.filter((user) =>
    user.EmployeeId != null
    && (canManageTeam
      ? user.OwnerAdminUserId === authUser?.UserId
      : signedInUser?.OwnerAdminUserId != null && user.OwnerAdminUserId === signedInUser.OwnerAdminUserId),
  );
  const defaultStudioInCharge = canManageTeam
    ? authUser?.UserId ?? studioAccounts[0]?.UserId ?? 0
    : signedInUser?.OwnerAdminUserId ?? authUser?.UserId ?? studioAccounts[0]?.UserId ?? 0;
  const blockedByArchive = !isNew && isArchivedRecord('project', id);
  const canSave = canPerformAction('projects', isNew ? 'create' : 'edit') && !blockedByArchive;
  const start = existing ?? {
    ...blankProject(Number(search.get('cust')) || 0, defaultStudioInCharge),
    fkProjectInChargeUserId: isEmployee ? authUser?.UserId ?? null : null,
  };
  const [p, setP] = useState<Project>(start);
  const initial = useRef(JSON.stringify(start));
  const [tab, setTab] = useState<Tab>('Basic');
  const [tried, setTried] = useState(false);
  const [quick, setQuick] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const savedStatus = existing?.fkProjStatusId === 'Closed'
    ? 'Closed'
    : existing?.fkProjStatusId && ['Complete', 'ProfInv', 'Invoice', 'Paid'].includes(existing.fkProjStatusId)
      ? 'Work Done'
      : existing?.MktStatus;
  const lockIndex = savedStatus ? MKT_STATUSES.indexOf(savedStatus) : -1;
  const locked = lockIndex >= 1;
  const completed = lockIndex >= 3;
  const lockReason = completed
    ? 'This project is completed. Project details, estimates and roles are locked for everyone.'
    : 'This project is confirmed. Project details, estimates and roles are locked for everyone.';
  const dirty = JSON.stringify(p) !== initial.current;
  useEffect(() => {
    if (locked || !studioAccounts.length || studioAccounts.some((account) => account.UserId === p.fkInChargeUserId)) return;
    const nextStudioId = defaultStudioInCharge || studioAccounts[0].UserId;
    setP((current) => {
      if (studioAccounts.some((account) => account.UserId === current.fkInChargeUserId)) return current;
      const next = { ...current, fkInChargeUserId: nextStudioId };
      if (isNew && !current.ProjName.trim()) initial.current = JSON.stringify(next);
      return next;
    });
  }, [defaultStudioInCharge, isNew, locked, p.fkInChargeUserId, studioAccountIdsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    ui.setDirty(dirty);
  }, [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => ui.setDirty(false), []); // eslint-disable-line react-hooks/exhaustive-deps

  const set = <K extends keyof Project>(k: K, v: Project[K]) => {
    if (locked && !['Credits', 'Links', 'MktStatus'].includes(k)) {
      toast({ title: 'Field locked', description: lockReason });
      return;
    }
    setP((x) => ({ ...x, [k]: v }));
  };
  const contacts = db.contacts.filter((c) => c.fkCustId === p.fkCustId);
  const errs = {
    fkCustId: !p.fkCustId ? 'Customer is required' : '',
    ProjName: !p.ProjName.trim() ? 'Project Name is required' : p.ProjName.length > 30 ? 'Max 30 characters' : '',
    ProjAlias: !p.ProjAlias.trim() ? 'Short Name is required' : p.ProjAlias.length > 15 ? 'Max 15 characters' : '',
    ProjType: !p.ProjType ? 'Required' : p.ProjType.length > 10 ? 'Maximum 10 characters' : '',
    Notes: p.Notes.length > 500 ? 'Max 500' : '',
  };
  const hasErr = Object.values(errs).some(Boolean);
  const save = async () => {
    setTried(true);
    if (hasErr) {
      setTab('Basic');
      toast({ title: 'Please fix the Basic tab', variant: 'destructive' });
      return;
    }
    if (isNew && isEmployee && p.fkProjectInChargeUserId === null) {
      setTried(true);
      setTab('Marketing');
      toast({ title: 'Choose a Project In-charge employee', variant: 'destructive' });
      return;
    }
    try {
      const saved = await service.saveProject({
        ...p,
        DealHrs: isNew ? 0 : p.DealHrs,
        DealMin: isNew ? 0 : p.DealMin,
        FullProjName: isNew ? p.ProjName.trim() : (p.FullProjName || p.ProjName),
      });
      initial.current = JSON.stringify(saved);
      setP(saved);
      ui.setDirty(false);
      toast({ title: isNew ? 'Project created' : 'Project saved', description: saved.ProjName });
      if (isNew) navigate(`/projects/${saved.ProjId}`, { replace: true });
    } catch (error) {
      toast({ title: 'Project could not be saved', description: error instanceof Error ? error.message : 'Check your connection and try again.', variant: 'destructive' });
    }
  };
  const cancel = () => (dirty ? setConfirmLeave(true) : navigate('/projects'));
  const balance = (Number(p.DiscountToAdjust) || 0) - (Number(p.DiscountAdjusted) || 0);
  const nid = () => Date.now() + Math.floor(Math.random() * 1000);
  const enquiry = db.enquiries.find((e) => e.EnquiryId === p.fkEnquiryId);
  const selectableEnquiries = db.enquiries.filter((item) =>
    item.fkCustId === p.fkCustId
    && item.Stage !== 'Won'
    && (item.fkProjId === null || item.fkProjId === p.ProjId)
    && !db.projects.some((project) => project.ProjId !== p.ProjId && project.fkEnquiryId === item.EnquiryId),
  );
  const tabIdx = TABS.indexOf(tab);

  if (!isNew && !existing) return <EmptyState icon={<Info className="h-5 w-5" />} title="Project not found" action={<Button onClick={() => navigate('/projects')}>Back to Projects</Button>} />;

  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 overflow-y-auto">
        <form
          className="mx-auto max-w-5xl space-y-5 px-4 py-6 md:px-8"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          onKeyDown={(e) => e.key === 'Escape' && cancel()}
        >
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={cancel} className="flex h-9 w-9 items-center justify-center rounded-lg border bg-card hover:bg-muted" data-testid="button-back">
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-2xl font-extrabold tracking-tight">{isNew ? 'New Project' : p.ProjName}</h1>
            </div>
            <Chip tone={p.fkProjStatusId ? 'primary' : 'muted'}>Desktop status: {mktToDesktop(p.MktStatus) ?? 'none'}</Chip>
          </div>
          {blockedByArchive && <div role="note" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">This project is in Archive. Restore it before editing.</div>}
          <div role="note" data-testid="project-lock-notice" className={cn('rounded-lg border px-3 py-3 text-xs leading-5', locked ? 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200' : 'border-primary/20 bg-accent text-accent-foreground')}>
            {locked ? <><strong>Locked:</strong> {lockReason} <strong>Editable:</strong> Credits and links{canSave ? '' : ' (project edit permission is required)'}. Status may move forward one step.</> : <><strong>Editable:</strong> Project details, estimates, roles, credits and links, subject to your permissions. Once confirmed, details, estimates and roles are locked. Booking must not begin before confirmation.</>}
          </div>

          {/* Stepper tabs */}
          <div className="flex gap-1 overflow-x-auto rounded-xl border bg-card p-1 shadow-sm">
            {TABS.map((t, i) => (
              <button
                type="button"
                key={t}
                onClick={() => setTab(t)}
                data-testid={`tab-${t.split(' ')[0].toLowerCase()}`}
                className={cn('flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition', tab === t ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}
              >
                <span className={cn('flex h-5 w-5 items-center justify-center rounded-full text-[10px]', tab === t ? 'bg-primary-foreground/20' : 'bg-muted')}>{i + 1}</span>
                {t}
                {i === 0 && tried && hasErr && <span className="h-1.5 w-1.5 rounded-full bg-destructive" />}
              </button>
            ))}
          </div>

          <div key={tab} className="panel-in">
            {tab === 'Basic' && (
              <fieldset disabled={locked} title={locked ? lockReason : undefined} className={cn(locked && 'opacity-75')} onClickCapture={() => { if (locked) toast({ title: 'Fields locked', description: lockReason }); }}>
              <SectionCard title="Basic" desc="Existing desktop fields (mProject)">
                <div className="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <FieldLabel required>Customer</FieldLabel>
                    <CustomerPicker value={p.fkCustId} onChange={(cid) => { const def = service.getContacts(cid).find((c) => c.DefaultFlg === 'Y'); setP((x) => ({ ...x, fkCustId: cid, fkContId: def?.ContId ?? -1 })); }} onAddNew={() => setQuick(true)} canAddNew={canPerformAction('clients', 'create')} error={tried && !!errs.fkCustId} testid="select-project-customer" />
                    {tried && errs.fkCustId && <p className="text-xs text-destructive">{errs.fkCustId}</p>}
                  </div>
                  <div className="space-y-1.5">
                    <FieldLabel>Contact Person</FieldLabel>
                    <NativeSelect value={p.fkContId} onChange={(v) => set('fkContId', Number(v))} testid="select-project-contact">
                      <option value={-1}>— None —</option>
                      {contacts.map((c) => <option key={c.ContId} value={c.ContId}>{c.ContPerson} ({c.ContType})</option>)}
                    </NativeSelect>
                  </div>
                  <TextField label="Project Name" dbName="ProjName" required max={30} value={p.ProjName} onChange={(v) => set('ProjName', v)} error={tried ? errs.ProjName : p.ProjName.length > 30 ? errs.ProjName : ''} testid="input-projname" />
                  <TextField label="Short Name" dbName="ProjAlias" required max={15} value={p.ProjAlias} onChange={(v) => set('ProjAlias', v)} error={tried ? errs.ProjAlias : ''} testid="input-projalias" />
                  <EditableList id="dl-projtype" options={db.lookups.ProjType} />
                  <TextField label="Project Type" dbName="ProjType" max={10} required value={p.ProjType} onChange={(v) => set('ProjType', v)} list="dl-projtype" error={errs.ProjType && (tried || p.ProjType.length > 10) ? errs.ProjType : ''} hint="Pick or type a new type (DB max 10 chars)" testid="input-projtype" />
                  <TextField className="md:col-span-2" textarea label="Notes" dbName="Notes" max={500} value={p.Notes} onChange={(v) => set('Notes', v)} error={errs.Notes} testid="input-projnotes" />
                  <YNToggle label="Active" value={p.Active} onChange={(v) => set('Active', v)} testid="switch-projactive" />
                  <div className="flex items-center justify-between rounded-lg border bg-muted/40 px-3 py-2.5">
                    <span className="text-[13px] font-semibold">Existing system status</span>
                    <span className="flex items-center gap-1.5"><Lock className="h-3 w-3 text-muted-foreground" /><Chip tone="primary">{mktToDesktop(p.MktStatus) ?? 'No desktop row'}</Chip></span>
                  </div>
                </div>
              </SectionCard>
              </fieldset>
            )}

            {tab === 'Marketing' && (
              <SectionCard
                title={(
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <span>Marketing</span>
                    {p.ProjName.trim() && <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{p.ProjName}</span>}
                  </span>
                )}
                desc="mkt.ProjectMkt"
              >
                <div className="space-y-5">
                  <div className="space-y-2">
                    <FieldLabel>Marketing Status</FieldLabel>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {MKT_STATUSES.map((s, i) => (
                        <div key={s} className="flex items-center gap-1.5">
                          <button type="button" onClick={() => {
                            if (!locked && i > 0) {
                              toast({ title: 'Convert the enquiry first', description: 'Use Mark Won in the enquiry workspace to submit the desktop project details.' });
                              return;
                            }
                            if ((!isNew && lockIndex === 0 && i > 1) || (isNew && i > 1) || (locked && (i < lockIndex || i > lockIndex + 1))) {
                              toast({ title: 'Status locked', description: locked ? 'Confirmed projects can only move forward one status at a time.' : 'Confirm the project before starting work or booking.' });
                              return;
                            }
                            set('MktStatus', s);
                          }} title={locked && (i < lockIndex || i > lockIndex + 1) ? 'Confirmed projects can only move forward one status at a time.' : undefined} data-testid={`pill-mkt-${i}`} className={cn('rounded-full border px-3 py-1.5 text-xs font-semibold transition', locked && (i < lockIndex || i > lockIndex + 1) && 'opacity-50', p.MktStatus === s ? 'border-primary bg-primary text-primary-foreground shadow-sm' : MKT_STATUSES.indexOf(p.MktStatus) > i ? 'border-primary/30 bg-accent text-accent-foreground' : 'bg-card hover:border-primary/40')}>
                            {s}
                          </button>
                          {i < MKT_STATUSES.length - 1 && <ArrowRight className="h-3 w-3 text-muted-foreground" />}
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1 text-xs">
                      <span className="rounded-md bg-accent px-2 py-1 font-medium text-accent-foreground">{mktToDesktop(p.MktStatus) ? `Maps to desktop status: ${mktToDesktop(p.MktStatus)}` : 'Discussion has no desktop row until approved'}</span>
                    </div>
                    <div className="mt-2 rounded-lg border border-dashed bg-muted/30 p-3 text-xs text-muted-foreground">
                      <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-foreground"><Lock className="h-3 w-3" /> Entry lock</div>
                      Job Entry allowed only in Work In Progress; Challan Entry in Work In Progress or Work Done.
                      <div className="mt-2 flex gap-2">
                        <Chip tone={entryFlags(p.MktStatus).AllowJobEntry === 'Y' ? 'teal' : 'muted'}>AllowJobEntry: {entryFlags(p.MktStatus).AllowJobEntry}</Chip>
                        <Chip tone={entryFlags(p.MktStatus).AllowChallan === 'Y' ? 'teal' : 'muted'}>AllowChallan: {entryFlags(p.MktStatus).AllowChallan}</Chip>
                      </div>
                    </div>
                  </div>
                  <fieldset disabled={locked} title={locked ? lockReason : undefined} className={cn('space-y-5', locked && 'opacity-75')} onClickCapture={() => { if (locked) toast({ title: 'Fields locked', description: lockReason }); }}>
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="space-y-1.5">
                      <FieldLabel>Studio In Charge</FieldLabel>
                      <NativeSelect
                        value={p.fkInChargeUserId}
                         disabled={!canSave || (!isNew && !canPerformAction('projects', 'edit'))}
                        onChange={(v) => set('fkInChargeUserId', Number(v))}
                        testid="select-incharge"
                      >
                         {!studioAccounts.some((account) => account.UserId === p.fkInChargeUserId) && (
                           <option value={p.fkInChargeUserId} disabled>Existing account assignment</option>
                        )}
                         {studioAccounts.map((account) => <option key={account.UserId} value={account.UserId}>{account.UserName}</option>)}
                      </NativeSelect>
                    </div>
                    <div className="space-y-1.5">
                      <FieldLabel>Linked Enquiry</FieldLabel>
                      {p.fkEnquiryId != null ? (
                        <div className={cn(inputCls, 'flex items-center gap-2 bg-muted/40')}>
                          {enquiry ? (
                            <Link href={`/?enq=${enquiry.EnquiryId}`} className="flex items-center gap-1.5 font-semibold text-primary hover:underline" data-testid="link-linked-enquiry">
                              <MessagesSquare className="h-3.5 w-3.5" /> {enquiry.EnqNo} — {enquiry.Requirement}
                            </Link>
                          ) : (
                            <span className="text-muted-foreground">Linked enquiry unavailable</span>
                          )}
                        </div>
                      ) : !locked ? (
                        <>
                          <NativeSelect value="" onChange={(v) => set('fkEnquiryId', v ? Number(v) : null)}>
                            <option value="">Not linked</option>
                            {selectableEnquiries.map((item) =>
                              <option key={item.EnquiryId} value={item.EnquiryId}>{item.EnqNo} — {item.Requirement}</option>
                            )}
                          </NativeSelect>
                        </>
                      ) : <div className={cn(inputCls, 'flex items-center gap-2 bg-muted/40')}>
                        <span className="text-muted-foreground">Not linked</span>
                      </div>}
                    </div>
                  </div>
                  </fieldset>
                  <div className="mt-4 space-y-1.5">
                    <FieldLabel required={isNew && isEmployee}>Project In-charge</FieldLabel>
                    {isEmployee && isNew ? (
                      <>
                        <NativeSelect
                          value={p.fkProjectInChargeUserId ?? ''}
                          disabled={!db.employeeAssignmentsReady || !canSave}
                          onChange={(value) => set('fkProjectInChargeUserId', value === '' ? null : Number(value))}
                          testid="select-project-incharge"
                        >
                          <option value="">Choose Project In-charge</option>
                          {employeeOptions.map((employee) => (
                            <option key={employee.UserId} value={employee.UserId}>{employee.UserName}</option>
                          ))}
                        </NativeSelect>
                        {!db.employeeAssignmentsReady && (
                          <p className="text-xs text-amber-700">Run migration 007 before assigning project employees.</p>
                        )}
                        {tried && p.fkProjectInChargeUserId === null && (
                          <p className="text-xs text-destructive">Choose an active employee before saving this project.</p>
                        )}
                      </>
                    ) : isEmployee ? (
                      <div className="flex flex-wrap items-center gap-3">
                        {p.projectEmployeeAssignmentRestricted ? (
                          <span className={cn(inputCls, 'text-muted-foreground')}>Assigned to another employee</span>
                        ) : p.fkProjectInChargeUserId === authUser?.UserId ? (
                          <span className={cn(inputCls, 'text-muted-foreground')}>Assigned to you</span>
                        ) : !db.employeeAssignmentsReady ? (
                          <span className={cn(inputCls, 'text-muted-foreground')}>Run migration 007 before claiming projects.</span>
                        ) : ['Work Done', 'Closed'].includes(p.MktStatus) ? (
                          <span className={cn(inputCls, 'text-muted-foreground')}>Completed or closed projects cannot be claimed.</span>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={!canSave || p.fkProjectInChargeUserId !== null}
                            onClick={() => authUser && set('fkProjectInChargeUserId', authUser.UserId)}
                            data-testid="button-self-assign-project"
                          >
                            Assign this project to me
                          </Button>
                        )}
                      </div>
                    ) : (
                      <>
                        <NativeSelect
                          value={p.projectEmployeeAssignmentRestricted ? '__restricted__' : p.fkProjectInChargeUserId ?? ''}
                          disabled={!db.employeeAssignmentsReady || !canSave || p.projectEmployeeAssignmentRestricted || locked}
                          onChange={(v) => set('fkProjectInChargeUserId', v === '' ? null : Number(v))}
                          testid="select-project-incharge"
                        >
                          {p.projectEmployeeAssignmentRestricted
                             ? <option value="__restricted__" disabled>Assigned by another manager</option>
                            : <>
                                <option value="">Unassigned</option>
                                {p.fkProjectInChargeUserId != null && !employeeOptions.some((employee) => employee.UserId === p.fkProjectInChargeUserId) && (
                                  <option value={p.fkProjectInChargeUserId} disabled>Assigned employee unavailable</option>
                                )}
                                {employeeOptions.map((employee) => <option key={employee.UserId} value={employee.UserId}>{employee.UserName}</option>)}
                              </>}
                        </NativeSelect>
                        <p className="text-xs text-muted-foreground">
                          {p.projectEmployeeAssignmentRestricted
                             ? 'This employee assignment belongs to another manager and is hidden.'
                            : !db.employeeAssignmentsReady
                              ? 'Run migration 007 before assigning employees to projects.'
                               : !canPerformAction('projects', 'edit')
                                 ? 'Your project permissions do not allow changing the assignment.'
                                : locked
                                  ? 'Management assignments remain locked after project approval.'
                                   : 'Assign an employee with an active PRISM account. They can access this project and its client.'}
                        </p>
                      </>
                    )}
                    <p className="text-xs text-muted-foreground">
                      Employees may assign a new project to themselves or an active teammate under the same Management administrator. Existing projects can only be claimed when unassigned; one employee can hold a project at a time.
                    </p>
                  </div>
                </div>
              </SectionCard>
            )}

            {tab === 'Estimates & Quotes' && (
              <div className="space-y-5">
                <fieldset disabled={locked} title={locked ? lockReason : undefined} className={cn(locked && 'opacity-75')}>
                  <SectionCard title="Package & project discounts" desc="Project-level details, saved with the project">
                    <div className="space-y-4">
                      <YNToggle label="Package Deal" value={p.PackageFlg} onChange={(v) => set('PackageFlg', v)} testid="switch-package" />
                      {p.MktStatus !== 'Discussion' && (p.DiscountToAdjust > 0 || p.DiscountAdjusted > 0) && (
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                          <div className="space-y-1.5"><FieldLabel>To Adjust In Next Project (₹)</FieldLabel><div className="num flex h-[38px] items-center rounded-lg bg-muted px-3 text-sm" data-testid="text-discounttoadjust">{fmtINR(p.DiscountToAdjust)}</div></div>
                          <div className="space-y-1.5"><FieldLabel>Already Adjusted (₹)</FieldLabel><div className="num flex h-[38px] items-center rounded-lg bg-muted px-3 text-sm" data-testid="text-discountadjusted">{fmtINR(p.DiscountAdjusted)}</div></div>
                          <div className="space-y-1.5"><FieldLabel>Balance to adjust</FieldLabel><div className={cn('num flex h-[38px] items-center rounded-lg px-3 text-sm font-bold', balance > 0 ? 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300' : 'bg-muted')} data-testid="text-balance">{fmtINR(balance)}</div></div>
                        </div>
                      )}
                    </div>
                  </SectionCard>
                </fieldset>
                <ProjectQuoteHistory enquiryId={p.fkEnquiryId} enquiry={enquiry} quotes={db.quotes} />
              </div>
            )}

            {tab === 'Roles' && (
              <fieldset disabled={locked} title={locked ? lockReason : undefined} className={cn(locked && 'opacity-75')} onClickCapture={() => { if (locked) toast({ title: 'Fields locked', description: lockReason }); }}>
              <SectionCard
                title="Roles"
                desc="mkt.ProjectRole"
                actions={<Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => set('Roles', [...p.Roles, { RoleId: nid(), RoleCode: 'Director', PersonName: '', fkContId: -1 }])} data-testid="button-add-role"><Plus className="h-4 w-4" /> Add role</Button>}
              >
                <EditableList id="dl-role" options={db.lookups.RoleCode} />
                <datalist id="dl-employee-reference">
                  {db.employees.filter((employee) => employee.ArchivedFlg === 'N').map((employee) => (
                    <option key={employee.EmployeeId} value={employee.EmployeeName} />
                  ))}
                </datalist>
                {p.Roles.length === 0 ? (
                  <EmptyState icon={<Plus className="h-5 w-5" />} title="No roles yet" body="Capture the DOP, director, producer and agency people on this project." />
                ) : (
                  <div className="space-y-2">
                    {p.Roles.map((r, i) => (
                      <div key={r.RoleId} className="grid grid-cols-1 items-center gap-3 rounded-xl border bg-background p-2 md:grid-cols-[1fr_1.3fr_1.3fr_40px]" data-testid={`row-role-${i}`}>
                        <input list="dl-role" placeholder="Role" className={inputCls} value={r.RoleCode} onChange={(ev) => set('Roles', p.Roles.map((x, j) => (j === i ? { ...x, RoleCode: ev.target.value } : x)))} />
                        <input list="dl-employee-reference" placeholder="Person Name" className={inputCls} value={r.PersonName} onChange={(ev) => set('Roles', p.Roles.map((x, j) => (j === i ? { ...x, PersonName: ev.target.value } : x)))} />
                        <NativeSelect value={r.fkContId} onChange={(v) => set('Roles', p.Roles.map((x, j) => (j === i ? { ...x, fkContId: Number(v) } : x)))}>
                          <option value={-1}>— No contact —</option>
                          {contacts.map((c) => <option key={c.ContId} value={c.ContId}>{c.ContPerson}</option>)}
                        </NativeSelect>
                        <button type="button" onClick={() => set('Roles', p.Roles.filter((_, j) => j !== i))} className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive"><Trash2 className="h-4 w-4" /></button>
                      </div>
                    ))}
                  </div>
                )}
              </SectionCard>
              </fieldset>
            )}

            {tab === 'Credits & Links' && (
              <SectionCard title="Credits & Links" desc="For social media posts">
                <TextField textarea rows={4} label="Credits" dbName="Credits" value={p.Credits} onChange={(v) => set('Credits', v)} testid="input-credits" placeholder="e.g. Sound design & final mix at PRISM Studios, Mumbai" />
                <div className="mt-5 mb-2 flex items-center justify-between">
                  <FieldLabel>Social Links</FieldLabel>
                  <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => set('Links', [...p.Links, { LinkId: nid(), LinkType: 'Instagram', Url: '', Notes: '' }])} data-testid="button-add-link"><Plus className="h-4 w-4" /> Add link</Button>
                </div>
                <div className="space-y-2">
                  {p.Links.map((l, i) => (
                    <div key={l.LinkId} className="grid grid-cols-1 items-center gap-3 rounded-xl border bg-background p-2 md:grid-cols-[140px_1.6fr_1fr_40px]" data-testid={`row-link-${i}`}>
                      <NativeSelect value={l.LinkType} onChange={(v) => set('Links', p.Links.map((x, j) => (j === i ? { ...x, LinkType: v as ProjectLink['LinkType'] } : x)))}>
                        {['Instagram', 'YouTube', 'Facebook', 'Other'].map((t) => <option key={t}>{t}</option>)}
                      </NativeSelect>
                      <input placeholder="https://" className={inputCls} value={l.Url} onChange={(ev) => set('Links', p.Links.map((x, j) => (j === i ? { ...x, Url: ev.target.value } : x)))} />
                      <input placeholder="Notes" className={inputCls} value={l.Notes} onChange={(ev) => set('Links', p.Links.map((x, j) => (j === i ? { ...x, Notes: ev.target.value } : x)))} />
                      <button type="button" onClick={() => set('Links', p.Links.filter((_, j) => j !== i))} className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  ))}
                  {!p.Links.length && <p className="text-sm text-muted-foreground">No links yet.</p>}
                </div>
              </SectionCard>
            )}
          </div>
          <AuditFooter rec={p} />
        </form>
      </div>
      <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t bg-card/95 px-4 py-3 backdrop-blur md:px-8">
        <span className={cn('text-xs', dirty ? 'font-semibold text-amber-600' : 'text-muted-foreground')}>{dirty ? 'Unsaved changes' : 'All changes saved'}</span>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={cancel} data-testid="button-cancel-project">Cancel</Button>
          {tabIdx < TABS.length - 1 && <Button type="button" variant="outline" onClick={() => setTab(TABS[tabIdx + 1])} className="gap-1" data-testid="button-next-tab">Next <ArrowRight className="h-3.5 w-3.5" /></Button>}
          {canSave ? <Button type="button" onClick={save} data-testid="button-save-project">Save</Button> : <span className="self-center text-xs text-muted-foreground">View-only access</span>}
        </div>
      </div>
      {canPerformAction('clients', 'create') && <QuickClientDialog open={quick} onOpenChange={setQuick} onCreated={(c) => setP((x) => ({ ...x, fkCustId: c.CustId, fkContId: service.getContacts(c.CustId)[0]?.ContId ?? -1 }))} />}
      <AlertDialog open={confirmLeave} onOpenChange={setConfirmLeave}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
            <AlertDialogDescription>Your edits to this project will be lost.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={() => { ui.setDirty(false); navigate('/projects'); }}>Discard</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
