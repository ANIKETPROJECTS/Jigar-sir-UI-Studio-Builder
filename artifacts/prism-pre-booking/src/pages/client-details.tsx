import { useLocation, useParams } from 'wouter';
import { ArrowLeft, Pencil, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Chip, EmptyState } from '@/components/common';
import { useDb } from '@/mock/store';
import { canPerformAction, isArchivedRecord } from '@/mock/live-data';

function Detail({ label, value }: { label: string; value?: string }) {
  return <div className="min-w-0"><dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt><dd className="mt-1.5 whitespace-pre-wrap break-words text-sm">{value || '—'}</dd></div>;
}

export default function ClientDetails() {
  const { id } = useParams<{ id: string }>();
  const [, navigate] = useLocation();
  const db = useDb();
  const client = db.customers.find((item) => item.CustId === Number(id) && !isArchivedRecord('client', item.CustId));
  const contacts = client ? db.contacts.filter((contact) => contact.fkCustId === client.CustId && !isArchivedRecord('contact', contact.ContId)) : [];
  if (!client) return <EmptyState icon={<Users className="h-5 w-5" />} title="Client not found" action={<Button onClick={() => navigate('/clients')}>Back to Clients</Button>} />;
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 md:px-8">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" size="icon" aria-label="Back to clients" onClick={() => navigate('/clients')}><ArrowLeft className="h-4 w-4" /></Button>
          <div className="min-w-0 flex-1"><h1 className="break-words text-2xl font-extrabold tracking-tight">{client.CustName}</h1></div>
          <Chip tone={client.Active === 'Y' ? 'teal' : 'muted'}>{client.Active === 'Y' ? 'Active' : 'Inactive'}</Chip>
          {canPerformAction('clients', 'edit') && <Button variant="outline" className="gap-2" onClick={() => navigate(`/clients/${client.CustId}`)}><Pencil className="h-4 w-4" /> Edit Client</Button>}
        </div>
        <section className="overflow-hidden rounded-2xl border bg-card shadow-sm">
          <h2 className="border-b px-5 py-4 font-bold">Client details</h2>
          <dl className="grid grid-cols-1 gap-x-8 gap-y-6 p-5 sm:grid-cols-2">
            <Detail label="Customer name" value={client.CustName} /><Detail label="Short name" value={client.CustAlias} />
            <Detail label="PAN number" value={client.PanNum} /><Detail label="GST number" value={client.GstNum} />
            <Detail label="Contact person" value={client.ContactPerson} /><Detail label="Email" value={client.CustMail} />
            <Detail label="Mobile number" value={client.Mobile} /><Detail label="Telephone number" value={client.CustTele} />
            <Detail label="Address" value={client.CustAddress} /><Detail label="Notes" value={client.Notes} />
          </dl>
        </section>
        <section className="overflow-hidden rounded-2xl border bg-card shadow-sm">
          <h2 className="border-b px-5 py-4 font-bold">Contacts</h2>
          {contacts.length === 0 ? <p className="p-5 text-sm text-muted-foreground">No contacts</p> : <div className="grid gap-4 p-5 lg:grid-cols-2">
            {contacts.map((contact) => <div key={contact.ContId} className="rounded-xl border bg-background/50 p-5">
              <div className="mb-5 flex flex-wrap items-center gap-2"><h3 className="font-semibold">{contact.ContPerson}</h3>{contact.DefaultFlg === 'Y' && <Chip tone="primary">Default</Chip>}{contact.Active !== 'Y' && <Chip>Inactive</Chip>}</div>
              <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Detail label="Contact type" value={contact.ContType} /><Detail label="Address" value={contact.ContAddress} />
                <Detail label="Mobile 1" value={contact.ContMobile1} /><Detail label="Mobile 2" value={contact.ContMobile2} />
                <Detail label="Telephone 1" value={contact.ContTele1} /><Detail label="Telephone 2" value={contact.ContTele2} />
                <Detail label="Email 1" value={contact.ContMail1} /><Detail label="Email 2" value={contact.ContMail2} /><Detail label="Notes" value={contact.Notes} />
              </dl>
            </div>)}
          </div>}
        </section>
      </div>
    </div>
  );
}
