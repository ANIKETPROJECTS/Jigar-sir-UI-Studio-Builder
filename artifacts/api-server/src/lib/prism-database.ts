import sql, { type ConnectionPool, type Transaction } from "mssql";
import { getPrismSqlPool } from "./prism-sql";
import { formatAuditValueText } from "./prism-audit-display";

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
      "The PRB_ database migration must be run by a Prism database administrator before web access is enabled.",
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
      "The PRB_ database migration must be run by a Prism database administrator before web access is enabled.",
    );
  }
  const requiredStorage = await pool.request().query<{ schemaReady: number }>(`
    SELECT CASE
      WHEN EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=27)
       AND OBJECT_ID(N'dbo.VCComboData', N'U') IS NOT NULL
       AND OBJECT_ID(N'dbo.IdSerial', N'U') IS NOT NULL
       AND OBJECT_ID(N'mkt.PRB_IdCounter', N'U') IS NULL
       AND OBJECT_ID(N'mkt.PRB_CompanyAudit', N'U') IS NULL
       AND COL_LENGTH(N'mkt.PRB_AuditLog', N'fkCompanyId') IS NOT NULL
      THEN 1 ELSE 0 END AS [schemaReady]
  `);
  if (requiredStorage.recordset[0]?.schemaReady !== 1) {
    throw new ApiError(
      503,
      "PRISM database migration 027 must be run by a database administrator before web access is enabled.",
    );
  }
  const clientCodeRetired = await pool.request().query<{ schemaReady: number }>(`
    SELECT CASE
      WHEN EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=30)
       AND OBJECT_ID(N'mkt.PRB_Config', N'U') IS NULL
       AND COL_LENGTH(N'mkt.PRB_StatusMap', N'ClientCode') IS NULL
       AND COL_LENGTH(N'mkt.PRB_NumberSeries', N'ClientCode') IS NULL
       AND COL_LENGTH(N'mkt.PRB_UserRights', N'ClientCode') IS NULL
      THEN 1 ELSE 0 END AS [schemaReady]
  `);
  if (clientCodeRetired.recordset[0]?.schemaReady !== 1) {
    throw new ApiError(
      503,
      "PRISM database migration 030 must be run by a database administrator before this application version can be used.",
    );
  }
  const legacySerialFormat = await pool.request().query<{ schemaReady: number }>(`
    SELECT CASE
      WHEN EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=31)
       AND EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId=N'MPRB_ENQUIRY!PKENQUIRYID')
       AND EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId=N'MPRB_ENQUIRYINTERACTION!PKINTERACTIONID')
       AND EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId=N'MPRB_QUOTEMAIN!PKQUOTEID')
       AND EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId=N'MPRB_AUDITLOG!PKLOGID')
       AND NOT EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId IN (
         N'PRB!Enquiry', N'PRB!Interaction', N'PRB!Quote', N'PRB!AuditLog'
       ))
      THEN 1 ELSE 0 END AS [schemaReady]
  `);
  if (legacySerialFormat.recordset[0]?.schemaReady !== 1) {
    throw new ApiError(
      503,
      "PRISM database migration 031 must be run by a database administrator before this application version can be used.",
    );
  }
  const retiredSerialsRemoved = await pool.request().query<{ schemaReady: number }>(`
    SELECT CASE
      WHEN EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=32)
       AND NOT EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId IN (
         N'MPRB_MESSAGEOUT!PKMSGID', N'MPRB_WEBUSER!PKWEBUSERID'
       ))
      THEN 1 ELSE 0 END AS [schemaReady]
  `);
  if (retiredSerialsRemoved.recordset[0]?.schemaReady !== 1) {
    throw new ApiError(
      503,
      "PRISM database migration 032 must be run by a database administrator before this application version can be used.",
    );
  }
}

const prbSerialKeys = {
  Enquiry: "MPRB_ENQUIRY!PKENQUIRYID",
  Interaction: "MPRB_ENQUIRYINTERACTION!PKINTERACTIONID",
  Quote: "MPRB_QUOTEMAIN!PKQUOTEID",
  AuditLog: "MPRB_AUDITLOG!PKLOGID",
} as const;
type PrbCounterName = keyof typeof prbSerialKeys | "WebClient" | "WebContact";

export async function nextPrbId(
  transaction: Transaction,
  counterName: PrbCounterName,
): Promise<number> {
  const serialKey = prbSerialKeys[counterName as keyof typeof prbSerialKeys];
  if (!serialKey) {
    throw new ApiError(410, `The PRISM ${counterName} serial is retired.`);
  }
  const result = await transaction
    .request()
    .input("SerialKey", sql.VarChar(100), serialKey)
    .query<{ LastId: string | number }>(`
      UPDATE [dbo].[IdSerial] WITH (UPDLOCK, ROWLOCK)
      SET [LastId] = [LastId] + 1
      OUTPUT INSERTED.[LastId]
      WHERE [pkSerialId] = @SerialKey
    `);
  const rawId = result.recordset[0]?.LastId;
  if (rawId === undefined) {
    throw new ApiError(503, `The Prism ID serial "${serialKey}" is not seeded.`);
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
    entityType?: string;
    recordLabel?: string;
    oldRecordLabel?: string;
    summary?: string;
  },
): Promise<void> {
  const entityType = values.entityType ?? activityEntityFromTable(values.tableName);
  const verb = values.action === "INSERT"
    ? "Created"
    : values.action === "DELETE"
      ? "Permanently deleted"
      : "Updated";
  const entityName: Record<string, string> = {
    clients: "client",
    contacts: "contact",
    projects: "project",
    enquiries: "enquiry",
    quotes: "quote",
    interactions: "interaction",
    users: "user",
    lookups: "lookup value",
    archive: "archive record",
    authentication: "web login",
    other: "record",
  };
  const summary = values.summary ?? `${verb} ${entityName[entityType] ?? "record"} ${values.recordLabel ?? values.recordId}`;
  const withMetadata = (raw: string | null | undefined, label: string | undefined): string | null => {
    if (raw == null) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      parsed = { value: raw };
    }
    const payload: Record<string, unknown> = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? { ...(parsed as Record<string, unknown>) }
      : { value: parsed };
    payload.__activity = {
      entityType,
      recordLabel: label ?? values.recordLabel ?? values.recordId,
      summary,
    };
    return JSON.stringify(payload);
  };
  const logId = await nextPrbId(transaction, "AuditLog");
  const displayColumns = await transaction.request().query<{ ready: number }>(`
    SELECT CASE
      WHEN COL_LENGTH(N'mkt.PRB_AuditLog', N'OldValueText') IS NOT NULL
       AND COL_LENGTH(N'mkt.PRB_AuditLog', N'NewValueText') IS NOT NULL
      THEN 1 ELSE 0 END AS ready
  `);
  const hasDisplayColumns = displayColumns.recordset[0]?.ready === 1;
  const insertAuditSql = hasDisplayColumns
    ? `
      DECLARE @CompanyId bigint;
      SELECT @CompanyId=[fkCompId]
      FROM [dbo].[mUser]
      WHERE [pkUserId]=@UserId;

      IF @CompanyId IS NULL
        RAISERROR ('The audit actor does not have a company assignment.', 16, 1);

      INSERT INTO [mkt].[PRB_AuditLog]
        ([LogId], [LogDate], [fkUserId], [fkCompanyId], [TableName], [RecordId], [Action],
         [OldValue], [NewValue], [OldValueText], [NewValueText])
      VALUES
        (@LogId, @LogDate, @UserId, @CompanyId, @TableName, @RecordId, @Action,
         @OldValue, @NewValue, @OldValueText, @NewValueText)
    `
    : `
      DECLARE @CompanyId bigint;
      SELECT @CompanyId=[fkCompId]
      FROM [dbo].[mUser]
      WHERE [pkUserId]=@UserId;

      IF @CompanyId IS NULL
        RAISERROR ('The audit actor does not have a company assignment.', 16, 1);

      INSERT INTO [mkt].[PRB_AuditLog]
        ([LogId], [LogDate], [fkUserId], [fkCompanyId], [TableName], [RecordId], [Action], [OldValue], [NewValue])
      VALUES
        (@LogId, @LogDate, @UserId, @CompanyId, @TableName, @RecordId, @Action, @OldValue, @NewValue)
    `;
  await transaction.request()
    .input("LogId", sql.BigInt, logId)
    .input("LogDate", sql.DateTime2(3), new Date())
    .input("UserId", sql.BigInt, values.userId)
    .input("TableName", sql.NVarChar(128), values.tableName)
    .input("RecordId", sql.NVarChar(128), values.recordId)
    .input("Action", sql.NVarChar(12), values.action)
    .input("OldValue", sql.NVarChar(sql.MAX), withMetadata(values.oldValue, values.oldRecordLabel))
    .input("NewValue", sql.NVarChar(sql.MAX), withMetadata(values.newValue, values.recordLabel))
    .input("OldValueText", sql.NVarChar(sql.MAX), formatAuditValueText(values.oldValue))
    .input("NewValueText", sql.NVarChar(sql.MAX), formatAuditValueText(values.newValue))
    .query(insertAuditSql);
}

function activityEntityFromTable(tableName: string): string {
  const table = tableName.toLowerCase();
  if (table.startsWith("archive:")) return "archive";
  if (table.includes("webclient") || table.includes("mcustomer")) return "clients";
  if (table.includes("webcontact") || table.includes("mcontact")) return "contacts";
  if (table.includes("project")) return "projects";
  if (table.includes("quotemain") || table.includes("quotedet")) return "quotes";
  if (table.includes("enquiryinteraction")) return "interactions";
  if (table.includes("enquiry")) return "enquiries";
  if (table.includes("weblogin")) return "authentication";
  if (table.includes("webuser")) return "users";
  if (table.includes("lookup")) return "lookups";
  return "other";
}
