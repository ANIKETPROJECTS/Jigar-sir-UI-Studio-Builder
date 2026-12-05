import { useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { ArrowDown, ArrowUp, Building2, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Chip, EmptyState, inputCls } from '@/components/common';
import { useDb } from '@/mock/store';
import type { Customer } from '@/mock/data';
import { cn } from '@/lib/utils';

type SortKey = 'CustName' | 'CustAlias' | 'ContactPerson' | 'Mobile' | 'CustMail' | 'GstNum' | 'open';
const OPEN_STAGES = ['New', 'Contacted', 'Requirement Understood', 'Quote Sent', 'Negotiation', 'On Hold'];

export default function ClientsList() {
  const db = useDb();
  const [, navigate] = useLocation();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'Active' | 'Inactive' | 'All'>('Active');
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: 'CustName', dir: 1 });
  const openCount = (id: number) => db.enquiries.filter((e) => e.fkCustId === id && OPEN_STAGES.includes(e.Stage)).length;

  const rows = useMemo(() => {
    const s = q.toLowerCase();
    return db.customers
      .filter((c) => (filter === 'All' ? true : filter === 'Active' ? c.Active === 'Y' : c.Active === 'N'))
      .filter((c) => !s || [c.CustName, c.CustAlias, c.ContactPerson, c.Mobile, c.CustMail, c.GstNum].some((v) => v.toLowerCase().includes(s)))
      .sort((a, b) => {
        const av = sort.k === 'open' ? openCount(a.CustId) : (a[sort.k as keyof Customer] as string);
        const bv = sort.k === 'open' ? openCount(b.CustId) : (b[sort.k as keyof Customer] as string);
        return (av > bv ? 1 : av < bv ? -1 : 0) * sort.dir;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, q, filter, sort]);

  const Th = ({ k, children, className }: { k: SortKey; children: string; className?: string }) => (
    <th className={cn('px-3 py-2.5 text-left', className)}>
      <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => setSort((s) => ({ k, dir: s.k === k ? (-s.dir as 1 | -1) : 1 }))} data-testid={`sort-${k}`}>
        {children}
        {sort.k === k && (sort.dir === 1 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
      </button>
    </th>
  );

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-7xl px-4 py-6 md:px-8">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Customer Master</div>
            <h1 className="text-2xl font-extrabold tracking-tight">Clients</h1>
          </div>
          <Button onClick={() => navigate('/clients/new')} data-testid="button-new-client" className="gap-1.5">
            <Plus className="h-4 w-4" /> New Client
          </Button>
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input className={cn(inputCls, 'pl-9')} placeholder="Search name, short name, mobile, GST…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="input-search-clients" />
          </div>
          <div className="flex rounded-lg border bg-card p-0.5">
            {(['Active', 'Inactive', 'All'] as const).map((f) => (
              <button key={f} onClick={() => setFilter(f)} data-testid={`filter-${f}`} className={cn('rounded-md px-3 py-1.5 text-xs font-semibold transition', filter === f ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
                {f}
              </button>
            ))}
          </div>
          <span className="text-xs text-muted-foreground">{rows.length} clients</span>
        </div>
        <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
          {rows.length === 0 ? (
            <EmptyState icon={<Building2 className="h-5 w-5" />} title={q ? 'No clients match your search' : 'No clients yet'} body="Register production houses and agencies you pitch to." action={<Button onClick={() => navigate('/clients/new')}>+ New Client</Button>} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] text-sm">
                <thead className="border-b bg-muted/40 text-[11.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <Th k="CustName">Name</Th>
                    <Th k="CustAlias">Short Name</Th>
                    <Th k="ContactPerson">Contact Person</Th>
                    <Th k="Mobile">Mobile</Th>
                    <Th k="CustMail">Email</Th>
                    <Th k="GstNum">GST No</Th>
                    <Th k="open" className="text-center">Open enq.</Th>
                    <th className="px-3 py-2.5 text-left">Active</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.CustId} onClick={() => navigate(`/clients/${c.CustId}`)} className="cursor-pointer border-b transition-colors last:border-0 hover:bg-accent/50" data-testid={`row-client-${c.CustId}`}>
                      <td className="px-3 py-3 font-semibold">
                        <Link href={`/clients/${c.CustId}`} className="hover:text-primary" onClick={(e) => e.stopPropagation()}>
                          {c.CustName}
                        </Link>
                      </td>
                      <td className="px-3 py-3 text-muted-foreground">{c.CustAlias}</td>
                      <td className="px-3 py-3">{c.ContactPerson || '—'}</td>
                      <td className="num px-3 py-3 text-[13px]">{c.Mobile || '—'}</td>
                      <td className="px-3 py-3 text-muted-foreground">{c.CustMail || '—'}</td>
                      <td className="num px-3 py-3 text-[12.5px]">{c.GstNum || '—'}</td>
                      <td className="px-3 py-3 text-center">
                        {openCount(c.CustId) ? <Chip tone="primary">{openCount(c.CustId)}</Chip> : <span className="text-muted-foreground">0</span>}
                      </td>
                      <td className="px-3 py-3">{c.Active === 'Y' ? <Chip tone="teal">Active</Chip> : <Chip>Inactive</Chip>}</td>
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
