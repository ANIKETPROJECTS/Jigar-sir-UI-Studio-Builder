import { useLocation, useParams } from 'wouter';
import { ArrowLeft, Clapperboard, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Chip, EmptyState } from '@/components/common';
import { ProjectQuoteHistory } from '@/components/project-quote-history';
import { useDb } from '@/mock/store';
import { canPerformAction, isArchivedRecord } from '@/mock/live-data';
import { fmtINR } from '@/lib/format';

function Detail({ label, value }: { label: string; value?: string | null }) {
  return <div className="min-w-0"><dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt><dd className="mt-1.5 whitespace-pre-wrap break-words text-sm">{value || '—'}</dd></div>;
}

export default function ProjectDetails() {
  const { id } = useParams<{ id: string }>();
  const [, navigate] = useLocation();
  const db = useDb();
  const project = db.projects.find((item) => item.ProjId === Number(id) && !isArchivedRecord('project', item.ProjId));
  if (!project) return <EmptyState icon={<Clapperboard className="h-5 w-5" />} title="Project not found" action={<Button onClick={() => navigate('/projects')}>Back to Projects</Button>} />;
  const customer = db.customers.find((item) => item.CustId === project.fkCustId);
  const contact = db.contacts.find((item) => item.ContId === project.fkContId);
  const studioInCharge = db.users.find((item) => item.UserId === project.fkInChargeUserId);
  const projectInCharge = db.users.find((item) => item.UserId === project.fkProjectInChargeUserId);
  const enquiry = db.enquiries.find((item) => item.EnquiryId === project.fkEnquiryId);
  return (
    <div className="clients-page h-full overflow-y-auto bg-white text-slate-900">
      <div className="mx-auto max-w-7xl px-4 py-6 md:px-8">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" size="icon" aria-label="Back to projects" onClick={() => navigate('/projects')}><ArrowLeft className="h-4 w-4" /></Button>
          <h1 className="min-w-0 flex-1 break-words text-2xl font-extrabold tracking-tight">{project.ProjName}</h1>
          <Chip tone={project.Active === 'Y' ? 'teal' : 'muted'}>{project.Active === 'Y' ? 'Active' : 'Inactive'}</Chip>
          {canPerformAction('projects', 'edit') && <Button variant="outline" className="gap-2" onClick={() => navigate(`/projects/${project.ProjId}`)}><Pencil className="h-4 w-4" /> Edit Project</Button>}
        </div>
        <section className="mt-6 border-t">
          <h2 className="py-5 text-[15px] font-bold">Project details</h2>
          <dl className="grid grid-cols-1 gap-x-8 gap-y-6 pb-7 sm:grid-cols-2 lg:grid-cols-3">
            <Detail label="Project name" value={project.ProjName} /><Detail label="Full project name" value={project.FullProjName} /><Detail label="Short name" value={project.ProjAlias} />
            <Detail label="Project type" value={project.ProjType} /><Detail label="Customer" value={customer?.CustName} /><Detail label="Contact person" value={contact?.ContPerson} />
            <Detail label="Status" value={project.MktStatus} /><Detail label="Package deal" value={project.PackageFlg === 'Y' ? 'Yes' : 'No'} />
            <Detail label="Studio in charge" value={studioInCharge?.UserName} />
            <Detail label="Project in-charge" value={project.projectEmployeeAssignmentRestricted ? 'Assigned by another Management user' : projectInCharge?.UserName} />
            <Detail label="Linked enquiry" value={enquiry ? `${enquiry.EnqNo} — ${enquiry.Requirement}` : undefined} />
            <Detail label="Deal time" value={`${project.DealHrs}h ${project.DealMin}m`} />
            <Detail label="Notes" value={project.Notes} />
          </dl>
        </section>
        <section className="border-t">
          <h2 className="py-5 text-[15px] font-bold">Package and discounts</h2>
          <dl className="grid grid-cols-1 gap-x-8 gap-y-6 pb-7 sm:grid-cols-2 lg:grid-cols-3">
            <Detail label="Discount given" value={fmtINR(project.DiscountGiven)} /><Detail label="To adjust in next project" value={fmtINR(project.DiscountToAdjust)} /><Detail label="Already adjusted" value={fmtINR(project.DiscountAdjusted)} />
          </dl>
        </section>
        <section className="border-t">
          <h2 className="py-5 text-[15px] font-bold">Roles</h2>
          {project.Roles.length ? <div className="space-y-6 pb-7">{project.Roles.map((role) => <dl key={role.RoleId} className="grid grid-cols-1 gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-3"><Detail label="Role" value={role.RoleCode} /><Detail label="Person" value={role.PersonName} /><Detail label="Contact" value={db.contacts.find((item) => item.ContId === role.fkContId)?.ContPerson} /></dl>)}</div> : <p className="pb-7 text-sm text-muted-foreground">No roles yet.</p>}
        </section>
        <section className="border-t">
          <h2 className="py-5 text-[15px] font-bold">Credits and links</h2>
          <dl className="pb-6"><Detail label="Credits" value={project.Credits} /></dl>
          {project.Links.length ? <div className="space-y-6 pb-7">{project.Links.map((link) => <dl key={link.LinkId} className="grid grid-cols-1 gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-3"><Detail label="Type" value={link.LinkType} /><Detail label="URL" value={link.Url} /><Detail label="Notes" value={link.Notes} /></dl>)}</div> : <p className="pb-7 text-sm text-muted-foreground">No links yet.</p>}
        </section>
        <ProjectQuoteHistory enquiryId={project.fkEnquiryId} enquiry={enquiry} quotes={db.quotes} className="px-0" />
      </div>
    </div>
  );
}
