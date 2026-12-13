import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'wouter';
import { ArrowLeft, Ban, Briefcase, Check, MessagesSquare, Pencil, Plus, RotateCcw, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { AuditFooter, Chip, EmptyState, SectionCard, StageChip, TextField, YNToggle } from '@/components/common';
import { DuplicateBanner, findDuplicates } from '@/components/duplicate-banner';
import { ContactSheet } from '@/components/contact-sheet';
import { useDb, useUi } from '@/mock/store';
import { canPerformAction, isArchivedRecord, service, type Contact, type Customer } from '@/mock/live-data';
import { fmtINR } from '@/lib/format';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

const blank: Customer = { CustId: 0, CustName: '', CustAlias: '', PanNum: '', GstNum: '', CustAddress: '', CustMail: '', ContactPerson: '', Mobile: '', CustTele: '', Notes: '', Active: 'Y', fkUserIDO: 1, fkUserID: 1, CreateDate: '', ModifiedDate: '' };

export default function ClientForm() {
  const params = useParams<{ id?: string }>();
  const isNew = !params.id || params.id === 'new';
  const id = isNew ? 0 : Number(params.id);
  const db = useDb();
  const ui = useUi();
  const [, navigate] = useLocation();
  const existing = db.customers.find((c) => c.CustId === id);
  const [f, setF] = useState<Customer>(existing ?? blank);
  const [contacts, setContacts] = useState<Contact[]>(() => (id ? db.contacts.filter((c) => c.fkCustId === id) : []));
  const initial = useRef(JSON.stringify({ f: existing ?? blank, contacts: id ? db.contacts.filter((c) => c.fkCustId === id) : [] }));
  const [tried, setTried] = useState(false);
  const [ignoreDup, setIgnoreDup] = useState(false);
  const [sheet, setSheet] = useState<{ open: boolean; c: Contact | null; idx: number }>({ open: false, c: null, idx: -1 });
  const [confirmLeave, setConfirmLeave] = useState(false);
  const blockedByArchive = (!isNew && isArchivedRecord('client', id)) || contacts.some((contact) => isArchivedRecord('contact', contact.ContId));
  const canSave = canPerformAction('clients', isNew ? 'create' : 'edit') && !blockedByArchive;
  const canCreateContact = canPerformAction('contacts', 'create') && canPerformAction('clients', isNew ? 'create' : 'edit') && !blockedByArchive;
  const canEditContact = canPerformAction('contacts', 'edit') && canPerformAction('clients', isNew ? 'create' : 'edit') && !blockedByArchive;

  useEffect(() => {
    if (isNew) return;
    const url = new URL(window.location.href);
    const requestedContactId = url.searchParams.get('editContact');
    if (requestedContactId) {
      const idx = contacts.findIndex((contact) => String(contact.ContId) === requestedContactId);
      if (canEditContact && idx >= 0) {
        setSheet({ open: true, c: contacts[idx] ?? null, idx });
      } else {
        toast({
          title: 'Contact could not be opened',
          description: idx < 0 ? 'That contact is not linked to this client.' : 'You do not have access to edit this contact.',
          variant: 'destructive',
        });
      }
      url.searchParams.delete('editContact');
      window.history.replaceState({}, '', url);
      return;
    }
    if (url.searchParams.get('addContact') === '1' && canCreateContact) {
      setSheet({ open: true, c: null, idx: -1 });
      url.searchParams.delete('addContact');
      window.history.replaceState({}, '', url);
    }
  }, [isNew, id, canCreateContact, canEditContact, contacts]);

  const dirty = JSON.stringify({ f, contacts }) !== initial.current;
  useEffect(() => {
    ui.setDirty(dirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty]);
  useEffect(() => () => ui.setDirty(false), []); // eslint-disable-line react-hooks/exhaustive-deps

  const set = <K extends keyof Customer>(k: K, v: Customer[K]) => setF((p) => ({ ...p, [k]: v }));
  const dups = useMemo(() => (ignoreDup ? [] : findDuplicates(db.customers, f, id)), [db.customers, f.CustName, f.Mobile, f.GstNum, ignoreDup, id]); // eslint-disable-line react-hooks/exhaustive-deps

  const errs: Partial<Record<keyof Customer, string>> = {
    CustName: !f.CustName.trim() ? 'Customer Name is required' : f.CustName.length > 50 ? 'Max 50 characters' : '',
    CustAlias: !f.CustAlias.trim() ? 'Short Name is required' : f.CustAlias.length > 15 ? 'Max 15 characters' : '',
    PanNum: f.PanNum && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(f.PanNum) ? 'Expected format AAAAA9999A' : f.PanNum.length > 20 ? 'Max 20' : '',
    GstNum: f.GstNum.length > 20 ? 'Max 20 characters' : '',
    CustAddress: f.CustAddress.length > 250 ? 'Max 250' : '',
    CustMail: f.CustMail.length > 35 ? 'Max 35' : f.CustMail && !/^\S+@\S+\.\S+$/.test(f.CustMail) ? 'Enter a valid email' : '',
    ContactPerson: f.ContactPerson.length > 30 ? 'Max 30' : '',
    Mobile: f.Mobile.length > 20 ? 'Max 20' : '',
    CustTele: f.CustTele.length > 30 ? 'Max 30' : '',
    Notes: f.Notes.length > 500 ? 'Max 500' : '',
  };
  const hasErr = Object.values(errs).some(Boolean);
  const E = (k: keyof Customer) => (tried || (k !== 'CustName' && k !== 'CustAlias') ? errs[k] : '');

  const save = async () => {
    setTried(true);
    if (hasErr) {
      toast({ title: 'Please fix the highlighted fields', variant: 'destructive' });
      return;
    }
    const def = contacts.find((c) => c.DefaultFlg === 'Y');
    const rec = { ...f, ContactPerson: f.ContactPerson || def?.ContPerson || '', Mobile: f.Mobile || def?.ContMobile1 || '' };
    try {
      const saved = await service.saveClient(rec, contacts);
      const savedContacts = service.getContacts(saved.CustId);
      initial.current = JSON.stringify({ f: saved, contacts: savedContacts });
      setF(saved);
      setContacts(savedContacts);
      ui.setDirty(false);
      toast({ title: isNew ? 'Client created' : 'Client saved', description: `${saved.CustName} · ${savedContacts.length} contact(s)` });
      if (isNew) navigate(`/clients/${saved.CustId}`, { replace: true });
    } catch (error) {
      toast({ title: 'Client could not be saved', description: error instanceof Error ? error.message : 'Check your connection and try again.', variant: 'destructive' });
    }
  };
  const cancel = () => (dirty ? setConfirmLeave(true) : navigate('/clients'));

  const upsertContact = (c: Contact) => {
    setContacts((list) => {
      let next = [...list];
      if (sheet.idx >= 0) next[sheet.idx] = c;
      else next.push({ ...c, ContId: 0 });
      if (c.DefaultFlg === 'Y') next = next.map((x, i) => ({ ...x, DefaultFlg: (sheet.idx >= 0 ? i === sheet.idx : i === next.length - 1) ? 'Y' : 'N' }));
      if (!next.some((x) => x.DefaultFlg === 'Y') && next.length) next[0] = { ...next[0], DefaultFlg: 'Y' };
      return next;
    });
  };
  const setDefault = (i: number) => setContacts((l) => l.map((x, j) => ({ ...x, DefaultFlg: i === j ? 'Y' : 'N' })));
  const toggleActive = (i: number) => setContacts((l) => l.map((x, j) => (i === j ? { ...x, Active: x.Active === 'Y' ? 'N' : 'Y' } : x)));

  const enquiries = db.enquiries.filter((e) => e.fkCustId === id && !isArchivedRecord('enquiry', e.EnquiryId));
  const projects = db.projects.filter((p) => p.fkCustId === id && !isArchivedRecord('project', p.ProjId));

  if (!isNew && !existing)
    return (
      <EmptyState icon={<Users className="h-5 w-5" />} title="Client not found" action={<Button onClick={() => navigate('/clients')}>Back to Clients</Button>} />
    );

  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 overflow-y-auto">
        <form
          className="mx-auto max-w-6xl space-y-5 px-4 py-6 md:px-8"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') cancel();
          }}
        >
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={cancel} className="flex h-9 w-9 items-center justify-center rounded-lg border bg-card hover:bg-muted" data-testid="button-back">
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Customer Master · mCustomer</div>
              <h1 className="truncate text-2xl font-extrabold tracking-tight">{isNew ? 'New Client' : f.CustName || 'Untitled client'}</h1>
            </div>
            {!isNew && (
              <Button type="button" variant="outline" className="gap-1.5" onClick={() => navigate(`/?client=${id}`)} data-testid="button-open-workspace-top">
                <MessagesSquare className="h-4 w-4" /> Open Workspace
              </Button>
            )}
          </div>

          <DuplicateBanner matches={dups} onContinue={() => setIgnoreDup(true)} />

          <SectionCard title="Client details" desc="Same form for add and edit. Enter saves, Esc cancels.">
            <div className="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-2">
              <TextField label="Customer Name" dbName="CustName" required max={50} value={f.CustName} onChange={(v) => set('CustName', v)} error={E('CustName')} testid="input-custname" autoFocus={isNew} />
              <TextField label="Short Name" dbName="CustAlias" required max={15} value={f.CustAlias} onChange={(v) => set('CustAlias', v)} error={E('CustAlias')} testid="input-custalias" />
              <TextField label="PAN Number" dbName="PanNum" max={20} value={f.PanNum} onChange={(v) => set('PanNum', v.toUpperCase())} error={E('PanNum')} hint="Format AAAAA9999A" testid="input-pannum" />
              <TextField label="GST Number" dbName="GstNum" max={20} value={f.GstNum} onChange={(v) => set('GstNum', v.toUpperCase())} error={E('GstNum')} hint={f.GstNum && f.GstNum.length !== 15 ? `GSTIN is 15 characters (${f.GstNum.length} entered)` : '15-character GSTIN, e.g. 27ASERF2334REDC'} testid="input-gstnum" />
              <TextField className="md:row-span-2" textarea rows={4} label="Address" dbName="CustAddress" max={250} value={f.CustAddress} onChange={(v) => set('CustAddress', v)} error={E('CustAddress')} testid="input-custaddress" />
              <TextField label="Email" dbName="CustMail" max={35} value={f.CustMail} onChange={(v) => set('CustMail', v)} error={E('CustMail')} testid="input-custmail" />
              <TextField label="Contact Person" dbName="ContactPerson" max={30} value={f.ContactPerson} onChange={(v) => set('ContactPerson', v)} error={E('ContactPerson')} hint="Primary person shown in lists" testid="input-contactperson" />
              <TextField label="Mobile No" dbName="Mobile" max={20} value={f.Mobile} onChange={(v) => set('Mobile', v)} error={E('Mobile')} testid="input-mobile" />
              <TextField label="Telephone Number" dbName="CustTele" max={30} value={f.CustTele} onChange={(v) => set('CustTele', v)} error={E('CustTele')} testid="input-custtele" />
              <TextField className="md:col-span-2" textarea label="Notes" dbName="Notes" max={500} value={f.Notes} onChange={(v) => set('Notes', v)} error={E('Notes')} testid="input-notes" />
              <YNToggle label="Active" value={f.Active} onChange={(v) => set('Active', v)} testid="switch-active" hint="Inactive clients are hidden from pickers" />
            </div>
            <AuditFooter rec={f} className="mt-5 border-t pt-3" />
          </SectionCard>

          <SectionCard
            title="Contacts"
            desc="mContact via mCustomer_Contact – many contacts per client, one default"
            actions={
              canCreateContact ? <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => setSheet({ open: true, c: null, idx: -1 })} data-testid="button-add-contact">
                <Plus className="h-4 w-4" /> Add Contact
              </Button> : undefined
            }
          >
            {blockedByArchive && <div role="note" className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">This client or one of its contacts is in Archive. Restore it from Archive before editing this client.</div>}
            {contacts.length === 0 ? (
              <EmptyState icon={<Users className="h-5 w-5" />} title="No contacts yet" body="Add the manager, accounts and post-production people you deal with." action={canCreateContact ? <Button type="button" onClick={() => setSheet({ open: true, c: null, idx: -1 })}>+ Add Contact</Button> : undefined} />
            ) : (
              <div className="-mx-5 -my-5 overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <thead className="border-b bg-muted/40 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 text-left">Sr No</th>
                      <th className="px-3 py-2.5 text-left">Contact Type</th>
                      <th className="px-3 py-2.5 text-left">Contact Person</th>
                      <th className="px-3 py-2.5 text-left">Contact Address</th>
                      <th className="px-3 py-2.5 text-left">Mobile1</th>
                      <th className="px-3 py-2.5 text-left">Mobile2</th>
                      <th className="px-3 py-2.5 text-center">Default</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {contacts.map((c, i) => (
                      <tr key={c.ContId === 0 ? `new-${i}` : c.ContId} className={cn('border-b last:border-0', c.Active === 'N' && 'opacity-50')} data-testid={`row-contact-${i}`}>
                        <td className="num px-4 py-3 text-xs text-muted-foreground">{i + 1}</td>
                        <td className="px-3 py-3"><Chip>{c.ContType || '—'}</Chip></td>
                        <td className="px-3 py-3 font-semibold">{c.ContPerson}{isArchivedRecord('contact', c.ContId) ? <span className="ml-2 text-xs font-normal text-amber-700">(in Archive)</span> : c.Active === 'N' && <span className="ml-2 text-xs font-normal">(inactive)</span>}</td>
                        <td className="max-w-[200px] truncate px-3 py-3 text-muted-foreground">{c.ContAddress || '—'}</td>
                        <td className="num px-3 py-3 text-[13px]">{c.ContMobile1 || '—'}</td>
                        <td className="num px-3 py-3 text-[13px]">{c.ContMobile2 || '—'}</td>
                        <td className="px-3 py-3 text-center">
                          <button type="button" disabled={!canEditContact} onClick={() => setDefault(i)} className={cn('inline-flex h-5 w-5 items-center justify-center rounded-full border-2 transition disabled:cursor-not-allowed disabled:opacity-60', c.DefaultFlg === 'Y' ? 'border-primary bg-primary text-primary-foreground' : 'border-input hover:border-primary')} data-testid={`radio-default-${i}`} aria-label="Set default">
                            {c.DefaultFlg === 'Y' && <Check className="h-3 w-3" />}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex gap-1">
                            {canEditContact && !isArchivedRecord('contact', c.ContId) && <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 text-xs" onClick={() => setSheet({ open: true, c, idx: i })} data-testid={`button-edit-contact-${i}`}>
                              <Pencil className="h-3.5 w-3.5" /> Edit
                            </Button>}
                            {canEditContact && !isArchivedRecord('contact', c.ContId) && <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 text-xs" onClick={() => toggleActive(i)} data-testid={`button-deactivate-contact-${i}`}>
                              {c.Active === 'Y' ? <><Ban className="h-3.5 w-3.5" /> Deactivate</> : <><RotateCcw className="h-3.5 w-3.5" /> Activate</>}
                            </Button>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>

          {!isNew && (
            <SectionCard
              title="Projects & Enquiries of this client"
              desc="Read-only"
              actions={
                <Button type="button" size="sm" className="gap-1.5" onClick={() => navigate(`/?client=${id}`)} data-testid="button-open-workspace">
                  <MessagesSquare className="h-4 w-4" /> Open Workspace
                </Button>
              }
            >
              <div className="flex gap-3 overflow-x-auto pb-1">
                {enquiries.map((e) => (
                  <Link key={e.EnquiryId} href={`/?enq=${e.EnquiryId}`} className="w-64 shrink-0 rounded-xl border bg-background p-3 transition hover:border-primary/50 hover:shadow-sm">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="num text-[11px] text-muted-foreground">{e.EnqNo}</span>
                      <StageChip stage={e.Stage} />
                    </div>
                    <div className="line-clamp-2 text-sm font-semibold">{e.Requirement}</div>
                    <div className="num mt-1 text-xs text-muted-foreground">{fmtINR(e.ExpectedValue)}</div>
                  </Link>
                ))}
                {projects.map((p) => (
                  <Link key={p.ProjId} href={`/projects/${p.ProjId}`} className="w-64 shrink-0 rounded-xl border border-teal-200 bg-teal-50/40 p-3 transition hover:shadow-sm dark:border-teal-900 dark:bg-teal-950/30">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="flex items-center gap-1 text-[11px] font-semibold text-teal-700 dark:text-teal-300"><Briefcase className="h-3 w-3" /> Project</span>
                      <Chip>{p.ProjType}</Chip>
                    </div>
                    <div className="text-sm font-semibold">{p.ProjName}</div>
                    <div className="text-xs text-muted-foreground">{p.MktStatus}</div>
                  </Link>
                ))}
                {!enquiries.length && !projects.length && <p className="text-sm text-muted-foreground">No enquiries or projects yet. Open the Workspace to log the first conversation.</p>}
              </div>
            </SectionCard>
          )}
          <div className="h-4" />
        </form>
      </div>

      <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t bg-card/95 px-4 py-3 backdrop-blur md:px-8">
        <span className={cn('text-xs', dirty ? 'font-semibold text-amber-600' : 'text-muted-foreground')}>{dirty ? 'Unsaved changes' : 'All changes saved'}</span>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={cancel} data-testid="button-cancel">
            Cancel
          </Button>
          {!canSave && <span className="self-center text-xs text-muted-foreground">{blockedByArchive ? 'Restore from Archive to edit' : 'View-only access'}</span>}
          {canSave && <Button type="button" onClick={save} data-testid="button-save-client">
            Save
          </Button>}
        </div>
      </div>

      <ContactSheet open={sheet.open} onOpenChange={(o) => setSheet((s) => ({ ...s, open: o }))} initial={sheet.c} onOk={upsertContact} />
      <AlertDialog open={confirmLeave} onOpenChange={setConfirmLeave}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
            <AlertDialogDescription>Your edits to this client and its contacts will be lost.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                ui.setDirty(false);
                navigate('/clients');
              }}
            >
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
