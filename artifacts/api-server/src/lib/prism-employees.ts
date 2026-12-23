import sql from "mssql";
import { ApiError, requirePrismPool } from "./prism-database";

const sharedEmployeeMenus = new Set(["clients", "contacts", "projects"]);

export type EmployeeMenuScope = "own" | "all";

export function resolveEmployeeMenuScope(
  isAdmin: boolean,
  isEmployee: boolean,
  menuCode: string,
): EmployeeMenuScope {
  return isAdmin || (isEmployee && sharedEmployeeMenus.has(menuCode)) ? "all" : "own";
}

export function canEmployeeSelfAssignProject(
  userId: number,
  currentAssigneeId: number | null,
  requestedAssigneeId: number | null,
  projectStatus: string,
): boolean {
  return currentAssigneeId === null
    && requestedAssigneeId === userId
    && ["Discussion", "Project Approved", "Work In Progress"].includes(projectStatus);
}

export function canEmployeeAssignProjectToTeammate(
  actorOwnerAdminId: number | null,
  targetOwnerAdminId: number | null,
  targetIsActive: boolean,
): boolean {
  return actorOwnerAdminId !== null
    && targetIsActive
    && targetOwnerAdminId === actorOwnerAdminId;
}

export function employeeOwnsWorkspaceEnquiry(
  userId: number,
  enquiryOwnerUserId: number,
): boolean {
  return enquiryOwnerUserId === userId;
}

export function assertEmployeeOwner(ownerId: number, actorId: number): void {
  if (ownerId !== actorId) {
    throw new ApiError(403, "You can only manage employees you created.");
  }
}

// Used only by own-scoped non-employee records; active employees receive
// company-wide client/project menu scope and are filtered by company instead.
export function canAccessProject(
  userId: number,
  isAdmin: boolean,
  creatorUserId: number,
  assignedEmployeeUserId: number | null,
): boolean {
  return isAdmin || creatorUserId === userId || assignedEmployeeUserId === userId;
}

// This is an assignment check for Workspace ownership and related workflows,
// not the employee's project-list visibility rule.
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
  employeeOwnerAdminUserId?: number | null,
): boolean {
  return isAdmin
    ? assignedByAdminUserId === userId || employeeOwnerAdminUserId === userId
    : false;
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

export async function activeEmployeeProfile(
  userId: number,
): Promise<{ ownerAdminUserId: number } | null> {
  if (!(await employeeStorageInstalled())) return null;
  const result = await requirePrismPool().request()
    .input("UserId", sql.BigInt, userId)
    .query<{ OwnerAdminUserId: number }>(`
      SELECT OwnerAdminUserId
      FROM mkt.Employee
      WHERE WebUserId=@UserId AND ArchivedFlg='N'
    `);
  const row = result.recordset[0];
  return row ? { ownerAdminUserId: Number(row.OwnerAdminUserId) } : null;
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
