import { test } from "node:test";
import assert from "node:assert/strict";
import {
  getArchiveCompanyScopeSql,
  getArchivePurgeSql,
  getDesktopBookingBlockerSql,
} from "../src/lib/prism-archive-purge";

const entityTypes = ["client", "contact", "project", "enquiry", "quote"] as const;

test("permanent-delete cascades never delete desktop booking or challan tables", () => {
  for (const entityType of entityTypes) {
    const sql = getArchivePurgeSql(entityType);
    assert.doesNotMatch(sql, /DELETE\s+(?:FROM\s+)?dbo\.tBooking_/i);
    assert.doesNotMatch(sql, /DELETE\s+(?:FROM\s+)?dbo\.tChallan_/i);
  }
});

test("client, contact, project, and enquiry purges check live and historical bookings", () => {
  for (const entityType of ["client", "contact", "project", "enquiry"] as const) {
    const sql = getDesktopBookingBlockerSql(entityType);
    assert.match(sql, /tBooking_Main/);
    assert.match(sql, /tBooking_Main_AT/);
    assert.match(sql, /UPDLOCK, HOLDLOCK/);
  }
});

test("client purge preserves and blocks on existing challans", () => {
  const sql = getDesktopBookingBlockerSql("client");
  assert.match(sql, /tChallan_Main/);
  assert.match(sql, /fkCustId=@id/);
  assert.doesNotMatch(sql, /DELETE\s+(?:FROM\s+)?dbo\.tChallan_/i);
});

test("quote purge does not query unrelated desktop bookings", () => {
  const sql = getDesktopBookingBlockerSql("quote");
  assert.match(sql, /SELECT CAST\(0 AS bit\) AS blocked/);
  assert.doesNotMatch(sql, /tBooking_|tChallan_/);
});

test("company-isolated purges verify ownership of connected records", () => {
  for (const entityType of entityTypes) {
    const sql = getArchiveCompanyScopeSql(entityType);
    assert.match(sql, /PRB_CompanyRecord/);
    assert.match(sql, /@companyId/);
  }
});
