import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { ArrowUpRight, ListChecks, Pencil, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, StageChip, inputCls } from "@/components/common";
import { useDb, useUi } from "@/mock/store";
import { fmtDateTime, fmtINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ArchiveRecordButton } from "@/components/archive-record-button";
import { ListPagination } from "@/components/list-pagination";
import { canPerformAction, isArchivedRecord } from "@/mock/live-data";
import { useListPagination } from "@/hooks/use-list-pagination";

export default function EnquiriesList() {
  const db = useDb();
  const ui = useUi();
  const [, navigate] = useLocation();
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState("All stages");
  const canCreate = canPerformAction("enquiries", "create");
  const canEdit = canPerformAction("enquiries", "edit");

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...db.enquiries]
      .filter((enquiry) => stage === "All stages" || enquiry.Stage === stage)
      .filter((enquiry) => !isArchivedRecord("enquiry", enquiry.EnquiryId))
      .filter((enquiry) => {
        if (!q) return true;
        const client = db.customers.find((item) => item.CustId === enquiry.fkCustId);
        const contact = db.contacts.find((item) => item.ContId === enquiry.fkContId);
        const owner = db.users.find((item) => item.UserId === enquiry.fkOwnerUserId);
        return [
          enquiry.EnqNo,
          enquiry.Requirement,
          client?.CustName,
          contact?.ContPerson,
          owner?.UserName,
          enquiry.Source,
        ].some((value) => value?.toLowerCase().includes(q));
      })
      .sort((a, b) => b.LastActivityDate.localeCompare(a.LastActivityDate));
  }, [db, query, stage]);
  const pagination = useListPagination(rows, JSON.stringify([query, stage]));

  return (
    <div className="clients-page h-full overflow-y-auto bg-white text-slate-900">
      <div className="mx-auto max-w-7xl px-4 py-6 md:px-8">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Marketing Pipeline
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight">Enquiries</h1>
          </div>
          {canCreate && <Button onClick={() => ui.setNewEnquiryOpen(true)} className="gap-1.5">
            <Plus className="h-4 w-4" /> New Enquiry
          </Button>}
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input
              className={cn(inputCls, "pl-9")}
              placeholder="Search enquiry, client, contact or owner…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              data-testid="input-search-enquiries"
            />
          </div>
          <select
            className={cn(inputCls, "w-auto min-w-40")}
            value={stage}
            onChange={(event) => setStage(event.target.value)}
            aria-label="Filter enquiries by stage"
          >
            {["All stages", "New", "Contacted", "Quote Sent", "Negotiation", "Won", "Lost", "On Hold"].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
          <span className="text-xs text-muted-foreground">{rows.length} enquiries</span>
        </div>
        <div>
          {rows.length === 0 ? (
            <EmptyState
              icon={<ListChecks className="h-5 w-5" />}
              title={query ? "No enquiries match your search" : "No enquiries yet"}
              body="Create an enquiry to start tracking a client conversation."
              action={canCreate ? <Button onClick={() => ui.setNewEnquiryOpen(true)}>+ New Enquiry</Button> : undefined}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] text-sm">
                <thead className="border-b text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 text-left">Enquiry</th>
                    <th className="px-4 py-3 text-left">Client / Contact</th>
                    <th className="px-4 py-3 text-left">Stage</th>
                    <th className="px-4 py-3 text-left">Owner</th>
                    <th className="px-4 py-3 text-left">Next follow-up</th>
                    <th className="px-4 py-3 text-right">Expected value</th>
                    <th className="px-4 py-3" />
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {pagination.rows.map((enquiry) => {
                    const client = db.customers.find((item) => item.CustId === enquiry.fkCustId);
                    const contact = db.contacts.find((item) => item.ContId === enquiry.fkContId);
                    const owner = db.users.find((item) => item.UserId === enquiry.fkOwnerUserId);
                    return (
                      <tr
                        key={enquiry.EnquiryId}
                        className={cn("transition hover:bg-muted/30", canEdit && "cursor-pointer")}
                        onClick={() => canEdit && navigate(`/?enq=${enquiry.EnquiryId}`)}
                      >
                        <td className="px-4 py-3">
                          <div className="font-semibold">{enquiry.EnqNo}</div>
                          <div className="mt-0.5 max-w-[270px] truncate text-xs text-muted-foreground">{enquiry.Requirement}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium">{client?.CustName ?? "Client unavailable"}</div>
                          <div className="mt-0.5 text-xs text-muted-foreground">{contact?.ContPerson || client?.ContactPerson || "No contact selected"}</div>
                        </td>
                        <td className="px-4 py-3"><StageChip stage={enquiry.Stage} /></td>
                        <td className="px-4 py-3 text-muted-foreground">{owner?.UserName ?? "Unassigned"}</td>
                        <td className="px-4 py-3 text-muted-foreground">{enquiry.NextFollowUpDate ? fmtDateTime(enquiry.NextFollowUpDate) : "—"}</td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums">{fmtINR(enquiry.ExpectedValue)}</td>
                        <td className="px-4 py-3 text-right text-muted-foreground"><ArrowUpRight className="ml-auto h-4 w-4" /></td>
                        <td className="px-4 py-2 text-right" onClick={(event) => event.stopPropagation()}>
                          <div className="inline-flex items-center gap-1">
                            {canEdit && <Button type="button" variant="ghost" size="icon" aria-label={`Edit ${enquiry.EnqNo}`} onClick={() => navigate(`/?enq=${enquiry.EnquiryId}`)}><Pencil className="h-4 w-4" /></Button>}
                            <ArchiveRecordButton entityType="enquiry" entityId={enquiry.EnquiryId} section="enquiries" label={enquiry.EnqNo} />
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
            label="enquiries"
            page={pagination.page}
            pageSize={pagination.pageSize}
            pageSizeOptions={pagination.pageSizeOptions}
            totalCount={pagination.totalCount}
            totalPages={pagination.totalPages}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.setPageSize}
            testId="enquiries"
          />
        </div>
      </div>
    </div>
  );
}
