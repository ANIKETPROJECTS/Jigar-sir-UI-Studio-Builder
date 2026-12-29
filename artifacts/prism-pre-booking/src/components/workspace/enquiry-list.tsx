import { useMemo, useState } from 'react';
import { AlarmClock, Inbox, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState, StageChip, UserAvatar, inputCls } from '@/components/common';
import { useDb, useUi } from '@/mock/store';
import { canPerformAction, CURRENT_USER_ID, isArchivedRecord, STAGES } from '@/mock/live-data';
import { fmtINR, isOverdue, relTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ListPagination } from '@/components/list-pagination';
import { COMPACT_LIST_PAGE_SIZES, useListPagination } from '@/hooks/use-list-pagination';

export function EnquiryList({ selectedId, onSelect }: { selectedId: number | null; onSelect: (id: number) => void }) {
  const db = useDb();
  const ui = useUi();
  const canFilterOwners = ['workspace', 'enquiries', 'quotes'].some((menu) => db.menuScopes[menu] === 'all');
  const canCreate = canPerformAction('enquiries', 'create');
  const [q, setQ] = useState('');
  const [mine, setMine] = useState(true);
  const [stage, setStage] = useState('all');
  const [overdue, setOverdue] = useState(false);
  const [person, setPerson] = useState('all');

  const filteredEnquiries = useMemo(() => {
    const s = q.toLowerCase();
    return db.enquiries
      .filter((e) => !isArchivedRecord('enquiry', e.EnquiryId))
      .filter((e) => (canFilterOwners ? person === 'all' || e.fkOwnerUserId === Number(person) : !mine || e.fkOwnerUserId === CURRENT_USER_ID))
      .filter((e) => stage === 'all' || e.Stage === stage)
      .filter((e) => !overdue || (isOverdue(e.NextFollowUpDate) && !['Won', 'Lost'].includes(e.Stage)))
      .filter((e) => {
        if (!s) return true;
        const c = db.customers.find((x) => x.CustId === e.fkCustId);
        return `${e.EnqNo} ${e.Requirement} ${c?.CustName} ${c?.CustAlias}`.toLowerCase().includes(s);
      })
      .sort((a, b) => b.LastActivityDate.localeCompare(a.LastActivityDate));
  }, [db.enquiries, db.customers, db.archivedKeys, q, mine, stage, overdue, person, canFilterOwners]);

  const pagination = useListPagination(
    filteredEnquiries,
    JSON.stringify([q, mine, stage, overdue, person, canFilterOwners]),
    COMPACT_LIST_PAGE_SIZES,
  );

  const groups = useMemo(() => {
    const map = new Map<number, typeof filteredEnquiries>();
    pagination.rows.forEach((e) => map.set(e.fkCustId, [...(map.get(e.fkCustId) ?? []), e]));
    return [...map.entries()].map(([cid, items]) => ({ cust: db.customers.find((c) => c.CustId === cid), items }));
  }, [pagination.rows, db.customers]);

  const chip = (on: boolean) => cn('rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition', on ? 'border-primary bg-primary text-primary-foreground' : 'bg-card text-muted-foreground hover:text-foreground');

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2.5 border-b bg-white p-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-bold tracking-tight">Clients &amp; Enquiries</h2>
          {canCreate && <Button size="sm" className="h-8 gap-1 rounded-lg" onClick={() => ui.setNewEnquiryOpen(true)} data-testid="button-new-enquiry">
            <Plus className="h-3.5 w-3.5" /> New Enquiry
          </Button>}
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <input className={cn(inputCls, 'h-9 pl-9')} placeholder="Search client, EnqNo, requirement" value={q} onChange={(e) => setQ(e.target.value)} data-testid="input-search-enquiries" />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {canFilterOwners ? (
            <select value={person} onChange={(e) => setPerson(e.target.value)} className="h-7 rounded-full border bg-card px-2 text-[11.5px] font-semibold" data-testid="filter-marketing-person">
              <option value="all">All marketing persons</option>
              {db.users.map((u) => <option key={u.UserId} value={u.UserId}>{u.UserName}</option>)}
            </select>
          ) : (
            <>
              <button className={chip(mine)} onClick={() => setMine(true)} data-testid="chip-my-enquiries">My enquiries</button>
              <button className={chip(!mine)} onClick={() => setMine(false)} data-testid="chip-all-enquiries">All</button>
            </>
          )}
          <select value={stage} onChange={(e) => setStage(e.target.value)} className={cn('h-7 rounded-full border px-2 text-[11.5px] font-semibold', stage !== 'all' ? 'border-primary bg-accent text-accent-foreground' : 'bg-card text-muted-foreground')} data-testid="filter-stage">
            <option value="all">Stage: any</option>
            {STAGES.map((s) => <option key={s}>{s}</option>)}
          </select>
          <button className={cn(chip(overdue), 'flex items-center gap-1', overdue && 'border-destructive bg-destructive')} onClick={() => setOverdue(!overdue)} data-testid="chip-overdue">
            <AlarmClock className="h-3 w-3" /> Overdue
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-2">
        {groups.length === 0 ? (
          <EmptyState icon={<Inbox className="h-5 w-5" />} title="No enquiries here" body="Adjust filters or log a new enquiry." action={canCreate ? <Button size="sm" onClick={() => ui.setNewEnquiryOpen(true)}>+ New Enquiry</Button> : undefined} />
        ) : (
          groups.map(({ cust, items }) => (
            <div key={cust?.CustId} className="mb-3">
              <div className="flex items-center gap-2 px-2 py-1.5">
                <span className="truncate text-[11.5px] font-bold uppercase tracking-wide text-muted-foreground">{cust?.CustName}</span>
                <span className="h-px flex-1 bg-border" />
              </div>
              {items.map((e) => {
                const od = isOverdue(e.NextFollowUpDate) && !['Won', 'Lost'].includes(e.Stage);
                const sel = e.EnquiryId === selectedId;
                return (
                  <button
                    key={e.EnquiryId}
                    onClick={() => onSelect(e.EnquiryId)}
                    data-testid={`item-enquiry-${e.EnquiryId}`}
                    className={cn('group relative mb-1 w-full rounded-xl border px-3 py-2.5 text-left transition-all', sel ? 'border-primary/40 bg-accent shadow-sm' : 'border-transparent hover:border-border hover:bg-muted/60')}
                  >
                    {sel && <span className="absolute left-0 top-3 h-8 w-[3px] rounded-r-full bg-primary" />}
                    <div className="mb-0.5 flex items-center gap-1.5">
                      <span className="num text-[10.5px] text-muted-foreground">{e.EnqNo}</span>
                      {od && <AlarmClock className="h-3.5 w-3.5 text-destructive" aria-label="Follow-up overdue" />}
                      <span className="ml-auto text-[10.5px] text-muted-foreground">{relTime(e.LastActivityDate)}</span>
                      {e.UnreadFlg === 'Y' && <span className="h-2 w-2 rounded-full bg-primary" aria-label="unread" />}
                    </div>
                    <div className={cn('line-clamp-2 text-[13px] leading-snug', e.UnreadFlg === 'Y' ? 'font-bold' : 'font-semibold')}>{e.Requirement}</div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <StageChip stage={e.Stage} />
                      <span className="num text-[11.5px] font-semibold text-foreground/80">{fmtINR(e.ExpectedValue)}</span>
                      <span className="ml-auto"><UserAvatar userId={e.fkOwnerUserId} size="xs" /></span>
                    </div>
                  </button>
                );
              })}
            </div>
          ))
        )}
      </div>
      <ListPagination
        label="enquiries"
        page={pagination.page}
        pageSize={pagination.pageSize}
        pageSizeOptions={pagination.pageSizeOptions}
        totalCount={pagination.totalCount}
        totalPages={pagination.totalPages}
        onPageChange={pagination.setPage}
        onPageSizeChange={pagination.setPageSize}
        testId="workspace-enquiries"
        compact
      />
    </div>
  );
}
