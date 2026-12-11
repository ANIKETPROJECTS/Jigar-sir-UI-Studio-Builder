import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { CircleCheckBig, Plus, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Chip, EditableList, FieldLabel, NativeSelect, TextField, YNToggle, inputCls } from '@/components/common';
import { useDb } from '@/mock/store';
import { LOST_REASONS, service, type Enquiry, type Project, type ProjectEstimate, type YN } from '@/mock/live-data';
import { blankProject } from '@/lib/blank';
import { fmtDateTime, fmtINR, fromLocalInput } from '@/lib/format';
import { toast } from '@/hooks/use-toast';
import { moveStage, runDbAction, sys } from './helpers';

export function WonDialog({ open, onOpenChange, enquiry }: { open: boolean; onOpenChange: (b: boolean) => void; enquiry: Enquiry }) {
  const db = useDb();
  const [p, setP] = useState<Project>(blankProject());
  const [scope, setScope] = useState('');
  const [terms, setTerms] = useState('');
  const [created, setCreated] = useState<Project | null>(null);
  const [tried, setTried] = useState(false);
  const quotes = db.quotes.filter((q) => q.fkEnquiryId === enquiry.EnquiryId).sort((a, b) => b.VersionNo - a.VersionNo);
  const source = quotes.find((q) => q.QuoteStatus === 'Accepted') ?? quotes[0];

  useEffect(() => {
    if (!open) return;
    setCreated(null);
    setTried(false);
    const mins = source ? source.Lines.reduce((s, l) => s + l.EstHrs * 60 + l.EstMin, 0) : 0;
    const est = new Map<string, ProjectEstimate>();
    source?.Lines.forEach((l, i) => {
      const cur = est.get(l.AccServiceType);
      const h = Math.round((l.EstHrs + l.EstMin / 60) * 100) / 100;
      const lim = l.JobLimit || l.Amount;
      if (cur) est.set(l.AccServiceType, { ...cur, EstHrs: cur.EstHrs + h, LimitValue: cur.LimitValue + lim });
      else est.set(l.AccServiceType, { EstId: Date.now() + i, AccServiceType: l.AccServiceType, EstHrs: h, LimitValue: lim, AlertPct: 80 });
    });
    const cust = db.customers.find((c) => c.CustId === enquiry.fkCustId);
    const name = enquiry.Requirement.split(/[–,-]/)[0].trim();
    setP({
      ...blankProject(enquiry.fkCustId),
      fkContId: enquiry.fkContId,
      ProjName: name.slice(0, 30),
      ProjAlias: (cust?.CustAlias ?? name).slice(0, 15),
      ProjType: /teaser/i.test(enquiry.Requirement) ? 'Teaser' : /ad|tvc|advert/i.test(enquiry.Requirement) ? 'Advertise' : 'Movie',
      FullProjName: enquiry.Requirement,
      MktStatus: 'Project Approved',
      DealHrs: Math.floor(mins / 60),
      DealMin: mins % 60,
      fkInChargeUserId: enquiry.fkOwnerUserId,
      fkEnquiryId: enquiry.EnquiryId,
      PackageFlg: 'N',
      DiscountGiven: source?.DiscountAmt ?? 0,
      DiscountToAdjust: source?.DiscountAdjustFlg === 'Y' ? source.DiscountAmt : 0,
      Estimates: [...est.values()],
    });
    setScope(source?.ScopeOfWork ?? '');
    setTerms(source?.Terms ?? '');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const contacts = db.contacts.filter((c) => c.fkCustId === enquiry.fkCustId);
  const errs = {
    ProjName: !p.ProjName.trim() ? 'Required' : p.ProjName.length > 30 ? 'Max 30 characters' : '',
    ProjAlias: !p.ProjAlias.trim() ? 'Required' : p.ProjAlias.length > 15 ? 'Max 15 characters' : '',
    ProjType: p.ProjType.length > 10 ? 'Max 10 characters' : '',
  };
  const create = async () => {
    setTried(true);
    if (errs.ProjName || errs.ProjAlias || errs.ProjType) return;
    const notes = [scope && `Scope: ${scope}`, terms && `Terms: ${terms}`].filter(Boolean).join('\n').slice(0, 500);
    const saved = await runDbAction(() => service.saveProject({ ...p, Notes: notes }), 'Project could not be created');
    if (!saved) return;
    if (source && source.QuoteStatus !== 'Accepted') {
      const accepted = await runDbAction(() => service.saveQuote({ ...source, QuoteStatus: 'Accepted' }), 'Quote status could not be updated');
      if (!accepted) return;
      sys(enquiry.EnquiryId, `${source.QuoteNo} V${source.VersionNo} accepted`);
    }
    const cur = service.getEnquiries().find((x) => x.EnquiryId === enquiry.EnquiryId) ?? enquiry;
    const won = await moveStage(cur, 'Won', { fkProjId: saved.ProjId, NextFollowUpDate: null });
    if (!won) return;
    sys(enquiry.EnquiryId, `Project created: ${saved.ProjName} (${saved.ProjAlias})`);
    setCreated(saved);
    toast({ title: 'Project created', description: saved.ProjName });
  };
  const setE = (i: number, patch: Partial<ProjectEstimate>) => setP({ ...p, Estimates: p.Estimates.map((e, j) => (j === i ? { ...e, ...patch } : e)) });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto">
        {created ? (
          <div className="flex flex-col items-center py-8 text-center" data-testid="panel-won-success">
            <div className="panel-in mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-teal-50 text-teal-600 dark:bg-teal-950"><CircleCheckBig className="h-8 w-8" /></div>
            <DialogTitle className="text-xl">Won – project created</DialogTitle>
            <DialogDescription className="mt-1">{created.ProjName} ({created.ProjAlias}) is registered with Marketing Status "Project Approved".</DialogDescription>
            <div className="mt-6 flex gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)} data-testid="button-stay-workspace">Back to chat</Button>
              <Button asChild><Link href={`/projects/${created.ProjId}`} data-testid="link-open-project">Open Project</Link></Button>
            </div>
          </div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Convert to Project</DialogTitle>
              <DialogDescription>
                Prefilled from {source ? <b>{source.QuoteNo} V{source.VersionNo} ({source.QuoteStatus}, {fmtINR(source.TotalAmt)})</b> : 'the enquiry (no quote yet)'}. Everything is editable.
              </DialogDescription>
            </DialogHeader>
            <form className="grid grid-cols-1 gap-4 md:grid-cols-2" onSubmit={(ev) => { ev.preventDefault(); create(); }}>
              <div className="space-y-1.5"><FieldLabel>Customer</FieldLabel><div className={`${inputCls} bg-muted/50`}>{db.customers.find((c) => c.CustId === enquiry.fkCustId)?.CustName}</div></div>
              <div className="space-y-1.5">
                <FieldLabel>Contact Person</FieldLabel>
                <NativeSelect value={p.fkContId} onChange={(v) => setP({ ...p, fkContId: Number(v) })}>
                  <option value={-1}>— None —</option>
                  {contacts.map((c) => <option key={c.ContId} value={c.ContId}>{c.ContPerson}</option>)}
                </NativeSelect>
              </div>
              <TextField label="Project Name" dbName="ProjName" required max={30} value={p.ProjName} onChange={(v) => setP({ ...p, ProjName: v })} error={tried || p.ProjName.length > 30 ? errs.ProjName : ''} testid="input-convert-projname" />
              <TextField label="Short Name" dbName="ProjAlias" required max={15} value={p.ProjAlias} onChange={(v) => setP({ ...p, ProjAlias: v })} error={tried || p.ProjAlias.length > 15 ? errs.ProjAlias : ''} testid="input-convert-projalias" />
              <EditableList id="dl-cv-type" options={db.lookups.ProjType} />
              <TextField label="Project Type" dbName="ProjType" max={10} list="dl-cv-type" value={p.ProjType} onChange={(v) => setP({ ...p, ProjType: v })} error={errs.ProjType} testid="input-convert-projtype" />
              <div className="space-y-1.5"><FieldLabel>Marketing Status</FieldLabel><div className="flex h-[38px] items-center"><Chip tone="primary">Project Approved</Chip><span className="ml-2 text-xs text-muted-foreground">maps to WIP</span></div></div>
              <div className="grid grid-cols-2 gap-3">
                <TextField label="Deal Hours" type="number" value={p.DealHrs} onChange={(v) => setP({ ...p, DealHrs: Number(v) })} hint="Sum from quote" testid="input-convert-dealhrs" />
                <TextField label="Deal Minutes" type="number" value={p.DealMin} onChange={(v) => setP({ ...p, DealMin: Number(v) })} testid="input-convert-dealmin" />
              </div>
              <div className="space-y-1.5">
                <FieldLabel>Project In-charge</FieldLabel>
                <NativeSelect value={p.fkInChargeUserId} onChange={(v) => setP({ ...p, fkInChargeUserId: Number(v) })}>
                  {db.users.map((u) => <option key={u.UserId} value={u.UserId}>{u.UserName}</option>)}
                </NativeSelect>
              </div>
              <TextField className="md:col-span-2" textarea label="Scope (carried to project notes)" value={scope} onChange={setScope} testid="input-convert-scope" />
              <TextField className="md:col-span-2" textarea rows={2} label="Package terms" value={terms} onChange={setTerms} />
              <YNToggle label="Package Deal" value={p.PackageFlg} onChange={(v: YN) => setP({ ...p, PackageFlg: v })} testid="switch-convert-package" />
              <div className="grid grid-cols-2 gap-3">
                <TextField label="Discount Given (₹)" type="number" value={p.DiscountGiven} onChange={(v) => setP({ ...p, DiscountGiven: Number(v) })} />
                <TextField label="To adjust next (₹)" type="number" value={p.DiscountToAdjust} onChange={(v) => setP({ ...p, DiscountToAdjust: Number(v) })} />
              </div>
              <div className="md:col-span-2">
                <div className="mb-1.5 flex items-center justify-between">
                  <FieldLabel>Estimates & limits</FieldLabel>
                  <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => setP({ ...p, Estimates: [...p.Estimates, { EstId: Date.now(), AccServiceType: 'Editing', EstHrs: 0, LimitValue: 0, AlertPct: 80 }] })}><Plus className="h-3 w-3" /> Row</Button>
                </div>
                <div className="space-y-1.5">
                  {p.Estimates.map((e, i) => (
                    <div key={e.EstId} className="grid grid-cols-[1.4fr_.8fr_1fr_.6fr_32px] gap-2">
                      <input className={inputCls} value={e.AccServiceType} onChange={(ev) => setE(i, { AccServiceType: ev.target.value })} />
                      <input type="number" className={`${inputCls} num`} value={e.EstHrs} onChange={(ev) => setE(i, { EstHrs: Number(ev.target.value) })} title="Est Hours" />
                      <input type="number" className={`${inputCls} num`} value={e.LimitValue} onChange={(ev) => setE(i, { LimitValue: Number(ev.target.value) })} title="Limit Value" />
                      <input type="number" className={`${inputCls} num`} value={e.AlertPct} onChange={(ev) => setE(i, { AlertPct: Number(ev.target.value) })} title="Alert %" />
                      <button type="button" onClick={() => setP({ ...p, Estimates: p.Estimates.filter((_, j) => j !== i) })} className="text-muted-foreground hover:text-destructive"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  ))}
                  {!p.Estimates.length && <p className="text-xs text-muted-foreground">No quote lines to carry over.</p>}
                </div>
              </div>
              <DialogFooter className="md:col-span-2">
                <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
                <Button type="submit" className="bg-teal-600 hover:bg-teal-700" data-testid="button-create-project">Create Project</Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function LostDialog({ open, onOpenChange, enquiry }: { open: boolean; onOpenChange: (b: boolean) => void; enquiry: Enquiry }) {
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (open) { setReason(''); setNotes(''); setTried(false); }
  }, [open]);
  const save = async () => {
    setTried(true);
    if (!reason || (reason === 'Other' && !notes.trim())) return;
    const saved = await moveStage(enquiry, 'Lost', { LostReason: reason, LostNotes: notes, NextFollowUpDate: null });
    if (!saved) return;
    sys(enquiry.EnquiryId, `Marked Lost – ${reason}${notes ? `: ${notes}` : ''}`);
    toast({ title: 'Enquiry marked Lost' });
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Mark Lost</DialogTitle>
          <DialogDescription>A lost reason is mandatory. You can reopen later.</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(ev) => { ev.preventDefault(); save(); }}>
          <div className="space-y-1.5">
            <FieldLabel required>Lost Reason</FieldLabel>
            <div className="grid grid-cols-2 gap-1.5">
              {LOST_REASONS.map((r) => (
                <button type="button" key={r} onClick={() => setReason(r)} data-testid={`chip-lost-${r.split(' ')[0].toLowerCase()}`} className={`rounded-lg border px-3 py-2 text-left text-[13px] font-semibold transition ${reason === r ? 'border-destructive bg-destructive/10 text-destructive' : 'hover:border-foreground/30'}`}>{r}</button>
              ))}
            </div>
            {tried && !reason && <p className="text-xs text-destructive">Select a reason</p>}
          </div>
          <TextField textarea label="Notes" required={reason === 'Other'} value={notes} onChange={setNotes} error={tried && reason === 'Other' && !notes.trim() ? 'Explain the reason' : ''} testid="input-lost-notes" />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" variant="destructive" data-testid="button-confirm-lost">Mark Lost</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function HoldDialog({ open, onOpenChange, enquiry }: { open: boolean; onOpenChange: (b: boolean) => void; enquiry: Enquiry }) {
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (open) { setDate(''); setNote(''); }
  }, [open]);
  const save = async () => {
    const iso = fromLocalInput(date);
    const saved = await moveStage(enquiry, 'On Hold', { HoldResumeDate: iso, HoldNote: note, NextFollowUpDate: iso ?? enquiry.NextFollowUpDate });
    if (!saved) return;
    sys(enquiry.EnquiryId, `On Hold${iso ? ` until ${fmtDateTime(iso)}` : ''}${note ? ` – ${note}` : ''}`);
    toast({ title: 'Enquiry put on hold' });
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Put on hold</DialogTitle>
          <DialogDescription>Optional resume date becomes the next follow-up.</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(ev) => { ev.preventDefault(); save(); }}>
          <TextField label="Resume date" type="datetime-local" value={date} onChange={setDate} testid="input-hold-date" />
          <TextField textarea label="Note" value={note} onChange={setNote} testid="input-hold-note" />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" data-testid="button-confirm-hold">Put on hold</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
