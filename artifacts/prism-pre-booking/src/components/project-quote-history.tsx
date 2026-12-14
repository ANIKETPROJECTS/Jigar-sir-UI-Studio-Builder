import { useState } from 'react';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { Chip, SectionCard } from '@/components/common';
import { QuotePreviewDialog } from '@/components/workspace/dialogs';
import { fmtDate, fmtINR } from '@/lib/format';
import { isArchivedRecord, quoteDiscountTotal, quoteTotals, type Enquiry, type Quote } from '@/mock/live-data';
import { cn } from '@/lib/utils';

export function ProjectQuoteHistory({ enquiryId, enquiry, quotes, className }: {
  enquiryId: number | null;
  enquiry: Enquiry | undefined;
  quotes: Quote[];
  className?: string;
}) {
  const [preview, setPreview] = useState<Quote | null>(null);
  const linkedQuotes = quotes
    .filter((quote) => quote.fkEnquiryId === enquiryId && !isArchivedRecord('quote', quote.QuoteId))
    .sort((a, b) => b.QuoteDate.localeCompare(a.QuoteDate) || b.QuoteId - a.QuoteId);
  return (
    <>
      <SectionCard flat className={cn("clients-page bg-white px-5 text-slate-900", className)} title="Quotes & negotiations" desc="Live records from the linked workspace enquiry">
        {!enquiryId ? (
          <p className="text-sm text-muted-foreground">Link an enquiry in Marketing to see its quotes and negotiations here.</p>
        ) : !enquiry ? (
          <p className="text-sm text-muted-foreground">The linked enquiry is unavailable or you do not have access to it.</p>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">Showing records for <strong>{enquiry.EnqNo}</strong>. These are the same records as the workspace, not copies.</p>
              <Button type="button" size="sm" variant="outline" asChild><Link href={`/?enq=${enquiry.EnquiryId}`}>Open workspace</Link></Button>
            </div>
            {linkedQuotes.length === 0 ? <p className="text-sm text-muted-foreground">No quotes recorded for this enquiry yet.</p> : (
              <div className="space-y-3">
                {linkedQuotes.map((quote) => {
                  const totals = quoteTotals(quote.Lines, quote.DiscountAmt, quote.DiscountDeferredFlg, quote.CreditAppliedAmt, quote.GstTreatment, quote.GstRate);
                  return (
                    <div key={quote.QuoteId} className="space-y-3 border-b py-4" data-testid={`project-quote-${quote.QuoteId}`}>
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="num text-sm">{quote.QuoteNo} · V{quote.VersionNo}</strong>
                        <Chip>{quote.QuoteStatus}</Chip><Chip>{quote.ApprovalStatus}</Chip>
                        <span className="ml-auto text-xs text-muted-foreground">{fmtDate(quote.QuoteDate)}</span>
                        <Button type="button" size="sm" variant="outline" onClick={() => setPreview(quote)}>View quote</Button>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="border-b text-left text-xs text-muted-foreground"><tr><th className="py-2">Service</th><th>Estimated time</th><th className="text-right">Amount</th><th className="text-right">Discount</th></tr></thead>
                          <tbody>{quote.Lines.map((line) => <tr key={line.QuoteDetId} className="border-b last:border-0"><td className="py-2">{line.AccServiceType}</td><td>{line.EstHrs}h {line.EstMin}m</td><td className="text-right num">{fmtINR(line.Amount)}</td><td className="text-right num">{fmtINR(line.LineDiscountAmt)}</td></tr>)}</tbody>
                        </table>
                      </div>
                      <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
                        <span>Total discount: <strong>{fmtINR(quoteDiscountTotal(quote))}</strong></span>
                        {(quote.GstTreatment ?? 'INTRA') === 'INTRA' && <><span>CGST ({(quote.GstRate ?? 18) / 2}%): <strong>{fmtINR(totals.CgstAmt)}</strong></span>
                        <span>SGST ({(quote.GstRate ?? 18) / 2}%): <strong>{fmtINR(totals.SgstAmt)}</strong></span></>}
                        {quote.GstTreatment === 'INTER' && <span>IGST ({quote.GstRate ?? 18}%): <strong>{fmtINR(totals.IgstAmt)}</strong></span>}
                        <span>Total including GST: <strong>{fmtINR(totals.TotalAmt)}</strong></span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <p className="text-xs text-muted-foreground">Channels record how staff shared a quote; PRISM does not send messages. Formal invoices are not created in this module.</p>
          </div>
        )}
      </SectionCard>
      <QuotePreviewDialog quote={preview} onClose={() => setPreview(null)} />
    </>
  );
}
