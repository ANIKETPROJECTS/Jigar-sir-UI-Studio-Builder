import type { ConnectionPool, Transaction } from "mssql";
import { ApiError } from "./prism-database";

export function validateProjectPersistence(
  isNew: boolean,
  existingPreProject: boolean,
  status: string,
  converting: boolean,
  enquiryId: number | null,
): void {
  if (isNew && status !== "Discussion" && !converting) {
    throw new ApiError(409, "Use the enquiry conversion form to create a confirmed project.");
  }
  if (converting && (status !== "Project Approved" || enquiryId === null)) {
    throw new ApiError(400, "A confirmed conversion must reference its enquiry.");
  }
  if (existingPreProject && status !== "Discussion" && !converting) {
    throw new ApiError(409, "Use the conversion form to confirm this pre-project.");
  }
}

/** Fail closed when the pre-project schema has not been installed. */
export async function preProjectStorageInstalled(
  connection: ConnectionPool | Transaction,
): Promise<boolean> {
  const result = await connection.request().query<{ ready: number }>(`
    SELECT CASE WHEN OBJECT_ID(N'mkt.PRB_PreProject', N'U') IS NOT NULL
      AND OBJECT_ID(N'mkt.PRB_PreProjectEmployee', N'U') IS NOT NULL
      AND EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 8)
      THEN 1 ELSE 0 END AS ready
  `);
  return result.recordset[0]?.ready === 1;
}

export async function requirePreProjectStorage(connection: ConnectionPool | Transaction): Promise<void> {
  if (!(await preProjectStorageInstalled(connection))) {
    throw new ApiError(503, "Pre-project storage is not installed. Ask your database administrator to install the completed migration.");
  }
}
