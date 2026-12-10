/**
 * PRISM Pre-Booking — typed mock data + data-service interface.
 * Property names follow the MSSQL column names exactly so a REST API can be
 * plugged in later by re-implementing `DataService`.
 */

export type YN = 'Y' | 'N';

export interface Audit {
  fkUserIDO: number; // created by
  fkUserID: number; // modified by
  CreateDate: string; // ISO
  ModifiedDate: string; // ISO
}

export type UserRole = 'Marketing Executive' | 'Marketing Head' | 'Admin';
export interface MktUser {
  UserId: number;
  UserName: string;
  Role: UserRole;
}

/** mCustomer */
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

/** mContact (joined through mCustomer_Contact) */
export interface Contact extends Audit {
  ContId: number;
  fkCustId: number; // mCustomer_Contact.fkCustId
  cpkSrno: number; // mCustomer_Contact.cpkSrno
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

export type MktStatus = 'Discussion' | 'Project Approved' | 'Work In Progress' | 'Work Done' | 'Closed';
export type DesktopStatus = 'WIP' | 'Complete' | 'ProfInv' | 'Invoice' | 'Paid' | 'Closed';

/** mkt.ProjectEstimate */
export interface ProjectEstimate {
  EstId: number;
  AccServiceType: string;
  EstHrs: number;
  LimitValue: number;
  AlertPct: number;
}
/** mkt.ProjectRole */
export interface ProjectRole {
  RoleId: number;
  RoleCode: string;
  PersonName: string;
  fkContId: number;
}
/** mkt.ProjectLink */
export interface ProjectLink {
  LinkId: number;
  LinkType: 'Instagram' | 'YouTube' | 'Facebook' | 'Other';
  Url: string;
  Notes: string;
}

/** mProject + mkt.ProjectMkt (flattened) */
export interface Project extends Audit {
  ProjId: number;
  fkCustId: number;
  fkContId: number; // -1 = none
  ProjName: string;
  ProjAlias: string;
  ProjType: string;
  DealHrs: number;
  DealMin: number;
  Notes: string;
  Active: YN;
  fkProjStatusId: DesktopStatus | null;
  // mkt.ProjectMkt
  FullProjName: string;
  MktStatus: MktStatus;
  fkInChargeUserId: number;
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

export const STAGES = ['New', 'Contacted', 'Quote Sent', 'Negotiation', 'Won', 'Lost', 'On Hold'] as const;
export type Stage = (typeof STAGES)[number];
export const SOURCES = ['Call', 'WhatsApp', 'Email', 'Walk-in', 'Reference'] as const;
export type Source = (typeof SOURCES)[number];

/** mkt.Enquiry */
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

export const CHANNELS = ['Call', 'WhatsApp', 'Email', 'SMS', 'Meeting'] as const;
export type Channel = (typeof CHANNELS)[number];
export const INTERACTION_TYPES = ['Pitch', 'Client Feedback', 'Quote Sent', 'Negotiation', 'Revised Quote', 'Follow-up', 'Confirmation', 'Rejection'] as const;
export type InteractionType = (typeof INTERACTION_TYPES)[number];
export type Direction = 'Marketing → Client' | 'Client → Marketing';
export type DeliveryStatus = 'Queued' | 'Sent' | 'Delivered' | 'Read' | 'Failed';
export type EntryKind = 'message' | 'note' | 'system' | 'quote' | 'negotiation' | 'attachment' | 'call';
export type ApprovalStatus = 'Not Required' | 'Pending' | 'Approved' | 'Rejected';

export interface AttachmentFile {
  FileId: number;
  FileName: string;
  FileSize: number; // bytes
  FileType: 'PDF' | 'Image' | 'Word' | 'Excel' | 'Other';
  DataUrl?: string;
}

/** mkt.EnquiryInteraction — append-only */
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
  // negotiation
  RateAsked?: number;
  RateOffered?: number;
  DiscReqAmt?: number;
  DiscReqPct?: number;
  DiscApprAmt?: number;
  DiscApprPct?: number;
  Reason?: string;
  NegApprovalStatus?: ApprovalStatus;
  // call / meeting
  CallDurationMin?: number;
  CallOutcome?: string;
  // attachments
  Attachments?: AttachmentFile[];
  // corrections
  fkCorrectsId: number | null;
  CorrectedFlg: YN;
}

export type QuoteStatus = 'Draft' | 'Sent' | 'Revised' | 'Accepted' | 'Rejected' | 'Expired';
/** mkt.QuoteDet */
export interface QuoteDet {
  QuoteDetId: number;
  AccServiceType: string;
  EstHrs: number;
  EstMin: number;
  Rate: number;
  Amount: number;
  AmountManualFlg: YN;
  JobLimit: number;
}
/** mkt.Quote */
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
  Terms: string;
  DiscountAmt: number;
  DiscountAdjustFlg: YN;
  SubTotal: number;
  TotalAmt: number;
  Lines: QuoteDet[];
}

export interface Db {
  users: MktUser[];
  customers: Customer[];
  contacts: Contact[];
  projects: Project[];
  enquiries: Enquiry[];
  interactions: EnquiryInteraction[];
  quotes: Quote[];
  lookups: { ContType: string[]; ProjType: string[]; RoleCode: string[]; AccServiceType: string[] };
  seq: { enq: number; quote: number };
}

// ---------------------------------------------------------------- constants
export const CURRENT_USER_ID = 1;
export const DISCOUNT_THRESHOLD_PCT = 10;
export const LOST_REASONS = ['Price too high', 'Went to competitor', 'Project cancelled', 'No response', 'Other'];
export const MKT_STATUSES: MktStatus[] = ['Discussion', 'Project Approved', 'Work In Progress', 'Work Done', 'Closed'];
export const mktToDesktop = (s: MktStatus): DesktopStatus | null =>
  s === 'Work In Progress' || s === 'Project Approved' ? 'WIP' : s === 'Work Done' ? 'Complete' : s === 'Closed' ? 'Closed' : null;
export const entryFlags = (s: MktStatus) => ({
  AllowJobEntry: (s === 'Work In Progress' ? 'Y' : 'N') as YN,
  AllowChallan: (s === 'Work In Progress' || s === 'Work Done' ? 'Y' : 'N') as YN,
});

export const TEMPLATES: { name: string; subject: string; body: string }[] = [
  { name: 'Quote Sent', subject: 'Quotation {QuoteNo}', body: 'Dear {ContactPerson},\n\nGreetings from PRISM Studios. Please find our quotation {QuoteNo} for {ClientName}. Total: {Total}, valid till {ValidTill}.\n\nHappy to walk you through it.\nShailesh Sharma' },
  { name: 'Follow-up', subject: 'Following up – {QuoteNo}', body: 'Hi {ContactPerson}, just following up on quotation {QuoteNo} ({Total}) for {ClientName}. It is valid till {ValidTill}. Let me know a good time to talk.' },
  { name: 'Confirmation', subject: 'Booking confirmation – {ClientName}', body: 'Dear {ContactPerson}, thank you for confirming. We are blocking studio slots against quotation {QuoteNo} for {Total}. Our coordinator will share the schedule shortly.' },
  { name: 'Revised Quote', subject: 'Revised quotation {QuoteNo}', body: 'Hi {ContactPerson}, as discussed, sharing the revised quotation {QuoteNo} for {ClientName}. Revised total: {Total}, valid till {ValidTill}.' },
];
export const TEMPLATE_PLACEHOLDERS = ['{ClientName}', '{ContactPerson}', '{QuoteNo}', '{Total}', '{ValidTill}'];

// ---------------------------------------------------------------- seed
const DAY = 86400000;
function at(daysAgo: number, h: number, m = 0): string {
  const d = new Date(Date.now() - daysAgo * DAY);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
}
const audit = (daysAgo: number, by = 1): Audit => ({ fkUserIDO: by, fkUserID: by, CreateDate: at(daysAgo, 10), ModifiedDate: at(Math.max(0, daysAgo - 1), 16) });
const lineAmt = (rate: number, h: number, m: number) => Math.round(rate * (h + m / 60));

function seed(): Db {
  const users: MktUser[] = [
    { UserId: 1, UserName: 'Shailesh Sharma', Role: 'Marketing Executive' },
    { UserId: 2, UserName: 'Vikas Prajapati', Role: 'Marketing Executive' },
    { UserId: 3, UserName: 'Aniket', Role: 'Marketing Head' },
  ];
  const cust = (CustId: number, CustName: string, CustAlias: string, x: Partial<Customer>, d: number): Customer => ({
    CustId, CustName, CustAlias, PanNum: '', GstNum: '', CustAddress: '', CustMail: '', ContactPerson: '', Mobile: '', CustTele: '', Notes: '', Active: 'Y', ...audit(d), ...x,
  });
  const customers: Customer[] = [
    cust(1, 'Yash Kumar Film Company', 'YKFC', { PanNum: 'AAKFY4471K', GstNum: '27AAKFY4471K1Z3', CustAddress: '402, Shivam Chambers, Link Road, Goregaon West, Mumbai 400104', CustMail: 'office@ykfilms.in', ContactPerson: 'Rohit Kulkarni', Mobile: '98201 44871', CustTele: '022 2874 1190', Notes: 'Ad-film house. Prefers WhatsApp, decisions on Fridays.' }, 140),
    cust(2, 'Tejas Films', 'Tejas', { PanNum: 'ASERF2334R', GstNum: '27ASERF2334REDC', CustAddress: 'B-12, Kamala Mills Compound, Lower Parel, Mumbai 400013', CustMail: 'vaibhav@tejasfilms.com', ContactPerson: 'Vaibhav', Mobile: '98190 22613', CustTele: '022 2496 3302', Notes: 'Price sensitive. Always negotiates on hourly rate.' }, 210),
    cust(3, 'Shankar Production House', 'Shankar PH', { PanNum: 'AAHCS8820M', GstNum: '29AAHCS8820M1ZQ', CustAddress: '14, Film Nagar, Jubilee Hills, Hyderabad 500096', CustMail: 'post@shankarph.com', ContactPerson: 'Srinivas Rao', Mobile: '99490 31288', CustTele: '040 2354 7781', Notes: 'Long-format mythological features. Package deals.' }, 320),
    cust(4, 'Sambhaji Kadam Productions House', 'SK Prod', { PanNum: 'AAPFS2290D', GstNum: '27AAPFS2290D1Z8', CustAddress: 'Plot 7, Kothrud Industrial Area, Pune 411038', CustMail: 'accounts@skprod.in', ContactPerson: 'Sambhaji Kadam', Mobile: '97663 50124', CustTele: '020 2543 6610', Notes: 'Marathi features and remakes.' }, 95),
    cust(5, 'Shailesh Sharma', 'SS Test', { ContactPerson: 'Shailesh Sharma', Mobile: '90000 11111', CustMail: 'shailesh@prism.test', Notes: 'Test customer for training.' }, 30),
  ];
  const contact = (ContId: number, fkCustId: number, cpkSrno: number, ContType: string, ContPerson: string, ContMobile1: string, ContMail1: string, DefaultFlg: YN, x: Partial<Contact> = {}): Contact => ({
    ContId, fkCustId, cpkSrno, ContType, ContPerson, ContAddress: '', ContMobile1, ContMobile2: '', ContTele1: '', ContTele2: '', ContMail1, ContMail2: '', Notes: '', Active: 'Y', DefaultFlg, ...audit(90), ...x,
  });
  const contacts: Contact[] = [
    contact(1, 1, 1, 'Manager', 'Rohit Kulkarni', '98201 44871', 'rohit@ykfilms.in', 'Y', { ContAddress: 'Goregaon West, Mumbai' }),
    contact(2, 1, 2, 'Accounts', 'Meena Iyer', '98200 77310', 'accounts@ykfilms.in', 'N'),
    contact(3, 2, 1, 'Manager', 'Vaibhav', '98190 22613', 'vaibhav@tejasfilms.com', 'Y', { ContMobile2: '91672 80014', ContAddress: 'Lower Parel, Mumbai' }),
    contact(4, 2, 2, 'Post Production', 'Kunal Deshmukh', '98922 18840', 'post@tejasfilms.com', 'N'),
    contact(5, 3, 1, 'Coordinating Of', 'Srinivas Rao', '99490 31288', 'srinivas@shankarph.com', 'Y'),
    contact(6, 3, 2, 'Accounts', 'Lakshmi Prasad', '99491 55021', 'accounts@shankarph.com', 'N'),
    contact(7, 4, 1, 'Manager', 'Sambhaji Kadam', '97663 50124', 'sambhaji@skprod.in', 'Y'),
  ];
  const proj = (ProjId: number, fkCustId: number, fkContId: number, ProjName: string, ProjAlias: string, ProjType: string, MktStatus: MktStatus, x: Partial<Project>, d: number): Project => ({
    ProjId, fkCustId, fkContId, ProjName, ProjAlias, ProjType, DealHrs: 0, DealMin: 0, Notes: '', Active: 'Y',
    fkProjStatusId: mktToDesktop(MktStatus), FullProjName: ProjName, MktStatus, fkInChargeUserId: 1, fkEnquiryId: null, PackageFlg: 'N',
    DiscountGiven: 0, DiscountToAdjust: 0, DiscountAdjusted: 0, ...entryFlags(MktStatus), Credits: '', Estimates: [], Roles: [], Links: [], ...audit(d), ...x,
  });
  const projects: Project[] = [
    proj(1, 1, 1, 'Amul Ad', 'Amul', 'Advertise', 'Work Done', { DealHrs: 36, DealMin: 30, FullProjName: 'Amul – Monsoon Butter TVC 2026 (30s + 15s cutdowns)', Estimates: [{ EstId: 1, AccServiceType: 'Sound & Music', EstHrs: 18, LimitValue: 32400, AlertPct: 80 }, { EstId: 2, AccServiceType: 'Editing', EstHrs: 18, LimitValue: 27000, AlertPct: 80 }], Roles: [{ RoleId: 1, RoleCode: 'Agency', PersonName: 'Pallavi Joshi', fkContId: -1 }, { RoleId: 2, RoleCode: 'Director', PersonName: 'Nikhil Advani', fkContId: -1 }], Credits: 'Sound design & final mix at PRISM Studios, Mumbai.', Links: [{ LinkId: 1, LinkType: 'YouTube', Url: 'https://youtube.com/@amul', Notes: 'Final TVC' }] }, 120),
    proj(2, 3, 5, 'Bahubali Part 3', 'Bahu 3', 'Triology', 'Project Approved', { DealHrs: 220, DealMin: 0, FullProjName: 'Bahubali Part 3 – The Return of Mahishmati (Telugu / Hindi / Tamil)', fkEnquiryId: 3, PackageFlg: 'Y', DiscountGiven: 45000, DiscountToAdjust: 25000, DiscountAdjusted: 0, fkInChargeUserId: 2, Notes: 'Converted from ENQ/26-27/0003. Dubbing and final mix package.', Estimates: [{ EstId: 3, AccServiceType: 'Sound & Music', EstHrs: 140, LimitValue: 266000, AlertPct: 80 }, { EstId: 4, AccServiceType: 'VFX', EstHrs: 80, LimitValue: 240000, AlertPct: 85 }], Roles: [{ RoleId: 3, RoleCode: 'Producer', PersonName: 'Srinivas Rao', fkContId: 5 }, { RoleId: 4, RoleCode: 'Postproduction Person', PersonName: 'Ravi Teja K', fkContId: -1 }] }, 6),
    proj(3, 3, 5, "Bahubali's Part 2", 'Bahublai', 'Teaser', 'Closed', { DealHrs: 24, DealMin: 0, Active: 'N' }, 300),
    proj(4, 4, 7, 'DDLJ2', 'DDLJ2', 'Movie', 'Work In Progress', { DealHrs: 160, DealMin: 45, FullProjName: 'DDLJ2 – Marathi remake, theatrical release', Estimates: [{ EstId: 5, AccServiceType: 'Editing', EstHrs: 90, LimitValue: 135000, AlertPct: 80 }, { EstId: 6, AccServiceType: 'Video', EstHrs: 70, LimitValue: 140000, AlertPct: 75 }] }, 60),
  ];

  const enquiries: Enquiry[] = [
    { EnquiryId: 1, EnqNo: 'ENQ/26-27/0001', fkCustId: 2, fkContId: 3, Source: 'WhatsApp', Requirement: 'Teaser audio mix – 2 min theatrical teaser, 5.1 + stereo deliverables', ExpectedValue: 175000, ExpectedStartDate: at(-12, 10), fkOwnerUserId: 1, NextFollowUpDate: at(-1, 11), FollowUpNote: 'Call Vaibhav after approval on V2 discount', Stage: 'Negotiation', PrevStage: null, LostReason: '', LostNotes: '', HoldResumeDate: null, HoldNote: '', fkProjId: null, UnreadFlg: 'Y', LastActivityDate: at(1, 17, 40), ...audit(9) },
    { EnquiryId: 2, EnqNo: 'ENQ/26-27/0002', fkCustId: 1, fkContId: 1, Source: 'Call', Requirement: 'Advertise – 3 regional TVC dubs (Marathi, Gujarati, Tamil) with music re-balance', ExpectedValue: 96000, ExpectedStartDate: at(-20, 10), fkOwnerUserId: 1, NextFollowUpDate: at(2, 12), FollowUpNote: 'Ask for reference cut', Stage: 'Contacted', PrevStage: null, LostReason: '', LostNotes: '', HoldResumeDate: null, HoldNote: '', fkProjId: null, UnreadFlg: 'N', LastActivityDate: at(3, 15, 10), ...audit(4) },
    { EnquiryId: 3, EnqNo: 'ENQ/26-27/0003', fkCustId: 3, fkContId: 5, Source: 'Reference', Requirement: 'Bahubali Part 3 – dubbing + final mix package', ExpectedValue: 520000, ExpectedStartDate: at(-3, 10), fkOwnerUserId: 2, NextFollowUpDate: null, FollowUpNote: '', Stage: 'Won', PrevStage: null, LostReason: '', LostNotes: '', HoldResumeDate: null, HoldNote: '', fkProjId: 2, UnreadFlg: 'N', LastActivityDate: at(6, 12, 5), ...audit(18, 2) },
  ];

  const L = (id: number, svc: string, h: number, m: number, rate: number, lim: number, amt?: number): QuoteDet => ({ QuoteDetId: id, AccServiceType: svc, EstHrs: h, EstMin: m, Rate: rate, Amount: amt ?? lineAmt(rate, h, m), AmountManualFlg: amt ? 'Y' : 'N', JobLimit: lim });
  const quotes: Quote[] = [
    { QuoteId: 1, fkEnquiryId: 1, QuoteNo: 'QT/26-27/0009', VersionNo: 1, QuoteDate: at(6, 11), ValidTill: at(-9, 18), QuoteStatus: 'Revised', ApprovalStatus: 'Not Required', ScopeOfWork: 'Teaser audio post: dialogue edit, SFX design, music stem balance, 5.1 theatrical mix and stereo fold-down. Two rounds of client corrections.', Terms: '50% advance. Balance before final deliverables. GST extra at 18%.', DiscountAmt: 0, DiscountAdjustFlg: 'N', SubTotal: 180000, TotalAmt: 180000, Lines: [L(1, 'Sound & Music', 70, 0, 1800, 126000), L(2, 'Editing', 30, 0, 1800, 54000)], ...audit(6) },
    { QuoteId: 2, fkEnquiryId: 1, QuoteNo: 'QT/26-27/0009', VersionNo: 2, QuoteDate: at(1, 16), ValidTill: at(-6, 18), QuoteStatus: 'Sent', ApprovalStatus: 'Pending', ScopeOfWork: 'Teaser audio post: dialogue edit, SFX design, music stem balance, 5.1 theatrical mix and stereo fold-down. Two rounds of client corrections.', Terms: '50% advance. Balance before final deliverables. GST extra at 18%. Discount valid only on confirmation within validity.', DiscountAmt: 17500, DiscountAdjustFlg: 'Y', SubTotal: 165000, TotalAmt: 147500, Lines: [L(3, 'Sound & Music', 70, 0, 1650, 115500), L(4, 'Editing', 30, 0, 1650, 49500)], ...audit(1) },
    { QuoteId: 3, fkEnquiryId: 3, QuoteNo: 'QT/26-27/0011', VersionNo: 1, QuoteDate: at(12, 11), ValidTill: at(-18, 18), QuoteStatus: 'Accepted', ApprovalStatus: 'Approved', ScopeOfWork: 'Dubbing for Hindi and Tamil versions, final 5.1 mix for all three languages, VFX clean-up on 80 shots.', Terms: 'Package deal. Milestone billing at 30/40/30.', DiscountAmt: 45000, DiscountAdjustFlg: 'Y', SubTotal: 506000, TotalAmt: 461000, Lines: [L(5, 'Sound & Music', 140, 0, 1900, 266000), L(6, 'VFX', 80, 0, 3000, 240000)], ...audit(12, 2) },
  ];

  let iid = 0;
  const I = (fkEnquiryId: number, InteractionDate: string, x: Partial<EnquiryInteraction>): EnquiryInteraction => ({
    InteractionId: ++iid, fkEnquiryId, Kind: 'message', Direction: null, Channel: null, InteractionType: null, Subject: '', Body: '', fkUserId: 1, InteractionDate, DeliveryStatus: null, fkQuoteId: null, fkCorrectsId: null, CorrectedFlg: 'N', ...x,
  });
  const M2C: Direction = 'Marketing → Client';
  const C2M: Direction = 'Client → Marketing';
  const interactions: EnquiryInteraction[] = [
    // (a) Tejas Films
    I(1, at(9, 10, 5), { Kind: 'system', Body: 'Enquiry ENQ/26-27/0001 created from WhatsApp' }),
    I(1, at(9, 10, 12), { Direction: C2M, Channel: 'WhatsApp', InteractionType: 'Client Feedback', Body: 'Hi Shailesh, we have a 2 min teaser for our next feature. Need full audio mix – 5.1 and stereo. Can you share rates?' }),
    I(1, at(9, 10, 30), { Direction: M2C, Channel: 'WhatsApp', InteractionType: 'Pitch', Body: 'Hello Vaibhav ji, happy to help. Our Dolby-certified Stage 2 is free from next week. We did the Amul monsoon TVC mix there last month. Can we get on a quick call to understand the cut?', DeliveryStatus: 'Read' }),
    I(1, at(9, 10, 31), { Kind: 'system', Body: 'Stage moved: New → Contacted' }),
    I(1, at(8, 15, 0), { Kind: 'call', Direction: M2C, Channel: 'Call', InteractionType: 'Pitch', CallDurationMin: 18, CallOutcome: 'Interested', Body: 'Teaser locked next Thursday. Needs dialogue cleanup on 4 scenes, heavy SFX, music from their composer as stems. Deliverables: 5.1 DCP mix + stereo for YouTube.' }),
    I(1, at(8, 15, 20), { Kind: 'system', Body: 'Stage moved: Contacted → Requirement Understood' }),
    I(1, at(6, 11, 20), { Kind: 'quote', fkQuoteId: 1, Direction: M2C, InteractionType: 'Quote Sent' }),
    I(1, at(6, 11, 21), { Direction: M2C, Channel: 'WhatsApp', InteractionType: 'Quote Sent', Body: 'Dear Vaibhav, please find our quotation QT/26-27/0009 for Tejas Films. Total: ₹1,80,000, valid till the 3rd of next week.', DeliveryStatus: 'Read' }),
    I(1, at(6, 11, 21), { Kind: 'system', Body: 'Stage moved: Requirement Understood → Quote Sent' }),
    I(1, at(5, 19, 2), { Direction: C2M, Channel: 'WhatsApp', InteractionType: 'Client Feedback', Body: 'Shailesh, ₹1,80,000 is too high for a teaser. Other studios are quoting around ₹1,500/hr. Please revisit.' }),
    I(1, at(4, 12, 40), { Kind: 'negotiation', Direction: C2M, Channel: 'Call', InteractionType: 'Negotiation', RateAsked: 1500, RateOffered: 1800, DiscReqAmt: 30000, DiscReqPct: 16.7, DiscApprAmt: 17500, DiscApprPct: 10.6, Reason: 'Client benchmarking against Andheri studios. Repeat client, two features in pipeline.', NegApprovalStatus: 'Pending' }),
    I(1, at(4, 12, 41), { Kind: 'system', Body: 'Stage moved: Quote Sent → Negotiation' }),
    I(1, at(1, 16, 10), { Kind: 'system', Body: 'QT/26-27/0009 V1 marked Revised' }),
    I(1, at(1, 16, 12), { Kind: 'quote', fkQuoteId: 2, Direction: M2C, InteractionType: 'Revised Quote' }),
    I(1, at(1, 16, 14), { Direction: M2C, Channel: 'WhatsApp', InteractionType: 'Revised Quote', Body: 'Hi Vaibhav, as discussed, sharing revised quotation QT/26-27/0009 V2. Rate revised to ₹1,650/hr with an additional discount. Revised total: ₹1,47,500.', DeliveryStatus: 'Delivered' }),
    I(1, at(1, 16, 15), { Kind: 'attachment', Direction: M2C, Channel: 'WhatsApp', InteractionType: 'Revised Quote', Body: 'Quotation PDF V2', Attachments: [{ FileId: 1, FileName: 'QT-26-27-0009-V2-TejasFilms.pdf', FileSize: 248320, FileType: 'PDF' }], DeliveryStatus: 'Delivered' }),
    I(1, at(1, 17, 40), { Kind: 'note', Body: 'Discount is 10.6% – above threshold. Aniket to approve before Vaibhav confirms. Do not commit Stage 2 dates until approval.' }),
    I(1, at(1, 17, 42), { Kind: 'system', Body: 'Follow-up set: Call Vaibhav after approval on V2 discount' }),
    // (b) Yash Kumar
    I(2, at(4, 11, 0), { Kind: 'system', Body: 'Enquiry ENQ/26-27/0002 created from Call' }),
    I(2, at(4, 11, 5), { Kind: 'call', Direction: C2M, Channel: 'Call', InteractionType: 'Client Feedback', CallDurationMin: 9, CallOutcome: 'Needs time', Body: 'Rohit called about regional dubs for 3 TVCs. Script translations still pending from agency.' }),
    I(2, at(4, 11, 20), { Kind: 'system', Body: 'Stage moved: New → Contacted' }),
    I(2, at(3, 15, 10), { Direction: M2C, Channel: 'SMS', InteractionType: 'Follow-up', Body: 'Hi Rohit, PRISM here. Please share the reference cut and translated scripts whenever ready. – Shailesh', DeliveryStatus: 'Failed' }),
    I(2, at(3, 15, 12), { Direction: M2C, Channel: 'Email', InteractionType: 'Pitch', Subject: 'Regional dubbing – PRISM Studios', Body: 'Dear Rohit, sharing our regional dubbing showreel and voice-artist roster for Marathi, Gujarati and Tamil.', DeliveryStatus: 'Read' }),
    // (c) Shankar
    I(3, at(18, 12, 0), { Kind: 'system', Body: 'Enquiry ENQ/26-27/0003 created from Reference', fkUserId: 2 }),
    I(3, at(17, 11, 0), { Kind: 'call', Direction: M2C, Channel: 'Meeting', InteractionType: 'Pitch', CallDurationMin: 75, CallOutcome: 'Agreed', Body: 'Meeting at Hyderabad office. Package for dubbing + final mix + VFX clean-up across three languages.', fkUserId: 2 }),
    I(3, at(12, 11, 30), { Kind: 'quote', fkQuoteId: 3, Direction: M2C, InteractionType: 'Quote Sent', fkUserId: 2 }),
    I(3, at(8, 10, 0), { Direction: C2M, Channel: 'Email', InteractionType: 'Confirmation', Body: 'Approved. Please proceed with the package as quoted. PO to follow.', fkUserId: 2 }),
    I(3, at(8, 10, 5), { Kind: 'system', Body: 'QT/26-27/0011 V1 accepted', fkUserId: 2 }),
    I(3, at(6, 12, 0), { Kind: 'system', Body: 'Stage moved: Negotiation → Won', fkUserId: 2 }),
    I(3, at(6, 12, 5), { Kind: 'system', Body: 'Project created: Bahubali Part 3 (Bahu 3)', fkUserId: 2 }),
  ];

  return {
    users, customers, contacts, projects, enquiries, interactions, quotes,
    lookups: {
      ContType: ['Manager', 'Accounts', 'Post Production', 'Coordinating Of'],
      ProjType: ['Advertise', 'Movie', 'Serial', 'Teaser', 'Triology', 'Web Series'],
      RoleCode: ['DOP', 'Postproduction Person', 'Producer', 'Director', 'Creative Person', 'Agency'],
      AccServiceType: ['Sound & Music', 'Video', 'VFX', 'Editing'],
    },
    seq: { enq: 3, quote: 11 },
  };
}

// ---------------------------------------------------------------- service
export interface DataService {
  getUsers(): MktUser[];
  getClients(): Customer[];
  saveClient(c: Customer, contacts?: Contact[]): Customer;
  getContacts(custId: number): Contact[];
  saveContact(c: Contact): Contact;
  getProjects(): Project[];
  saveProject(p: Project): Project;
  getEnquiries(): Enquiry[];
  saveEnquiry(e: Enquiry): Enquiry;
  getTimeline(enquiryId: number): EnquiryInteraction[];
  addInteraction(i: Omit<EnquiryInteraction, 'InteractionId' | 'InteractionDate' | 'fkUserId' | 'fkCorrectsId' | 'CorrectedFlg'> & Partial<EnquiryInteraction>): EnquiryInteraction;
  setDeliveryStatus(interactionId: number, s: DeliveryStatus): void;
  setNegotiationApproval(interactionId: number, s: ApprovalStatus): void;
  getQuotes(enquiryId: number): Quote[];
  saveQuote(q: Quote): Quote;
  nextEnqNo(): string;
  nextQuoteNo(): string;
  addLookup(k: keyof Db['lookups'], v: string): void;
  reset(): void;
}

const KEY = 'prism-prebooking-db-v1';
const now = () => new Date().toISOString();
const maxId = <T,>(arr: T[], k: keyof T) => arr.reduce((m, r) => Math.max(m, Number(r[k]) || 0), 0);
const fy = () => {
  const d = new Date();
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${String(y).slice(2)}-${String(y + 1).slice(2)}`;
};

function load(): Db {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Db;
      let migrated = false;
      for (const enquiry of saved.enquiries) {
        if ((enquiry.Stage as string) === 'Requirement Understood') {
          enquiry.Stage = 'Contacted';
          migrated = true;
        }
        if ((enquiry.PrevStage as string | null) === 'Requirement Understood') {
          enquiry.PrevStage = 'Contacted';
          migrated = true;
        }
      }
      if (migrated) localStorage.setItem(KEY, JSON.stringify(saved));
      return saved;
    }
  } catch {
    /* ignore */
  }
  return seed();
}

let db: Db = load();
const listeners = new Set<() => void>();
function commit(fn: (d: Db) => void) {
  const draft = structuredClone(db);
  fn(draft);
  db = draft;
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
  } catch {
    /* quota exceeded – keep in memory */
  }
  listeners.forEach((l) => l());
}
export const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const getSnapshot = () => db;

function upsert<T>(arr: T[], rec: T, k: keyof T) {
  const i = arr.findIndex((r) => r[k] === rec[k]);
  if (i >= 0) arr[i] = rec;
  else arr.push(rec);
}
const stamp = <T extends Audit>(r: T, isNew: boolean): T => ({
  ...r,
  fkUserIDO: isNew ? CURRENT_USER_ID : r.fkUserIDO,
  CreateDate: isNew ? now() : r.CreateDate,
  fkUserID: CURRENT_USER_ID,
  ModifiedDate: now(),
});

export const service: DataService = {
  getUsers: () => db.users,
  getClients: () => db.customers,
  saveClient(c, contacts) {
    let saved = c;
    commit((d) => {
      const isNew = !c.CustId;
      saved = stamp({ ...c, CustId: c.CustId || maxId(d.customers, 'CustId') + 1 }, isNew);
      upsert(d.customers, saved, 'CustId');
      if (contacts) {
        let next = maxId(d.contacts, 'ContId');
        d.contacts = d.contacts.filter((x) => x.fkCustId !== saved.CustId);
        contacts.forEach((ct, i) => {
          const isNewC = !ct.ContId || ct.ContId < 0;
          d.contacts.push(stamp({ ...ct, ContId: isNewC ? ++next : ct.ContId, fkCustId: saved.CustId, cpkSrno: i + 1 }, isNewC));
        });
      }
    });
    return saved;
  },
  getContacts: (custId) => db.contacts.filter((c) => c.fkCustId === custId),
  saveContact(c) {
    let saved = c;
    commit((d) => {
      const isNew = !c.ContId;
      saved = stamp({ ...c, ContId: c.ContId || maxId(d.contacts, 'ContId') + 1 }, isNew);
      if (saved.DefaultFlg === 'Y') d.contacts.forEach((x) => x.fkCustId === saved.fkCustId && (x.DefaultFlg = 'N'));
      upsert(d.contacts, saved, 'ContId');
    });
    return saved;
  },
  getProjects: () => db.projects,
  saveProject(p) {
    let saved = p;
    commit((d) => {
      const isNew = !p.ProjId;
      saved = stamp({ ...p, ProjId: p.ProjId || maxId(d.projects, 'ProjId') + 1, fkProjStatusId: mktToDesktop(p.MktStatus), ...entryFlags(p.MktStatus) }, isNew);
      upsert(d.projects, saved, 'ProjId');
    });
    return saved;
  },
  getEnquiries: () => db.enquiries,
  saveEnquiry(e) {
    let saved = e;
    commit((d) => {
      const isNew = !e.EnquiryId;
      if (isNew) d.seq.enq += 1;
      saved = stamp({ ...e, EnquiryId: e.EnquiryId || maxId(d.enquiries, 'EnquiryId') + 1, EnqNo: isNew ? `ENQ/${fy()}/${String(d.seq.enq).padStart(4, '0')}` : e.EnqNo }, isNew);
      upsert(d.enquiries, saved, 'EnquiryId');
    });
    return saved;
  },
  getTimeline: (id) => db.interactions.filter((i) => i.fkEnquiryId === id).sort((a, b) => a.InteractionDate.localeCompare(b.InteractionDate)),
  addInteraction(i) {
    let saved = i as EnquiryInteraction;
    commit((d) => {
      saved = { fkCorrectsId: null, CorrectedFlg: 'N', fkUserId: CURRENT_USER_ID, InteractionDate: now(), ...i, Subject: i.Subject ?? '', InteractionId: maxId(d.interactions, 'InteractionId') + 1 } as EnquiryInteraction;
      d.interactions.push(saved);
      if (saved.fkCorrectsId) {
        const o = d.interactions.find((x) => x.InteractionId === saved.fkCorrectsId);
        if (o) o.CorrectedFlg = 'Y';
      }
      const e = d.enquiries.find((x) => x.EnquiryId === saved.fkEnquiryId);
      if (e) e.LastActivityDate = saved.InteractionDate;
    });
    return saved;
  },
  setDeliveryStatus(id, s) {
    commit((d) => {
      const x = d.interactions.find((r) => r.InteractionId === id);
      if (x) x.DeliveryStatus = s;
    });
  },
  setNegotiationApproval(id, s) {
    commit((d) => {
      const x = d.interactions.find((r) => r.InteractionId === id);
      if (x) x.NegApprovalStatus = s;
    });
  },
  getQuotes: (id) => db.quotes.filter((q) => q.fkEnquiryId === id).sort((a, b) => a.VersionNo - b.VersionNo),
  saveQuote(q) {
    let saved = q;
    commit((d) => {
      const isNew = !q.QuoteId;
      let detId = d.quotes.flatMap((x) => x.Lines).reduce((m, l) => Math.max(m, l.QuoteDetId), 0);
      const quoteNo = isNew && q.VersionNo === 1 && !d.quotes.some((x) => x.QuoteNo === q.QuoteNo) ? q.QuoteNo : q.QuoteNo;
      if (isNew && q.VersionNo === 1) {
        const n = Number(quoteNo.split('/').pop());
        if (n > d.seq.quote) d.seq.quote = n;
      }
      saved = stamp({ ...q, QuoteNo: quoteNo, QuoteId: q.QuoteId || maxId(d.quotes, 'QuoteId') + 1, Lines: q.Lines.map((l) => ({ ...l, QuoteDetId: l.QuoteDetId > 0 ? l.QuoteDetId : ++detId })) }, isNew);
      upsert(d.quotes, saved, 'QuoteId');
    });
    return saved;
  },
  nextEnqNo: () => `ENQ/${fy()}/${String(db.seq.enq + 1).padStart(4, '0')}`,
  nextQuoteNo: () => `QT/${fy()}/${String(db.seq.quote + 1).padStart(4, '0')}`,
  addLookup(k, v) {
    if (!v.trim() || db.lookups[k].includes(v.trim())) return;
    commit((d) => {
      d.lookups[k].push(v.trim());
    });
  },
  reset() {
    localStorage.removeItem(KEY);
    db = seed();
    listeners.forEach((l) => l());
  },
};

export const quoteTotals = (lines: QuoteDet[], discount: number) => {
  const SubTotal = lines.reduce((s, l) => s + (Number(l.Amount) || 0), 0);
  const TotalAmt = Math.max(0, SubTotal - (Number(discount) || 0));
  const pct = SubTotal ? ((Number(discount) || 0) / SubTotal) * 100 : 0;
  return { SubTotal, TotalAmt, pct };
};
export const calcLineAmount = lineAmt;
