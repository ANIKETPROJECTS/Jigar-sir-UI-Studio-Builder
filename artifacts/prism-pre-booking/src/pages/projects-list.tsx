import { useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import { Clapperboard, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Chip, EmptyState, NativeSelect, inputCls } from '@/components/common';
import { useDb } from '@/mock/store';
import { MKT_STATUSES, type MktStatus } from '@/mock/live-data';
import { cn } from '@/lib/utils';
import { ArchiveRecordButton } from '@/components/archive-record-button';
import { ListPagination } from '@/components/list-pagination';
import { canPerformAction, isArchivedRecord } from '@/mock/live-data';
import { useListPagination } from '@/hooks/use-list-pagination';
import editIcon from '@/assets/client-actions/edit.png';
import viewIcon from '@/assets/client-actions/view.png';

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
  const pagination = useListPagination(rows, JSON.stringify([q, cust, type, status, active]));

  return (
    <div className="clients-page h-full overflow-y-auto bg-white text-slate-900">
      <div className="mx-auto max-w-7xl px-4 py-6 md:px-8">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">Projects</h1>
          </div>
          {canCreate && <Button onClick={() => navigate('/projects/new')} className="gap-1.5" data-testid="button-new-project">
            <Plus className="h-4 w-4" /> New Project
          </Button>}
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input aria-label="Search projects" className={cn(inputCls, 'pl-9')} placeholder="Search projects…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="input-search-projects" />
          </div>
          <NativeSelect value={cust} onChange={setCust} testid="filter-customer" className="w-auto max-w-full">
            <option value="all">All customers</option>
            {db.customers.map((c) => <option key={c.CustId} value={c.CustId}>{c.CustName}</option>)}
          </NativeSelect>
          <NativeSelect value={type} onChange={setType} testid="filter-type" className="w-auto max-w-full">
            <option value="all">All project types</option>
            {db.lookups.ProjType.map((t) => <option key={t}>{t}</option>)}
          </NativeSelect>
          <NativeSelect value={status} onChange={setStatus} testid="filter-status" className="w-auto max-w-full">
            <option value="all">All statuses</option>
            {MKT_STATUSES.map((t) => <option key={t}>{t}</option>)}
          </NativeSelect>
          <div className="flex rounded-lg border bg-card p-0.5" aria-label="Filter projects by activity">
            {[['Y', 'Active'], ['N', 'Inactive'], ['all', 'All']].map(([value, label]) => (
              <button key={value} type="button" onClick={() => setActive(value)} aria-pressed={active === value} data-testid={`filter-project-${value}`} className={cn('rounded-md px-3 py-1.5 text-xs font-semibold transition', active === value ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
                {label}
              </button>
            ))}
          </div>
          <span className="text-xs text-muted-foreground">{rows.length} projects</span>
        </div>
        <div>
          {rows.length === 0 ? (
            <EmptyState icon={<Clapperboard className="h-5 w-5" />} title="No projects match" action={canCreate ? <Button onClick={() => navigate('/projects/new')}>+ New Project</Button> : undefined} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-sm">
                <thead className="border-b text-[11.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    {['Project Name', 'Project Type', 'Customer Name', 'Status', 'Project In-charge', 'Active'].map((h) => (
                      <th key={h} className="px-3 py-2.5 text-left">{h}</th>
                    ))}
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.rows.map((p) => (
                    <tr key={p.ProjId} onClick={() => navigate(`/projects/${p.ProjId}/view`)} className="cursor-pointer border-b transition-colors last:border-0 hover:bg-accent/50" data-testid={`row-project-${p.ProjId}`}>
                      <td className="px-3 py-3">
                        <div className="font-semibold">{p.ProjName}</div>
                        {p.FullProjName && p.FullProjName !== p.ProjName && <div className="max-w-[260px] truncate text-xs text-muted-foreground">{p.FullProjName}</div>}
                      </td>
                      <td className="px-3 py-3"><Chip>{p.ProjType}</Chip></td>
                      <td className="px-3 py-3">{custName(p.fkCustId)}</td>
                      <td className="px-3 py-3">
                        <Chip tone={mktTone(p.MktStatus)}>{p.MktStatus}</Chip>
                      </td>
                      <td className="px-3 py-3">
                        {p.fkProjectInChargeUserId != null
                          ? db.users.find((u) => u.UserId === p.fkProjectInChargeUserId)?.UserName ?? 'Employee unavailable'
                          : p.projectEmployeeAssignmentRestricted ? 'Assigned employee' : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="px-3 py-3">{p.Active === 'Y' ? <Chip tone="teal">Active</Chip> : <Chip>Inactive</Chip>}</td>
                      <td className="px-3 py-2 text-right" onClick={(event) => event.stopPropagation()}>
                        <div className="inline-flex items-center gap-1">
                          <Button type="button" variant="ghost" size="icon" aria-label={`View ${p.ProjName}`} title="View" onClick={() => navigate(`/projects/${p.ProjId}/view`)}><img src={viewIcon} alt="" className="h-4 w-4 dark:invert" /></Button>
                          {canEdit && <Button type="button" variant="ghost" size="icon" aria-label={`Edit ${p.ProjName}`} title="Edit" onClick={() => navigate(`/projects/${p.ProjId}`)}><img src={editIcon} alt="" className="h-4 w-4 dark:invert" /></Button>}
                          <ArchiveRecordButton entityType="project" entityId={p.ProjId} section="projects" label={p.ProjName} compact clientIcon />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ListPagination
            label="projects"
            page={pagination.page}
            pageSize={pagination.pageSize}
            pageSizeOptions={pagination.pageSizeOptions}
            totalCount={pagination.totalCount}
            totalPages={pagination.totalPages}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.setPageSize}
            testId="projects"
          />
        </div>
      </div>
    </div>
  );
}
