import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, Plus, RotateCcw, Save, SendHorizontal, ShieldAlert, Trash2 } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Chip, EditableList, YNToggle, inputCls } from '@/components/common';
import { useDb } from '@/mock/store';
import { availableProjectCredit, canPerformAction, DISCOUNT_THRESHOLD_PCT, TEMPLATES, calcLineAmount, quoteDiscountTotal, quoteGstTreatment, quoteTotals, service, type Channel, type Enquiry, type Quote, type QuoteDet } from '@/mock/live-data';
import { fmtINR, fromLocalInput, toLocalInput } from '@/lib/format';
import { cn } from '@/lib/utils';
import { toast } from '@/hooks/use-toast';
import { ApprovalBadge } from './cards';
import { ChannelIcon } from './timeline';
import { approvalFor, fillTemplate, runDbAction, sendQuote, sys, templateCtx, type QuoteMode } from './helpers';

const addDays = (d: number) => new Date(Date.now() + d * 86400000).toISOString();
let tmp = -1;
const newLine = (): QuoteDet => ({ QuoteDetId: tmp--, AccServiceType: 'Sound & Music', EstHrs: 0, EstMin: 0, Rate: 0, Amount: 0, AmountManualFlg: 'N', LineDiscountAmt: 0 });

function buildDraft(mode: QuoteMode, e: Enquiry, quotes: Quote[]): { q: Quote; prev: Quote | null } {
  const now = new Date().toISOString();
  if (mode.mode === 'edit') {
    const q = quotes.find((x) => x.QuoteId === mode.quoteId)!;
    return { q: structuredClone(q), prev: quotes.find((x) => x.QuoteNo === q.QuoteNo && x.VersionNo === q.VersionNo - 1) ?? null };
  }
  if (mode.mode === 'revise') {
    const from = quotes.find((x) => x.QuoteId === mode.fromId)!;
    const maxV = Math.max(...quotes.filter((x) => x.QuoteNo === from.QuoteNo).map((x) => x.VersionNo));
    return {
      q: { ...structuredClone(from), QuoteId: 0, VersionNo: maxV + 1, QuoteDate: now, ValidTill: addDays(7), QuoteStatus: 'Draft', Lines: from.Lines.map((l) => ({ ...l, QuoteDetId: tmp-- })), CreateDate: '', ModifiedDate: '' },
      prev: from,
    };
  }
  return {
    q: { QuoteId: 0, fkEnquiryId: e.EnquiryId, QuoteNo: service.nextQuoteNo(e.EnqNo), VersionNo: 1, QuoteDate: now, ValidTill: addDays(15), QuoteStatus: 'Draft', ApprovalStatus: 'Not Required', ScopeOfWork: '', Terms: '50% advance. Balance before final deliverables.', DiscountAmt: 0, DiscountAdjustFlg: 'N', DiscountDeferredFlg: 'N', CreditAppliedAmt: 0, SubTotal: 0, TotalAmt: 0, Lines: [newLine()], fkUserIDO: 1, fkUserID: 1, CreateDate: '', ModifiedDate: '' },
    prev: null,
  };
}

export function QuoteBuilder({ mode, enquiry, onClose, onPreview }: { mode: QuoteMode | null; enquiry: Enquiry; onClose: () => void; onPreview: (q: Quote) => void }) {
  const db = useDb();
  const canSave = mode?.mode === 'edit'
    ? canPerformAction('quotes', 'edit')
    : mode?.mode === 'revise'
      ? canPerformAction('quotes', 'create') && canPerformAction('quotes', 'edit')
      : canPerformAction('quotes', 'create');
  const canSend = canSave && canPerformAction('quotes', 'edit') && canPerformAction('workspace', 'create');
  const [q, setQ] = useState<Quote | null>(null);
  const [prev, setPrev] = useState<Quote | null>(null);
  const [sendOpen, setSendOpen] = useState(false);
  const [ch, setCh] = useState<Channel>('WhatsApp');
  const [msg, setMsg] = useState('');
  const [subject, setSubject] = useState('');
  const clientCreditAvailable = availableProjectCredit(db.clientCredits, enquiry.fkCustId);
  let gstError = db.gstConfigurationError ?? null;
  let currentTreatment: "INTRA" | "INTER" | "NONE" = "INTRA";
  try {
    if (db.companyGst == null && !gstError) throw new Error("Company GST details are unavailable.");
    const client = db.customers.find((customer) => customer.CustId === enquiry.fkCustId);
    if (!client) throw new Error("Client GST details are unavailable.");
    currentTreatment = quoteGstTreatment(db.companyGst, client.GstNum);
  } catch (error) {
    gstError = error instanceof Error ? error.message : "GST details are unavailable.";
  }

  useEffect(() => {
    if (!mode) return;
    const d = buildDraft(mode, enquiry, service.getQuotes(enquiry.EnquiryId));
    if (mode.mode !== 'edit') {
      d.q.GstTreatment = currentTreatment;
      d.q.GstRate = currentTreatment === 'NONE' ? 0 : 18;
      d.q.CreditAppliedAmt = clientCreditAvailable;
      if (mode.mode === 'revise' && d.q.DiscountAdjustFlg === 'Y') d.q.DiscountDeferredFlg = 'Y';
    }
    setQ(d.q);
    setPrev(d.prev);
    setSendOpen(mode.mode === 'edit' && d.q.QuoteStatus !== 'Draft');
  }, [mode, clientCreditAvailable]); // eslint-disable-line react-hooks/exhaustive-deps

  const totals = useMemo(() => quoteTotals(q?.Lines ?? [], q?.DiscountAmt ?? 0, q?.DiscountDeferredFlg ?? 'N', q?.CreditAppliedAmt ?? 0, q?.GstTreatment, q?.GstRate), [q]);
  const over = totals.pct > DISCOUNT_THRESHOLD_PCT;

  useEffect(() => {
    if (!sendOpen || !q) return;
    const t = TEMPLATES.find((x) => x.name === (q.VersionNo > 1 ? 'Revised Quote' : 'Quote Sent'))!;
    const ctx = templateCtx(enquiry, { ...q, TotalAmt: totals.TotalAmt });
    setMsg(fillTemplate(t.body, ctx));
    setSubject(fillTemplate(t.subject, ctx));
  }, [sendOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!q || !mode || !canSave) return null;
  const gstBlocked = Boolean(gstError && !q.QuoteId);
  const setL = (i: number, patch: Partial<QuoteDet>) =>
    setQ((x) => {
      if (!x) return x;
      const Lines = x.Lines.map((l, j) => {
        if (j !== i) return l;
        const n = { ...l, ...patch };
        if (n.AmountManualFlg === 'N') n.Amount = calcLineAmount(Number(n.Rate) || 0, Number(n.EstHrs) || 0, Number(n.EstMin) || 0);
        n.LineDiscountAmt = Math.min(Math.max(0, Number(n.LineDiscountAmt) || 0), Math.max(0, Number(n.Amount) || 0));
        return n;
      });
      return { ...x, Lines };
    });
  const move = (i: number, d: number) =>
    setQ((x) => {
      if (!x) return x;
      const L = [...x.Lines];
      const j = i + d;
      if (j < 0 || j >= L.length) return x;
      [L[i], L[j]] = [L[j], L[i]];
      return { ...x, Lines: L };
    });
  const prevLine = (l: QuoteDet) => {
    const matches = prev?.Lines.filter((p) => p.AccServiceType === l.AccServiceType) ?? [];
    return matches.length === 1 ? matches[0] : undefined;
  };
  const originalQuote = q.QuoteId ? db.quotes.find((x) => x.QuoteId === q.QuoteId) : undefined;
  const approvalBaseline = originalQuote ?? prev ?? undefined;
  const valid = q.Lines.length > 0
    && q.Lines.every((l) => l.AccServiceType.trim() && l.LineDiscountAmt >= 0 && l.LineDiscountAmt <= l.Amount)
    && q.DiscountAmt >= 0
    && q.DiscountAmt <= Math.max(0, totals.SubTotal - totals.LineDiscountAmt)
    && totals.SubTotal > 0;

  const persist = async (): Promise<Quote | null> => {
    if (gstError && !q.QuoteId) {
      toast({ title: 'Cannot calculate GST', description: gstError, variant: 'destructive' });
      return null;
    }
    if (!valid) {
      toast({ title: 'Add at least one line with an amount', variant: 'destructive' });
      return null;
    }
    const isNewVersion = !q.QuoteId;
    const rec: Quote = {
      ...q,
      SubTotal: totals.SubTotal,
      TotalAmt: totals.TotalAmt,
      CreditAppliedAmt: totals.CreditAppliedAmt,
      ApprovalStatus: approvalFor(totals.pct, approvalBaseline, totals.TotalConcessionAmt, approvalBaseline ? quoteDiscountTotal(approvalBaseline) : undefined),
    };
    const saved = await runDbAction(() => service.saveQuote(rec), 'Quote could not be saved');
    if (!saved) return null;
    if (isNewVersion) {
      if (prev && saved.VersionNo > 1) {
        for (const oldQuote of service.getQuotes(enquiry.EnquiryId)
          .filter((x) => x.QuoteNo === saved.QuoteNo && x.VersionNo < saved.VersionNo && !['Revised', 'Accepted', 'Rejected'].includes(x.QuoteStatus))
        ) {
          const revised = await runDbAction(() => service.saveQuote({ ...oldQuote, QuoteStatus: 'Revised' }), 'Previous quote version could not be updated');
          if (!revised) break;
          await sys(enquiry.EnquiryId, `${oldQuote.QuoteNo} V${oldQuote.VersionNo} marked Revised`);
        }
      }
      await runDbAction(
        () => service.addInteraction({ fkEnquiryId: enquiry.EnquiryId, Kind: 'quote', Direction: 'Marketing → Client', Channel: null, InteractionType: saved.VersionNo > 1 ? 'Revised Quote' : 'Quote Sent', Body: '', Subject: '', DeliveryStatus: null, fkQuoteId: saved.QuoteId }),
        'Quote activity could not be saved',
      );
    }
    if (saved.ApprovalStatus === 'Pending' && rec.ApprovalStatus !== approvalBaseline?.ApprovalStatus) sys(enquiry.EnquiryId, `Discount ${totals.pct.toFixed(1)}% on ${saved.QuoteNo} V${saved.VersionNo} needs approval`);
    setQ(saved);
    return saved;
  };
  const saveDraft = async () => {
    const s = await persist();
    if (s) {
      toast({ title: 'Draft saved', description: `${s.QuoteNo} V${s.VersionNo}` });
      onClose();
    }
  };
  const send = async () => {
    const s = await persist();
    if (!s) return;
    const cur = service.getEnquiries().find((x) => x.EnquiryId === enquiry.EnquiryId) ?? enquiry;
    const sent = await sendQuote(s, cur, ch, msg, subject);
    if (!sent) return;
    toast({ title: `Quote sent on ${ch}`, description: `${s.QuoteNo} V${s.VersionNo} · ${fmtINR(s.TotalAmt)}` });
    onClose();
  };

  const num = cn(inputCls, 'num h-9 px-2 text-right text-[13px]');
  return (
    <Sheet open={!!mode} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-[min(1040px,96vw)]" onKeyDown={(ev) => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) saveDraft(); }}>
        <SheetHeader className="border-b px-6 py-4">
          <div className="flex flex-wrap items-center gap-2 pr-8">
            <SheetTitle className="num text-lg">{q.QuoteNo}</SheetTitle>
            <span className="rounded-md bg-primary px-1.5 py-0.5 text-[11px] font-bold text-primary-foreground">V{q.VersionNo}</span>
            <Chip>{q.QuoteStatus}</Chip>
            <ApprovalBadge s={over ? (q.ApprovalStatus === 'Approved' && approvalBaseline && quoteDiscountTotal(approvalBaseline) === totals.TotalConcessionAmt ? 'Approved' : 'Pending') : 'Not Required'} />
            {prev && <span className="text-xs text-muted-foreground">Based on {prev.QuoteNo} V{prev.VersionNo} · previous prices are shown below</span>}
          </div>
          <SheetDescription className="sr-only">Quote builder</SheetDescription>
          <div className="grid grid-cols-2 gap-3 pt-2 md:grid-cols-4">
            <label className="text-xs"><span className="mb-1 block font-semibold text-muted-foreground">QuoteNo</span><input className={cn(inputCls, 'num bg-muted/50')} value={q.QuoteNo} readOnly /></label>
            <label className="text-xs"><span className="mb-1 block font-semibold text-muted-foreground">VersionNo</span><input className={cn(inputCls, 'num bg-muted/50')} value={q.VersionNo} readOnly /></label>
            <label className="text-xs"><span className="mb-1 block font-semibold text-muted-foreground">QuoteDate</span><input type="date" className={inputCls} value={toLocalInput(q.QuoteDate, false)} onChange={(ev) => setQ({ ...q, QuoteDate: fromLocalInput(ev.target.value) ?? q.QuoteDate })} data-testid="input-quote-date" /></label>
            <label className="text-xs"><span className="mb-1 block font-semibold text-muted-foreground">ValidTill</span><input type="date" className={inputCls} value={toLocalInput(q.ValidTill, false)} onChange={(ev) => setQ({ ...q, ValidTill: fromLocalInput(ev.target.value) ?? q.ValidTill })} data-testid="input-valid-till" /></label>
          </div>
        </SheetHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {prev && (
            <div className="rounded-xl border border-primary/20 bg-accent/30 p-3 text-xs" data-testid="previous-quote-details">
              <div className="flex flex-wrap justify-between gap-2 font-semibold">
                <span>Previous quote: {prev.QuoteNo} V{prev.VersionNo}</span>
                <span>Previous total including GST: {fmtINR(quoteTotals(prev.Lines, prev.DiscountAmt, prev.DiscountDeferredFlg, prev.CreditAppliedAmt, prev.GstTreatment, prev.GstRate).TotalAmt)}</span>
              </div>
              <div className="mt-2 space-y-1">
                {prev.Lines.map((line, index) => (
                  <div key={`${line.QuoteDetId}-${index}`} className="flex flex-wrap justify-between gap-x-4 text-muted-foreground">
                    <span>{line.AccServiceType} · {line.EstHrs}h {line.EstMin}m · rate {fmtINR(line.Rate)}</span>
                    <span>Amount {fmtINR(line.Amount)} · discount {fmtINR(line.LineDiscountAmt)}</span>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-muted-foreground">The fields below start with the previous quote’s details. Changes create a new version of this quote.</p>
            </div>
          )}
          <EditableList id="dl-qsvc" options={db.lookups.AccServiceType} />
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="border-b bg-muted/40 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="w-8 px-2 py-2" />
                  <th className="px-2 py-2 text-left">Service Type</th>
                  <th className="w-20 px-2 py-2 text-right">Est Hrs</th>
                  <th className="w-20 px-2 py-2 text-right">Est Min</th>
                  <th className="w-28 px-2 py-2 text-right">Rate</th>
                  <th className="w-36 px-2 py-2 text-right">Amount</th>
                  <th className="w-28 px-2 py-2 text-right">Discount ₹</th>
                  <th className="w-12 px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {q.Lines.map((l, i) => {
                  const p = prevLine(l);
                  const rateChanged = !!prev && (!p || p.Rate !== l.Rate);
                  return (
                    <tr key={l.QuoteDetId} className="border-b last:border-0" data-testid={`row-quote-line-${i}`}>
                      <td className="px-1 py-1.5">
                        <div className="flex flex-col">
                          <button onClick={() => move(i, -1)} className="text-muted-foreground hover:text-foreground disabled:opacity-30" disabled={i === 0} aria-label="Move up"><ArrowUp className="h-3 w-3" /></button>
                          <button onClick={() => move(i, 1)} className="text-muted-foreground hover:text-foreground disabled:opacity-30" disabled={i === q.Lines.length - 1} aria-label="Move down"><ArrowDown className="h-3 w-3" /></button>
                        </div>
                      </td>
                      <td className="px-2 py-1.5"><input list="dl-qsvc" className={cn(inputCls, 'h-9')} value={l.AccServiceType} onChange={(ev) => setL(i, { AccServiceType: ev.target.value })} data-testid={`input-line-service-${i}`} /></td>
                      <td className="px-2 py-1.5"><input type="number" className={num} value={l.EstHrs} onChange={(ev) => setL(i, { EstHrs: Number(ev.target.value) })} data-testid={`input-line-hrs-${i}`} /></td>
                      <td className="px-2 py-1.5"><input type="number" min={0} max={59} className={num} value={l.EstMin} onChange={(ev) => setL(i, { EstMin: Math.min(59, Number(ev.target.value)) })} data-testid={`input-line-min-${i}`} /></td>
                      <td className="px-2 py-1.5">
                        <input type="number" className={cn(num, rateChanged && 'border-amber-400 bg-amber-50 dark:bg-amber-950/40')} value={l.Rate} onChange={(ev) => setL(i, { Rate: Number(ev.target.value) })} data-testid={`input-line-rate-${i}`} />
                        {rateChanged && p && <div className="num mt-0.5 text-right text-[10px] text-amber-700 dark:text-amber-300">was {fmtINR(p.Rate)}</div>}
                      </td>
                      <td className="px-2 py-1.5">
                        <div className="relative">
                          <input type="number" className={cn(num, l.AmountManualFlg === 'Y' && 'border-primary/50 pr-7')} value={l.Amount} onChange={(ev) => setL(i, { Amount: Number(ev.target.value), AmountManualFlg: 'Y' })} data-testid={`input-line-amount-${i}`} />
                          {l.AmountManualFlg === 'Y' && <button title="Back to auto (Rate × time)" onClick={() => setL(i, { AmountManualFlg: 'N' })} className="absolute right-1.5 top-2.5 text-primary"><RotateCcw className="h-3.5 w-3.5" /></button>}
                        </div>
                        <div className="mt-0.5 text-right text-[10px] text-muted-foreground">{l.AmountManualFlg === 'Y' ? 'manual' : 'auto'}</div>
                      </td>
                      <td className="px-2 py-1.5"><input type="number" min={0} max={l.Amount} className={num} value={l.LineDiscountAmt} onChange={(ev) => setL(i, { LineDiscountAmt: Math.min(Math.max(0, Number(ev.target.value) || 0), l.Amount) })} onKeyDown={(ev) => { if (ev.key === 'Enter' && i === q.Lines.length - 1) { ev.preventDefault(); setQ({ ...q, Lines: [...q.Lines, newLine()] }); } }} data-testid={`input-line-discount-${i}`} /></td>
                      <td className="px-2 py-1.5"><button onClick={() => setQ({ ...q, Lines: q.Lines.filter((_, j) => j !== i) })} className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive" data-testid={`button-remove-line-${i}`}><Trash2 className="h-3.5 w-3.5" /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <button onClick={() => setQ({ ...q, Lines: [...q.Lines, newLine()] })} className="flex w-full items-center justify-center gap-1.5 border-t bg-muted/20 py-2 text-xs font-semibold text-primary hover:bg-accent" data-testid="button-add-line">
              <Plus className="h-3.5 w-3.5" /> Add line <span className="font-normal text-muted-foreground">(or press Enter in the last discount field)</span>
            </button>
          </div>

          <div className="grid gap-5 md:grid-cols-[1.4fr_1fr]">
            <div className="space-y-3">
              <label className="block text-xs"><span className="mb-1 block font-semibold text-muted-foreground">Scope of Work / Notes</span><textarea rows={5} className={inputCls} value={q.ScopeOfWork} onChange={(ev) => setQ({ ...q, ScopeOfWork: ev.target.value })} data-testid="input-scope" /></label>
              <label className="block text-xs"><span className="mb-1 block font-semibold text-muted-foreground">Terms</span><textarea rows={3} className={inputCls} value={q.Terms} onChange={(ev) => setQ({ ...q, Terms: ev.target.value })} data-testid="input-terms" /></label>
            </div>
            <div className="space-y-3">
              <label className="block text-xs">
                <span className="mb-1 block font-semibold text-muted-foreground">Discount Amount (₹)</span>
                <input type="number" min={0} max={Math.max(0, totals.SubTotal - totals.LineDiscountAmt)} className={cn(inputCls, 'num')} value={q.DiscountAmt} onChange={(ev) => setQ({ ...q, DiscountAmt: Math.min(Math.max(0, Number(ev.target.value) || 0), Math.max(0, totals.SubTotal - totals.LineDiscountAmt)) })} data-testid="input-discount" />
                {prev && prev.DiscountAmt !== q.DiscountAmt && <span className="num mt-0.5 block text-[10px] text-amber-700">was {fmtINR(prev.DiscountAmt)}</span>}
              </label>
              <YNToggle label="Adjust this discount in next project" value={q.DiscountAdjustFlg} onChange={(v) => setQ({ ...q, DiscountAdjustFlg: v, DiscountDeferredFlg: v })} testid="switch-discount-adjust" />
              {q.DiscountDeferredFlg === 'Y' && q.DiscountAmt > 0 && <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" data-testid="notice-deferred-discount">This ₹{q.DiscountAmt.toLocaleString('en-IN')} is reserved for the client’s next project. It does not reduce this quote.</div>}
              {clientCreditAvailable > 0 && <div className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200" data-testid="notice-client-credit">Client credit available from earlier projects: {fmtINR(clientCreditAvailable)}. {fmtINR(totals.CreditAppliedAmt)} applies to this quote; any unused balance stays available.</div>}
              <div className="space-y-1.5 rounded-xl border bg-muted/30 p-4 text-sm">
                <div className="flex justify-between"><span className="text-muted-foreground">Sub-total</span><span className="num">{fmtINR(totals.SubTotal)}</span></div>
                {totals.LineDiscountAmt > 0 && <div className="flex justify-between"><span className="text-muted-foreground">Service discounts</span><span className="num">− {fmtINR(totals.LineDiscountAmt)}</span></div>}
                {totals.AppliedQuoteDiscountAmt > 0 && <div className="flex justify-between"><span className="text-muted-foreground">Quote discount</span><span className="num">− {fmtINR(totals.AppliedQuoteDiscountAmt)}</span></div>}
                {totals.CreditAppliedAmt > 0 && <div className="flex justify-between"><span className="text-muted-foreground">Client credit applied</span><span className="num">− {fmtINR(totals.CreditAppliedAmt)}</span></div>}
                {totals.DeferredDiscountAmt > 0 && <div className="flex justify-between text-amber-700 dark:text-amber-300"><span>Reserved for next project</span><span className="num">{fmtINR(totals.DeferredDiscountAmt)}</span></div>}
                <div className="flex justify-between text-xs"><span className="text-muted-foreground">Total discount offered</span><span className="num">{totals.pct.toFixed(1)}%</span></div>
                <div className="flex justify-between border-t pt-1"><span className="text-muted-foreground">Taxable amount</span><span className="num">{fmtINR(totals.TaxableAmount)}</span></div>
                {gstBlocked && <div className="text-xs text-destructive">{gstError}</div>}
                {!gstBlocked && (q.GstTreatment ?? 'INTRA') === 'INTRA' && <><div className="flex justify-between"><span className="text-muted-foreground">CGST ({(q.GstRate ?? 18) / 2}%)</span><span className="num">{fmtINR(totals.CgstAmt)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">SGST ({(q.GstRate ?? 18) / 2}%)</span><span className="num">{fmtINR(totals.SgstAmt)}</span></div></>}
                {!gstBlocked && q.GstTreatment === 'INTER' && <div className="flex justify-between"><span className="text-muted-foreground">IGST ({q.GstRate ?? 18}%)</span><span className="num">{fmtINR(totals.IgstAmt)}</span></div>}
                <div className="flex items-baseline justify-between border-t pt-1.5"><span className="font-bold">Total including GST</span><span className="num text-xl font-bold" data-testid="text-quote-total">{gstBlocked ? 'Unavailable' : fmtINR(totals.TotalAmt)}</span></div>
              </div>
              {over && (
                <div className="panel-in flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-[12.5px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200" data-testid="banner-approval">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <div><b>Requires Marketing Head / Management (Admin) approval.</b> Discount is above the {DISCOUNT_THRESHOLD_PCT}% threshold. ApprovalStatus will be set to Pending.</div>
                </div>
              )}
            </div>
          </div>

          {sendOpen && (
            <div className="panel-in rounded-xl border-2 border-primary/30 bg-accent/30 p-4">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold">Log quote communication</span>
                <div className="ml-auto flex gap-1">
                  {(['SMS', 'WhatsApp', 'Email'] as Channel[]).map((c) => (
                    <button key={c} onClick={() => setCh(c)} className={cn('flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[12px] font-semibold', ch === c ? 'border-primary bg-primary text-primary-foreground' : 'bg-card text-muted-foreground')} data-testid={`send-channel-${c}`}>
                      <ChannelIcon c={c} /> {c}
                    </button>
                  ))}
                </div>
              </div>
              {ch === 'Email' && <input className={cn(inputCls, 'mb-2')} value={subject} onChange={(ev) => setSubject(ev.target.value)} placeholder="Subject" data-testid="input-send-subject" />}
              <textarea rows={4} className={inputCls} value={msg} onChange={(ev) => setMsg(ev.target.value)} data-testid="input-send-message" />
              <p className="mt-1.5 text-[11px] text-muted-foreground">This saves the message and marks the quote as sent in PRISM. It does not send a message or track delivery.</p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t bg-card px-6 py-3">
          <span className="text-xs text-muted-foreground">Ctrl+Enter saves draft · Esc closes</span>
          <div className="ml-auto flex flex-wrap gap-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button variant="outline" className="gap-1.5" disabled={gstBlocked} onClick={() => onPreview({ ...q, SubTotal: totals.SubTotal, TotalAmt: totals.TotalAmt })} data-testid="button-preview-pdf"><Eye className="h-4 w-4" /> Preview PDF</Button>
            <Button variant="outline" className="gap-1.5" onClick={saveDraft} data-testid="button-save-draft"><Save className="h-4 w-4" /> Save Draft</Button>
            {canSend && sendOpen ? (
              <Button className="gap-1.5" onClick={send} data-testid="button-confirm-send"><SendHorizontal className="h-4 w-4" /> Log as sent via {ch}</Button>
            ) : canSend ? (
              <Button className="gap-1.5" onClick={() => setSendOpen(true)} data-testid="button-send-to-client"><SendHorizontal className="h-4 w-4" /> Log quote as sent…</Button>
            ) : null}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
