import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { ArrowUpRight, FileText, Pencil, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, inputCls } from "@/components/common";
import { Chip } from "@/components/common";
import { useDb } from "@/mock/store";
import { fmtDate, fmtINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { effectiveStatus } from "@/components/workspace/helpers";
import { ArchiveRecordButton } from "@/components/archive-record-button";
import { ListPagination } from "@/components/list-pagination";
import { canPerformAction, isArchivedRecord, quoteTotals } from "@/mock/live-data";
import { NativeSelect } from "@/components/common";
import { useListPagination } from "@/hooks/use-list-pagination";

export default function QuotesList() {
  const db = useDb();
  const [, navigate] = useLocation();
  const [query, setQuery] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const [enquiryId, setEnquiryId] = useState("");
  const canCreate = canPerformAction("quotes", "create");
  const canEdit = canPerformAction("quotes", "edit");

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...db.quotes]
      .filter((quote) => !isArchivedRecord("quote", quote.QuoteId))
      .filter((quote) => {
        if (!q) return true;
        const enquiry = db.enquiries.find((item) => item.EnquiryId === quote.fkEnquiryId);
        const client = enquiry
          ? db.customers.find((item) => item.CustId === enquiry.fkCustId)
          : undefined;
        return [quote.QuoteNo, quote.QuoteStatus, client?.CustName, enquiry?.EnqNo]
          .some((value) => value?.toLowerCase().includes(q));
      })
      .sort((a, b) => b.QuoteDate.localeCompare(a.QuoteDate) || b.VersionNo - a.VersionNo);
  }, [db, query]);
  const pagination = useListPagination(rows, query);

  return (
    <div className="clients-page h-full overflow-y-auto bg-white text-slate-900">
      <div className="mx-auto max-w-7xl px-4 py-6 md:px-8">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Sales Documents
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight">Quotes</h1>
          </div>
          {canCreate && <Button className="gap-1.5" onClick={() => { setEnquiryId(""); setNewOpen(true); }} data-testid="button-new-quote">
            <Plus className="h-4 w-4" /> New Quote
          </Button>}
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input
              className={cn(inputCls, "pl-9")}
              placeholder="Search quote number, client or status…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              data-testid="input-search-quotes"
            />
          </div>
          <span className="text-xs text-muted-foreground">{rows.length} quote versions</span>
        </div>
        <div>
          {rows.length === 0 ? (
            <EmptyState
              icon={<FileText className="h-5 w-5" />}
              title={query ? "No quotes match your search" : "No quotes yet"}
              body="Create a quote from an enquiry conversation. Every revision stays in the version history."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-sm">
                <thead className="border-b text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 text-left">Quote</th>
                    <th className="px-4 py-3 text-left">Client</th>
                    <th className="px-4 py-3 text-left">Quote date</th>
                    <th className="px-4 py-3 text-left">Valid until</th>
                    <th className="px-4 py-3 text-left">Status</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3" />
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {pagination.rows.map((quote) => {
                    const enquiry = db.enquiries.find((item) => item.EnquiryId === quote.fkEnquiryId);
                    const client = enquiry
                      ? db.customers.find((item) => item.CustId === enquiry.fkCustId)
                      : undefined;
                    const status = effectiveStatus(quote);
                    return (
                      <tr
                        key={quote.QuoteId}
                        className="cursor-pointer transition hover:bg-muted/30"
                        onClick={() => navigate(`/?enq=${quote.fkEnquiryId}`)}
                      >
                        <td className="px-4 py-3">
                          <div className="font-semibold tabular-nums">{quote.QuoteNo}</div>
                          <div className="mt-0.5 text-xs text-muted-foreground">Version {quote.VersionNo} · {enquiry?.EnqNo ?? "Enquiry unavailable"}</div>
                        </td>
                        <td className="px-4 py-3 font-medium">{client?.CustName ?? "Client unavailable"}</td>
                        <td className="px-4 py-3 text-muted-foreground">{fmtDate(quote.QuoteDate)}</td>
                        <td className="px-4 py-3 text-muted-foreground">{fmtDate(quote.ValidTill)}</td>
                        <td className="px-4 py-3"><Chip tone={status === "Accepted" ? "teal" : status === "Rejected" || status === "Expired" ? "red" : "primary"}>{status}</Chip></td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums">{fmtINR(quoteTotals(quote.Lines, quote.DiscountAmt, quote.DiscountDeferredFlg, quote.CreditAppliedAmt, quote.GstTreatment, quote.GstRate).TotalAmt)}</td>
                        <td className="px-4 py-3 text-right text-muted-foreground"><ArrowUpRight className="ml-auto h-4 w-4" /></td>
                        <td className="px-4 py-2 text-right" onClick={(event) => event.stopPropagation()}>
                          <div className="inline-flex items-center gap-1">
                            {canEdit && <Button type="button" variant="ghost" size="icon" aria-label={`Edit ${quote.QuoteNo}`} onClick={() => navigate(`/?enq=${quote.fkEnquiryId}&editQuote=${quote.QuoteId}`)}><Pencil className="h-4 w-4" /></Button>}
                            <ArchiveRecordButton entityType="quote" entityId={quote.QuoteId} section="quotes" label={quote.QuoteNo} />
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
            label="quote versions"
            page={pagination.page}
            pageSize={pagination.pageSize}
            pageSizeOptions={pagination.pageSizeOptions}
            totalCount={pagination.totalCount}
            totalPages={pagination.totalPages}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.setPageSize}
            testId="quotes"
          />
        </div>
      </div>
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create a quote</DialogTitle>
            <DialogDescription>Choose the enquiry this quote belongs to. The quote editor opens in Workspace.</DialogDescription>
          </DialogHeader>
          <NativeSelect value={enquiryId} onChange={setEnquiryId} testid="select-quote-enquiry">
            <option value="">Choose an enquiry</option>
            {db.enquiries.filter((enquiry) => !isArchivedRecord("enquiry", enquiry.EnquiryId)).map((enquiry) => <option key={enquiry.EnquiryId} value={enquiry.EnquiryId}>{enquiry.EnqNo} · {enquiry.Requirement}</option>)}
          </NativeSelect>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setNewOpen(false)}>Cancel</Button>
            <Button type="button" disabled={!enquiryId} onClick={() => { setNewOpen(false); navigate(`/?enq=${enquiryId}&newQuote=1`); }}>Open quote editor</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
