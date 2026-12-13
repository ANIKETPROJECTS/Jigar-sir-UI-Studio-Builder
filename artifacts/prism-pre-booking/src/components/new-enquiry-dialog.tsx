import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { FieldLabel, NativeSelect, TextField, inputCls } from '@/components/common';
import { CustomerPicker } from '@/components/customer-picker';
import { QuickClientDialog } from '@/components/quick-client-dialog';
import { useDb, useUi } from '@/mock/store';
import { canPerformAction, service, type Source } from '@/mock/live-data';
import { fromLocalInput } from '@/lib/format';
import { toast } from '@/hooks/use-toast';

const todayLocalInput = () => {
  const date = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const blank = () => ({ fkCustId: 0, fkContId: -1, fkProjId: null as number | null, Source: 'Call' as Source, ExpectedStartDate: todayLocalInput() });

export function NewEnquiryDialog() {
  const db = useDb();
  const canCreate = canPerformAction('enquiries', 'create');
  const { newEnquiryOpen, setNewEnquiryOpen } = useUi();
  const [, navigate] = useLocation();
  const [f, setF] = useState(blank());
  const [quick, setQuick] = useState(false);
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (newEnquiryOpen) {
      setF(blank());
      setTried(false);
    }
  }, [newEnquiryOpen]);
  const contacts = db.contacts.filter((c) => c.fkCustId === f.fkCustId && c.Active === 'Y');
  const availableProjects = db.projects
    .filter((project) => project.fkCustId === f.fkCustId
      && project.isPreProject
      && project.MktStatus === 'Discussion'
      && project.Active === 'Y'
      && project.fkEnquiryId === null
      && project.fkProjectInChargeUserId !== null
      && db.users.some((user) => user.UserId === project.fkProjectInChargeUserId))
    .sort((a, b) => a.ProjName.localeCompare(b.ProjName));
  const setCust = (id: number) => {
    const def = service.getContacts(id).find((c) => c.DefaultFlg === 'Y');
    setF((p) => ({ ...p, fkCustId: id, fkContId: def?.ContId ?? -1, fkProjId: null }));
  };
  const selectedProject = availableProjects.find((project) => project.ProjId === f.fkProjId);
  const selectedEmployee = selectedProject
    ? db.users.find((user) => user.UserId === selectedProject.fkProjectInChargeUserId)
    : undefined;
  const errs = { cust: !f.fkCustId ? 'Select a customer' : '', project: !selectedProject ? 'Select a project' : '' };
  const save = async () => {
    setTried(true);
    if (errs.cust || errs.project || !selectedProject) return;
    const now = new Date().toISOString();
    try {
      const e = await service.saveEnquiry({
      EnquiryId: 0, EnqNo: '', fkCustId: f.fkCustId, fkContId: Number(f.fkContId), Source: f.Source, Requirement: selectedProject.FullProjName || selectedProject.ProjName, ExpectedValue: 0,
      ExpectedStartDate: fromLocalInput(f.ExpectedStartDate), fkOwnerUserId: selectedProject.fkProjectInChargeUserId!, NextFollowUpDate: null, FollowUpNote: '',
      Stage: 'New', PrevStage: null, LostReason: '', LostNotes: '', HoldResumeDate: null, HoldNote: '', fkProjId: selectedProject.ProjId, UnreadFlg: 'N', LastActivityDate: now,
      fkUserIDO: 1, fkUserID: 1, CreateDate: now, ModifiedDate: now,
      });
      toast({ title: 'Enquiry created', description: e.EnqNo });
      setNewEnquiryOpen(false);
      navigate(`/?enq=${e.EnquiryId}`);
    } catch (error) {
      toast({ title: 'Enquiry could not be saved', description: error instanceof Error ? error.message : 'Check your connection and try again.', variant: 'destructive' });
    }
  };
  return (
    <>
      <Dialog open={newEnquiryOpen} onOpenChange={setNewEnquiryOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>New Enquiry</DialogTitle>
            <DialogDescription>
              EnqNo <span className="num font-semibold text-foreground">{service.nextEnqNo()}</span> will be assigned on save.
            </DialogDescription>
          </DialogHeader>
          <form
            className="grid grid-cols-1 gap-4 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <div className="space-y-1.5 sm:col-span-2">
              <FieldLabel required>Customer</FieldLabel>
              <CustomerPicker value={f.fkCustId} onChange={setCust} onAddNew={() => setQuick(true)} error={tried && !!errs.cust} testid="select-enquiry-customer" />
              {tried && errs.cust && <p className="text-xs text-destructive">{errs.cust}</p>}
            </div>
            <div className="space-y-1.5">
              <FieldLabel>Contact Person</FieldLabel>
              <NativeSelect value={f.fkContId} onChange={(v) => setF({ ...f, fkContId: Number(v) })} testid="select-enquiry-contact">
                <option value={-1}>— None —</option>
                {contacts.map((c) => (
                  <option key={c.ContId} value={c.ContId}>
                    {c.ContPerson} ({c.ContType})
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <FieldLabel required>Project Selection</FieldLabel>
              <NativeSelect value={f.fkProjId ?? ''} onChange={(v) => setF({ ...f, fkProjId: v ? Number(v) : null })} testid="select-enquiry-project">
                <option value="">Choose a project</option>
                {availableProjects.map((project) => (
                  <option key={project.ProjId} value={project.ProjId}>
                    {project.ProjName} ({project.ProjAlias})
                  </option>
                ))}
              </NativeSelect>
              {tried && errs.project && <p className="text-xs text-destructive">{errs.project}</p>}
              {f.fkCustId !== 0 && availableProjects.length === 0 && (
                <p className="text-xs text-muted-foreground">No available web pre-projects have an assigned Project In-charge employee.</p>
              )}
            </div>
            <TextField label="Initiate Date" type="date" value={f.ExpectedStartDate} onChange={(v) => setF({ ...f, ExpectedStartDate: v })} testid="input-enquiry-start" />
            <div className="space-y-1.5" data-testid="field-enquiry-owner">
              <FieldLabel>Assigned Marketing Person</FieldLabel>
              <div className={inputCls} aria-readonly="true" data-testid="text-enquiry-owner">
                {selectedEmployee?.UserName ?? (selectedProject ? 'Assigned employee unavailable' : 'Select a project first')}
              </div>
            </div>
            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="ghost" onClick={() => setNewEnquiryOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!canCreate} data-testid="button-create-enquiry">
                Create enquiry
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <QuickClientDialog open={quick} onOpenChange={setQuick} onCreated={(c) => setCust(c.CustId)} />
    </>
  );
}
