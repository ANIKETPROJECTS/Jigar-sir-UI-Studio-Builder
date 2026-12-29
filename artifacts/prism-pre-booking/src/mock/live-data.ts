import type {
  ApprovalStatus,
  ArchiveItem,
  AttachmentFile,
  Channel,
  Contact,
  Customer,
  Db,
  DeliveryStatus,
  Direction,
  Enquiry,
  EnquiryInteraction,
  EmployeeDirectoryEntry,
  InteractionType,
  MktUser,
  Project,
  ProjectLink,
  Quote,
  QuoteDet,
  Source,
  Stage,
  UserRole,
  YN,
} from "./types";
import type {
  PrismBootstrap,
  PrismCommandInput,
  PrismCommandResult,
} from "@workspace/api-client-react";

export type {
  ApprovalStatus,
  ArchiveItem,
  AttachmentFile,
  Audit,
  Channel,
  Contact,
  Customer,
  Db,
  DeliveryStatus,
  Direction,
  Enquiry,
  EnquiryInteraction,
  EmployeeDirectoryEntry,
  EntryKind,
  InteractionType,
  MktStatus,
  MktUser,
  Project,
  ProjectEstimate,
  ProjectLink,
  ProjectRole,
  Quote,
  QuoteDet,
  QuoteStatus,
  Source,
  Stage,
  UserRole,
  YN,
} from "./types";

export const STAGES = [
  "New",
  "Contacted",
  "Quote Sent",
  "Negotiation",
  "Won",
  "Lost",
  "On Hold",
] as const;
export const SOURCES = ["Call", "WhatsApp", "Email", "Walk-in", "Reference"] as const;
export const CHANNELS = ["Call", "WhatsApp", "Email", "SMS", "Meeting"] as const;
export const INTERACTION_TYPES = [
  "Pitch",
  "Client Feedback",
  "Quote Sent",
  "Negotiation",
  "Revised Quote",
  "Follow-up",
  "Confirmation",
  "Rejection",
] as const;
export const MKT_STATUSES: Project["MktStatus"][] = [
  "Discussion",
  "Project Approved",
  "Work In Progress",
  "Work Done",
  "Closed",
];
export const LOST_REASONS = [
  "Price too high",
  "Went to competitor",
  "Project cancelled",
  "No response",
  "Other",
];
export const TEMPLATE_PLACEHOLDERS = [
  "{ClientName}",
  "{ContactPerson}",
  "{QuoteNo}",
  "{Total}",
  "{ValidTill}",
];
export const TEMPLATES: { name: string; subject: string; body: string }[] = [
  {
    name: "Quote Sent",
    subject: "Quotation {QuoteNo}",
    body: "Dear {ContactPerson},\n\nGreetings from PRISM Studios. Please find our quotation {QuoteNo} for {ClientName}. Total: {Total}, valid till {ValidTill}.\n\nHappy to walk you through it.\n{UserName}",
  },
  {
    name: "Follow-up",
    subject: "Following up – {QuoteNo}",
    body: "Hi {ContactPerson}, just following up on quotation {QuoteNo} ({Total}) for {ClientName}. It is valid till {ValidTill}. Let me know a good time to talk.",
  },
  {
    name: "Confirmation",
    subject: "Booking confirmation – {ClientName}",
    body: "Dear {ContactPerson}, thank you for confirming. We are blocking studio slots against quotation {QuoteNo} for {Total}. Our coordinator will share the schedule shortly.",
  },
  {
    name: "Revised Quote",
    subject: "Revised quotation {QuoteNo}",
    body: "Hi {ContactPerson}, as discussed, sharing the revised quotation {QuoteNo} for {ClientName}. Revised total: {Total}, valid till {ValidTill}.",
  },
];

export const mktToDesktop = (
  status: Project["MktStatus"],
): Project["fkProjStatusId"] =>
  status === "Work In Progress" || status === "Project Approved"
    ? "WIP"
    : status === "Work Done"
      ? "Complete"
      : status === "Closed"
        ? "Closed"
        : null;

export const entryFlags = (status: Project["MktStatus"]) => ({
  AllowJobEntry: (status === "Work In Progress" ? "Y" : "N") as "Y" | "N",
  AllowChallan:
    (status === "Work In Progress" || status === "Work Done" ? "Y" : "N") as
      | "Y"
      | "N",
});

export let CURRENT_USER_ID = 0;

export function setCurrentUserId(userId: number): void {
  CURRENT_USER_ID = userId;
}

const emptyDb: Db = {
  menus: [],
  menuScopes: {},
  actionPermissions: [],
  archiveItems: [],
  archivedKeys: [],
  users: [],
  employees: [],
  customers: [],
  contacts: [],
  projects: [],
  clientCredits: [],
  enquiries: [],
  interactions: [],
  quotes: [],
  lookups: { ContType: [], ProjType: [], RoleCode: [], AccServiceType: [] },
  seq: { enq: 0, quote: 0 },
  employeeAssignmentsReady: false,
};

let db: Db = emptyDb;
const listeners = new Set<() => void>();
let commandRunner:
  | ((command: PrismCommandInput) => Promise<PrismCommandResult>)
  | null = null;

function publish(): void {
  for (const listener of listeners) listener();
}

export function installPrismSnapshot(snapshot: PrismBootstrap): void {
  db = structuredClone(snapshot);
  publish();
}

export function setPrismCommandRunner(
  runner:
    | ((command: PrismCommandInput) => Promise<PrismCommandResult>)
    | null,
): void {
  commandRunner = runner;
}

export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const getSnapshot = () => db;

async function execute(command: PrismCommandInput): Promise<number> {
  if (!commandRunner) {
    throw new Error("The PRISM database connection is not ready.");
  }
  const result = await commandRunner(command);
  installPrismSnapshot(result.snapshot);
  return result.affectedId;
}

const maxId = <T,>(records: T[], key: keyof T) =>
  records.reduce((maximum, row) => Math.max(maximum, Number(row[key]) || 0), 0);

const fiscalYear = () => {
  const date = new Date();
  const startYear =
    date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1;
  return `${String(startYear).slice(-2)}-${String(startYear + 1).slice(-2)}`;
};

function clientInput(customer: Customer, contacts: Contact[]) {
  return {
    CustId: customer.CustId,
    CustName: customer.CustName,
    CustAlias: customer.CustAlias,
    PanNum: customer.PanNum,
    GstNum: customer.GstNum,
    CustAddress: customer.CustAddress,
    CustMail: customer.CustMail,
    ContactPerson: customer.ContactPerson,
    Mobile: customer.Mobile,
    CustTele: customer.CustTele,
    Notes: customer.Notes,
    Active: customer.Active,
    contacts: contacts.map((contact) => ({
      ContId: contact.ContId,
      ContType: contact.ContType,
      ContPerson: contact.ContPerson,
      ContAddress: contact.ContAddress,
      ContMobile1: contact.ContMobile1,
      ContMobile2: contact.ContMobile2,
      ContTele1: contact.ContTele1,
      ContTele2: contact.ContTele2,
      ContMail1: contact.ContMail1,
      ContMail2: contact.ContMail2,
      Notes: contact.Notes,
      Active: contact.Active,
      DefaultFlg: contact.DefaultFlg,
    })),
  };
}

export interface DataService {
  getUsers(): MktUser[];
  getClients(): Customer[];
  saveClient(customer: Customer, contacts?: Contact[]): Promise<Customer>;
  getContacts(customerId: number): Contact[];
  saveContact(contact: Contact): Promise<Contact>;
  getProjects(): Project[];
  saveProject(project: Project, conversion?: { quoteId: number | null }): Promise<Project>;
  getEnquiries(): Enquiry[];
  saveEnquiry(enquiry: Enquiry): Promise<Enquiry>;
  getTimeline(enquiryId: number): EnquiryInteraction[];
  addInteraction(
    interaction: Omit<
      EnquiryInteraction,
      "InteractionId" | "InteractionDate" | "fkUserId" | "fkCorrectsId" | "CorrectedFlg"
    > &
      Partial<EnquiryInteraction>,
  ): Promise<EnquiryInteraction>;
  setDeliveryStatus(interactionId: number, status: DeliveryStatus): Promise<number>;
  setNegotiationApproval(
    interactionId: number,
    status: ApprovalStatus,
  ): Promise<number>;
  getQuotes(enquiryId: number): Quote[];
  saveQuote(quote: Quote): Promise<Quote>;
  nextEnqNo(): string;
  nextQuoteNo(enquiryNo: string): string;
  addLookup(key: keyof Db["lookups"], value: string): Promise<void>;
}

export const service: DataService = {
  getUsers: () => db.users,
  getClients: () => db.customers,
  async saveClient(customer, contacts) {
    const savedContacts =
      contacts ??
      db.contacts.filter((contact) => contact.fkCustId === customer.CustId);
    const id = await execute({
      action: "saveClient",
      client: clientInput(customer, savedContacts),
    });
    const saved = db.customers.find((record) => record.CustId === id);
    if (!saved) throw new Error("The saved client was not returned by PRISM.");
    return saved;
  },
  getContacts: (customerId) =>
    db.contacts.filter((contact) => contact.fkCustId === customerId),
  async saveContact(contact) {
    const customer = db.customers.find(
      (record) => record.CustId === contact.fkCustId,
    );
    if (!customer) throw new Error("The selected client no longer exists.");
    const contacts = db.contacts.filter(
      (record) => record.fkCustId === contact.fkCustId,
    );
    const next = contacts.some((record) => record.ContId === contact.ContId)
      ? contacts.map((record) =>
          record.ContId === contact.ContId ? contact : record,
        )
      : [...contacts, contact];
    await service.saveClient(customer, next);
    const saved = db.contacts.find(
      (record) =>
        record.fkCustId === contact.fkCustId &&
        (record.ContId === contact.ContId ||
          record.ContPerson === contact.ContPerson),
    );
    if (!saved) throw new Error("The saved contact was not returned by PRISM.");
    return saved;
  },
  getProjects: () => db.projects,
  async saveProject(project, conversion) {
    if ((!project.ProjId || project.MktStatus === "Discussion" || conversion) && !db.preProjectStorageReady) {
      throw new Error("Pre-project storage is not ready. The update and database migration are still being prepared.");
    }
    const id = await execute({
      action: "saveProject",
      project: {
        ProjId: project.ProjId,
        fkCustId: project.fkCustId,
        fkContId: project.fkContId,
        ProjName: project.ProjName,
        ProjAlias: project.ProjAlias,
        ProjType: project.ProjType,
        DealHrs: project.DealHrs,
        DealMin: project.DealMin,
        Notes: project.Notes,
        Active: project.Active,
        FullProjName: project.FullProjName,
        MktStatus: project.MktStatus,
        fkInChargeUserId: project.fkInChargeUserId,
        fkProjectInChargeUserId: project.fkProjectInChargeUserId,
        fkEnquiryId: project.fkEnquiryId,
        convertFromEnquiry: Boolean(conversion),
        conversionQuoteId: conversion?.quoteId ?? null,
        PackageFlg: project.PackageFlg,
        DiscountGiven: project.DiscountGiven,
        DiscountToAdjust: project.DiscountToAdjust,
        DiscountAdjusted: project.DiscountAdjusted,
        Credits: project.Credits,
        Estimates: project.Estimates.map(
          ({ AccServiceType, EstHrs, LimitValue, AlertPct }) => ({
            AccServiceType,
            EstHrs,
            LimitValue,
            AlertPct,
          }),
        ),
        Roles: project.Roles.map(({ RoleCode, PersonName, fkContId }) => ({
          RoleCode,
          PersonName,
          fkContId,
        })),
        Links: project.Links.map(({ LinkType, Url, Notes }) => ({
          LinkType,
          Url,
          Notes,
        })),
      },
    });
    const saved = db.projects.find((record) => record.ProjId === id);
    if (!saved) throw new Error("The saved project was not returned by PRISM.");
    return saved;
  },
  getEnquiries: () => db.enquiries,
  async saveEnquiry(enquiry) {
    const id = await execute({
      action: "saveEnquiry",
      enquiry: {
        EnquiryId: enquiry.EnquiryId,
        fkCustId: enquiry.fkCustId,
        fkContId: enquiry.fkContId,
        Source: enquiry.Source,
        Requirement: enquiry.Requirement,
        ExpectedValue: enquiry.ExpectedValue,
        ExpectedStartDate: enquiry.ExpectedStartDate,
        fkOwnerUserId: enquiry.fkOwnerUserId,
        NextFollowUpDate: enquiry.NextFollowUpDate,
        FollowUpNote: enquiry.FollowUpNote,
        Stage: enquiry.Stage,
        PrevStage: enquiry.PrevStage,
        LostReason: enquiry.LostReason,
        LostNotes: enquiry.LostNotes,
        HoldResumeDate: enquiry.HoldResumeDate,
        HoldNote: enquiry.HoldNote,
        fkProjId: enquiry.fkProjId,
        UnreadFlg: enquiry.UnreadFlg,
      },
    });
    const saved = db.enquiries.find((record) => record.EnquiryId === id);
    if (!saved) throw new Error("The saved enquiry was not returned by PRISM.");
    return saved;
  },
  getTimeline: (enquiryId) =>
    db.interactions
      .filter((interaction) => interaction.fkEnquiryId === enquiryId)
      .slice()
      .sort((a, b) => a.InteractionDate.localeCompare(b.InteractionDate)),
  async addInteraction(interaction) {
    const id = await execute({
      action: "appendInteraction",
      interaction: {
        fkEnquiryId: interaction.fkEnquiryId,
        Kind: interaction.Kind,
        Direction: interaction.Direction ?? null,
        Channel: interaction.Channel ?? null,
        InteractionType: interaction.InteractionType ?? null,
        Subject: interaction.Subject ?? "",
        Body: interaction.Body ?? "",
        DeliveryStatus: interaction.DeliveryStatus ?? null,
        fkQuoteId: interaction.fkQuoteId ?? null,
        fkCorrectsId: interaction.fkCorrectsId ?? null,
        RateAsked: interaction.RateAsked ?? null,
        RateOffered: interaction.RateOffered ?? null,
        DiscReqAmt: interaction.DiscReqAmt ?? null,
        DiscReqPct: interaction.DiscReqPct ?? null,
        DiscApprAmt: interaction.DiscApprAmt ?? null,
        DiscApprPct: interaction.DiscApprPct ?? null,
        Reason: interaction.Reason ?? null,
        NegApprovalStatus: interaction.NegApprovalStatus ?? null,
        CallDurationMin: interaction.CallDurationMin ?? null,
        CallOutcome: interaction.CallOutcome ?? null,
        Attachments: interaction.Attachments ?? [],
      },
    });
    const saved = db.interactions.find(
      (record) => record.InteractionId === id,
    );
    if (!saved) throw new Error("The saved interaction was not returned by PRISM.");
    return saved;
  },
  async setDeliveryStatus(interactionId, status) {
    return execute({
      action: "updateDeliveryStatus",
      InteractionId: interactionId,
      DeliveryStatus: status,
    });
  },
  async setNegotiationApproval(interactionId, status) {
    return execute({
      action: "updateNegotiationApproval",
      InteractionId: interactionId,
      ApprovalStatus: status,
    });
  },
  getQuotes: (enquiryId) =>
    db.quotes
      .filter((quote) => quote.fkEnquiryId === enquiryId && !isArchivedRecord("quote", quote.QuoteId))
      .slice()
      .sort((a, b) => a.VersionNo - b.VersionNo),
  async saveQuote(quote) {
    const id = await execute({
      action: "saveQuote",
      quote: {
        QuoteId: quote.QuoteId,
        fkEnquiryId: quote.fkEnquiryId,
        QuoteNo: quote.QuoteNo,
        VersionNo: quote.VersionNo,
        QuoteDate: quote.QuoteDate,
        ValidTill: quote.ValidTill,
        QuoteStatus: quote.QuoteStatus,
        ApprovalStatus: quote.ApprovalStatus,
        ScopeOfWork: quote.ScopeOfWork,
        InternalRemarks: quote.InternalRemarks,
        Terms: quote.Terms,
        DiscountAmt: quote.DiscountAmt,
        DiscountAdjustFlg: quote.DiscountAdjustFlg,
        DiscountDeferredFlg: quote.DiscountDeferredFlg,
        CreditAppliedAmt: quote.CreditAppliedAmt,
        SubTotal: quote.SubTotal,
        TotalAmt: quote.TotalAmt,
        GstTreatment: quote.GstTreatment,
        GstRate: quote.GstRate,
        Lines: quote.Lines.map(
          ({
            AccServiceType,
            EstHrs,
            EstMin,
            Rate,
            Amount,
            AmountManualFlg,
            LineDiscountAmt,
          }) => ({
            AccServiceType,
            EstHrs,
            EstMin,
            Rate,
            Amount,
            AmountManualFlg,
            LineDiscountAmt,
          }),
        ),
      },
    });
    const saved = db.quotes.find((record) => record.QuoteId === id);
    if (!saved) throw new Error("The saved quote was not returned by PRISM.");
    return saved;
  },
  nextEnqNo: () =>
    `ENQ/${fiscalYear()}/${String(db.seq.enq + 1).padStart(4, "0")}`,
  nextQuoteNo: (enquiryNo) => {
    const prefix = `QT/${enquiryNo.replace(/^ENQ\//, "")}/`;
    const sequence = db.quotes
      .filter((quote) => quote.QuoteNo.startsWith(prefix))
      .reduce((max, quote) => {
        const value = Number(quote.QuoteNo.slice(prefix.length));
        return Number.isInteger(value) ? Math.max(max, value) : max;
      }, 0) + 1;
    return `${prefix}${String(sequence).padStart(4, "0")}`;
  },
  async addLookup(key, value) {
    await execute({ action: "addLookup", LookupType: key, Value: value });
  },
};

export async function archiveRecord(
  entityType: "client" | "contact" | "project" | "enquiry" | "quote",
  entityId: number,
): Promise<void> {
  await execute({
    action: "archiveRecord",
    EntityType: entityType,
    EntityId: entityId,
    ParentId: 0,
    Operation: "archive",
  });
}

export async function mutateArchiveRecord(
  entityType: "client" | "contact" | "project" | "enquiry" | "quote",
  entityId: number,
  operation: "restore" | "purge",
): Promise<void> {
  await execute({
    action: "archiveRecord",
    EntityType: entityType,
    EntityId: entityId,
    ParentId: 0,
    Operation: operation,
  });
}

export function canPerformAction(
  section: string,
  action: "create" | "edit" | "delete",
): boolean {
  return db.actionPermissions.includes(`${section}:${action}`);
}

export function isArchivedRecord(
  entityType: "client" | "contact" | "project" | "enquiry" | "quote",
  entityId: number,
): boolean {
  return db.archivedKeys.includes(`${entityType}:${entityId}`);
}

export const quoteTotals = (
  lines: QuoteDet[],
  discount: number,
  deferredFlag: YN = "N",
  creditApplied: number = 0,
  gstTreatment: "INTRA" | "INTER" | "NONE" = "INTRA",
  gstRate: number = 18,
) => {
  const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
  const SubTotal = money(lines.reduce((sum, line) => sum + (Number(line.Amount) || 0), 0));
  const LineDiscountAmt = money(lines.reduce((sum, line) => sum + (Number(line.LineDiscountAmt) || 0), 0));
  const DiscountAmt = money(Number(discount) || 0);
  const DeferredDiscountAmt = deferredFlag === "Y" ? DiscountAmt : 0;
  const AppliedQuoteDiscountAmt = deferredFlag === "Y" ? 0 : DiscountAmt;
  const maxCredit = Math.max(0, SubTotal - LineDiscountAmt - AppliedQuoteDiscountAmt);
  const CreditAppliedAmt = money(Math.min(maxCredit, Math.max(0, Number(creditApplied) || 0)));
  const TotalDiscountAmt = money(LineDiscountAmt + AppliedQuoteDiscountAmt + CreditAppliedAmt);
  const TotalConcessionAmt = money(TotalDiscountAmt + DeferredDiscountAmt);
  const TaxableAmount = Math.max(0, SubTotal - TotalDiscountAmt);
  const CgstAmt = gstTreatment === "INTRA" ? money(TaxableAmount * gstRate / 200) : 0;
  const SgstAmt = CgstAmt;
  const IgstAmt = gstTreatment === "INTER" ? money(TaxableAmount * gstRate / 100) : 0;
  const TotalAmt = money(TaxableAmount + CgstAmt + SgstAmt + IgstAmt);
  const pct = SubTotal ? (TotalConcessionAmt / SubTotal) * 100 : 0;
  return { SubTotal, LineDiscountAmt, DiscountAmt, AppliedQuoteDiscountAmt, DeferredDiscountAmt, CreditAppliedAmt, TotalDiscountAmt, TotalConcessionAmt, TaxableAmount, CgstAmt, SgstAmt, IgstAmt, TotalAmt, pct };
};

export function quoteGstTreatment(companyGst: string | null | undefined, clientGst: string | null | undefined): "INTRA" | "INTER" | "NONE" {
  const company = companyGst?.trim() ?? "";
  const client = clientGst?.trim() ?? "";
  if ((company && !/^\d{2}/.test(company)) || (company && client && !/^\d{2}/.test(client))) {
    throw new Error("Company and client GST numbers must start with a two-digit state code.");
  }
  return !company ? "NONE" : client && company.slice(0, 2) !== client.slice(0, 2) ? "INTER" : "INTRA";
}

export const quoteDiscountTotal = (quote: Pick<Quote, "Lines" | "DiscountAmt"> & Partial<Pick<Quote, "DiscountDeferredFlg" | "CreditAppliedAmt">>) =>
  quoteTotals(quote.Lines, quote.DiscountAmt, quote.DiscountDeferredFlg ?? "N", quote.CreditAppliedAmt ?? 0).TotalConcessionAmt;

export const availableProjectCredit = (clientCredits: Db["clientCredits"], custId: number) =>
  clientCredits.find((credit) => credit.CustId === custId)?.AvailableAmt ?? 0;

export const calcLineAmount = (rate: number, hours: number, minutes: number) =>
  Math.round(rate * (hours + minutes / 60));
