import sql from "mssql";
import type { AuthUser } from "@workspace/api-zod";
import { requirePrismPool } from "./prism-database";

export async function webUserManagementInstalled(): Promise<boolean> {
  const r = await requirePrismPool().request().query<{ installed: number }>(
    "SELECT CASE WHEN OBJECT_ID(N'mkt.PRB_WebUser', N'U') IS NULL THEN 0 ELSE 1 END AS installed",
  );
  return r.recordset[0]?.installed === 1;
}

export async function loadCurrentWebUser(id: number): Promise<AuthUser | null> {
  const pool = requirePrismPool();
  const installed = await webUserManagementInstalled();
  const result = await pool.request().input("id", sql.BigInt, id).query<{
    UserId: number; UserName: string; UserLoginId: string; AdminFlg: string;
  }>(installed ? `
    SELECT WebUserId AS UserId, DisplayName AS UserName, LoginId AS UserLoginId, AdminFlg
    FROM mkt.PRB_WebUser WHERE WebUserId = @id AND ActiveFlg = 'Y'
  ` : `
    SELECT pkUserId AS UserId, UserName, UserLoginId, AdminFlg
    FROM dbo.mUser WHERE pkUserId = @id AND Active = 'Y'
  `);
  const row = result.recordset[0];
  if (!row) return null;
  const admin = row.AdminFlg.trim().toUpperCase() === "Y";
  return {
    UserId: Number(row.UserId), UserName: row.UserName.trim(),
    UserLoginId: row.UserLoginId.trim(), AdminFlg: admin ? "Y" : "N",
    Role: admin ? "Admin" : "Marketing Executive",
  };
}
