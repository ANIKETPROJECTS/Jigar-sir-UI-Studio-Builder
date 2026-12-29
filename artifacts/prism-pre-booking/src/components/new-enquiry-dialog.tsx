import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { FieldLabel, NativeSelect, TextField, inputCls } from '@/components/common';
import { CustomerPicker } from '@/components/customer-picker';
import { QuickClientDialog } from '@/components/quick-client-dialog';
import { useAuth, useDb, useUi } from '@/mock/store';
import { canPerformAction, CURRENT_USER_ID, service, type Source } from '@/mock/live-data';
import { fromLocalInput } from '@/lib/format';
import { toast } from '@/hooks/use-toast';

const todayLocalInput = () => {
  const date = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const blank = () => ({ fkCustId: 0, fkContId: -1, fkProjId: null as number | null, fkProjectEmployeeUserId: null as number | null, Source: 'Call' as Source, ExpectedStartDate: todayLocalInput(), Notes: '' });

export function NewEnquiryDialog() {
  const { user: authUser } = useAuth();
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
  const currentUserIsEmployee = db.users.some((user) =>
    user.UserId === authUser?.UserId && user.EmployeeId != null,
  );
  const availableProjects = db.projects
    .filter((project) => project.fkCustId === f.fkCustId
      && project.isPreProject
      && project.MktStatus === 'Discussion'
      && project.Active === 'Y'
      && project.fkEnquiryId === null)
    .filter((project) => !currentUserIsEmployee || project.fkProjectInChargeUserId === authUser?.UserId)
    .sort((a, b) => a.ProjName.localeCompare(b.ProjName));
  const selectedProject = availableProjects.find((project) => project.ProjId === f.fkProjId);
  const projectContact = selectedProject
    ? contacts.find((contact) => contact.ContId === selectedProject.fkContId)
    : undefined;
  const currentAccount = db.users.find((candidate) => candidate.UserId === CURRENT_USER_ID);
  const employeeOptions = db.users.filter((employee) =>
    employee.EmployeeId != null
    && (employee.OwnerAdminUserId === CURRENT_USER_ID
      || currentAccount?.OwnerAdminUserId != null && employee.OwnerAdminUserId === currentAccount.OwnerAdminUserId),
  );
  const setCust = (id: number) => {
    const def = service.getContacts(id).find((c) => c.DefaultFlg === 'Y');
    setF((p) => ({ ...p, fkCustId: id, fkContId: def?.ContId ?? -1, fkProjId: null, fkProjectEmployeeUserId: null }));
  };
  const assignedEmployeeUserId = selectedProject?.fkProjectInChargeUserId ?? f.fkProjectEmployeeUserId;
  const selectedEmployee = selectedProject
    ? db.users.find((user) => user.UserId === assignedEmployeeUserId)
    : undefined;
  const canAdminAssignEmployee = !!selectedProject
    && canPerformAction('projects', 'edit')
    && selectedProject.fkProjectInChargeUserId === null
    && !selectedProject.projectEmployeeAssignmentRestricted;
  const errs = {
    cust: !f.fkCustId ? 'Select a customer' : '',
    project: !selectedProject ? 'Select a project' : '',
    contact: selectedProject && !projectContact
      ? 'The selected project does not have an active contact linked to this client.'
      : selectedProject && f.fkContId !== selectedProject.fkContId
        ? 'Select the contact assigned to this project.'
        : '',
    employee: selectedProject && !assignedEmployeeUserId
      ? 'Assign a Project In-charge employee'
      : selectedProject && !selectedEmployee
        ? 'The assigned employee is unavailable'
        : '',
  };
  const save = async () => {
    setTried(true);
    if (errs.cust || errs.project || errs.contact || errs.employee || !selectedProject || !assignedEmployeeUserId) return;
    const now = new Date().toISOString();
    try {
      const e = await service.saveEnquiry({
      EnquiryId: 0, EnqNo: '', fkCustId: f.fkCustId, fkContId: Number(f.fkContId), Source: f.Source, Requirement: selectedProject.FullProjName || selectedProject.ProjName, ExpectedValue: 0,
      ExpectedStartDate: fromLocalInput(f.ExpectedStartDate), fkOwnerUserId: assignedEmployeeUserId, NextFollowUpDate: null, FollowUpNote: '',
      Stage: 'New', PrevStage: null, LostReason: '', LostNotes: '', HoldResumeDate: null, HoldNote: '', fkProjId: selectedProject.ProjId, UnreadFlg: 'N', LastActivityDate: now,
      fkUserIDO: 1, fkUserID: 1, CreateDate: now, ModifiedDate: now,
      });
      if (f.Notes.trim()) {
        try {
          await service.addInteraction({
            fkEnquiryId: e.EnquiryId,
            Kind: 'note',
            Direction: null,
            Channel: null,
            InteractionType: null,
            Subject: '',
            Body: f.Notes.trim(),
            DeliveryStatus: null,
            fkQuoteId: null,
          });
        } catch (error) {
          toast({
            title: 'Enquiry created, but the note could not be saved',
            description: error instanceof Error ? error.message : 'Open the enquiry and add the note from its Notes tab.',
            variant: 'destructive',
          });
          setNewEnquiryOpen(false);
          navigate(`/?enq=${e.EnquiryId}`);
          return;
        }
      }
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
              <FieldLabel required={!!selectedProject}>Contact Person</FieldLabel>
              <NativeSelect
                value={f.fkContId}
                disabled={!!selectedProject}
                onChange={(v) => setF({ ...f, fkContId: Number(v) })}
                testid="select-enquiry-contact"
              >
                {!selectedProject && <option value={-1}>— None —</option>}
                {selectedProject && !projectContact && <option value={f.fkContId}>No active project contact</option>}
                {(selectedProject && projectContact ? [projectContact] : selectedProject ? [] : contacts).map((c) => (
                  <option key={c.ContId} value={c.ContId}>
                    {c.ContPerson} ({c.ContType})
                  </option>
                ))}
              </NativeSelect>
              {tried && errs.contact && <p className="text-xs text-destructive">{errs.contact}</p>}
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <FieldLabel required>Project Selection</FieldLabel>
              <NativeSelect
                value={f.fkProjId ?? ''}
                onChange={(v) => {
                  const project = availableProjects.find((candidate) => candidate.ProjId === Number(v));
                  const contact = project ? contacts.find((candidate) => candidate.ContId === project.fkContId) : undefined;
                  setF((current) => ({
                    ...current,
                    fkProjId: v ? Number(v) : null,
                    fkProjectEmployeeUserId: null,
                    fkContId: contact?.ContId ?? (project ? -1 : current.fkContId),
                  }));
                }}
                testid="select-enquiry-project"
              >
                <option value="">Choose a project</option>
                {availableProjects.map((project) => (
                  <option key={project.ProjId} value={project.ProjId}>
                    {project.ProjName} ({project.ProjAlias})
                  </option>
                ))}
              </NativeSelect>
              {tried && errs.project && <p className="text-xs text-destructive">{errs.project}</p>}
              {f.fkCustId !== 0 && availableProjects.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  {currentUserIsEmployee
                    ? 'No unassigned web pre-projects are assigned to you yet. Claim one from Projects first.'
                    : 'This customer has no available web pre-projects.'}
                </p>
              )}
            </div>
            <TextField label="Initiate Date" type="date" value={f.ExpectedStartDate} onChange={(v) => setF({ ...f, ExpectedStartDate: v })} testid="input-enquiry-start" />
            <div className="space-y-1.5" data-testid="field-enquiry-owner">
              <FieldLabel>Assigned Marketing Person</FieldLabel>
              {selectedProject?.fkProjectInChargeUserId != null ? (
                <div className={inputCls} aria-readonly="true" data-testid="text-enquiry-owner">
                  {selectedEmployee?.UserName ?? 'Assigned employee unavailable'}
                </div>
              ) : canAdminAssignEmployee ? (
                <NativeSelect
                  value={f.fkProjectEmployeeUserId ?? ''}
                  onChange={(value) => setF({ ...f, fkProjectEmployeeUserId: value ? Number(value) : null })}
                  testid="select-enquiry-project-employee"
                >
                  <option value="">Choose Project In-charge</option>
                  {employeeOptions.map((employee) => (
                    <option key={employee.UserId} value={employee.UserId}>{employee.UserName}</option>
                  ))}
                </NativeSelect>
              ) : (
                <div className={inputCls} aria-readonly="true" data-testid="text-enquiry-owner">
                  {selectedProject?.projectEmployeeAssignmentRestricted
                    ? 'Assigned by another Management user'
                    : selectedProject
                      ? 'Unassigned — a Management (Admin) user must assign an employee'
                      : 'Select a project first'}
                </div>
              )}
              {tried && errs.employee && <p className="text-xs text-destructive">{errs.employee}</p>}
              {canAdminAssignEmployee && employeeOptions.length === 0 && (
                <p className="text-xs text-muted-foreground">Create an employee profile before assigning this project.</p>
              )}
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <TextField
                textarea
                label="Notes"
                value={f.Notes}
                onChange={(value) => setF({ ...f, Notes: value })}
                testid="input-new-enquiry-notes"
              />
              <p className="text-xs text-muted-foreground">Internal note visible to the team only; it is not sent to the client.</p>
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
