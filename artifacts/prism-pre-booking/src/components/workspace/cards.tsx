import { ArrowDownRight, ArrowUpRight, Clock, Download, Eye, File, FileSpreadsheet, FileText, GitCompare, Image as ImageIcon, PencilLine, Send, ShieldAlert, ShieldCheck, ShieldX, ThumbsDown, ThumbsUp, Timer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/common';
import { useDb, useUi, canApprove } from '@/mock/store';
import { canPerformAction, quoteTotals, service, type ApprovalStatus, type AttachmentFile, type EnquiryInteraction, type Quote } from '@/mock/live-data';
import { runDbAction } from './helpers';
import { fmtDate, fmtINR, fmtSize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { effectiveStatus, sys, useWs } from './helpers';
import { toast } from '@/hooks/use-toast';

const statusTone = { Draft: 'muted', Sent: 'primary', Revised: 'muted', Accepted: 'teal', Rejected: 'red', Expired: 'amber' } as const;

export function ApprovalBadge({ s }: { s: ApprovalStatus }) {
  if (s === 'Not Required') return null;
  if (s === 'Pending') return <Chip tone="amber"><ShieldAlert className="h-3 w-3" /> Needs approval</Chip>;
  if (s === 'Approved') return <Chip tone="teal"><ShieldCheck className="h-3 w-3" /> Approved</Chip>;
  return <Chip tone="red"><ShieldX className="h-3 w-3" /> Rejected</Chip>;
}

function countdown(iso: string) {
  const d = Math.ceil((+new Date(iso) - Date.now()) / 86400000);
  if (d < 0) return `expired ${-d}d ago`;
  if (d === 0) return 'expires today';
  return `${d} day${d > 1 ? 's' : ''} left`;
}

export function QuoteCard({ quote }: { quote: Quote }) {
  const db = useDb();
  const ui = useUi();
  const ws = useWs();
  const all = service.getQuotes(quote.fkEnquiryId);
  const canEditQuote = canPerformAction('quotes', 'edit');
  const canCreateQuote = canPerformAction('quotes', 'create');
  const latestV = Math.max(...all.filter((q) => q.QuoteNo === quote.QuoteNo).map((q) => q.VersionNo));
  const st = effectiveStatus(quote);
  const isLatest = quote.VersionNo === latestV;
  const setStatus = async (QuoteStatus: Quote['QuoteStatus']) => {
    const saved = await runDbAction(() => service.saveQuote({ ...quote, QuoteStatus }), 'Quote status could not be updated');
    if (!saved) return;
    await sys(quote.fkEnquiryId, `${quote.QuoteNo} V${quote.VersionNo} ${QuoteStatus.toLowerCase()} by client`);
    toast({ title: `Quote ${QuoteStatus.toLowerCase()}` });
  };
  const approve = async (ApprovalStatus: ApprovalStatus) => {
    const saved = await runDbAction(() => service.saveQuote({ ...quote, ApprovalStatus }), 'Quote approval could not be updated');
    if (!saved) return;
    sys(quote.fkEnquiryId, `Discount on ${quote.QuoteNo} V${quote.VersionNo} ${ApprovalStatus.toLowerCase()} by ${ui.role}`);
  };
  return (
    <div className="w-[min(420px,80vw)] overflow-hidden rounded-xl border bg-card text-foreground shadow-sm" data-testid={`card-quote-${quote.QuoteId}`}>
      <div className="flex items-center gap-2 border-b bg-gradient-to-r from-primary/10 to-transparent px-3.5 py-2.5">
        <FileText className="h-4 w-4 text-primary" />
        <span className="num text-[13px] font-bold">{quote.QuoteNo}</span>
        <span className="rounded-md bg-primary px-1.5 py-0.5 text-[10px] font-bold text-primary-foreground">V{quote.VersionNo}</span>
        <span className="ml-auto flex gap-1">
          <Chip tone={statusTone[st]}>{st}</Chip>
          <ApprovalBadge s={quote.ApprovalStatus} />
        </span>
      </div>
      <div className="space-y-1 px-3.5 py-2.5 text-[12.5px]">
        {(() => {
          const totals = quoteTotals(quote.Lines, quote.DiscountAmt, quote.DiscountDeferredFlg, quote.CreditAppliedAmt);
          return (
            <>
        {quote.Lines.map((l) => (
          <div key={l.QuoteDetId} className="flex justify-between gap-2">
            <span className="text-muted-foreground">
              {l.AccServiceType} <span className="num text-[11px]">· {l.EstHrs}h{l.EstMin ? ` ${l.EstMin}m` : ''} × {fmtINR(l.Rate)}</span>
            </span>
            <span className="num">{fmtINR(l.Amount)}</span>
          </div>
        ))}
        <div className="mt-1.5 flex justify-between border-t pt-1.5 text-muted-foreground">
          <span>Discount applied</span>
          <span className="num">− {fmtINR(totals.TotalDiscountAmt)}</span>
        </div>
        {totals.DeferredDiscountAmt > 0 && <div className="flex justify-between text-amber-700 dark:text-amber-300"><span>Reserved for next project</span><span className="num">{fmtINR(totals.DeferredDiscountAmt)}</span></div>}
        <div className="flex items-baseline justify-between">
          <span className="font-semibold">Total</span>
          <span className="num text-[17px] font-bold">{fmtINR(totals.TotalAmt)}</span>
        </div>
            </>
          );
        })()}
        <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
          <Timer className="h-3 w-3" /> Valid till {fmtDate(quote.ValidTill)} · <span className={cn(st === 'Expired' && 'text-amber-600')}>{countdown(quote.ValidTill)}</span>
        </div>
      </div>
      <div className="flex flex-wrap gap-1 border-t bg-muted/30 px-2 py-1.5">
        <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs" onClick={() => ws.openPreview(quote)} data-testid={`button-view-quote-${quote.QuoteId}`}><Eye className="h-3 w-3" /> View</Button>
        {canEditQuote && quote.QuoteStatus === 'Draft' && <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs" onClick={() => ws.openQuote({ mode: 'edit', quoteId: quote.QuoteId })} data-testid={`button-edit-quote-${quote.QuoteId}`}><PencilLine className="h-3 w-3" /> Edit</Button>}
        {canCreateQuote && canEditQuote && isLatest && quote.QuoteStatus !== 'Draft' && quote.QuoteStatus !== 'Accepted' && <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs" onClick={() => ws.openQuote({ mode: 'revise', fromId: quote.QuoteId })} data-testid={`button-revise-quote-${quote.QuoteId}`}><PencilLine className="h-3 w-3" /> Revise</Button>}
        {all.length > 1 && <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs" onClick={() => ws.openCompare(all.find((q) => q.VersionNo === quote.VersionNo - 1)?.QuoteId ?? all[0].QuoteId, quote.QuoteId)} data-testid={`button-compare-quote-${quote.QuoteId}`}><GitCompare className="h-3 w-3" /> Compare</Button>}
        {canEditQuote && isLatest && quote.QuoteStatus !== 'Accepted' && quote.QuoteStatus !== 'Rejected' && <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs" onClick={() => ws.openQuote({ mode: 'edit', quoteId: quote.QuoteId })} data-testid={`button-send-again-${quote.QuoteId}`}><Send className="h-3 w-3" /> {quote.QuoteStatus === 'Draft' ? 'Send' : 'Send again'}</Button>}
        {canEditQuote && (st === 'Sent' || st === 'Expired') && (
          <span className="ml-auto flex gap-1">
            <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs text-teal-700 dark:text-teal-300" disabled={quote.ApprovalStatus === 'Pending' || quote.ApprovalStatus === 'Rejected'} title={quote.ApprovalStatus === 'Pending' ? 'Discount approval pending' : ''} onClick={() => setStatus('Accepted')} data-testid={`button-accept-quote-${quote.QuoteId}`}><ThumbsUp className="h-3 w-3" /> Accept</Button>
            <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs text-destructive" onClick={() => setStatus('Rejected')} data-testid={`button-reject-quote-${quote.QuoteId}`}><ThumbsDown className="h-3 w-3" /> Reject</Button>
          </span>
        )}
      </div>
      {quote.ApprovalStatus === 'Pending' && (
        <div className="flex items-center gap-2 border-t bg-amber-50 px-3 py-2 text-[11.5px] text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          <span className="flex-1">Requires Marketing Head / Admin approval</span>
          {canEditQuote && canApprove(ui.role) ? (
            <>
              <Button size="sm" className="h-6 bg-teal-600 px-2 text-[11px] hover:bg-teal-700" onClick={() => approve('Approved')} data-testid={`button-approve-quote-${quote.QuoteId}`}>Approve</Button>
              <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => approve('Rejected')} data-testid={`button-reject-approval-${quote.QuoteId}`}>Reject</Button>
            </>
          ) : (
            <span className="text-[10.5px] opacity-75">Switch "View as" to approve</span>
          )}
        </div>
      )}
    </div>
  );
}

export function NegotiationCard({ i }: { i: EnquiryInteraction }) {
  const ui = useUi();
  const asked = i.RateAsked ?? 0;
  const offered = i.RateOffered ?? 0;
  const diff = asked ? ((offered - asked) / asked) * 100 : 0;
  const approve = async (s: ApprovalStatus) => {
    const saved = await runDbAction(() => service.setNegotiationApproval(i.InteractionId, s), 'Negotiation approval could not be updated');
    if (!saved) return;
    sys(i.fkEnquiryId, `Negotiation discount ${s.toLowerCase()} by ${ui.role}`);
  };
  return (
    <div className="w-[min(400px,78vw)] overflow-hidden rounded-xl border bg-card text-foreground shadow-sm" data-testid={`card-negotiation-${i.InteractionId}`}>
      {i.Body.startsWith('Service negotiation — ') ? (
        <div className="space-y-2 px-3.5 py-3 text-xs">
          {i.Body.split('\n').map((line, index) => <div key={index} className={index === 0 ? 'font-semibold' : 'border-t pt-2 leading-relaxed'}>{line.split(' | ').map((part, partIndex) => <div key={partIndex} className={partIndex === 0 ? 'font-semibold' : 'text-muted-foreground'}>{part}</div>)}</div>)}
        </div>
      ) : <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3.5 py-3">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Rate asked</div>
          <div className="num text-lg font-bold">{fmtINR(asked)}<span className="text-xs font-normal text-muted-foreground">/hr</span></div>
        </div>
        <div className={cn('flex items-center gap-0.5 rounded-full px-2 py-1 text-[11px] font-bold', diff > 0 ? 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300' : 'bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300')}>
          {diff > 0 ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
          {Math.abs(diff).toFixed(1)}%
        </div>
        <div className="text-right">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Rate offered</div>
          <div className="num text-lg font-bold text-primary">{fmtINR(offered)}<span className="text-xs font-normal text-muted-foreground">/hr</span></div>
        </div>
      </div>}
      <div className="grid grid-cols-2 gap-2 border-t px-3.5 py-2 text-[12px]">
        <div>
          <div className="text-muted-foreground">Discount requested</div>
          <div className="num font-semibold">{fmtINR(i.DiscReqAmt)} {i.DiscReqPct ? <span className="text-muted-foreground">({i.DiscReqPct}%)</span> : null}</div>
        </div>
        <div>
          <div className="text-muted-foreground">Discount approved</div>
          <div className="num font-semibold">{fmtINR(i.DiscApprAmt)} {i.DiscApprPct ? <span className="text-muted-foreground">({i.DiscApprPct}%)</span> : null}</div>
        </div>
      </div>
      {i.Reason && <div className="border-t px-3.5 py-2 text-[12.5px] text-muted-foreground"><span className="font-semibold text-foreground">Reason: </span>{i.Reason}</div>}
      <div className="flex items-center gap-2 border-t bg-muted/30 px-3 py-1.5">
        <ApprovalBadge s={i.NegApprovalStatus ?? 'Not Required'} />
        {i.NegApprovalStatus === 'Not Required' && <span className="text-[11px] text-muted-foreground">Within discount limit</span>}
        {i.NegApprovalStatus === 'Pending' && canApprove(ui.role) && (
          <span className="ml-auto flex gap-1">
            <Button size="sm" className="h-6 bg-teal-600 px-2 text-[11px] hover:bg-teal-700" onClick={() => approve('Approved')} data-testid={`button-approve-discount-${i.InteractionId}`}>Approve discount</Button>
            <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => approve('Rejected')} data-testid={`button-reject-discount-${i.InteractionId}`}>Reject</Button>
          </span>
        )}
      </div>
    </div>
  );
}

export function FileIcon({ t, className }: { t: AttachmentFile['FileType']; className?: string }) {
  const I = t === 'PDF' ? FileText : t === 'Image' ? ImageIcon : t === 'Excel' ? FileSpreadsheet : File;
  const tone = t === 'PDF' ? 'bg-red-50 text-red-600 dark:bg-red-950' : t === 'Image' ? 'bg-sky-50 text-sky-600 dark:bg-sky-950' : t === 'Excel' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950' : t === 'Word' ? 'bg-blue-50 text-blue-700 dark:bg-blue-950' : 'bg-muted text-muted-foreground';
  return <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', tone, className)}><I className="h-4 w-4" /></span>;
}

export function attachmentUrl(file: AttachmentFile, download = false): string | null {
  if (!file.StorageId || !file.InteractionId) return null;
  const params = new URLSearchParams({
    interactionId: String(file.InteractionId),
    storageId: file.StorageId,
  });
  const path = `/api/prism/attachments?${params.toString()}`;
  return download ? `${path}&download=true` : path;
}

export function downloadFile(f: AttachmentFile) {
  if (f.DataUrl) {
    const a = document.createElement('a');
    a.href = f.DataUrl;
    a.download = f.FileName;
    a.click();
    return;
  }
  const url = attachmentUrl(f, true);
  if (!url) {
    toast({ title: 'File unavailable', description: 'This older attachment has no stored file data.' });
    return;
  }
  const a = document.createElement('a');
  a.href = url;
  a.download = f.FileName;
  a.click();
}

export function AttachmentCard({ i }: { i: EnquiryInteraction }) {
  const ws = useWs();
  const files = i.Attachments ?? [];
  const imgs = files.filter((f) => f.FileType === 'Image' && (f.DataUrl || f.StorageId));
  const others = files.filter((f) => !(f.FileType === 'Image' && (f.DataUrl || f.StorageId)));
  return (
    <div className="w-[min(360px,75vw)] space-y-1.5" data-testid={`card-attachment-${i.InteractionId}`}>
      {imgs.length > 0 && (
        <div className={cn('grid gap-1 overflow-hidden rounded-lg', imgs.length > 1 ? 'grid-cols-2' : 'grid-cols-1')}>
          {imgs.slice(0, 4).map((f, k) => (
            <button key={f.FileId} onClick={() => ws.openFile({ ...f, InteractionId: i.InteractionId })} className="relative aspect-[4/3] overflow-hidden rounded-md bg-muted">
              <img src={f.DataUrl ?? attachmentUrl({ ...f, InteractionId: i.InteractionId }) ?? undefined} alt={f.FileName} className="h-full w-full object-cover transition-transform duration-300 hover:scale-105" />
              {k === 3 && imgs.length > 4 && <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-lg font-bold text-white">+{imgs.length - 4}</span>}
            </button>
          ))}
        </div>
      )}
      {others.map((f) => (
        <div key={f.FileId} className="flex items-center gap-2.5 rounded-lg border bg-card p-2 text-foreground">
          <FileIcon t={f.FileType} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12.5px] font-semibold">{f.FileName}</div>
            <div className="text-[11px] text-muted-foreground">{f.FileType} · {fmtSize(f.FileSize)}</div>
          </div>
          <button onClick={() => ws.openFile({ ...f, InteractionId: i.InteractionId })} className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-muted" title="Preview" data-testid={`button-preview-file-${f.FileId}`}><Eye className="h-3.5 w-3.5" /></button>
          <button onClick={() => downloadFile(f)} className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-muted" title="Download" data-testid={`button-download-file-${f.FileId}`}><Download className="h-3.5 w-3.5" /></button>
        </div>
      ))}
      {i.Body && <div className="px-1 text-[13px]">{i.Body}</div>}
    </div>
  );
}

export function CallCard({ i }: { i: EnquiryInteraction }) {
  return (
    <div className="w-[min(380px,75vw)] space-y-1.5" data-testid={`card-call-${i.InteractionId}`}>
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <span className="flex items-center gap-1 rounded-full bg-card/70 px-2 py-0.5 font-semibold text-foreground"><Clock className="h-3 w-3" /> {i.CallDurationMin ?? 0} min</span>
        {i.CallOutcome && <span className="rounded-full bg-card/70 px-2 py-0.5 font-semibold text-foreground">Outcome: {i.CallOutcome}</span>}
      </div>
      <div className="whitespace-pre-wrap text-[13.5px] leading-relaxed">{i.Body}</div>
    </div>
  );
}
