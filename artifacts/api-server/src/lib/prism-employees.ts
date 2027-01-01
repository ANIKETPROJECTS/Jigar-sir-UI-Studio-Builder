import sql from "mssql";
import { ApiError, requirePrismPool } from "./prism-database";

export function canUserSelfAssignProject(
  userId: number,
  currentAssigneeId: number | null,
  requestedAssigneeId: number | null,
  projectStatus: string,
): boolean {
  return currentAssigneeId === null
    && requestedAssigneeId === userId
    && ["Discussion", "Project Approved", "Work In Progress"].includes(projectStatus);
}

export function assertEmployeeOwner(ownerId: number, actorId: number): void {
  if (ownerId !== actorId) {
    throw new ApiError(403, "You can only manage employees you created.");
  }
}

export function canAccessProject(
  userId: number,
  creatorUserId: number,
  assignedUserId: number | null,
): boolean {
  return creatorUserId === userId || assignedUserId === userId;
}

export function canManageProjectAssignment(
  userId: number,
  assignedByUserId: number,
  assignedUserId: number,
): boolean {
  return assignedByUserId === userId || assignedUserId === userId;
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

export async function employeeProfileFieldsInstalled(): Promise<boolean> {
  const result = await requirePrismPool().request().query<{
    fieldsReady: number;
    versionReady: number;
  }>(`
    SELECT CASE WHEN COL_LENGTH(N'mkt.Employee', N'ShortName') IS NOT NULL
                     AND COL_LENGTH(N'mkt.Employee', N'Email') IS NOT NULL
                THEN 1 ELSE 0 END AS fieldsReady,
           CASE WHEN EXISTS (
             SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=29
           ) THEN 1 ELSE 0 END AS versionReady
  `);
  const state = result.recordset[0];
  if (state?.fieldsReady !== state?.versionReady) {
    throw new ApiError(503, "Employee profile fields are incomplete. A database administrator must review migration 029.");
  }
  return state?.fieldsReady === 1;
}

export async function projectEmployeeAssignmentsInstalled(): Promise<boolean> {
  const result = await requirePrismPool().request().query<{ tableReady: number; versionReady: number }>(`
    SELECT CASE WHEN OBJECT_ID(N'mkt.PRB_ProjectEmployee', N'U') IS NULL THEN 0 ELSE 1 END AS tableReady,
           CASE WHEN EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 7) THEN 1 ELSE 0 END AS versionReady
  `);
  const state = result.recordset[0];
  if (state?.tableReady !== state?.versionReady) {
    throw new ApiError(503, "Project assignments are incomplete. A database administrator must repair migration 007 before continuing.");
  }
  return state?.tableReady === 1;
}
