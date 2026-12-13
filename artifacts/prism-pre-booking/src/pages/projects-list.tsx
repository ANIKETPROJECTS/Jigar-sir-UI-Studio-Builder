import { useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import { Clapperboard, Package, Pencil, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Chip, EmptyState, NativeSelect, UserAvatar, inputCls } from '@/components/common';
import { useDb } from '@/mock/store';
import { MKT_STATUSES, type MktStatus } from '@/mock/live-data';
import { cn } from '@/lib/utils';
import { ArchiveRecordButton } from '@/components/archive-record-button';
import { canPerformAction, isArchivedRecord } from '@/mock/live-data';

export const mktTone = (s: MktStatus) => (({ Discussion: 'muted', 'Project Approved': 'primary', 'Work In Progress': 'amber', 'Work Done': 'teal', Closed: 'muted' }) as const)[s];

export default function ProjectsList() {
  const db = useDb();
  const [, navigate] = useLocation();
  const [q, setQ] = useState('');
  const [cust, setCust] = useState('all');
  const [type, setType] = useState('all');
  const [status, setStatus] = useState('all');
  const [active, setActive] = useState('Y');
  const canCreate = canPerformAction('projects', 'create');
  const canEdit = canPerformAction('projects', 'edit');
  const custName = (id: number) => db.customers.find((c) => c.CustId === id)?.CustName ?? '—';
  const rows = useMemo(
    () =>
      db.projects.filter(
        (p) =>
          !isArchivedRecord('project', p.ProjId) &&
          (cust === 'all' || p.fkCustId === Number(cust)) &&
          (type === 'all' || p.ProjType === type) &&
          (status === 'all' || p.MktStatus === status) &&
          (active === 'all' || p.Active === active) &&
          (!q || `${p.ProjName} ${p.ProjAlias} ${p.FullProjName}`.toLowerCase().includes(q.toLowerCase())),
      ),
    [db.projects, q, cust, type, status, active],
  );

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-7xl px-4 py-6 md:px-8">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Project Master</div>
            <h1 className="text-2xl font-extrabold tracking-tight">Projects</h1>
          </div>
          {canCreate && <Button onClick={() => navigate('/projects/new')} className="gap-1.5" data-testid="button-new-project">
            <Plus className="h-4 w-4" /> New Project
          </Button>}
        </div>
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
          <div className="relative col-span-2 md:col-span-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input className={cn(inputCls, 'pl-9')} placeholder="Search projects…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="input-search-projects" />
          </div>
          <NativeSelect value={cust} onChange={setCust} testid="filter-customer">
            <option value="all">All customers</option>
            {db.customers.map((c) => <option key={c.CustId} value={c.CustId}>{c.CustName}</option>)}
          </NativeSelect>
          <NativeSelect value={type} onChange={setType} testid="filter-type">
            <option value="all">All project types</option>
            {db.lookups.ProjType.map((t) => <option key={t}>{t}</option>)}
          </NativeSelect>
          <NativeSelect value={status} onChange={setStatus} testid="filter-status">
            <option value="all">All statuses</option>
            {MKT_STATUSES.map((t) => <option key={t}>{t}</option>)}
          </NativeSelect>
          <NativeSelect value={active} onChange={setActive} testid="filter-active">
            <option value="Y">Active</option>
            <option value="N">Inactive</option>
            <option value="all">All</option>
          </NativeSelect>
        </div>
        <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
          {rows.length === 0 ? (
            <EmptyState icon={<Clapperboard className="h-5 w-5" />} title="No projects match" body="Projects are usually created by converting a won enquiry, or registered directly." action={canCreate ? <Button onClick={() => navigate('/projects/new')}>+ New Project</Button> : undefined} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1120px] text-sm">
                <thead className="border-b bg-muted/40 text-[11.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    {['Project Name', 'Short Name', 'Project Type', 'Customer Name', 'Status', 'Package', 'Studio In Charge', 'Project In-charge', 'Active'].map((h) => (
                      <th key={h} className="px-3 py-2.5 text-left">{h}</th>
                    ))}
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.ProjId} onClick={() => canEdit && navigate(`/projects/${p.ProjId}`)} className={cn('border-b transition-colors last:border-0 hover:bg-accent/50', canEdit && 'cursor-pointer')} data-testid={`row-project-${p.ProjId}`}>
                      <td className="px-3 py-3">
                        <div className="font-semibold">{p.ProjName}</div>
                        {p.FullProjName && p.FullProjName !== p.ProjName && <div className="max-w-[260px] truncate text-xs text-muted-foreground">{p.FullProjName}</div>}
                      </td>
                      <td className="px-3 py-3 text-muted-foreground">{p.ProjAlias}</td>
                      <td className="px-3 py-3"><Chip>{p.ProjType}</Chip></td>
                      <td className="px-3 py-3">{custName(p.fkCustId)}</td>
                      <td className="px-3 py-3">
                        <Chip tone={mktTone(p.MktStatus)}>{p.MktStatus}</Chip>
                        {p.fkProjStatusId && <span className="num ml-1.5 text-[10px] text-muted-foreground">{p.fkProjStatusId}</span>}
                      </td>
                      <td className="px-3 py-3">{p.PackageFlg === 'Y' ? <Chip tone="primary"><Package className="h-3 w-3" /> Package</Chip> : <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-3 py-3">
                        <span className="flex items-center gap-2"><UserAvatar userId={p.fkInChargeUserId} size="xs" />{db.users.find((u) => u.UserId === p.fkInChargeUserId)?.UserName}</span>
                      </td>
                      <td className="px-3 py-3">
                        {p.fkProjectInChargeUserId != null
                          ? db.users.find((u) => u.UserId === p.fkProjectInChargeUserId)?.UserName ?? 'Employee unavailable'
                          : p.projectEmployeeAssignmentRestricted ? 'Assigned employee' : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="px-3 py-3">{p.Active === 'Y' ? <Chip tone="teal">Active</Chip> : <Chip>Inactive</Chip>}</td>
                      <td className="px-3 py-2 text-right" onClick={(event) => event.stopPropagation()}>
                        <div className="inline-flex items-center gap-1">
                          {canEdit && <Button type="button" variant="ghost" size="icon" aria-label={`Edit ${p.ProjName}`} onClick={() => navigate(`/projects/${p.ProjId}`)}><Pencil className="h-4 w-4" /></Button>}
                          <ArchiveRecordButton entityType="project" entityId={p.ProjId} section="projects" label={p.ProjName} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
