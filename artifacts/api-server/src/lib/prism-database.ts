import sql, { type ConnectionPool, type Transaction } from "mssql";
import { getPrismSqlPool } from "./prism-sql";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function requirePrismPool(): ConnectionPool {
  const pool = getPrismSqlPool();
  if (!pool?.connected) {
    throw new ApiError(503, "The PRISM database connection is unavailable.");
  }
  return pool;
}

export async function assertPrbSchema(pool: ConnectionPool): Promise<void> {
  const objects = await pool.request().query<{ schemaReady: number }>(`
    SELECT CASE
      WHEN SCHEMA_ID(N'mkt') IS NOT NULL
       AND OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NOT NULL
       AND OBJECT_ID(N'mkt.PRB_WebLogin', N'U') IS NOT NULL
      THEN 1 ELSE 0 END AS [schemaReady]
  `);
  if (objects.recordset[0]?.schemaReady !== 1) {
    throw new ApiError(
      503,
      "The PRB_ database migration must be run by a Prism administrator before web access is enabled.",
    );
  }
  const version = await pool.request().query<{ schemaReady: number }>(`
    SELECT CASE WHEN EXISTS (
      SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 1
    ) THEN 1 ELSE 0 END AS [schemaReady]
  `);
  if (version.recordset[0]?.schemaReady !== 1) {
    throw new ApiError(
      503,
      "The PRB_ database migration must be run by a Prism administrator before web access is enabled.",
    );
  }
}

export async function nextPrbId(
  transaction: Transaction,
  counterName: string,
): Promise<number> {
  const result = await transaction
    .request()
    .input("CounterName", sql.NVarChar(80), counterName)
    .query<{ LastId: string | number }>(`
      UPDATE [mkt].[PRB_IdCounter] WITH (UPDLOCK, ROWLOCK)
      SET [LastId] = [LastId] + 1,
          [ModifiedAt] = SYSUTCDATETIME()
      OUTPUT INSERTED.[LastId]
      WHERE [CounterName] = @CounterName
    `);
  const rawId = result.recordset[0]?.LastId;
  if (rawId === undefined) {
    throw new ApiError(503, `The PRB_ counter "${counterName}" is not seeded.`);
  }
  return Number(rawId);
}

export async function insertPrbAudit(
  transaction: Transaction,
  values: {
    userId: number;
    tableName: string;
    recordId: string;
    action: "INSERT" | "UPDATE" | "DELETE";
    oldValue?: string | null;
    newValue?: string | null;
  },
): Promise<void> {
  const logId = await nextPrbId(transaction, "AuditLog");
  await transaction
    .request()
    .input("LogId", sql.BigInt, logId)
    .input("LogDate", sql.DateTime2(3), new Date())
    .input("UserId", sql.BigInt, values.userId)
    .input("TableName", sql.NVarChar(128), values.tableName)
    .input("RecordId", sql.NVarChar(128), values.recordId)
    .input("Action", sql.NVarChar(12), values.action)
    .input("OldValue", sql.NVarChar(sql.MAX), values.oldValue ?? null)
    .input("NewValue", sql.NVarChar(sql.MAX), values.newValue ?? null)
    .query(`
      INSERT INTO [mkt].[PRB_AuditLog]
        ([LogId], [LogDate], [fkUserId], [TableName], [RecordId], [Action], [OldValue], [NewValue])
      VALUES
        (@LogId, @LogDate, @UserId, @TableName, @RecordId, @Action, @OldValue, @NewValue)
    `);
}
