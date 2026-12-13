import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { Briefcase, FileText, FolderOpen, GitCompare, Mail, MessageCircle, Phone, Plus, Star } from 'lucide-react';
import { Line, LineChart, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from 'recharts';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { AuditFooter, Chip, EmptyState, FieldLabel, NativeSelect, TextField } from '@/components/common';
import { useDb } from '@/mock/store';
import { canPerformAction, isArchivedRecord, SOURCES, service, type AttachmentFile, type Enquiry, type Source } from '@/mock/live-data';
import { ApprovalBadge, FileIcon, attachmentUrl } from './cards';
import { fmtDate, fmtINR, fmtSize, fromLocalInput, toLocalInput } from '@/lib/format';
import { cn } from '@/lib/utils';
import { toast } from '@/hooks/use-toast';
import { effectiveStatus, runDbAction, sys, useWs } from './helpers';
import { mktTone } from '@/pages/projects-list';

export function RightPane() {
  return (
    <Tabs defaultValue="details" className="flex h-full flex-col">
      <TabsList className="mx-3 mt-3 grid h-9 grid-cols-4 rounded-lg">
        <TabsTrigger value="details" className="text-xs" data-testid="tab-details">Details</TabsTrigger>
        <TabsTrigger value="quotes" className="text-xs" data-testid="tab-quotes">Quotes</TabsTrigger>
        <TabsTrigger value="files" className="text-xs" data-testid="tab-files">Files</TabsTrigger>
        <TabsTrigger value="projects" className="text-xs" data-testid="tab-projects">Projects</TabsTrigger>
      </TabsList>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <TabsContent value="details" className="mt-0 p-3"><DetailsTab /></TabsContent>
        <TabsContent value="quotes" className="mt-0 p-3"><QuotesTab /></TabsContent>
        <TabsContent value="files" className="mt-0 p-3"><FilesTab /></TabsContent>
        <TabsContent value="projects" className="mt-0 p-3"><ProjectsTab /></TabsContent>
      </div>
    </Tabs>
  );
}

const waLink = (m: string) => `https://wa.me/91${m.replace(/\D/g, '').slice(-10)}`;

function DetailsTab() {
  const db = useDb();
  const { enquiry: e } = useWs();
  const canEdit = canPerformAction('enquiries', 'edit');
  const c = db.customers.find((x) => x.CustId === e.fkCustId);
  const contacts = db.contacts.filter((x) => x.fkCustId === e.fkCustId);
  const ct = contacts.find((x) => x.ContId === e.fkContId);
  const def = contacts.find((x) => x.DefaultFlg === 'Y');
  const [f, setF] = useState(() => toForm(e));
  useEffect(() => setF(toForm(e)), [e.EnquiryId, e.ModifiedDate]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(f) !== JSON.stringify(toForm(e));
  const save = async () => {
    if (!f.Requirement.trim()) return;
    const ownerChanged = Number(f.fkOwnerUserId) !== e.fkOwnerUserId;
    const saved = await runDbAction(() => service.saveEnquiry({ ...e, Source: f.Source as Source, Requirement: f.Requirement, ExpectedValue: Number(f.ExpectedValue) || 0, ExpectedStartDate: fromLocalInput(f.ExpectedStartDate), fkOwnerUserId: Number(f.fkOwnerUserId), NextFollowUpDate: fromLocalInput(f.NextFollowUpDate), fkContId: Number(f.fkContId) }), 'Enquiry could not be saved');
    if (!saved) return;
    if (ownerChanged) sys(e.EnquiryId, `Owner changed to ${db.users.find((u) => u.UserId === Number(f.fkOwnerUserId))?.UserName}`);
    toast({ title: 'Enquiry saved' });
  };
  const phone = ct?.ContMobile1 || c?.Mobile || '';
  const mail = ct?.ContMail1 || c?.CustMail || '';
  return (
    <div className="space-y-3">
      <div className="rounded-xl border bg-card p-3.5 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <Link href={`/clients/${c?.CustId}`} className="block truncate text-[15px] font-bold hover:text-primary" data-testid="link-client">{c?.CustName}</Link>
            <div className="num text-[11px] text-muted-foreground">GST {c?.GstNum || '—'}</div>
          </div>
          <Chip>{c?.CustAlias}</Chip>
        </div>
        <div className="mt-3 rounded-lg bg-muted/50 p-2.5">
          <div className="flex items-center gap-1.5 text-[13px] font-semibold">
            {ct?.ContPerson ?? c?.ContactPerson ?? 'No contact'}
            {ct?.ContType && <span className="text-[11px] font-normal text-muted-foreground">· {ct.ContType}</span>}
          </div>
          <div className="num text-[11.5px] text-muted-foreground">{phone || '—'} · {mail || '—'}</div>
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            <a href={phone ? `tel:${phone.replace(/\s/g, '')}` : undefined} className={cn('flex items-center justify-center gap-1 rounded-md border bg-card py-1.5 text-[11.5px] font-semibold hover:border-primary hover:text-primary', !phone && 'pointer-events-none opacity-40')} data-testid="button-quick-call"><Phone className="h-3 w-3" /> Call</a>
            <a href={phone ? waLink(phone) : undefined} target="_blank" rel="noreferrer" className={cn('flex items-center justify-center gap-1 rounded-md border bg-card py-1.5 text-[11.5px] font-semibold hover:border-teal-500 hover:text-teal-600', !phone && 'pointer-events-none opacity-40')} data-testid="button-quick-whatsapp"><MessageCircle className="h-3 w-3" /> WhatsApp</a>
            <a href={mail ? `mailto:${mail}` : undefined} className={cn('flex items-center justify-center gap-1 rounded-md border bg-card py-1.5 text-[11.5px] font-semibold hover:border-primary hover:text-primary', !mail && 'pointer-events-none opacity-40')} data-testid="button-quick-email"><Mail className="h-3 w-3" /> Email</a>
          </div>
        </div>
        {def && def.ContId !== ct?.ContId && <div className="mt-2 flex items-center gap-1 text-[11.5px] text-muted-foreground"><Star className="h-3 w-3" /> Default contact: <b className="text-foreground">{def.ContPerson}</b></div>}
      </div>

      <form className="space-y-3 rounded-xl border bg-card p-3.5 shadow-sm" onSubmit={(ev) => { ev.preventDefault(); save(); }}>
        <div className="flex items-center justify-between">
          <div className="text-[13px] font-bold">Enquiry</div>
          <span className="num text-[11px] text-muted-foreground">{e.EnqNo}</span>
        </div>
        <fieldset disabled={!canEdit} className="space-y-3 disabled:opacity-75">
          <div className="space-y-1.5">
            <FieldLabel>Contact Person</FieldLabel>
            <NativeSelect value={f.fkContId} onChange={(v) => setF({ ...f, fkContId: v })}>
              <option value={-1}>— None —</option>
              {contacts.map((x) => <option key={x.ContId} value={x.ContId}>{x.ContPerson}</option>)}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <FieldLabel>Source</FieldLabel>
            <NativeSelect value={f.Source} onChange={(v) => setF({ ...f, Source: v })} testid="select-detail-source">{SOURCES.map((s) => <option key={s}>{s}</option>)}</NativeSelect>
          </div>
          <TextField textarea label="Requirement" value={f.Requirement} onChange={(v) => setF({ ...f, Requirement: v })} testid="input-detail-requirement" error={!f.Requirement.trim() ? 'Required' : ''} />
          <TextField label="Expected Value (₹)" type="number" value={f.ExpectedValue} onChange={(v) => setF({ ...f, ExpectedValue: v })} hint={fmtINR(Number(f.ExpectedValue))} testid="input-detail-value" />
          <TextField label="Expected start" type="date" value={f.ExpectedStartDate} onChange={(v) => setF({ ...f, ExpectedStartDate: v })} />
          <div className="space-y-1.5">
            <FieldLabel>Owner</FieldLabel>
            <NativeSelect value={f.fkOwnerUserId} onChange={(v) => setF({ ...f, fkOwnerUserId: v })} testid="select-detail-owner">{db.users.map((u) => <option key={u.UserId} value={u.UserId}>{u.UserName}</option>)}</NativeSelect>
          </div>
          <TextField label="Next Follow-up" type="datetime-local" value={f.NextFollowUpDate} onChange={(v) => setF({ ...f, NextFollowUpDate: v })} />
        </fieldset>
        <div className="flex justify-end gap-2">
          {canEdit && dirty && <Button type="button" size="sm" variant="ghost" onClick={() => setF(toForm(e))}>Reset</Button>}
          {canEdit && <Button type="submit" size="sm" disabled={!dirty} data-testid="button-save-details">Save</Button>}
        </div>
        <AuditFooter rec={e} className="border-t pt-2" />
      </form>
    </div>
  );
}
const toForm = (e: Enquiry) => ({
  Source: e.Source as string, Requirement: e.Requirement, ExpectedValue: String(e.ExpectedValue), ExpectedStartDate: toLocalInput(e.ExpectedStartDate, false),
  fkOwnerUserId: String(e.fkOwnerUserId), NextFollowUpDate: toLocalInput(e.NextFollowUpDate), fkContId: String(e.fkContId),
});

function QuotesTab() {
  const db = useDb();
  const ws = useWs();
  const quotes = service.getQuotes(ws.enquiry.EnquiryId).sort((a, b) => b.VersionNo - a.VersionNo);
  const [sel, setSel] = useState<number[]>([]);
  const chart = [...quotes].reverse().map((q) => {
    const hrs = q.Lines.reduce((s, l) => s + l.EstHrs + l.EstMin / 60, 0) || 1;
    return { v: `V${q.VersionNo}`, rate: Math.round(q.SubTotal / hrs), net: Math.round(q.TotalAmt / hrs) };
  });
  if (!quotes.length)
    return <EmptyState icon={<FileText className="h-5 w-5" />} title="No quotes yet" body="Build the first quote from the conversation." action={canPerformAction('quotes', 'create') ? <Button size="sm" onClick={() => ws.openQuote({ mode: 'new' })} data-testid="button-first-quote">+ New Quote</Button> : undefined} />;
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        {canPerformAction('quotes', 'create') && <Button size="sm" variant="outline" className="h-8 flex-1 gap-1 text-xs" onClick={() => ws.openQuote({ mode: 'new' })} data-testid="button-new-quote-pane"><Plus className="h-3 w-3" /> New</Button>}
        <Button size="sm" className="h-8 flex-1 gap-1 text-xs" disabled={sel.length !== 2} onClick={() => { const [a, b] = [...sel].sort((x, y) => (quotes.find((q) => q.QuoteId === x)!.VersionNo - quotes.find((q) => q.QuoteId === y)!.VersionNo)); ws.openCompare(a, b); }} data-testid="button-compare-selected"><GitCompare className="h-3 w-3" /> Compare {sel.length}/2</Button>
      </div>
      <div className="space-y-1.5">
        {quotes.map((q) => (
          <div key={q.QuoteId} className={cn('flex items-center gap-2.5 rounded-xl border bg-card p-2.5 transition', sel.includes(q.QuoteId) && 'border-primary ring-2 ring-primary/15')} data-testid={`row-quote-${q.QuoteId}`}>
            <Checkbox checked={sel.includes(q.QuoteId)} onCheckedChange={(c) => setSel((s) => (c ? [...s.filter((x) => x !== q.QuoteId), q.QuoteId].slice(-2) : s.filter((x) => x !== q.QuoteId)))} data-testid={`check-quote-${q.QuoteId}`} />
            <button className="min-w-0 flex-1 text-left" onClick={() => ws.openPreview(q)}>
              <div className="flex items-center gap-1.5">
                <span className="rounded bg-primary px-1 text-[10px] font-bold text-primary-foreground">V{q.VersionNo}</span>
                <span className="num text-[13px] font-bold">{fmtINR(q.TotalAmt)}</span>
                <Chip className="ml-auto text-[10px]">{effectiveStatus(q)}</Chip>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span>{fmtDate(q.QuoteDate)}</span>·<span className="num">disc {fmtINR(q.DiscountAmt)}</span>
                <span className="ml-auto"><ApprovalBadge s={q.ApprovalStatus} /></span>
              </div>
            </button>
          </div>
        ))}
      </div>
      {chart.length > 0 && (
        <div className="rounded-xl border bg-card p-3">
          <div className="mb-1 text-[12px] font-bold">Rate history <span className="font-normal text-muted-foreground">(₹/hr, gross vs net)</span></div>
          <div className="h-32">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chart} margin={{ top: 6, right: 8, left: -14, bottom: 0 }}>
                <XAxis dataKey="v" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                <YAxis tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" domain={['dataMin - 100', 'dataMax + 100']} />
                <RTooltip formatter={(v: number) => fmtINR(v)} contentStyle={{ fontSize: 11, borderRadius: 8 }} />
                <Line type="monotone" dataKey="rate" name="Gross" stroke="hsl(var(--chart-1))" strokeWidth={2} dot={{ r: 3 }} />
                <Line type="monotone" dataKey="net" name="Net" stroke="hsl(var(--chart-2))" strokeWidth={2} strokeDasharray="4 3" dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}

function FilesTab() {
  const db = useDb();
  const ws = useWs();
  const [type, setType] = useState<'All' | AttachmentFile['FileType']>('All');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const files = db.interactions.filter((i) => i.fkEnquiryId === ws.enquiry.EnquiryId && i.Attachments?.length).flatMap((i) => (i.Attachments ?? []).map((f) => ({ f: { ...f, InteractionId: i.InteractionId }, at: i.InteractionDate })));
  const shown = files.filter((x) => type === 'All' || x.f.FileType === type);
  if (!files.length) return <EmptyState icon={<FolderOpen className="h-5 w-5" />} title="No files yet" body="Use Attach in the composer, or paste an image." />;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1">
        {(['All', 'PDF', 'Image', 'Word', 'Excel', 'Other'] as const).map((t) => (
          <button key={t} onClick={() => setType(t)} className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', type === t ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted')} data-testid={`filter-file-${t}`}>{t}</button>
        ))}
        <button onClick={() => setView(view === 'grid' ? 'list' : 'grid')} className="ml-auto text-[11px] font-semibold text-primary">{view === 'grid' ? 'List' : 'Grid'}</button>
      </div>
      <div className={cn(view === 'grid' ? 'grid grid-cols-2 gap-2' : 'space-y-1.5')}>
        {shown.map(({ f, at }) => (
          <button key={f.FileId} onClick={() => ws.openFile(f)} className={cn('overflow-hidden rounded-xl border bg-card text-left transition hover:border-primary/50', view === 'list' && 'flex items-center gap-2 p-2')} data-testid={`file-${f.FileId}`}>
            {view === 'grid' ? (
              <>
                <div className="flex aspect-[4/3] items-center justify-center bg-muted/50">{f.FileType === 'Image' && (f.DataUrl || f.StorageId) ? <img src={f.DataUrl ?? attachmentUrl(f) ?? undefined} alt="" className="h-full w-full object-cover" /> : <FileIcon t={f.FileType} className="h-12 w-12" />}</div>
                <div className="p-2"><div className="truncate text-[11.5px] font-semibold">{f.FileName}</div><div className="text-[10px] text-muted-foreground">{fmtSize(f.FileSize)} · {fmtDate(at).slice(0, 10)}</div></div>
              </>
            ) : (
              <>
                <FileIcon t={f.FileType} className="h-8 w-8" />
                <div className="min-w-0 flex-1"><div className="truncate text-[12px] font-semibold">{f.FileName}</div><div className="text-[10.5px] text-muted-foreground">{f.FileType} · {fmtSize(f.FileSize)}</div></div>
              </>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

function ProjectsTab() {
  const db = useDb();
  const { enquiry: e } = useWs();
  const projects = db.projects.filter((p) => p.fkCustId === e.fkCustId && !isArchivedRecord('project', p.ProjId)).sort((a, b) => (a.ProjId === e.fkProjId ? -1 : b.ProjId === e.fkProjId ? 1 : 0));
  if (!projects.length) return <EmptyState icon={<Briefcase className="h-5 w-5" />} title="No projects for this client" body="Mark this enquiry Won to convert it into a project." />;
  return (
    <div className="space-y-2">
      {projects.map((p) => (
        <Link key={p.ProjId} href={`/projects/${p.ProjId}`} className={cn('block rounded-xl border bg-card p-3 transition hover:border-primary/50', p.ProjId === e.fkProjId && 'border-teal-300 bg-teal-50/50 dark:border-teal-800 dark:bg-teal-950/30')} data-testid={`link-project-${p.ProjId}`}>
          {p.ProjId === e.fkProjId && <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-teal-700 dark:text-teal-300">Converted from this enquiry</div>}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13.5px] font-bold">{p.ProjName}</span>
            <Chip tone={mktTone(p.MktStatus)}>{p.MktStatus}</Chip>
          </div>
          <div className="mt-0.5 text-[11.5px] text-muted-foreground">{p.ProjAlias} · {p.ProjType} · {p.DealHrs}h {p.DealMin}m</div>
        </Link>
      ))}
    </div>
  );
}
