import sql from "mssql";
import { loadRuntimeEnvironment } from "../lib/runtime-config";
import { formatAuditValueText } from "../lib/prism-audit-display";

loadRuntimeEnvironment();

type AuditRow = {
  LogId: number | string;
  OldValue: string | null;
  NewValue: string | null;
};

async function main(): Promise<void> {
  const { getPrismSqlPool, startPrismSql, stopPrismSql } = await import("../lib/prism-sql");
  await startPrismSql();

  try {
    const pool = getPrismSqlPool();
    if (!pool) throw new Error("The SQL Server connection pool is unavailable.");

    const schema = await pool.request().query<{ ready: number; databaseName: string }>(`
      SELECT DB_NAME() AS databaseName,
        CASE WHEN EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=28)
          AND COL_LENGTH(N'mkt.PRB_AuditLog', N'OldValueText') IS NOT NULL
          AND COL_LENGTH(N'mkt.PRB_AuditLog', N'NewValueText') IS NOT NULL
          THEN 1 ELSE 0 END AS ready
    `);
    if (schema.recordset[0]?.ready !== 1) {
      throw new Error("Run migration 028 before backfilling audit display values.");
    }

    let updatedRows = 0;
    let afterLogId: number | string = 0;
    while (true) {
      const batch: { recordset: AuditRow[] } = await pool.request()
        .input("AfterLogId", sql.BigInt, afterLogId)
        .query<AuditRow>(`
          SELECT TOP (200) [LogId], [OldValue], [NewValue]
          FROM [mkt].[PRB_AuditLog]
          WHERE [LogId] > @AfterLogId
            AND (([OldValue] IS NOT NULL AND [OldValueText] IS NULL)
              OR ([NewValue] IS NOT NULL AND [NewValueText] IS NULL))
          ORDER BY [LogId]
        `);
      if (batch.recordset.length === 0) break;
      afterLogId = batch.recordset[batch.recordset.length - 1]!.LogId;

      for (const row of batch.recordset) {
        const result = await pool.request()
          .input("LogId", sql.BigInt, row.LogId)
          .input("OldValueText", sql.NVarChar(sql.MAX), formatAuditValueText(row.OldValue))
          .input("NewValueText", sql.NVarChar(sql.MAX), formatAuditValueText(row.NewValue))
          .query(`
            UPDATE [mkt].[PRB_AuditLog]
            SET [OldValueText] = CASE WHEN [OldValueText] IS NULL THEN @OldValueText ELSE [OldValueText] END,
                [NewValueText] = CASE WHEN [NewValueText] IS NULL THEN @NewValueText ELSE [NewValueText] END
            WHERE [LogId] = @LogId
              AND (([OldValue] IS NOT NULL AND [OldValueText] IS NULL)
                OR ([NewValue] IS NOT NULL AND [NewValueText] IS NULL))
          `);
        updatedRows += result.rowsAffected[0] ?? 0;
      }
    }

    console.log(`Backfilled readable values for ${updatedRows} audit rows in ${schema.recordset[0]?.databaseName}.`);
  } finally {
    await stopPrismSql();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Audit display-value backfill failed.");
  process.exitCode = 1;
});
