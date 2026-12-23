import { useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { ContactRound, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { NativeSelect } from '@/components/common';
import { Chip, EmptyState, inputCls } from '@/components/common';
import { useDb } from '@/mock/store';
import { cn } from '@/lib/utils';
import { ArchiveRecordButton } from '@/components/archive-record-button';
import { ListPagination } from '@/components/list-pagination';
import { canPerformAction, isArchivedRecord } from '@/mock/live-data';
import { useListPagination } from '@/hooks/use-list-pagination';

type StatusFilter = 'Active' | 'Inactive' | 'All';

export default function ContactsList() {
  const db = useDb();
  const [, navigate] = useLocation();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('Active');
  const [enquiryFilter, setEnquiryFilter] = useState<'all' | 'open' | 'none'>('all');
  const [addOpen, setAddOpen] = useState(false);
  const [clientId, setClientId] = useState('');
  const [existingContactId, setExistingContactId] = useState('');
  const canCreate = canPerformAction('contacts', 'create') && canPerformAction('clients', 'edit');
  const canEdit = canPerformAction('contacts', 'edit') && canPerformAction('clients', 'edit');
  const openCount = (clientId: number) => db.enquiries.filter((enquiry) =>
    enquiry.fkCustId === clientId && !isArchivedRecord('enquiry', enquiry.EnquiryId) &&
    ['New', 'Contacted', 'Quote Sent', 'Negotiation', 'On Hold'].includes(enquiry.Stage)
  ).length;
  const availableClientContacts = useMemo(() => db.contacts.filter((contact) =>
    clientId &&
    contact.fkCustId === Number(clientId) &&
    !isArchivedRecord('contact', contact.ContId),
  ), [clientId, db.contacts]);
  const canContinue = existingContactId ? canEdit : canCreate;

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return db.contacts
      .filter((contact) => !isArchivedRecord('contact', contact.ContId) && !isArchivedRecord('client', contact.fkCustId))
      .filter((contact) => filter === 'All' || (filter === 'Active' ? contact.Active === 'Y' : contact.Active === 'N'))
      .filter((contact) => enquiryFilter === 'all' || (enquiryFilter === 'open' ? openCount(contact.fkCustId) > 0 : openCount(contact.fkCustId) === 0))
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
  }, [db.contacts, db.customers, db.enquiries, db.archivedKeys, filter, enquiryFilter, query]);
  const pagination = useListPagination(rows, JSON.stringify([query, filter, enquiryFilter]));

  return (
    <div className="clients-page h-full overflow-y-auto bg-white text-slate-900">
      <div className="mx-auto max-w-7xl px-4 py-6 md:px-8">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">Contacts</h1>
          </div>
          {(canCreate || canEdit) && <Button className="gap-1.5" onClick={() => { setClientId(''); setExistingContactId(''); setAddOpen(true); }} data-testid="button-new-contact">
            <Plus className="h-4 w-4" /> {canCreate ? 'Add Contact' : 'Edit Contact'}
          </Button>}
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
          <select aria-label="Filter by client open enquiries" value={enquiryFilter} onChange={(event) => setEnquiryFilter(event.target.value as typeof enquiryFilter)} data-testid="filter-contact-enquiries" className="rounded-lg border bg-card px-3 py-2 text-sm">
            <option value="all">All enquiries</option>
            <option value="open">With open enquiries</option>
            <option value="none">No open enquiries</option>
          </select>
          <span className="text-xs text-muted-foreground" data-testid="text-contact-count">{rows.length} contacts</span>
        </div>

        <div>
          {rows.length === 0 ? (
            <EmptyState
              icon={<ContactRound className="h-5 w-5" />}
              title={query || filter !== 'Active' || enquiryFilter !== 'all' ? 'No contacts match your filters' : 'No contacts yet'}
              action={query || filter !== 'Active' || enquiryFilter !== 'all' ? <Button variant="outline" onClick={() => { setQuery(''); setFilter('Active'); setEnquiryFilter('all'); }}>Clear filters</Button> : undefined}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] table-fixed text-sm">
                <colgroup><col className="w-[19%]" /><col className="w-[16%]" /><col className="w-[13%]" /><col className="w-[20%]" /><col className="w-[10%]" /><col className="w-[10%]" /><col className="w-[12%]" /></colgroup>
                <thead className="border-b text-[11.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    {['Customer Name', 'Contact Person', 'Mobile', 'Email', 'Enquiries', 'Status'].map((heading) => (
                      <th key={heading} className="px-3 py-2.5 text-left">{heading}</th>
                    ))}
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.rows.map((contact) => {
                    const client = db.customers.find((item) => item.CustId === contact.fkCustId);
                    return (
                      <tr key={contact.ContId} className="border-b last:border-0 hover:bg-accent/40" data-testid={`row-contact-${contact.ContId}`}>
                        <td className="break-words px-3 py-3 font-semibold"><Link href={`/clients/${contact.fkCustId}/view`} className="hover:text-primary">{client?.CustName ?? 'Unknown client'}</Link></td>
                        <td className="break-words px-3 py-3">{contact.ContPerson}</td>
                        <td className="num break-words px-3 py-3 text-[13px]">{contact.ContMobile1 || contact.ContMobile2 || '—'}</td>
                        <td className="break-words px-3 py-3 text-muted-foreground">{contact.ContMail1 || contact.ContMail2 || '—'}</td>
                        <td className="px-3 py-3" title="Open enquiries for this customer">{openCount(contact.fkCustId) ? <Chip tone="primary">{openCount(contact.fkCustId)}</Chip> : '0'}</td>
                        <td className="px-3 py-3">{contact.Active === 'Y' ? <Chip tone="teal">Active</Chip> : <Chip>Inactive</Chip>}</td>
                        <td className="px-3 py-2 text-right">
                          <div className="inline-flex items-center gap-1">
                            {canEdit && <Button type="button" variant="ghost" size="sm" onClick={() => navigate(`/clients/${contact.fkCustId}`)} data-testid={`button-edit-contact-${contact.ContId}`}>Edit</Button>}
                            <ArchiveRecordButton entityType="contact" entityId={contact.ContId} section="contacts" label={contact.ContPerson} />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <ListPagination
            label="contacts"
            page={pagination.page}
            pageSize={pagination.pageSize}
            pageSizeOptions={pagination.pageSizeOptions}
            totalCount={pagination.totalCount}
            totalPages={pagination.totalPages}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.setPageSize}
            testId="contacts"
          />
        </div>
      </div>
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Choose a client contact</DialogTitle>
            <DialogDescription>Select a client, then add a new contact or open one already linked to that client for editing.</DialogDescription>
          </DialogHeader>
          <NativeSelect value={clientId} onChange={(value) => { setClientId(value); setExistingContactId(''); }} testid="select-contact-client">
            <option value="">Choose a client</option>
            {db.customers.filter((client) => client.Active === 'Y').map((client) => <option key={client.CustId} value={client.CustId}>{client.CustName}</option>)}
          </NativeSelect>
          {canEdit && (
            <NativeSelect
              value={existingContactId}
              onChange={setExistingContactId}
              disabled={!clientId || availableClientContacts.length === 0}
              testid="select-existing-client-contact"
            >
              <option value="">Add a new contact</option>
              {availableClientContacts.map((contact) => (
                <option key={contact.ContId} value={contact.ContId}>
                  {contact.ContPerson} · {contact.ContType || 'Contact'}{contact.Active === 'N' ? ' · Inactive' : ''}
                </option>
              ))}
            </NativeSelect>
          )}
          {!canCreate && !availableClientContacts.length && clientId && (
            <p className="text-xs text-muted-foreground">This client has no editable contacts, and your access does not allow creating one.</p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button
              type="button"
              disabled={!clientId || !canContinue}
              onClick={() => {
                const contactQuery = existingContactId
                  ? `editContact=${encodeURIComponent(existingContactId)}`
                  : 'addContact=1';
                setAddOpen(false);
                navigate(`/clients/${clientId}?${contactQuery}`);
              }}
              data-testid="button-continue-contact"
            >
              {existingContactId ? 'Edit selected contact' : 'Continue'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
