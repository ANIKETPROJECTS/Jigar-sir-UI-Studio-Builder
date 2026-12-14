import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Chip } from '@/components/common';
import { useDb } from '@/mock/store';
import { isArchivedRecord } from '@/mock/live-data';
import type { Customer } from '@/mock/live-data';

function Detail({ label, value }: { label: string; value?: string }) {
  return <div className="min-w-0"><dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm">{value || '—'}</dd></div>;
}

export function ClientDetailsDialog({ client, onClose }: { client: Customer | null; onClose: () => void }) {
  const db = useDb();
  const contacts = client ? db.contacts.filter((contact) => contact.fkCustId === client.CustId && !isArchivedRecord('contact', contact.ContId)) : [];
  return (
    <Dialog open={!!client} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        {client && <>
          <DialogHeader><DialogTitle className="pr-8 text-xl">{client.CustName}</DialogTitle></DialogHeader>
          <div><Chip tone={client.Active === 'Y' ? 'teal' : 'muted'}>{client.Active === 'Y' ? 'Active' : 'Inactive'}</Chip></div>
          <section className="rounded-xl border p-5">
            <h2 className="mb-4 font-semibold">Client details</h2>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
              <Detail label="Customer name" value={client.CustName} /><Detail label="Short name" value={client.CustAlias} />
              <Detail label="PAN number" value={client.PanNum} /><Detail label="GST number" value={client.GstNum} />
              <Detail label="Contact person" value={client.ContactPerson} /><Detail label="Email" value={client.CustMail} />
              <Detail label="Mobile number" value={client.Mobile} /><Detail label="Telephone number" value={client.CustTele} />
              <Detail label="Address" value={client.CustAddress} /><Detail label="Notes" value={client.Notes} />
            </dl>
          </section>
          <section className="rounded-xl border p-5">
            <h2 className="mb-4 font-semibold">Contacts</h2>
            {contacts.length === 0 ? <p className="text-sm text-muted-foreground">No contacts</p> : <div className="space-y-4">
              {contacts.map((contact) => <div key={contact.ContId} className="rounded-lg bg-muted/40 p-4">
                <div className="mb-3 flex flex-wrap items-center gap-2"><h3 className="font-semibold">{contact.ContPerson}</h3>{contact.DefaultFlg === 'Y' && <Chip tone="primary">Default</Chip>}{contact.Active !== 'Y' && <Chip>Inactive</Chip>}</div>
                <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Detail label="Contact type" value={contact.ContType} /><Detail label="Address" value={contact.ContAddress} />
                  <Detail label="Mobile 1" value={contact.ContMobile1} /><Detail label="Mobile 2" value={contact.ContMobile2} />
                  <Detail label="Telephone 1" value={contact.ContTele1} /><Detail label="Telephone 2" value={contact.ContTele2} />
                  <Detail label="Email 1" value={contact.ContMail1} /><Detail label="Email 2" value={contact.ContMail2} /><Detail label="Notes" value={contact.Notes} />
                </dl>
              </div>)}
            </div>}
          </section>
        </>}
      </DialogContent>
    </Dialog>
  );
}
