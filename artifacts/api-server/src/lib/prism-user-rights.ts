import { ApiError, requirePrismPool } from "./prism-database";

export async function consolidatedUserRightsInstalled(): Promise<boolean> {
  const result = await requirePrismPool().request().query<{ ready: number }>(`
    SELECT CASE
      WHEN COL_LENGTH(N'mkt.PRB_UserRights', N'ActionCode') IS NOT NULL
       AND EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=23)
      THEN 1 ELSE 0
    END AS ready
  `);
  return result.recordset[0]?.ready === 1;
}

export async function requireConsolidatedUserRights(): Promise<void> {
  if (!(await consolidatedUserRightsInstalled())) {
    throw new ApiError(503, "Run permissions migration 023 before using this application version.");
  }
}
