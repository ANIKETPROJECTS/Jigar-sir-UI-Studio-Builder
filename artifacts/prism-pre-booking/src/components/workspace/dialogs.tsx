import { Fragment, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Download, History, Minus } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { NativeSelect, inputCls } from '@/components/common';
import { useDb } from '@/mock/store';
import { quoteDiscountTotal, quoteTotals, service, type AttachmentFile, type EnquiryInteraction, type Quote } from '@/mock/live-data';
import { attachmentUrl, downloadFile, FileIcon } from './cards';
import { fmtDate, fmtDateTime, fmtINR, fmtSize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { toast } from '@/hooks/use-toast';
import { runDbAction } from './helpers';

function Delta({ a, b, money = true }: { a: number; b: number; money?: boolean }) {
  const d = b - a;
  if (!d) return <span className="flex items-center justify-end gap-0.5 text-muted-foreground"><Minus className="h-3 w-3" /></span>;
  const up = d > 0;
  return (
    <span className={cn('num flex items-center justify-end gap-0.5 font-semibold', up ? 'text-red-600 dark:text-red-400' : 'text-teal-600 dark:text-teal-400')}>
      {up ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
      {money ? fmtINR(Math.abs(d)) : Math.abs(d)}
    </span>
  );
}

export function CompareDialog({ open, onOpenChange, enquiryId, initial }: { open: boolean; onOpenChange: (b: boolean) => void; enquiryId: number; initial: [number?, number?] }) {
  const quotes = service.getQuotes(enquiryId);
  const [a, setA] = useState<number>(0);
  const [b, setB] = useState<number>(0);
  useEffect(() => {
    if (open) {
      setA(initial[0] ?? quotes[quotes.length - 2]?.QuoteId ?? quotes[0]?.QuoteId ?? 0);
      setB(initial[1] ?? quotes[quotes.length - 1]?.QuoteId ?? 0);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const qa = quotes.find((q) => q.QuoteId === a);
  const qb = quotes.find((q) => q.QuoteId === b);
  const totalsA = quoteTotals(qa?.Lines ?? [], qa?.DiscountAmt ?? 0, qa?.DiscountDeferredFlg ?? 'N', qa?.CreditAppliedAmt ?? 0, qa?.GstTreatment, qa?.GstRate);
  const totalsB = quoteTotals(qb?.Lines ?? [], qb?.DiscountAmt ?? 0, qb?.DiscountDeferredFlg ?? 'N', qb?.CreditAppliedAmt ?? 0, qb?.GstTreatment, qb?.GstRate);
  const services = [...new Set([...(qa?.Lines ?? []), ...(qb?.Lines ?? [])].map((l) => l.AccServiceType))];
  const hrs = (q: Quote | undefined, s: string) => {
    const l = q?.Lines.find((x) => x.AccServiceType === s);
    return l ? l.EstHrs + l.EstMin / 60 : 0;
  };
  const line = (q: Quote | undefined, s: string) => q?.Lines.find((x) => x.AccServiceType === s);
  const label = (q: Quote) => `V${q.VersionNo} · ${fmtDate(q.QuoteDate)} · ${q.QuoteStatus}`;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Compare versions</DialogTitle>
          <DialogDescription>Deltas show B minus A. Green down = cheaper for client, red up = costlier.</DialogDescription>
        </DialogHeader>
        {quotes.length < 2 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Only one version exists. Revise the quote to compare.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div><div className="mb-1 text-xs font-semibold text-muted-foreground">Version A</div><NativeSelect value={a} onChange={(v) => setA(Number(v))} testid="select-compare-a">{quotes.map((q) => <option key={q.QuoteId} value={q.QuoteId}>{label(q)}</option>)}</NativeSelect></div>
              <div><div className="mb-1 text-xs font-semibold text-muted-foreground">Version B</div><NativeSelect value={b} onChange={(v) => setB(Number(v))} testid="select-compare-b">{quotes.map((q) => <option key={q.QuoteId} value={q.QuoteId}>{label(q)}</option>)}</NativeSelect></div>
            </div>
            <div className="clients-page overflow-x-auto bg-white text-slate-900">
              <table className="w-full min-w-[620px] text-[13px]" data-testid="table-compare">
                <thead className="border-b text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-3 py-2 text-left">Item</th>
                    <th className="px-3 py-2 text-right">A (V{qa?.VersionNo})</th>
                    <th className="px-3 py-2 text-right">B (V{qb?.VersionNo})</th>
                    <th className="px-3 py-2 text-right">Delta</th>
                  </tr>
                </thead>
                <tbody>
                  {services.map((s) => (
                    <Fragment key={s}>
                      <tr className="border-b">
                        <td className="px-3 py-2"><b>{s}</b> <span className="text-muted-foreground">rate/hr</span></td>
                        <td className="num px-3 py-2 text-right">{fmtINR(line(qa, s)?.Rate)}</td>
                        <td className="num px-3 py-2 text-right">{fmtINR(line(qb, s)?.Rate)}</td>
                        <td className="px-3 py-2"><Delta a={line(qa, s)?.Rate ?? 0} b={line(qb, s)?.Rate ?? 0} /></td>
                      </tr>
                      <tr className="border-b">
                        <td className="px-3 py-2 pl-6 text-muted-foreground">hours</td>
                        <td className="num px-3 py-2 text-right">{hrs(qa, s).toFixed(2)}</td>
                        <td className="num px-3 py-2 text-right">{hrs(qb, s).toFixed(2)}</td>
                        <td className="px-3 py-2"><Delta a={hrs(qa, s)} b={hrs(qb, s)} money={false} /></td>
                      </tr>
                    </Fragment>
                  ))}
                  <tr className="border-b bg-muted/20"><td className="px-3 py-2 font-semibold">Sub-total</td><td className="num px-3 py-2 text-right">{fmtINR(qa?.SubTotal)}</td><td className="num px-3 py-2 text-right">{fmtINR(qb?.SubTotal)}</td><td className="px-3 py-2"><Delta a={qa?.SubTotal ?? 0} b={qb?.SubTotal ?? 0} /></td></tr>
                  <tr className="border-b bg-muted/20"><td className="px-3 py-2 font-semibold">Total discounts</td><td className="num px-3 py-2 text-right">{fmtINR(qa ? quoteDiscountTotal(qa) : 0)}</td><td className="num px-3 py-2 text-right">{fmtINR(qb ? quoteDiscountTotal(qb) : 0)}</td><td className="px-3 py-2"><Delta a={qa ? quoteDiscountTotal(qa) : 0} b={qb ? quoteDiscountTotal(qb) : 0} /></td></tr>
                  <tr className="bg-accent/40"><td className="px-3 py-2.5 font-bold">Total including GST</td><td className="num px-3 py-2.5 text-right font-bold">{fmtINR(totalsA.TotalAmt)}</td><td className="num px-3 py-2.5 text-right font-bold">{fmtINR(totalsB.TotalAmt)}</td><td className="px-3 py-2.5"><Delta a={totalsA.TotalAmt} b={totalsB.TotalAmt} /></td></tr>
                </tbody>
              </table>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function QuotePreviewDialog({ quote, onClose }: { quote: Quote | null; onClose: () => void }) {
  const db = useDb();
  const [downloading, setDownloading] = useState(false);
  const [pdfReady, setPdfReady] = useState(false);
  const [pdfError, setPdfError] = useState(false);
  useEffect(() => {
    if (!quote) {
      setPdfReady(false);
      setPdfError(false);
      return;
    }
    let active = true;
    setPdfReady(false);
    setPdfError(false);
    void import("@/lib/quote-pdf")
      .then(({ prepareQuotePdfFonts }) => prepareQuotePdfFonts())
      .then(() => { if (active) setPdfReady(true); })
      .catch(() => { if (active) setPdfError(true); });
    return () => { active = false; };
  }, [quote?.QuoteId]);
  if (!quote) return null;
  const activeQuote = quote;
  const e = db.enquiries.find((x) => x.EnquiryId === activeQuote.fkEnquiryId);
  const c = db.customers.find((x) => x.CustId === e?.fkCustId);
  const ct = db.contacts.find((x) => x.ContId === e?.fkContId);
  const totals = quoteTotals(activeQuote.Lines, activeQuote.DiscountAmt, activeQuote.DiscountDeferredFlg, activeQuote.CreditAppliedAmt, activeQuote.GstTreatment, activeQuote.GstRate);
  const company = db.companyInfo;
  const preparedBy = db.users.find((user) => user.UserId === activeQuote.fkUserIDO)?.UserName ?? "";
  async function downloadPdf() {
    if (!company?.name) {
      toast({ title: "Company details unavailable", description: "Refresh the workspace and try again." });
      return;
    }
    setDownloading(true);
    try {
      const { downloadQuotePdf } = await import("@/lib/quote-pdf");
      await downloadQuotePdf({ quote: activeQuote, customer: c, contact: ct, enquiry: e, company, preparedBy });
      setPdfReady(true);
      setPdfError(false);
      toast({ title: "Quotation downloaded", description: "Your A4 PDF is ready." });
    } catch (error) {
      toast({
        title: "Could not create the PDF",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setDownloading(false);
    }
  }
  return (
    <Dialog open={!!quote} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto bg-muted/60 p-6">
        <DialogHeader>
          <DialogTitle>Quotation preview</DialogTitle>
          <DialogDescription>Download a print-ready A4 PDF with 15 mm margins.</DialogDescription>
        </DialogHeader>
        <div className="mx-auto min-h-[840px] w-full max-w-[595px] rounded-sm bg-white px-10 py-11 text-[11px] text-slate-800 shadow-xl sm:px-12" data-testid="preview-pdf">
          <div className="flex items-start justify-between gap-5 border-b-2 border-indigo-600 pb-5">
            <div className="min-w-0">
              <div className="break-words text-xl font-extrabold tracking-tight text-indigo-800">{company?.name || "PRISM"}</div>
              {company?.division && <div className="mt-1 text-[10px] text-slate-500">{company.division}</div>}
              {company?.address && <div className="mt-2 max-w-[280px] whitespace-pre-wrap text-[10px] leading-4 text-slate-600">{company.address}</div>}
              {[company?.mobile && `Mobile ${company.mobile}`, company?.telephone && `Tel ${company.telephone}`, company?.email, company?.website]
                .filter(Boolean).length > 0 && (
                <div className="mt-1 space-y-0.5 text-[9px] text-slate-500">
                  {[company?.mobile && `Mobile ${company.mobile}`, company?.telephone && `Tel ${company.telephone}`, company?.email, company?.website]
                    .filter(Boolean).map((line) => <div key={line}>{line}</div>)}
                </div>
              )}
              {company?.pan && <div className="num mt-1 text-[9px] text-slate-500">PAN {company.pan}</div>}
              {company?.gst && <div className="num text-[9px] text-slate-500">GSTIN {company.gst}</div>}
            </div>
            <div className="shrink-0 text-right">
              <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">Quotation</div>
              <div className="num mt-1 max-w-[210px] break-all font-bold text-slate-900">{quote.QuoteNo} · V{quote.VersionNo}</div>
              <div className="mt-1 text-[10px]">Date {fmtDate(quote.QuoteDate)}</div>
              <div className="text-[10px]">Valid till {fmtDate(quote.ValidTill)}</div>
              <span className="mt-2 inline-flex rounded-full bg-indigo-50 px-2.5 py-1 text-[9px] font-bold uppercase tracking-wide text-indigo-700">{quote.QuoteStatus}</span>
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-3">
            <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3">
              <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">To</div>
              <div className="mt-1 font-bold text-slate-900">{c?.CustName || "Client"}</div>
              {ct?.ContPerson && <div>Attn: {ct.ContPerson}</div>}
              {c?.CustAddress && <div className="mt-1 whitespace-pre-wrap text-slate-600">{c.CustAddress}</div>}
              {c?.CustMail && <div className="mt-1 text-slate-600">{c.CustMail}</div>}
              {c?.Mobile && <div className="text-slate-600">Mobile {c.Mobile}</div>}
              {c?.PanNum && <div className="num mt-1 text-[10px]">PAN {c.PanNum}</div>}
              {c?.GstNum && <div className="num text-[10px]">GSTIN {c.GstNum}</div>}
            </div>
            <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3">
              <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Reference</div>
              <div className="num mt-1 font-semibold text-slate-900">{e?.EnqNo || "—"}</div>
              <div className="mt-1 whitespace-pre-wrap text-slate-600">{e?.Requirement || "Marketing enquiry"}</div>
            </div>
          </div>
          <table className="mt-6 w-full table-fixed">
            <thead className="border-y border-slate-300 bg-slate-50 text-[9px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="w-[33%] py-2 text-left">Service</th>
                <th className="w-[12%] text-right">Time</th>
                <th className="w-[16%] text-right">Rate</th>
                <th className="w-[16%] text-right">Amount</th>
                <th className="w-[12%] text-right">Discount</th>
                <th className="w-[17%] text-right">Net</th>
              </tr>
            </thead>
            <tbody>
              {quote.Lines.map((l) => (
                <tr key={l.QuoteDetId} className="border-b border-slate-200 align-top">
                  <td className="py-2 pr-2 font-medium">{l.AccServiceType}</td>
                  <td className="num py-2 text-right">{l.EstHrs}:{String(l.EstMin).padStart(2, '0')}</td>
                  <td className="num py-2 text-right">{fmtINR(l.Rate, true)}</td>
                  <td className="num py-2 text-right">{fmtINR(l.Amount, true)}</td>
                  <td className="num py-2 text-right">{l.LineDiscountAmt ? fmtINR(l.LineDiscountAmt, true) : '—'}</td>
                  <td className="num py-2 text-right font-medium">{fmtINR(Math.max(0, l.Amount - l.LineDiscountAmt), true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="ml-auto mt-4 w-full max-w-[270px] space-y-1.5">
            <div className="flex justify-between"><span className="text-slate-500">Subtotal</span><span className="num">{fmtINR(totals.SubTotal, true)}</span></div>
            {totals.LineDiscountAmt > 0 && <div className="flex justify-between"><span className="text-slate-500">Service discounts</span><span className="num">− {fmtINR(totals.LineDiscountAmt, true)}</span></div>}
            {totals.AppliedQuoteDiscountAmt > 0 && <div className="flex justify-between"><span className="text-slate-500">Quote discount</span><span className="num">− {fmtINR(totals.AppliedQuoteDiscountAmt, true)}</span></div>}
            {totals.CreditAppliedAmt > 0 && <div className="flex justify-between"><span className="text-slate-500">Client credit applied</span><span className="num">− {fmtINR(totals.CreditAppliedAmt, true)}</span></div>}
            <div className="flex justify-between border-t border-slate-200 pt-1.5"><span className="text-slate-600">Taxable amount</span><span className="num">{fmtINR(totals.TaxableAmount, true)}</span></div>
            {quote.GstTreatment === 'NONE' && <div className="text-right text-[9px] text-slate-500">GST not charged</div>}
            {(quote.GstTreatment ?? 'INTRA') === 'INTRA' && <><div className="flex justify-between"><span className="text-slate-500">CGST ({(quote.GstRate ?? 18) / 2}%)</span><span className="num">{fmtINR(totals.CgstAmt, true)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">SGST ({(quote.GstRate ?? 18) / 2}%)</span><span className="num">{fmtINR(totals.SgstAmt, true)}</span></div></>}
            {quote.GstTreatment === 'INTER' && <div className="flex justify-between"><span className="text-slate-500">IGST ({quote.GstRate ?? 18}%)</span><span className="num">{fmtINR(totals.IgstAmt, true)}</span></div>}
            <div className="flex justify-between border-t-2 border-indigo-700 pt-2 text-sm font-bold text-indigo-950"><span>Total including GST</span><span className="num">{fmtINR(totals.TotalAmt, true)}</span></div>
          </div>
          {totals.DeferredDiscountAmt > 0 && <p className="ml-auto mt-2 max-w-[270px] rounded-md bg-amber-50 p-2 text-right text-[9px] leading-4 text-amber-800">{fmtINR(totals.DeferredDiscountAmt, true)} reserved for the client’s next project; not deducted here.</p>}
          {quote.ScopeOfWork && <div className="mt-6"><div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Scope of work / notes</div><p className="mt-1 whitespace-pre-wrap leading-5">{quote.ScopeOfWork}</p></div>}
          {quote.Terms && <div className="mt-4"><div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Terms & conditions</div><p className="mt-1 whitespace-pre-wrap leading-5">{quote.Terms}</p></div>}
          <div className="mt-8 border-t border-slate-200 pt-3 text-[9px] text-slate-500">
            <div>{preparedBy ? `Prepared by ${preparedBy}` : ""}</div>
            <div className="mt-1">{company?.name || "PRISM"} · Generated from PRISM Pre-Booking</div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" className="gap-1.5" onClick={downloadPdf} disabled={downloading || (!pdfReady && !pdfError)} data-testid="button-download-pdf">
            <Download className="h-4 w-4" /> {downloading || !pdfReady ? "Preparing PDF…" : pdfError ? "Retry PDF preparation" : "Download PDF"}
          </Button>
          <Button onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function FilePreviewDialog({ file, onClose }: { file: AttachmentFile | null; onClose: () => void }) {
  if (!file) return null;
  const previewUrl = file.DataUrl ?? attachmentUrl(file);
  return (
    <Dialog open={!!file} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="truncate pr-6">{file.FileName}</DialogTitle>
          <DialogDescription>{file.FileType} · {fmtSize(file.FileSize)}</DialogDescription>
        </DialogHeader>
        {file.FileType === 'Image' && previewUrl ? (
          <img src={previewUrl} alt={file.FileName} className="max-h-[60vh] w-full rounded-lg object-contain" />
        ) : (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed py-12 text-center">
            <FileIcon t={file.FileType} className="h-14 w-14" />
            <p className="max-w-xs text-sm text-muted-foreground">Download this {file.FileType} file to open it.</p>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" className="gap-1.5" onClick={() => downloadFile(file)}><Download className="h-4 w-4" /> Download</Button>
          <Button onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CorrectionDialog({ entry, onClose }: { entry: EnquiryInteraction | null; onClose: () => void }) {
  const [t, setT] = useState('');
  useEffect(() => setT(entry?.Body ?? ''), [entry]);
  if (!entry) return null;
  const save = async () => {
    if (!t.trim()) return;
    const saved = await runDbAction(() => service.addInteraction({
      fkEnquiryId: entry.fkEnquiryId, Kind: entry.Kind === 'note' ? 'note' : 'message', Direction: entry.Direction, Channel: entry.Channel, InteractionType: entry.InteractionType, Body: t.trim(), Subject: '', DeliveryStatus: null, fkQuoteId: entry.fkQuoteId, fkCorrectsId: entry.InteractionId,
    }), 'Correction could not be saved');
    if (!saved) return;
    toast({ title: 'Correction added', description: 'Original entry kept and tagged Corrected.' });
    onClose();
  };
  return (
    <Dialog open={!!entry} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add correction</DialogTitle>
          <DialogDescription>Entries are append-only. A new linked entry is created; the original is tagged "Corrected".</DialogDescription>
        </DialogHeader>
        <div className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          <b className="text-foreground">Original ({fmtDateTime(entry.InteractionDate)}):</b> {entry.Body || `[${entry.Kind}]`}
        </div>
        <textarea autoFocus rows={4} className={inputCls} value={t} onChange={(ev) => setT(ev.target.value)} data-testid="input-correction" />
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} data-testid="button-save-correction">Add correction</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function HistoryDialog({ entry, onClose }: { entry: EnquiryInteraction | null; onClose: () => void }) {
  const db = useDb();
  if (!entry) return null;
  let root = entry;
  while (root.fkCorrectsId) {
    const p = db.interactions.find((x) => x.InteractionId === root.fkCorrectsId);
    if (!p) break;
    root = p;
  }
  const chain: EnquiryInteraction[] = [root];
  for (let k = 0; k < chain.length; k++) db.interactions.filter((x) => x.fkCorrectsId === chain[k].InteractionId).forEach((x) => chain.push(x));
  const user = (id: number) => db.users.find((u) => u.UserId === id)?.UserName;
  return (
    <Dialog open={!!entry} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><History className="h-4 w-4" /> Entry history</DialogTitle>
          <DialogDescription>Nothing is ever deleted. All versions are listed in order.</DialogDescription>
        </DialogHeader>
        <ol className="relative space-y-4 border-l-2 border-border pl-5">
          {chain.map((x, k) => (
            <li key={x.InteractionId} className="relative">
              <span className={cn('absolute -left-[27px] top-1 h-3 w-3 rounded-full border-2 border-card', k === 0 ? 'bg-muted-foreground' : 'bg-amber-500')} />
              <div className="text-[11px] text-muted-foreground">{k === 0 ? 'Original' : `Correction ${k}`} · {fmtDateTime(x.InteractionDate)} · {user(x.fkUserId)}</div>
              <div className="whitespace-pre-wrap text-sm">{x.Body || `[${x.Kind}${x.InteractionType ? ` – ${x.InteractionType}` : ''}]`}</div>
            </li>
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  );
}
