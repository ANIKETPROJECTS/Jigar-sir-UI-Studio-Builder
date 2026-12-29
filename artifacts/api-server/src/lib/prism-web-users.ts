import sql from "mssql";
import type { AuthUser } from "@workspace/api-zod";
import { requirePrismPool } from "./prism-database";
import { resolveCompany } from "./prism-company";

export async function webUserManagementInstalled(): Promise<boolean> {
  const pool = requirePrismPool();
  const objects = await pool.request().query<{ installed: number }>(`
    SELECT CASE
      WHEN OBJECT_ID(N'dbo.mUser', N'U') IS NOT NULL
       AND OBJECT_ID(N'mkt.PRB_WebLogin', N'U') IS NOT NULL
       AND OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NOT NULL
      THEN 1 ELSE 0 END AS installed
  `);
  if (objects.recordset[0]?.installed !== 1) return false;
  const version = await pool.request().query<{ installed: number }>(`
    SELECT CASE WHEN EXISTS (
      SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 17
    ) THEN 1 ELSE 0 END AS installed
  `);
  return version.recordset[0]?.installed === 1;
}

export async function loadCurrentWebUser(id: number, companyId?: number): Promise<AuthUser | null> {
  const pool = requirePrismPool();
  const installed = await webUserManagementInstalled();
  if (!installed) return null;
  const result = await pool.request().input("id", sql.BigInt, id).query<{
    UserId: number; UserName: string; UserLoginId: string; AdminFlg: string;
  }>(`
    SELECT prismUser.pkUserId AS UserId, prismUser.UserName, prismUser.UserLoginId, prismUser.AdminFlg
    FROM dbo.mUser AS prismUser
    WHERE prismUser.pkUserId = @id AND prismUser.Active = 'Y'
      AND EXISTS (
        SELECT 1 FROM mkt.PRB_WebLogin AS login
        WHERE login.fkLoginUserId = prismUser.pkUserId
          AND login.ActiveFlg = 'Y'
      )
  `);
  const row = result.recordset[0];
  if (!row) return null;
  const company = await resolveCompany(id, companyId);
  if (company === null) return null;
  const admin = row.AdminFlg.trim().toUpperCase() === "Y";
  return {
    UserId: Number(row.UserId), UserName: row.UserName.trim(),
    UserLoginId: row.UserLoginId.trim(), AdminFlg: admin ? "Y" : "N",
    Role: admin ? "Admin" : "Marketing Executive", CompanyId: company,
  };
}
