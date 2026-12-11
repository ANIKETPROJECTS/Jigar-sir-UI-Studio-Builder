import { ApiError, requirePrismPool } from "./prism-database";

export async function webClientStorageInstalled(): Promise<boolean> {
  const result = await requirePrismPool().request().query<{ installed: number }>(`
    SELECT CASE
      WHEN OBJECT_ID(N'mkt.PRB_WebClient', N'U') IS NOT NULL
       AND OBJECT_ID(N'mkt.PRB_WebContact', N'U') IS NOT NULL
       AND OBJECT_ID(N'mkt.PRB_WebClientContact', N'U') IS NOT NULL
      THEN 1 ELSE 0 END AS installed
  `);
  return result.recordset[0]?.installed === 1;
}

export async function assertWebClientStorageInstalled(): Promise<void> {
  if (!(await webClientStorageInstalled())) {
    throw new ApiError(
      503,
      "Independent web-user client storage is not installed. A Prism administrator must run migration 004_prb_web_clients.sql.",
    );
  }
}
