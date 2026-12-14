import { ApiError, requirePrismPool } from "./prism-database";

export async function webClientStorageInstalled(): Promise<boolean> {
  const pool = requirePrismPool();
  const objects = await pool.request().query<{ installed: number }>(`
    SELECT CASE
      WHEN OBJECT_ID(N'mkt.PRB_WebClient', N'U') IS NOT NULL
       AND OBJECT_ID(N'mkt.PRB_WebContact', N'U') IS NOT NULL
       AND OBJECT_ID(N'mkt.PRB_WebClientContact', N'U') IS NOT NULL
       AND OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NOT NULL
      THEN 1 ELSE 0 END AS installed
  `);
  if (objects.recordset[0]?.installed !== 1) return false;
  const version = await pool.request().query<{ installed: number }>(`
    SELECT CASE WHEN EXISTS (
      SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 4
    ) THEN 1 ELSE 0 END AS installed
  `);
  return version.recordset[0]?.installed === 1;
}

export async function assertWebClientStorageInstalled(): Promise<void> {
  if (!(await webClientStorageInstalled())) {
    throw new ApiError(
      503,
      "Independent web-user client storage (schema version 4) is not installed. A Prism database administrator must run migration 004_prb_web_clients.sql.",
    );
  }
}
