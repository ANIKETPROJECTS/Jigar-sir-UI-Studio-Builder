import sql from "mssql";
import type { Transaction } from "mssql";
import { ApiError, requirePrismPool } from "./prism-database";

export type CompanyRecordType = "client" | "contact" | "project" | "enquiry" | "quote" | "interaction";

export async function listCompanies(): Promise<Array<{ id: number; name: string }>> {
  const result = await requirePrismPool().request().query<{ id: number; name: string }>(
    "SELECT pkCompId AS id, CompName AS name FROM dbo.mCompany WHERE Active='Y' ORDER BY CompName, pkCompId",
  );
  return result.recordset.map(row => ({ id: Number(row.id), name: row.name.trim() }));
}

export async function companyIsolationInstalled(): Promise<boolean> {
  const result = await requirePrismPool().request().query<{ marker: number; objects: number }>(`
    SELECT CASE WHEN EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=12) THEN 1 ELSE 0 END AS marker,
      CASE WHEN OBJECT_ID(N'mkt.PRB_CompanyMembership', N'U') IS NULL THEN 0 ELSE 1 END
      + CASE WHEN OBJECT_ID(N'mkt.PRB_CompanyRecord', N'U') IS NULL THEN 0 ELSE 1 END
      + CASE WHEN OBJECT_ID(N'mkt.PRB_CompanyLookup', N'U') IS NULL THEN 0 ELSE 1 END
      + CASE WHEN OBJECT_ID(N'mkt.PRB_CompanyAudit', N'U') IS NULL THEN 0 ELSE 1 END AS objects
  `);
  const state = result.recordset[0];
  if (state?.marker === 1 && state.objects === 4) return true;
  if (state?.marker !== 0 || state.objects !== 0)
    throw new ApiError(503, "Company isolation is incomplete. Ask a database administrator to repair migration 012.");
  return false;
}

// Before migration, only the existing single-company setup is safe to use.
export async function resolveCompany(userId: number, requestedId?: number): Promise<number | null> {
  const companies = await listCompanies();
  const installed = await companyIsolationInstalled();
  if (!installed) {
    const total = await requirePrismPool().request().query<{ count: number }>("SELECT COUNT_BIG(*) AS count FROM dbo.mCompany");
    if (Number(total.recordset[0]?.count) !== 1 || companies.length !== 1)
      throw new ApiError(503, "Company isolation must be installed before using multiple companies.");
    return requestedId === undefined || requestedId === companies[0]!.id ? companies[0]!.id : null;
  }
  if (!requestedId || !companies.some(company => company.id === requestedId)) return null;
  const membership = await requirePrismPool().request()
    .input("userId", sql.BigInt, userId)
    .input("companyId", sql.BigInt, requestedId)
    .query<{ found: number }>(`
      SELECT TOP (1) 1 AS found FROM mkt.PRB_CompanyMembership
      WHERE fkWebUserId=@userId AND fkCompanyId=@companyId
    `);
  return membership.recordset.length ? requestedId : null;
}

export async function assertCompanyRecord(
  transaction: Transaction,
  companyId: number,
  type: CompanyRecordType,
  id: number | null | undefined,
): Promise<void> {
  if (id === null || id === undefined || id === 0 || id === -1) return;
  const record = await transaction.request()
    .input("companyId", sql.BigInt, companyId)
    .input("type", sql.NVarChar(24), type)
    .input("id", sql.BigInt, id)
    .query<{ found: number }>(`
      SELECT TOP (1) 1 AS found FROM mkt.PRB_CompanyRecord WITH (UPDLOCK, HOLDLOCK)
      WHERE fkCompanyId=@companyId AND EntityType=@type AND EntityId=@id
    `);
  if (!record.recordset.length) throw new ApiError(404, "The requested record is not available in this company.");
}

export async function registerCompanyRecord(
  transaction: Transaction,
  companyId: number,
  type: CompanyRecordType,
  id: number,
): Promise<void> {
  await transaction.request()
    .input("companyId", sql.BigInt, companyId)
    .input("type", sql.NVarChar(24), type)
    .input("id", sql.BigInt, id)
    .query(`
      INSERT INTO mkt.PRB_CompanyRecord (fkCompanyId, EntityType, EntityId)
      VALUES (@companyId, @type, @id)
    `);
}

export async function assertCompanyMember(transaction: Transaction, companyId: number, id: number | null | undefined): Promise<void> {
  if (!id) return;
  const result = await transaction.request().input("companyId", sql.BigInt, companyId).input("id", sql.BigInt, id)
    .query("SELECT 1 FROM mkt.PRB_CompanyMembership WITH (UPDLOCK, HOLDLOCK) WHERE fkCompanyId=@companyId AND fkWebUserId=@id");
  if (!result.recordset.length) throw new ApiError(404, "The selected user is not available in this company.");
}

export async function registerCompanyChildren(transaction: Transaction, companyId: number): Promise<void> {
  await transaction.request().input("companyId", sql.BigInt, companyId).query(`
    INSERT INTO mkt.PRB_CompanyRecord (EntityType, EntityId, fkCompanyId)
    SELECT children.EntityType, children.EntityId, @companyId
    FROM (
      SELECT N'contact' AS EntityType, cc.fkContId AS EntityId
      FROM dbo.mCustomer_Contact AS cc
      INNER JOIN mkt.PRB_CompanyRecord AS parent ON parent.EntityType=N'client' AND parent.EntityId=cc.cpkCustId AND parent.fkCompanyId=@companyId
      UNION
      SELECT N'contact', cc.fkWebContactId
      FROM mkt.PRB_WebClientContact AS cc
      INNER JOIN mkt.PRB_CompanyRecord AS parent ON parent.EntityType=N'client' AND parent.EntityId=cc.fkWebClientId AND parent.fkCompanyId=@companyId
      UNION
      SELECT N'interaction', i.pkInteractionId
      FROM mkt.PRB_EnquiryInteraction AS i
      INNER JOIN mkt.PRB_CompanyRecord AS parent ON parent.EntityType=N'enquiry' AND parent.EntityId=i.fkEnquiryId AND parent.fkCompanyId=@companyId
    ) AS children
    WHERE NOT EXISTS (
      SELECT 1 FROM mkt.PRB_CompanyRecord AS existing WITH (UPDLOCK, HOLDLOCK)
      WHERE existing.EntityType=children.EntityType AND existing.EntityId=children.EntityId
    );
  `);
}
