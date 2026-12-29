export type YN = "Y" | "N";

export interface Audit {
  fkUserIDO: number;
  fkUserID: number;
  CreateDate: string;
  ModifiedDate: string;
}

export type UserRole = "Marketing Executive" | "Marketing Head" | "Admin";
export interface MktUser {
  UserId: number;
  UserName: string;
  Role: UserRole;
  EmployeeId?: number | null;
  OwnerAdminUserId?: number | null;
}

export interface EmployeeDirectoryEntry {
  EmployeeId: number;
  EmployeeName: string;
  ContactNumber: string;
  AccountUserId: number | null;
  OwnerAdminUserId: number;
  ArchivedFlg: YN;
}

export interface Customer extends Audit {
  CustId: number;
  CustName: string;
  CustAlias: string;
  PanNum: string;
  GstNum: string;
  CustAddress: string;
  CustMail: string;
  ContactPerson: string;
  Mobile: string;
  CustTele: string;
  Notes: string;
  Active: YN;
}

export interface Contact extends Audit {
  ContId: number;
  fkCustId: number;
  cpkSrno: number;
  ContType: string;
  ContPerson: string;
  ContAddress: string;
  ContMobile1: string;
  ContMobile2: string;
  ContTele1: string;
  ContTele2: string;
  ContMail1: string;
  ContMail2: string;
  Notes: string;
  Active: YN;
  DefaultFlg: YN;
}

export type MktStatus =
  | "Discussion"
  | "Project Approved"
  | "Work In Progress"
  | "Work Done"
  | "Closed";
export type DesktopStatus =
  | "WIP"
  | "Complete"
  | "ProfInv"
  | "Invoice"
  | "Paid"
  | "Closed";

export interface ProjectEstimate {
  EstId: number;
  AccServiceType: string;
  EstHrs: number;
  LimitValue: number;
  AlertPct: number;
}

export interface ProjectRole {
  RoleId: number;
  RoleCode: string;
  PersonName: string;
  fkContId: number;
}

export interface ProjectLink {
  LinkId: number;
  LinkType: "Instagram" | "YouTube" | "Facebook" | "Other";
  Url: string;
  Notes: string;
}

export interface Project extends Audit {
  ProjId: number;
  isPreProject?: boolean;
  fkCustId: number;
  fkContId: number;
  ProjName: string;
  ProjAlias: string;
  ProjType: string;
  DealHrs: number;
  DealMin: number;
  Notes: string;
  Active: YN;
  fkProjStatusId: DesktopStatus | null;
  FullProjName: string;
  MktStatus: MktStatus;
  fkInChargeUserId: number;
  fkProjectInChargeUserId: number | null;
  projectEmployeeAssignmentRestricted: boolean;
  fkEnquiryId: number | null;
  PackageFlg: YN;
  DiscountGiven: number;
  DiscountToAdjust: number;
  DiscountAdjusted: number;
  AllowJobEntry: YN;
  AllowChallan: YN;
  Credits: string;
  Estimates: ProjectEstimate[];
  Roles: ProjectRole[];
  Links: ProjectLink[];
}

export type Stage =
  | "New"
  | "Contacted"
  | "Quote Sent"
  | "Negotiation"
  | "Won"
  | "Lost"
  | "On Hold";
export type Source = "Call" | "WhatsApp" | "Email" | "Walk-in" | "Reference";

export interface Enquiry extends Audit {
  EnquiryId: number;
  EnqNo: string;
  fkCustId: number;
  fkContId: number;
  Source: Source;
  Requirement: string;
  ExpectedValue: number;
  ExpectedStartDate: string | null;
  fkOwnerUserId: number;
  NextFollowUpDate: string | null;
  FollowUpNote: string;
  Stage: Stage;
  PrevStage: Stage | null;
  LostReason: string;
  LostNotes: string;
  HoldResumeDate: string | null;
  HoldNote: string;
  fkProjId: number | null;
  UnreadFlg: YN;
  LastActivityDate: string;
}

export type Channel = "Call" | "WhatsApp" | "Email" | "SMS" | "Meeting";
export type InteractionType =
  | "Pitch"
  | "Client Feedback"
  | "Quote Sent"
  | "Negotiation"
  | "Revised Quote"
  | "Follow-up"
  | "Confirmation"
  | "Rejection";
export type Direction = "Marketing → Client" | "Client → Marketing";
export type DeliveryStatus = "Queued" | "Sent" | "Delivered" | "Read" | "Failed";
export type EntryKind =
  | "message"
  | "note"
  | "system"
  | "quote"
  | "negotiation"
  | "attachment"
  | "call";
export type ApprovalStatus = "Not Required" | "Pending" | "Approved" | "Rejected";

export interface AttachmentFile {
  FileId: number;
  FileName: string;
  FileSize: number;
  FileType: "PDF" | "Image" | "Word" | "Excel" | "Other";
  DataUrl?: string;
  StorageId?: string;
  InteractionId?: number;
}

export interface EnquiryInteraction {
  InteractionId: number;
  fkEnquiryId: number;
  Kind: EntryKind;
  Direction: Direction | null;
  Channel: Channel | null;
  InteractionType: InteractionType | null;
  Subject: string;
  Body: string;
  fkUserId: number;
  InteractionDate: string;
  DeliveryStatus: DeliveryStatus | null;
  fkQuoteId: number | null;
  RateAsked?: number;
  RateOffered?: number;
  DiscReqAmt?: number;
  DiscReqPct?: number;
  DiscApprAmt?: number;
  DiscApprPct?: number;
  Reason?: string;
  NegApprovalStatus?: ApprovalStatus | null;
  CallDurationMin?: number;
  CallOutcome?: string;
  Attachments?: AttachmentFile[];
  fkCorrectsId: number | null;
  CorrectedFlg: YN;
}

export type QuoteStatus =
  | "Draft"
  | "Sent"
  | "Revised"
  | "Accepted"
  | "Rejected"
  | "Expired";

export interface QuoteDet {
  QuoteDetId: number;
  AccServiceType: string;
  EstHrs: number;
  EstMin: number;
  Rate: number;
  Amount: number;
  AmountManualFlg: YN;
  LineDiscountAmt: number;
}

export interface Quote extends Audit {
  QuoteId: number;
  fkEnquiryId: number;
  QuoteNo: string;
  VersionNo: number;
  QuoteDate: string;
  ValidTill: string;
  QuoteStatus: QuoteStatus;
  ApprovalStatus: ApprovalStatus;
  ScopeOfWork: string;
  InternalRemarks: string;
  Terms: string;
  DiscountAmt: number;
  DiscountAdjustFlg: YN;
  DiscountDeferredFlg: YN;
  CreditAppliedAmt: number;
  GstTreatment?: "INTRA" | "INTER" | "NONE";
  GstRate?: number;
  SubTotal: number;
  TotalAmt: number;
  Lines: QuoteDet[];
}

export interface ArchiveItem {
  EntityType: "client" | "contact" | "project" | "enquiry" | "quote";
  EntityId: number;
  ParentId: number;
  Section: string;
  Label: string;
  CreatorUserId: number;
  ArchivedByUserId: number;
  ArchivedAt: string;
}

export interface Db {
  companyGst?: string | null;
  gstConfigurationError?: string | null;
  companyInfo?: {
    name: string;
    address: string;
    division: string;
    mobile: string;
    telephone: string;
    email: string;
    website: string;
    pan: string;
    gst: string;
  };
  menus: string[];
  menuScopes: Record<string, "own" | "all">;
  actionPermissions: string[];
  archiveItems: ArchiveItem[];
  archivedKeys: string[];
  users: MktUser[];
  employees: EmployeeDirectoryEntry[];
  customers: Customer[];
  contacts: Contact[];
  projects: Project[];
  clientCredits: { CustId: number; AvailableAmt: number }[];
  enquiries: Enquiry[];
  interactions: EnquiryInteraction[];
  quotes: Quote[];
  lookups: {
    ContType: string[];
    ProjType: string[];
    RoleCode: string[];
    AccServiceType: string[];
  };
  seq: { enq: number; quote: number };
  employeeAssignmentsReady: boolean;
  preProjectStorageReady?: boolean;
}
