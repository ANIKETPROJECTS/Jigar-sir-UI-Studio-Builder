import { Router, type IRouter } from "express";
import sql from "mssql";
import {
  GetPrismActivityQueryParams,
  GetPrismActivityResponse,
} from "@workspace/api-zod";
import { getSessionUser, setNoStore } from "../lib/prism-auth";
import { ApiError, requirePrismPool } from "../lib/prism-database";
import { loadCurrentWebUser } from "../lib/prism-web-users";
import { logger } from "../lib/logger";
import { employeeStorageInstalled } from "../lib/prism-employees";
import { companyIsolationInstalled } from "../lib/prism-company";

const router: IRouter = Router();

const entityExpression = `CASE
  WHEN [TableName] LIKE N'Archive:%' THEN N'archive'
  WHEN [TableName] LIKE N'%mCustomer%' OR [TableName] LIKE N'%WebClient%' THEN N'clients'
  WHEN [TableName] LIKE N'%mContact%' OR [TableName] LIKE N'%WebContact%' THEN N'contacts'
  WHEN [TableName] LIKE N'%Project%' THEN N'projects'
  WHEN [TableName] LIKE N'%Quote%' THEN N'quotes'
  WHEN [TableName] LIKE N'%EnquiryInteraction%' THEN N'interactions'
  WHEN [TableName] LIKE N'%Enquiry%' THEN N'enquiries'
  WHEN [TableName] LIKE N'%WebLogin%' THEN N'authentication'
  WHEN [TableName] LIKE N'%WebUser%' THEN N'users'
  WHEN [TableName] LIKE N'%Lookup%' THEN N'lookups'
  ELSE N'other'
END`;

const sortColumns = {
  timestamp: "[LogDate]",
  user: "[UserName]",
  entity: "[EntityType]",
  action: "[Action]",
  record: "[RecordId]",
} as const;

type ActivityRow = {
  LogId: number | string;
  LogDate: Date | string;
  UserId: number | string;
  UserName: string | null;
  TableName: string;
  RecordId: string;
  Action: "INSERT" | "UPDATE" | "DELETE";
  EntityType: string;
  OldValue: string | null;
  NewValue: string | null;
};

function metadata(raw: string | null): { entityType?: string; recordLabel?: string; summary?: string } {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const activity = (parsed as Record<string, unknown>).__activity;
    if (!activity || typeof activity !== "object" || Array.isArray(activity)) return {};
    const values = activity as Record<string, unknown>;
    return {
      entityType: typeof values.entityType === "string" ? values.entityType : undefined,
      recordLabel: typeof values.recordLabel === "string" ? values.recordLabel : undefined,
      summary: typeof values.summary === "string" ? values.summary : undefined,
    };
  } catch {
    return {};
  }
}

function entityFromTable(tableName: string): string {
  const table = tableName.toLowerCase();
  if (table.startsWith("archive:")) return "archive";
  if (table.includes("mcustomer") || table.includes("webclient")) return "clients";
  if (table.includes("mcontact") || table.includes("webcontact")) return "contacts";
  if (table.includes("project")) return "projects";
  if (table.includes("quote")) return "quotes";
  if (table.includes("enquiryinteraction")) return "interactions";
  if (table.includes("enquiry")) return "enquiries";
  if (table.includes("weblogin")) return "authentication";
  if (table.includes("webuser")) return "users";
  if (table.includes("lookup")) return "lookups";
  return "other";
}

router.get("/prism/activity", async (request, response): Promise<void> => {
  setNoStore(response);
  try {
    const session = getSessionUser(request);
    if (!session) {
      response.status(401).json({ error: "Sign in to view the activity log." });
      return;
    }
    const user = await loadCurrentWebUser(session.UserId, session.CompanyId);
    if (!user || user.AdminFlg !== "Y") {
      response.status(403).json({ error: "Management (Admin) access is required to view the activity log." });
      return;
    }

    const rawQuery = request.query as Record<string, unknown>;
    const dateParam = (key: "from" | "to") => {
      const raw = rawQuery[key];
      return typeof raw === "string" && raw
        ? new Date(`${raw.slice(0, 10)}T00:00:00.000Z`)
        : undefined;
    };
    const parsed = GetPrismActivityQueryParams.safeParse({
      ...rawQuery,
      pageSize: rawQuery.pageSize === undefined ? undefined : Number(rawQuery.pageSize),
      from: dateParam("from"),
      to: dateParam("to"),
    });
    if (!parsed.success) {
      response.status(400).json({ error: "The activity filters are invalid." });
      return;
    }
    const query = parsed.data;
    if (query.from && query.to && query.from > query.to) {
      response.status(400).json({ error: "The start date must be on or before the end date." });
      return;
    }

    const ready = await requirePrismPool().request().query<{ installed: number }>(`
      SELECT CASE WHEN OBJECT_ID(N'mkt.PRB_AuditLog', N'U') IS NULL THEN 0 ELSE 1 END AS installed
    `);
    if (ready.recordset[0]?.installed !== 1) {
      response.status(503).json({ error: "The PRISM activity log table is not installed." });
      return;
    }

    const pool = requirePrismPool();
    const employeesReady = await employeeStorageInstalled();
    const companiesReady = await companyIsolationInstalled();
    const makeRequest = () => {
      const dbRequest = pool.request()
        .input("actorId", sql.BigInt, user.UserId)
        .input("companyId", sql.BigInt, user.CompanyId)
        .input("search", sql.NVarChar(200), query.search?.trim() || null)
        .input("action", sql.NVarChar(12), query.action ?? null)
        .input("entityType", sql.NVarChar(24), query.entityType ?? null)
        .input("userId", sql.BigInt, query.userId ?? null)
        .input("fromDate", sql.Date, query.from ?? null)
        .input("toDate", sql.Date, query.to ?? null);
      return dbRequest;
    };
    const where = `
      (@action IS NULL OR [Action] = @action)
      AND (@userId IS NULL OR [UserId] = @userId)
      AND (@fromDate IS NULL OR [LogDate] >= @fromDate)
      AND (@toDate IS NULL OR [LogDate] < DATEADD(day, 1, @toDate))
      AND (@search IS NULL OR CHARINDEX(@search, [TableName]) > 0
        OR CHARINDEX(@search, [RecordId]) > 0
        OR CHARINDEX(@search, [UserName]) > 0
        OR CHARINDEX(@search, ISNULL([OldValue], N'')) > 0
        OR CHARINDEX(@search, ISNULL([NewValue], N'')) > 0)
    `;
    const source = `
      SELECT a.[LogId], a.[LogDate], a.[fkUserId] AS [UserId],
        COALESCE(w.[DisplayName], legacy.[UserName], N'Unknown user') AS [UserName],
        a.[TableName], a.[RecordId], a.[Action], ${entityExpression} AS [EntityType],
        a.[OldValue], a.[NewValue]
      FROM [mkt].[PRB_AuditLog] AS a
      LEFT JOIN [mkt].[PRB_WebUser] AS w ON w.[WebUserId] = a.[fkUserId]
      LEFT JOIN [dbo].[mUser] AS legacy ON legacy.[pkUserId] = a.[fkUserId]
      WHERE 1=1
      ${companiesReady ? `AND EXISTS (
        SELECT 1 FROM mkt.PRB_CompanyAudit AS ownership
        WHERE ownership.LogId=a.LogId AND ownership.fkCompanyId=@companyId
      )` : ""}
      ${employeesReady ? `AND NOT EXISTS (
        SELECT 1 FROM mkt.Employee AS employee
        WHERE employee.OwnerAdminUserId <> @actorId
          AND (
            employee.WebUserId = a.fkUserId OR
            (a.TableName = N'mkt.PRB_WebUser'
              AND a.RecordId = CONVERT(nvarchar(128), employee.WebUserId))
          )
      )` : ""}
    `;
    const countResult = await makeRequest()
      .query<{ TotalCount: number | string }>(`
        ;WITH [RawActivity] AS (${source}),
        [FilteredActivity] AS (
          SELECT * FROM [RawActivity]
          WHERE ${where}
            AND (@entityType IS NULL OR [EntityType] = @entityType)
        )
        SELECT COUNT_BIG(*) AS [TotalCount] FROM [FilteredActivity]
      `);
    const totalCount = Number(countResult.recordset[0]?.TotalCount ?? 0);
    const sortColumn = sortColumns[query.sortBy];
    const sortDirection = query.sortOrder.toUpperCase();
    const startRow = (query.page - 1) * query.pageSize + 1;
    const endRow = query.page * query.pageSize;
    const pageResult = await makeRequest()
      .input("startRow", sql.BigInt, startRow)
      .input("endRow", sql.BigInt, endRow)
      .query<ActivityRow>(`
        ;WITH [RawActivity] AS (${source}),
        [FilteredActivity] AS (
          SELECT * FROM [RawActivity]
          WHERE ${where}
            AND (@entityType IS NULL OR [EntityType] = @entityType)
        ),
        [PagedActivity] AS (
          SELECT *, ROW_NUMBER() OVER (ORDER BY ${sortColumn} ${sortDirection}, [LogId] DESC) AS [RowNo]
          FROM [FilteredActivity]
        )
        SELECT [LogId], [LogDate], [UserId], [UserName], [TableName], [RecordId],
          [Action], [EntityType], [OldValue], [NewValue]
        FROM [PagedActivity]
        WHERE [RowNo] BETWEEN @startRow AND @endRow
        ORDER BY [RowNo]
      `);

    const entries = pageResult.recordset.map((row) => {
      const oldMeta = metadata(row.OldValue);
      const newMeta = metadata(row.NewValue);
      const entityType = newMeta.entityType ?? oldMeta.entityType ?? entityFromTable(row.TableName);
      const label = newMeta.recordLabel ?? oldMeta.recordLabel ?? String(row.RecordId);
      const actionLabel = row.Action === "INSERT"
        ? "Created"
        : row.Action === "DELETE"
          ? "Deleted"
          : "Updated";
      return {
        LogId: Number(row.LogId),
        LogDate: row.LogDate instanceof Date ? row.LogDate : new Date(row.LogDate),
        UserId: Number(row.UserId),
        UserName: row.UserName ?? "Unknown user",
        TableName: row.TableName,
        RecordId: String(row.RecordId),
        Action: row.Action,
        EntityType: entityType,
        RecordLabel: label,
        Summary: newMeta.summary ?? oldMeta.summary ?? `${actionLabel} ${entityType} ${label}`,
        OldValue: row.OldValue,
        NewValue: row.NewValue,
      };
    });
    response.json(GetPrismActivityResponse.parse({
      entries,
      totalCount,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.ceil(totalCount / query.pageSize),
    }));
  } catch (error) {
    if (error instanceof ApiError) {
      response.status(error.status).json({ error: error.message });
      return;
    }
    logger.error({ error }, "PRISM activity request failed");
    response.status(500).json({ error: "The activity log request failed." });
  }
});

export default router;
