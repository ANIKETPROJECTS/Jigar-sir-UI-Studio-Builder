import { useState } from "react";
import { Archive, LoaderCircle } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { archiveRecord, canPerformAction } from "@/mock/live-data";
import { useDb } from "@/mock/store";
import deleteIcon from "@/assets/client-actions/delete.png";

type EntityType = "client" | "contact" | "project" | "enquiry" | "quote";

export function ArchiveRecordButton({
  entityType,
  entityId,
  section,
  label,
  compact = false,
  clientIcon = false,
}: {
  entityType: EntityType;
  entityId: number;
  section: string;
  label: string;
  compact?: boolean;
  clientIcon?: boolean;
}) {
  const db = useDb();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!db.menus.includes("archive") || !canPerformAction(section, "delete")) return null;

  async function archive() {
    setBusy(true);
    try {
      await archiveRecord(entityType, entityId);
      setOpen(false);
      toast({ title: "Moved to Archive", description: label });
    } catch (error) {
      toast({
        title: "Record could not be archived",
        description: error instanceof Error ? error.message : "Try again.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size={compact ? "icon" : "sm"}
        className={compact ? "h-8 w-8 text-muted-foreground hover:text-destructive" : "gap-1.5 text-destructive"}
        aria-label={`Move ${label} to Archive`}
        title="Move to Archive"
        data-testid={`button-archive-${entityType}-${entityId}`}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
      >
        {clientIcon ? <img src={deleteIcon} alt="" className="h-4 w-4 dark:invert" /> : <Archive className="h-4 w-4" />}
        {!compact && <span>Delete</span>}
      </Button>
      <AlertDialog open={open} onOpenChange={(nextOpen) => !busy && setOpen(nextOpen)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Move this record to Archive?</AlertDialogTitle>
            <AlertDialogDescription>
              {label} will be removed from the active section. You can restore it from Archive later. Permanent deletion is a separate action and may be blocked when history or linked records exist.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(event) => { event.preventDefault(); void archive(); }}>
              {busy ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <Archive className="mr-2 h-4 w-4" />}
              Move to Archive
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
