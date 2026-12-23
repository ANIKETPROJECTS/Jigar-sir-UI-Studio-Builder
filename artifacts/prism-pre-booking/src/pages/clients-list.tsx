import { useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import { ArrowDown, ArrowUp, Building2, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Chip, EmptyState, inputCls } from '@/components/common';
import { useDb } from '@/mock/store';
import type { Customer } from '@/mock/live-data';
import { cn } from '@/lib/utils';
import { ArchiveRecordButton } from '@/components/archive-record-button';
import { ListPagination } from '@/components/list-pagination';
import { canPerformAction, isArchivedRecord } from '@/mock/live-data';
import { useListPagination } from '@/hooks/use-list-pagination';
import viewIcon from '@/assets/client-actions/view.png';
import editIcon from '@/assets/client-actions/edit.png';

type SortKey = 'CustName' | 'ContactPerson' | 'Mobile' | 'CustMail' | 'open';
const OPEN_STAGES = ['New', 'Contacted', 'Quote Sent', 'Negotiation', 'On Hold'];

export default function ClientsList() {
  const db = useDb();
  const [, navigate] = useLocation();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'Active' | 'Inactive' | 'All'>('Active');
  const [enquiryFilter, setEnquiryFilter] = useState<'all' | 'open' | 'none'>('all');
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: 'CustName', dir: 1 });
  const openCount = (id: number) => db.enquiries.filter((e) => e.fkCustId === id && !isArchivedRecord('enquiry', e.EnquiryId) && OPEN_STAGES.includes(e.Stage)).length;
  const canCreate = canPerformAction('clients', 'create');
  const canEdit = canPerformAction('clients', 'edit');

  const rows = useMemo(() => {
    const s = q.toLowerCase();
    return db.customers
      .filter((c) => !isArchivedRecord('client', c.CustId))
      .filter((c) => (filter === 'All' ? true : filter === 'Active' ? c.Active === 'Y' : c.Active === 'N'))
      .filter((c) => enquiryFilter === 'all' || (enquiryFilter === 'open' ? openCount(c.CustId) > 0 : openCount(c.CustId) === 0))
      .filter((c) => !s || [c.CustName, c.CustAlias, c.ContactPerson, c.Mobile, c.CustMail, c.GstNum].some((v) => v.toLowerCase().includes(s)))
      .sort((a, b) => {
        const av = sort.k === 'open' ? openCount(a.CustId) : (a[sort.k as keyof Customer] as string);
        const bv = sort.k === 'open' ? openCount(b.CustId) : (b[sort.k as keyof Customer] as string);
        return (av > bv ? 1 : av < bv ? -1 : 0) * sort.dir;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, q, filter, enquiryFilter, sort]);
  const pagination = useListPagination(rows, JSON.stringify([q, filter, enquiryFilter, sort.k, sort.dir]));

  const Th = ({ k, children, className }: { k: SortKey; children: string; className?: string }) => (
    <th className={cn('px-3 py-2.5 text-left', className)}>
      <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => setSort((s) => ({ k, dir: s.k === k ? (-s.dir as 1 | -1) : 1 }))} data-testid={`sort-${k}`}>
        {children}
        {sort.k === k && (sort.dir === 1 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
      </button>
    </th>
  );

  return (
    <div className="clients-page h-full overflow-y-auto bg-white text-slate-900">
      <div className="mx-auto max-w-7xl px-4 py-6 md:px-8">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">Clients</h1>
          </div>
          {canCreate && <Button onClick={() => navigate('/clients/new')} data-testid="button-new-client" className="gap-1.5">
            <Plus className="h-4 w-4" /> New Client
          </Button>}
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input aria-label="Search clients" className={cn(inputCls, 'pl-9')} placeholder="Search clients, contact, mobile, email…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="input-search-clients" />
          </div>
          <div className="flex rounded-lg border bg-card p-0.5">
            {(['Active', 'Inactive', 'All'] as const).map((f) => (
              <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f} data-testid={`filter-${f}`} className={cn('rounded-md px-3 py-1.5 text-xs font-semibold transition', filter === f ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
                {f}
              </button>
            ))}
          </div>
          <select aria-label="Filter by open enquiries" value={enquiryFilter} onChange={(event) => setEnquiryFilter(event.target.value as typeof enquiryFilter)} data-testid="filter-client-enquiries" className="rounded-lg border bg-card px-3 py-2 text-sm">
            <option value="all">All enquiries</option>
            <option value="open">With open enquiries</option>
            <option value="none">No open enquiries</option>
          </select>
          <span className="text-xs text-muted-foreground">{rows.length} clients</span>
        </div>
        <div>
          {rows.length === 0 ? (
            <EmptyState icon={<Building2 className="h-5 w-5" />} title={q || filter !== 'Active' || enquiryFilter !== 'all' ? 'No clients match your filters' : 'No clients yet'} action={q || filter !== 'Active' || enquiryFilter !== 'all' ? <Button variant="outline" onClick={() => { setQ(''); setFilter('Active'); setEnquiryFilter('all'); }}>Clear filters</Button> : canCreate ? <Button onClick={() => navigate('/clients/new')}>+ New Client</Button> : undefined} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] table-fixed text-sm">
                <colgroup><col className="w-[19%]" /><col className="w-[16%]" /><col className="w-[13%]" /><col className="w-[20%]" /><col className="w-[10%]" /><col className="w-[10%]" /><col className="w-[12%]" /></colgroup>
                <thead className="border-b text-[11.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <Th k="CustName">Customer Name</Th>
                    <Th k="ContactPerson">Contact Person</Th>
                    <Th k="Mobile">Mobile</Th>
                    <Th k="CustMail">Email</Th>
                    <Th k="open">Enquiries</Th>
                    <th className="px-3 py-2.5 text-left">Status</th>
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.rows.map((c) => (
                    <tr key={c.CustId} onClick={() => navigate(`/clients/${c.CustId}/view`)} className="cursor-pointer border-b transition-colors last:border-0 hover:bg-accent/50" data-testid={`row-client-${c.CustId}`}>
                      <td className="px-3 py-3 font-semibold">
                        <button type="button" className="break-words text-left hover:text-primary" onClick={(e) => { e.stopPropagation(); navigate(`/clients/${c.CustId}/view`); }}>{c.CustName}</button>
                      </td>
                      <td className="break-words px-3 py-3">{c.ContactPerson || '—'}</td>
                      <td className="num break-words px-3 py-3 text-[13px]">{c.Mobile || '—'}</td>
                      <td className="break-words px-3 py-3 text-muted-foreground">{c.CustMail || '—'}</td>
                      <td className="px-3 py-3">
                        {openCount(c.CustId) ? <Chip tone="primary">{openCount(c.CustId)}</Chip> : <span className="text-muted-foreground">0</span>}
                      </td>
                      <td className="px-3 py-3">{c.Active === 'Y' ? <Chip tone="teal">Active</Chip> : <Chip>Inactive</Chip>}</td>
                      <td className="px-3 py-2 text-right" onClick={(event) => event.stopPropagation()}>
                        <div className="inline-flex items-center gap-1">
                          <Button type="button" variant="ghost" size="icon" aria-label={`View ${c.CustName}`} title="View" onClick={() => navigate(`/clients/${c.CustId}/view`)}><img src={viewIcon} alt="" className="h-4 w-4 dark:invert" /></Button>
                          {canEdit && <Button type="button" variant="ghost" size="icon" aria-label={`Edit ${c.CustName}`} title="Edit" onClick={() => navigate(`/clients/${c.CustId}`)}><img src={editIcon} alt="" className="h-4 w-4 dark:invert" /></Button>}
                          <ArchiveRecordButton entityType="client" entityId={c.CustId} section="clients" label={c.CustName} compact clientIcon />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ListPagination
            label="clients"
            page={pagination.page}
            pageSize={pagination.pageSize}
            pageSizeOptions={pagination.pageSizeOptions}
            totalCount={pagination.totalCount}
            totalPages={pagination.totalPages}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.setPageSize}
            testId="clients"
          />
        </div>
      </div>
    </div>
  );
}
