import { strict as assert } from "node:assert";
import { test } from "node:test";
import sql from "mssql";
import { GetPrismBootstrapResponse } from "@workspace/api-zod";
import { loadPrismSnapshot } from "../src/lib/prism-repository";

// Read-only integration test. Uses the already-running development SSH tunnel.
test("an active administrator's workspace snapshot loads from Prism", async () => {
  const pool = await new sql.ConnectionPool({
    server: "127.0.0.1",
    port: 11433,
    user: process.env.PRISM_SQL_USER ?? "Aniket",
    password: process.env.PRISM_SQL_PASSWORD,
    database: process.env.PRISM_SQL_DATABASE ?? "Prism",
    connectionTimeout: 15_000,
    requestTimeout: 20_000,
    options: { encrypt: true, trustServerCertificate: true, enableArithAbort: true },
  }).connect();
  (globalThis as typeof globalThis & { __prismReadonlyPool?: sql.ConnectionPool }).__prismReadonlyPool = pool;
  try {
    const company = await pool.request().query<{ CompanyId: number }>(
      "SELECT pkCompId AS CompanyId FROM dbo.mCompany WHERE Active='Y'",
    );
    assert.equal(company.recordset.length, 1, "This pre-migration check requires one active company.");
    const admin = await pool.request().query<{ UserId: number; UserName: string; UserLoginId: string }>(`
      SELECT TOP (1) WebUserId AS UserId, DisplayName AS UserName, LoginId AS UserLoginId
      FROM mkt.PRB_WebUser WHERE AdminFlg='Y' AND ActiveFlg='Y' ORDER BY WebUserId
    `);
    assert.ok(admin.recordset[0], "An active administrator is required for this read-only check.");
    const row = admin.recordset[0]!;
    const snapshot = await loadPrismSnapshot({
      ...row, UserId: Number(row.UserId), Role: "Admin", AdminFlg: "Y",
      CompanyId: Number(company.recordset[0]!.CompanyId),
    });
    assert.ok(GetPrismBootstrapResponse.parse(snapshot));
    assert.ok(snapshot.companyInfo.name.trim(), "The quote PDF needs the selected company's legal/display name.");
    assert.equal(snapshot.companyInfo.gst, snapshot.companyGst ?? "");
  } finally {
    await pool.close();
    delete (globalThis as typeof globalThis & { __prismReadonlyPool?: sql.ConnectionPool }).__prismReadonlyPool;
  }
});
