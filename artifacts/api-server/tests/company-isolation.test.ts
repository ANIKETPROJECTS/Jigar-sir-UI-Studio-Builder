import { strict as assert } from "node:assert";
import { test } from "node:test";
import { filterCompanySnapshot } from "../src/lib/prism-company-policy";
import { assertCompanyCommand } from "../src/lib/prism-mutations";
import type { PrismBootstrap, PrismCommandInput } from "@workspace/api-zod";
import type { Transaction } from "mssql";

const owned = [
  { EntityType: "client", EntityId: 1 },
  { EntityType: "contact", EntityId: 2 },
  { EntityType: "project", EntityId: 3 },
  { EntityType: "enquiry", EntityId: 4 },
  { EntityType: "quote", EntityId: 5 },
  { EntityType: "interaction", EntityId: 6 },
];

test("company snapshot excludes other companies' users, records, credits and archive entries", () => {
  const snapshot = {
    users: [{ UserId: 10 }, { UserId: 20 }],
    customers: [{ CustId: 1 }, { CustId: 11 }],
    contacts: [{ ContId: 2, fkCustId: 1 }, { ContId: 12, fkCustId: 11 }],
    projects: [{ ProjId: 3, fkCustId: 1 }, { ProjId: 13, fkCustId: 11 }],
    enquiries: [{ EnquiryId: 4, fkCustId: 1 }, { EnquiryId: 14, fkCustId: 11 }],
    interactions: [{ InteractionId: 6, fkEnquiryId: 4 }, { InteractionId: 16, fkEnquiryId: 14 }],
    quotes: [{ QuoteId: 5, fkEnquiryId: 4 }, { QuoteId: 15, fkEnquiryId: 14 }],
    clientCredits: [{ CustId: 1 }, { CustId: 11 }],
    archiveItems: [{ EntityType: "client", EntityId: 1 }, { EntityType: "client", EntityId: 11 }],
    archivedKeys: ["client:1", "client:11"],
  } as unknown as PrismBootstrap;
  const result = filterCompanySnapshot(snapshot, owned, [10]);
  assert.deepEqual(result.users.map(x => x.UserId), [10]);
  assert.deepEqual(result.customers.map(x => x.CustId), [1]);
  assert.deepEqual(result.contacts.map(x => x.ContId), [2]);
  assert.deepEqual(result.projects.map(x => x.ProjId), [3]);
  assert.deepEqual(result.enquiries.map(x => x.EnquiryId), [4]);
  assert.deepEqual(result.interactions.map(x => x.InteractionId), [6]);
  assert.deepEqual(result.quotes.map(x => x.QuoteId), [5]);
  assert.deepEqual(result.clientCredits?.map(x => x.CustId), [1]);
  assert.deepEqual(result.archiveItems.map(x => x.EntityId), [1]);
  assert.deepEqual(result.archivedKeys, ["client:1"]);
});

function mockTransaction(): Transaction {
  return {
    request() {
      const values: Record<string, unknown> = {};
      return {
        input(name: string, _type: unknown, value: unknown) { values[name] = value; return this; },
        async query(statement: string) {
          const inCompany = values.companyId === 1;
          const allowed = statement.includes("PRB_CompanyMembership")
            ? inCompany && values.id === 10
            : inCompany && owned.some(row => row.EntityType === values.type && row.EntityId === values.id);
          return { recordset: allowed ? [{ found: 1 }] : [] };
        },
      };
    },
  } as unknown as Transaction;
}

const user = { UserId: 10, UserName: "User", UserLoginId: "user", AdminFlg: "Y", Role: "Admin", CompanyId: 1 } as const;
const command = (value: unknown) => value as PrismCommandInput;

test("commands reject cross-company records and user assignments", async () => {
  const tx = mockTransaction();
  await assertCompanyCommand(tx, user, command({ action: "updateQuoteStatus", QuoteId: 5 }));
  await assert.rejects(assertCompanyCommand(tx, user, command({ action: "updateQuoteStatus", QuoteId: 15 })), /not available in this company/);
  await assert.rejects(assertCompanyCommand(tx, user, command({
    action: "saveEnquiry", enquiry: { EnquiryId: 4, fkCustId: 11, fkContId: 2, fkProjId: 3, fkOwnerUserId: 10 },
  })), /not available in this company/);
  await assert.rejects(assertCompanyCommand(tx, user, command({
    action: "saveEnquiry", enquiry: { EnquiryId: 4, fkCustId: 1, fkContId: 2, fkProjId: 3, fkOwnerUserId: 20 },
  })), /selected user is not available/);
  await assert.rejects(assertCompanyCommand(tx, user, command({ action: "archiveRecord", EntityType: "quote", EntityId: 15, ParentId: 0 })), /not available in this company/);
  await assert.rejects(assertCompanyCommand(tx, user, command({ action: "appendInteraction", interaction: { fkEnquiryId: 14, fkQuoteId: null, fkCorrectsId: null } })), /not available in this company/);
});

test("cross-company references are denied for every record-changing path", async () => {
  const tx = mockTransaction();
  const invalidCommands = [
    { action: "saveClient", client: { CustId: 11, contacts: [] } },
    { action: "saveClient", client: { CustId: 1, contacts: [{ ContId: 12 }] } },
    { action: "saveProject", project: { ProjId: 13, fkCustId: 1, fkContId: 2, fkEnquiryId: 4, conversionQuoteId: null, Roles: [], fkInChargeUserId: 10, fkProjectInChargeUserId: null } },
    { action: "saveProject", project: { ProjId: 3, fkCustId: 1, fkContId: 2, fkEnquiryId: 4, conversionQuoteId: null, Roles: [{ fkContId: 12 }], fkInChargeUserId: 10, fkProjectInChargeUserId: null } },
    { action: "saveProject", project: { ProjId: 3, fkCustId: 1, fkContId: 2, fkEnquiryId: 4, conversionQuoteId: null, Roles: [], fkInChargeUserId: 20, fkProjectInChargeUserId: null } },
    { action: "saveQuote", quote: { QuoteId: 5, fkEnquiryId: 14 } },
    { action: "updateDeliveryStatus", InteractionId: 16 },
    { action: "updateNegotiationApproval", InteractionId: 16 },
    { action: "archiveRecord", EntityType: "client", EntityId: 11, ParentId: 0 },
  ];
  for (const input of invalidCommands) {
    await assert.rejects(assertCompanyCommand(tx, user, command(input)), /not available in this company/);
  }
});
