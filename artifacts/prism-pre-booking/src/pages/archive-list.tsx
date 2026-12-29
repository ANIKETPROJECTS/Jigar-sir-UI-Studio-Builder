import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getListPrismUsersQueryKey, useArchivePrismEmployee, useListPrismUsers, usePurgePrismEmployee } from "@workspace/api-client-react";
import { Archive, RotateCcw, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { EmptyState, inputCls } from "@/components/common";
import { Chip } from "@/components/common";
import { toast } from "@/hooks/use-toast";
import { canPerformAction, mutateArchiveRecord } from "@/mock/live-data";
import { useDb } from "@/mock/store";
import { cn } from "@/lib/utils";
import { ListPagination } from "@/components/list-pagination";
import { useListPagination } from "@/hooks/use-list-pagination";

const TYPE_LABEL: Record<string, string> = {
  client: "Client",
  contact: "Contact",
  project: "Project",
  enquiry: "Enquiry",
  quote: "Quote",
};

const PURGE_WARNING: Record<string, string> = {
  client: "This also deletes its linked enquiries, quotes, conversations, projects, and contacts used only by this client. Contacts shared with another client are kept.",
  contact: "This also deletes linked enquiries, quotes, conversations, project roles, desktop projects, and client-contact links.",
  project: "This also deletes linked enquiries, quotes, conversations, project assignments, and project details.",
  enquiry: "This also deletes linked quotes, conversations, and any project connected to this enquiry.",
  quote: "This also deletes quote lines and conversation entries that reference this quote.",
};

export default function ArchiveList() {
  const db = useDb();
  const qc = useQueryClient();
  const employeesQuery = useListPrismUsers({ query: { enabled: canPerformAction("users", "edit") } });
  const employeeArchive = useArchivePrismEmployee();
  const employeePurge = usePurgePrismEmployee();
  const [query, setQuery] = useState("");
  const [purgeTarget, setPurgeTarget] = useState<(typeof db.archiveItems)[number] | null>(null);
  const [employeePurgeTarget, setEmployeePurgeTarget] = useState<{
    id: number;
    name: string;
    hasDesktopAccount: boolean;
    hasPrismLogin: boolean;
  } | null>(null);
  const [busyKey, setBusyKey] = useState("");
  const items = db.archiveItems.filter((item) => {
    const term = query.trim().toLowerCase();
    return !term || `${item.Label} ${item.EntityType} ${item.EntityId}`.toLowerCase().includes(term);
  });
  const archivedEmployees = (employeesQuery.data ?? []).filter((employee) =>
    employee.employeeArchived &&
    employee.employeeId != null &&
    (!query.trim() || `${employee.name} ${employee.loginId} ${employee.employeeId}`.toLowerCase().includes(query.trim().toLowerCase())));
  const recordsPagination = useListPagination(items, query);
  const employeesPagination = useListPagination(archivedEmployees, query, [10, 25, 50]);

  function restoreEmployee(id: number, name: string) {
    employeeArchive.mutate({ data: { id, operation: "restore" } }, {
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: getListPrismUsersQueryKey() });
        toast({ title: "Employee restored", description: name });
      },
      onError: (error) => toast({ title: "Employee could not be restored", description: error instanceof Error ? error.message : "Try again.", variant: "destructive" }),
    });
  }

  function permanentlyDeleteEmployee() {
    if (!employeePurgeTarget) return;
    const target = employeePurgeTarget;
    employeePurge.mutate({ data: { id: target.id } }, {
      onSuccess: () => {
        setEmployeePurgeTarget(null);
        void qc.invalidateQueries({ queryKey: getListPrismUsersQueryKey() });
        toast({
          title: "Employee permanently deleted",
          description: `${target.name}: project assignments removed; ${target.hasPrismLogin ? "PRISM sign-in disabled" : "no PRISM login was active"}; ${target.hasDesktopAccount ? "desktop account retained" : "no desktop account was linked"}; audit history retained.`,
        });
      },
      onError: (error) => toast({
        title: "Employee could not be deleted",
        description: error instanceof Error ? error.message : "Try again.",
        variant: "destructive",
      }),
    });
  }

  async function run(item: (typeof db.archiveItems)[number], operation: "restore" | "purge") {
    const key = `${item.EntityType}:${item.EntityId}`;
    setBusyKey(key);
    try {
      await mutateArchiveRecord(item.EntityType, item.EntityId, operation);
      setPurgeTarget(null);
      toast({
        title: operation === "restore" ? "Record restored" : "Record permanently deleted",
        description: item.Label,
      });
    } catch (error) {
      toast({
        title: operation === "restore" ? "Record could not be restored" : "Record could not be deleted",
        description: error instanceof Error ? error.message : "Try again.",
        variant: "destructive",
      });
    } finally {
      setBusyKey("");
    }
  }

  return (
    <div className="clients-page h-full overflow-y-auto bg-white text-slate-900">
      <div className="mx-auto max-w-7xl px-4 py-6 md:px-8">
        <div className="mb-5">
          <h1 className="text-2xl font-extrabold tracking-tight">Archive</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Archived records leave the active lists but remain recoverable. Permanent deletion removes linked PRISM and legacy master records. Desktop bookings, challans, and records assigned to another company are preserved and block the entire deletion.
          </p>
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input aria-label="Search archived records" className={cn(inputCls, "pl-9")} placeholder="Search archived records…" value={query} onChange={(event) => setQuery(event.target.value)} data-testid="input-search-archive" />
          </div>
          <span className="text-xs text-muted-foreground">{items.length + archivedEmployees.length} archived record{items.length + archivedEmployees.length === 1 ? "" : "s"}</span>
        </div>
        {archivedEmployees.length > 0 && <section className="mb-6 mt-6 border-b pb-2">
          <h2 className="text-base font-semibold">Archived employees</h2>
          <p className="mt-1 text-xs text-muted-foreground">Only employees you created are shown. Deletion removes the PRISM profile and project assignments. Any linked desktop user and audit history remain, and any PRISM sign-in is disabled.</p>
          <div className="mt-3 divide-y">
            {employeesPagination.rows.map((employee) => {
              const profileId = employee.employeeId;
              if (profileId == null) return null;
              return <div key={employee.id} className="flex items-center justify-between gap-3 py-3">
                <div><div className="text-sm font-semibold">{employee.name}</div><div className="text-xs text-muted-foreground">Employee ID {profileId}{employee.loginId ? ` · ${employee.loginId}` : ""}</div></div>
                <div className="flex items-center gap-1">
                  <Button type="button" variant="outline" size="sm" disabled={employeeArchive.isPending || employeePurge.isPending} onClick={() => restoreEmployee(profileId, employee.name)}><RotateCcw className="mr-1 h-3.5 w-3.5" /> Restore</Button>
                  <Button type="button" variant="ghost" size="sm" className="gap-1.5 text-destructive" disabled={employeeArchive.isPending || employeePurge.isPending} onClick={() => setEmployeePurgeTarget({
                    id: profileId,
                    name: employee.name,
                    hasDesktopAccount: employee.accountId != null,
                    hasPrismLogin: employee.hasWebAccount,
                  })} data-testid={`button-purge-employee-${profileId}`}>
                    <Trash2 className="h-3.5 w-3.5" /> Delete permanently
                  </Button>
                </div>
              </div>;
            })}
            <ListPagination
              label="archived employees"
              page={employeesPagination.page}
              pageSize={employeesPagination.pageSize}
              pageSizeOptions={employeesPagination.pageSizeOptions}
              totalCount={employeesPagination.totalCount}
              totalPages={employeesPagination.totalPages}
              onPageChange={employeesPagination.setPage}
              onPageSizeChange={employeesPagination.setPageSize}
              testId="archive-employees"
            />
          </div>
        </section>}
        <div>
          {!items.length ? (
            <EmptyState
              icon={<Archive className="h-5 w-5" />}
              title={query ? "No archived records match" : "Archive is empty"}
              body={query ? "Try a different name or record type." : "Records moved out of active sections will appear here."}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="border-b text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 text-left">Record</th>
                    <th className="px-4 py-3 text-left">Section</th>
                    <th className="px-4 py-3 text-left">Archived</th>
                    <th className="px-4 py-3 text-left">Created by</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {recordsPagination.rows.map((item) => {
                    const key = `${item.EntityType}:${item.EntityId}`;
                    const restoring = busyKey === key;
                    const canRestore = canPerformAction(item.Section, "edit");
                    const canPurge = canPerformAction(item.Section, "delete");
                    return (
                      <tr key={key} className="transition-colors hover:bg-accent/50" data-testid={`row-archive-${key}`}>
                        <td className="px-4 py-3">
                          <div className="font-semibold">{item.Label}</div>
                          <div className="mt-0.5 text-xs text-muted-foreground">{TYPE_LABEL[item.EntityType]} · ID {item.EntityId}</div>
                        </td>
                        <td className="px-4 py-3"><Chip>{item.Section}</Chip></td>
                        <td className="px-4 py-3 text-muted-foreground">{new Date(item.ArchivedAt).toLocaleString()}</td>
                        <td className="px-4 py-3 text-muted-foreground">User {item.CreatorUserId}</td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex gap-1">
                            {canRestore && (
                              <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={!!busyKey} onClick={() => void run(item, "restore")} data-testid={`button-restore-${key}`}>
                                <RotateCcw className="h-3.5 w-3.5" /> Restore
                              </Button>
                            )}
                            {canPurge && (
                              <Button type="button" size="sm" variant="ghost" className="gap-1.5 text-destructive" disabled={!!busyKey} onClick={() => setPurgeTarget(item)} data-testid={`button-purge-${key}`}>
                                <Trash2 className="h-3.5 w-3.5" /> Delete permanently
                              </Button>
                            )}
                          </div>
                          {restoring && <span className="sr-only" aria-live="polite">Updating archive record</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <ListPagination
            label="archived records"
            page={recordsPagination.page}
            pageSize={recordsPagination.pageSize}
            pageSizeOptions={recordsPagination.pageSizeOptions}
            totalCount={recordsPagination.totalCount}
            totalPages={recordsPagination.totalPages}
            onPageChange={recordsPagination.setPage}
            onPageSizeChange={recordsPagination.setPageSize}
            testId="archive-records"
          />
        </div>
      </div>
      <AlertDialog open={!!purgeTarget} onOpenChange={(open) => !busyKey && !open && setPurgeTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Permanently delete this record?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes “{purgeTarget?.Label}” from Prism and cannot be undone. {purgeTarget ? PURGE_WARNING[purgeTarget.EntityType] : ""} Desktop bookings, challans, and records assigned to another company are not deleted; if any depend on these records, the entire operation is cancelled and everything remains in Archive.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!busyKey}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={!!busyKey}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                if (purgeTarget) void run(purgeTarget, "purge");
              }}
            >
              <Trash2 className="mr-2 h-4 w-4" /> Delete permanently
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={!!employeePurgeTarget} onOpenChange={(open) => !employeePurge.isPending && !open && setEmployeePurgeTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Permanently delete this employee?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the archived PRISM employee profile for “{employeePurgeTarget?.name}” and removes their PRISM project assignments. {employeePurgeTarget?.hasPrismLogin ? "Their PRISM sign-in will be disabled." : "No PRISM sign-in is linked to this employee."} {employeePurgeTarget?.hasDesktopAccount ? "Their desktop user will remain." : "No desktop user is linked to this employee."} Audit history remains. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={employeePurge.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={employeePurge.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                permanentlyDeleteEmployee();
              }}
            >
              <Trash2 className="mr-2 h-4 w-4" /> Delete permanently
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
