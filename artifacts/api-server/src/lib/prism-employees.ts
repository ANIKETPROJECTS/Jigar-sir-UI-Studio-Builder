import { ApiError, requirePrismPool } from "./prism-database";

export function assertEmployeeOwner(ownerId: number, actorId: number): void {
  if (ownerId !== actorId) {
    throw new ApiError(403, "You can only manage employees you created.");
  }
}

export async function employeeStorageInstalled(): Promise<boolean> {
  const result = await requirePrismPool().request().query<{ tableReady: number; versionReady: number }>(`
    SELECT CASE WHEN OBJECT_ID(N'mkt.Employee', N'U') IS NULL THEN 0 ELSE 1 END AS tableReady,
           CASE WHEN EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 6) THEN 1 ELSE 0 END AS versionReady
  `);
  const state = result.recordset[0];
  if (state?.tableReady !== state?.versionReady) {
    throw new ApiError(503, "Employee storage is incomplete. An administrator must repair migration 006 before continuing.");
  }
  return state?.tableReady === 1;
}
