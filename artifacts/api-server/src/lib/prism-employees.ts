import { ApiError, requirePrismPool } from "./prism-database";

export function assertEmployeeOwner(ownerId: number, actorId: number): void {
  if (ownerId !== actorId) {
    throw new ApiError(403, "You can only manage employees you created.");
  }
}

export function canAccessProject(
  userId: number,
  isAdmin: boolean,
  creatorUserId: number,
  assignedEmployeeUserId: number | null,
): boolean {
  return isAdmin || creatorUserId === userId || assignedEmployeeUserId === userId;
}

export function canEmployeeAccessAssignedProject(
  userId: number,
  assignedEmployeeUserId: number | null,
): boolean {
  return assignedEmployeeUserId === userId;
}

export function canManageProjectEmployeeAssignment(
  userId: number,
  isAdmin: boolean,
  assignedByAdminUserId: number,
  assignedEmployeeUserId: number,
): boolean {
  return isAdmin
    ? assignedByAdminUserId === userId
    : assignedEmployeeUserId === userId;
}

export async function employeeStorageInstalled(): Promise<boolean> {
  const result = await requirePrismPool().request().query<{ tableReady: number; versionReady: number }>(`
    SELECT CASE WHEN OBJECT_ID(N'mkt.Employee', N'U') IS NULL THEN 0 ELSE 1 END AS tableReady,
           CASE WHEN EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 6) THEN 1 ELSE 0 END AS versionReady
  `);
  const state = result.recordset[0];
  if (state?.tableReady !== state?.versionReady) {
    throw new ApiError(503, "Employee storage is incomplete. A database administrator must repair migration 006 before continuing.");
  }
  return state?.tableReady === 1;
}

export async function projectEmployeeAssignmentsInstalled(): Promise<boolean> {
  const result = await requirePrismPool().request().query<{ tableReady: number; versionReady: number }>(`
    SELECT CASE WHEN OBJECT_ID(N'mkt.PRB_ProjectEmployee', N'U') IS NULL THEN 0 ELSE 1 END AS tableReady,
           CASE WHEN EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 7) THEN 1 ELSE 0 END AS versionReady
  `);
  const state = result.recordset[0];
  if (state?.tableReady !== state?.versionReady) {
    throw new ApiError(503, "Project employee assignments are incomplete. A database administrator must repair migration 007 before continuing.");
  }
  return state?.tableReady === 1;
}
