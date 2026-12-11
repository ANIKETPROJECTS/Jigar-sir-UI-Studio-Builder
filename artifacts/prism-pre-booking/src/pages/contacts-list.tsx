import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { ContactRound, Search } from 'lucide-react';
import { Chip, EmptyState, inputCls } from '@/components/common';
import { useDb } from '@/mock/store';
import { cn } from '@/lib/utils';

type StatusFilter = 'Active' | 'Inactive' | 'All';

export default function ContactsList() {
  const db = useDb();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('Active');

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return db.contacts
      .filter((contact) => filter === 'All' || (filter === 'Active' ? contact.Active === 'Y' : contact.Active === 'N'))
      .filter((contact) => {
        const client = db.customers.find((item) => item.CustId === contact.fkCustId);
        return !term || [
          contact.ContPerson,
          contact.ContType,
          contact.ContMobile1,
          contact.ContMobile2,
          contact.ContMail1,
          contact.ContMail2,
          client?.CustName ?? '',
          client?.CustAlias ?? '',
        ].some((value) => value.toLowerCase().includes(term));
      })
      .sort((a, b) => a.ContPerson.localeCompare(b.ContPerson));
  }, [db.contacts, db.customers, filter, query]);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-7xl px-4 py-6 md:px-8">
        <div className="mb-5">
          <div className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Contact Master</div>
          <h1 className="text-2xl font-extrabold tracking-tight">Contacts</h1>
          <p className="mt-1 text-sm text-muted-foreground">Contacts belong to a client. Open a client record to add or update its contacts.</p>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input
              className={cn(inputCls, 'pl-9')}
              placeholder="Search contacts, clients, phone, email…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              data-testid="input-search-contacts"
            />
          </div>
          <div className="flex rounded-lg border bg-card p-0.5" aria-label="Filter contacts by status">
            {(['Active', 'Inactive', 'All'] as const).map((status) => (
              <button
                key={status}
                onClick={() => setFilter(status)}
                data-testid={`filter-contacts-${status.toLowerCase()}`}
                aria-pressed={filter === status}
                className={cn('rounded-md px-3 py-1.5 text-xs font-semibold transition', filter === status ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
              >
                {status}
              </button>
            ))}
          </div>
          <span className="text-xs text-muted-foreground" data-testid="text-contact-count">{rows.length} contacts</span>
        </div>

        <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
          {rows.length === 0 ? (
            <EmptyState
              icon={<ContactRound className="h-5 w-5" />}
              title={query ? 'No contacts match your search' : 'No contacts yet'}
              body={query ? 'Try a different name, client, phone number, or email.' : 'Contacts are managed from their client records.'}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead className="border-b bg-muted/40 text-[11.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    {['Contact', 'Type', 'Client', 'Mobile', 'Email', 'Default', 'Status'].map((heading) => (
                      <th key={heading} className="px-3 py-2.5 text-left">{heading}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((contact) => {
                    const client = db.customers.find((item) => item.CustId === contact.fkCustId);
                    return (
                      <tr key={contact.ContId} className="border-b last:border-0 hover:bg-accent/40" data-testid={`row-contact-${contact.ContId}`}>
                        <td className="px-3 py-3 font-semibold">
                          <Link href={`/clients/${contact.fkCustId}`} className="hover:text-primary" data-testid={`link-contact-client-${contact.ContId}`}>
                            {contact.ContPerson}
                          </Link>
                        </td>
                        <td className="px-3 py-3"><Chip>{contact.ContType || '—'}</Chip></td>
                        <td className="px-3 py-3">
                          <Link href={`/clients/${contact.fkCustId}`} className="hover:text-primary">
                            {client?.CustName ?? 'Unknown client'}
                          </Link>
                        </td>
                        <td className="num px-3 py-3 text-[13px]">{contact.ContMobile1 || contact.ContMobile2 || '—'}</td>
                        <td className="px-3 py-3 text-muted-foreground">{contact.ContMail1 || contact.ContMail2 || '—'}</td>
                        <td className="px-3 py-3">{contact.DefaultFlg === 'Y' ? <Chip tone="primary">Default</Chip> : '—'}</td>
                        <td className="px-3 py-3">{contact.Active === 'Y' ? <Chip tone="teal">Active</Chip> : <Chip>Inactive</Chip>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
