import { Router, type IRouter, type Response } from "express";
import sql from "mssql";
import {
  GetPrismAnalyticsQueryParams,
  GetPrismAnalyticsResponse,
  type PrismAnalyticsResponse,
} from "@workspace/api-zod";
import { getSessionUser, setNoStore } from "../lib/prism-auth";
import { ApiError, requirePrismPool } from "../lib/prism-database";
import { loadCurrentWebUser } from "../lib/prism-web-users";
import { companyIsolationInstalled } from "../lib/prism-company";
import { employeeStorageInstalled } from "../lib/prism-employees";
import { getPrismMenuScope } from "../lib/prism-repository";
import { logger } from "../lib/logger";

const router: IRouter = Router();
type SqlRow = Record<string, unknown>;

function numberValue(row: SqlRow | undefined, key: string): number {
  const value = Number(row?.[key] ?? 0);
  return Number.isFinite(value) ? value : 0;
}

function stringValue(row: SqlRow, key: string, fallback = ""): string {
  const value = row[key];
  return value === null || value === undefined ? fallback : String(value).trim();
}

function requestDate(raw: unknown): Date | undefined {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined;
  const date = new Date(`${raw}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function dateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function fail(response: Response, error: unknown): void {
  if (error instanceof ApiError) {
    response.status(error.status).json({ error: error.message });
    return;
  }
  logger.error({ error }, "PRISM analytics request failed");
  response.status(500).json({ error: "The PRISM analytics request failed." });
}

router.get("/prism/analytics", async (request, response): Promise<void> => {
  setNoStore(response);
  try {
    const session = getSessionUser(request);
    if (!session) {
      response.status(401).json({ error: "Sign in to view PRISM analytics." });
      return;
    }
    const user = await loadCurrentWebUser(session.UserId, session.CompanyId);
    if (!user || !(await getPrismMenuScope(user, "users"))) {
      response.status(403).json({ error: "Users-section access is required to view analytics." });
      return;
    }
    if (!user.CompanyId) {
      response.status(403).json({ error: "Select a company before viewing analytics." });
      return;
    }

    const rawQuery = request.query as Record<string, unknown>;
    const parsed = GetPrismAnalyticsQueryParams.safeParse({
      from: requestDate(rawQuery.from),
      to: requestDate(rawQuery.to),
    });
    if (!parsed.success) {
      response.status(400).json({ error: "Choose a valid start and end date." });
      return;
    }
    const { from, to } = parsed.data;
    if (from > to) {
      response.status(400).json({ error: "The start date must be on or before the end date." });
      return;
    }

    const pool = requirePrismPool();
    const ready = await pool.request().query<{ installed: number }>(`
      SELECT CASE WHEN
        OBJECT_ID(N'mkt.PRB_Enquiry', N'U') IS NOT NULL
        AND OBJECT_ID(N'mkt.PRB_EnquiryInteraction', N'U') IS NOT NULL
        AND OBJECT_ID(N'mkt.PRB_QuoteMain', N'U') IS NOT NULL
        AND OBJECT_ID(N'mkt.PRB_ProjectMkt', N'U') IS NOT NULL
        AND OBJECT_ID(N'mkt.PRB_WebLogin', N'U') IS NOT NULL
        AND OBJECT_ID(N'dbo.mUser', N'U') IS NOT NULL
        AND OBJECT_ID(N'dbo.mCustomer', N'U') IS NOT NULL
        AND OBJECT_ID(N'dbo.mProject', N'U') IS NOT NULL
        AND OBJECT_ID(N'dbo.mProjectStatus', N'U') IS NOT NULL
        THEN 1 ELSE 0 END AS installed
    `);
    if (ready.recordset[0]?.installed !== 1) {
      throw new ApiError(503, "The PRISM web schema or required desktop tables are not installed.");
    }

    const [companiesReady, employeesReady, archivesReady] = await Promise.all([
      companyIsolationInstalled(),
      employeeStorageInstalled(),
      pool.request().query<{ installed: number }>(`
        SELECT CASE WHEN OBJECT_ID(N'mkt.PRB_Archive', N'U') IS NULL THEN 0 ELSE 1 END AS installed
      `).then(result => result.recordset[0]?.installed === 1),
    ]);

    const companyEnquiry = companiesReady
      ? `AND EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS companyEnquiry
          WHERE companyEnquiry.fkCompanyId=@companyId
            AND companyEnquiry.EntityType=N'enquiry'
            AND companyEnquiry.EntityId=e.pkEnquiryId
        )`
      : "";
    const companyInteraction = companiesReady
      ? `AND EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS companyInteraction
          WHERE companyInteraction.fkCompanyId=@companyId
            AND companyInteraction.EntityType=N'interaction'
            AND companyInteraction.EntityId=i.pkInteractionId
        )`
      : "";
    const companyQuote = companiesReady
      ? `AND EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS companyQuote
          WHERE companyQuote.fkCompanyId=@companyId
            AND companyQuote.EntityType=N'quote'
            AND companyQuote.EntityId=q.pkQuoteId
        )`
      : "";
    const companyProject = companiesReady
      ? `AND EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS companyProject
          WHERE companyProject.fkCompanyId=@companyId
            AND companyProject.EntityType=N'project'
            AND companyProject.EntityId=p.pkProjId
        )`
      : "";
    const archiveEnquiry = archivesReady
      ? `AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_Archive AS archivedEnquiry
          WHERE archivedEnquiry.EntityType=N'enquiry'
            AND archivedEnquiry.EntityId=e.pkEnquiryId
        )`
      : "";
    const archiveQuote = archivesReady
      ? `AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_Archive AS archivedQuote
          WHERE archivedQuote.EntityType=N'quote'
            AND archivedQuote.EntityId=q.pkQuoteId
        )`
      : "";
    const archiveProject = archivesReady
      ? `AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_Archive AS archivedProject
          WHERE archivedProject.EntityType=N'project'
            AND archivedProject.EntityId=p.pkProjId
        )`
      : "";
    const employeeJoin = employeesReady
      ? "LEFT JOIN mkt.Employee AS employee ON employee.WebUserId=marketingUser.pkUserId"
      : "";
    const employeeVisibility = employeesReady
      ? "AND (employee.EmployeeId IS NULL OR ((employee.OwnerAdminUserId=@actorId OR employee.WebUserId=@actorId) AND employee.ArchivedFlg='N'))"
      : "";
    const followUpEmployeeVisibility = employeesReady
      ? `AND NOT EXISTS (
          SELECT 1 FROM mkt.Employee AS hiddenEmployee
          WHERE hiddenEmployee.WebUserId=e.fkOwnerUserId
            AND hiddenEmployee.WebUserId<>@actorId
            AND (hiddenEmployee.OwnerAdminUserId<>@actorId OR hiddenEmployee.ArchivedFlg='Y')
        )`
      : "";
    const companyMembership = companiesReady
      ? `AND EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyMembership AS companyMember
          WHERE companyMember.fkCompanyId=@companyId
            AND companyMember.fkWebUserId=marketingUser.pkUserId
        )`
      : "";
    const journeyProjectCompany = companiesReady
      ? `AND EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS journeyCompanyProject
          WHERE journeyCompanyProject.fkCompanyId=@companyId
            AND journeyCompanyProject.EntityType=N'project'
            AND journeyCompanyProject.EntityId=journeyCandidate.pkProjId
        )`
      : "";
    const journeyProjectArchive = archivesReady
      ? `AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_Archive AS journeyArchivedProject
          WHERE journeyArchivedProject.EntityType=N'project'
            AND journeyArchivedProject.EntityId=journeyCandidate.pkProjId
        )`
      : "";
    const journeyOwnerVisibility = employeesReady
      ? `AND NOT EXISTS (
          SELECT 1 FROM mkt.Employee AS hiddenMarketingOwner
          WHERE hiddenMarketingOwner.WebUserId=e.fkOwnerUserId
            AND hiddenMarketingOwner.WebUserId<>@actorId
            AND (hiddenMarketingOwner.OwnerAdminUserId<>@actorId OR hiddenMarketingOwner.ArchivedFlg='Y')
        )`
      : "";
    const projectOwnerName = employeesReady
      ? `CASE
          WHEN projectEmployee.EmployeeId IS NULL
            OR ((projectEmployee.OwnerAdminUserId=@actorId OR projectEmployee.WebUserId=@actorId)
              AND projectEmployee.ArchivedFlg='N')
          THEN COALESCE(projectWebUser.UserName, projectLegacyUser.UserName)
          ELSE NULL
        END`
      : "COALESCE(projectWebUser.UserName, projectLegacyUser.UserName)";
    const effectiveProjectStatus = (marketingStatus: string, desktopStatus: string) => `CASE
      WHEN ${desktopStatus}=N'Closed' THEN N'Closed'
      WHEN ${desktopStatus} IN (N'Complete', N'ProfInv', N'Invoice', N'Paid') THEN N'Work Done'
      WHEN ${marketingStatus} IN (N'Discussion', N'Project Approved', N'Work In Progress', N'Work Done', N'Closed')
        THEN ${marketingStatus}
      ELSE N'Project Approved'
    END`;
    const projectEffectiveStatus = effectiveProjectStatus("projectMarketing.MktStatus", "projectStatus.ProjStatusCode");
    const journeyEffectiveStatus = effectiveProjectStatus("journeyProject.marketingStatus", "journeyProject.desktopStatusCode");
    const notCorrectedInteraction = (alias: string) => `
      AND ISNULL(${alias}.CorrectedFlg, 'N') <> 'Y'
      AND NOT EXISTS (
        SELECT 1 FROM mkt.PRB_EnquiryInteraction AS correction
        WHERE correction.fkCorrectsId=${alias}.pkInteractionId
      )`;

    const makeRequest = () => pool.request()
      .input("fromDate", sql.Date, from)
      .input("toDate", sql.Date, to)
      .input("companyId", sql.BigInt, user.CompanyId!)
      .input("actorId", sql.BigInt, user.UserId);

    const [
      summaryResult,
      stageResult,
      trendResult,
      quoteStatusResult,
      projectStatusResult,
      marketingOwnerResult,
      overdueFollowUpResult,
      clientJourneyResult,
    ] = await Promise.all([
      makeRequest().query<SqlRow>(`
        SELECT
          (SELECT COUNT_BIG(*) FROM mkt.PRB_Enquiry AS e
           WHERE e.EnqDate >= @fromDate AND e.EnqDate < DATEADD(day, 1, @toDate)
             ${companyEnquiry} ${archiveEnquiry}) AS enquiriesCreated,
          (SELECT COUNT_BIG(*) FROM mkt.PRB_Enquiry AS e
           WHERE LTRIM(RTRIM(e.Stage)) NOT IN (N'Won', N'Lost')
             ${companyEnquiry} ${archiveEnquiry}) AS openEnquiries,
          (SELECT COUNT_BIG(*) FROM mkt.PRB_Enquiry AS e
           WHERE LTRIM(RTRIM(e.Stage)) NOT IN (N'Won', N'Lost')
             AND e.NextFollowUpDate IS NOT NULL
             AND e.NextFollowUpDate < CONVERT(date, GETDATE())
             ${companyEnquiry} ${archiveEnquiry}) AS overdueFollowUps,
          (SELECT COUNT_BIG(*) FROM mkt.PRB_EnquiryInteraction AS i
           INNER JOIN mkt.PRB_Enquiry AS e ON e.pkEnquiryId=i.fkEnquiryId
           WHERE i.InteractionDate >= @fromDate AND i.InteractionDate < DATEADD(day, 1, @toDate)
             AND i.Kind IN (N'message', N'call')
             AND i.Direction IS NOT NULL
              ${notCorrectedInteraction("i")}
             ${companyInteraction} ${companyEnquiry} ${archiveEnquiry}) AS loggedInteractions,
          (SELECT COUNT_BIG(*) FROM dbo.mProject AS p
           LEFT JOIN mkt.PRB_ProjectMkt AS projectMarketing ON projectMarketing.fkProjId=p.pkProjId
            LEFT JOIN dbo.mProjectStatus AS projectStatus ON projectStatus.pkProjStatusId=p.fkProjStatusId
            WHERE p.Active='Y'
              AND (${projectEffectiveStatus}) NOT IN (N'Work Done', N'Closed')
             ${companyProject} ${archiveProject}) AS activeProjects,
          (SELECT COUNT_BIG(*) FROM mkt.PRB_QuoteMain AS q
           INNER JOIN mkt.PRB_Enquiry AS e ON e.pkEnquiryId=q.fkEnquiryId
           WHERE q.QuoteDate >= @fromDate AND q.QuoteDate < DATEADD(day, 1, @toDate)
             ${companyQuote} ${archiveQuote} ${companyEnquiry} ${archiveEnquiry}) AS quotesCreated
      `),
      makeRequest().query<SqlRow>(`
        SELECT LTRIM(RTRIM(e.Stage)) AS stage,
          COUNT_BIG(*) AS [count],
          SUM(e.ExpectedValue) AS expectedValue
        FROM mkt.PRB_Enquiry AS e
        WHERE e.EnqDate >= @fromDate AND e.EnqDate < DATEADD(day, 1, @toDate)
          ${companyEnquiry} ${archiveEnquiry}
        GROUP BY LTRIM(RTRIM(e.Stage))
        ORDER BY COUNT_BIG(*) DESC, LTRIM(RTRIM(e.Stage))
      `),
      makeRequest().query<SqlRow>(`
        ;WITH [ActivityByMonth] AS (
          SELECT CONVERT(char(7), e.EnqDate, 120) AS [month],
            COUNT_BIG(*) AS enquiries, CAST(0 AS bigint) AS interactions, CAST(0 AS bigint) AS quotes
          FROM mkt.PRB_Enquiry AS e
          WHERE e.EnqDate >= @fromDate AND e.EnqDate < DATEADD(day, 1, @toDate)
            ${companyEnquiry} ${archiveEnquiry}
          GROUP BY CONVERT(char(7), e.EnqDate, 120)
          UNION ALL
          SELECT CONVERT(char(7), i.InteractionDate, 120),
            CAST(0 AS bigint), COUNT_BIG(*), CAST(0 AS bigint)
          FROM mkt.PRB_EnquiryInteraction AS i
          INNER JOIN mkt.PRB_Enquiry AS e ON e.pkEnquiryId=i.fkEnquiryId
          WHERE i.InteractionDate >= @fromDate AND i.InteractionDate < DATEADD(day, 1, @toDate)
            AND i.Kind IN (N'message', N'call')
            AND i.Direction IS NOT NULL
              ${notCorrectedInteraction("i")}
            ${companyInteraction} ${companyEnquiry} ${archiveEnquiry}
          GROUP BY CONVERT(char(7), i.InteractionDate, 120)
          UNION ALL
          SELECT CONVERT(char(7), q.QuoteDate, 120),
            CAST(0 AS bigint), CAST(0 AS bigint), COUNT_BIG(*)
          FROM mkt.PRB_QuoteMain AS q
          INNER JOIN mkt.PRB_Enquiry AS e ON e.pkEnquiryId=q.fkEnquiryId
          WHERE q.QuoteDate >= @fromDate AND q.QuoteDate < DATEADD(day, 1, @toDate)
            ${companyQuote} ${archiveQuote} ${companyEnquiry} ${archiveEnquiry}
          GROUP BY CONVERT(char(7), q.QuoteDate, 120)
        )
        SELECT [month], SUM(enquiries) AS enquiries,
          SUM(interactions) AS interactions, SUM(quotes) AS quotes
        FROM [ActivityByMonth]
        GROUP BY [month]
        ORDER BY [month]
      `),
      makeRequest().query<SqlRow>(`
        SELECT LTRIM(RTRIM(q.QuoteStatus)) AS status, COUNT_BIG(*) AS [count]
        FROM mkt.PRB_QuoteMain AS q
        INNER JOIN mkt.PRB_Enquiry AS e ON e.pkEnquiryId=q.fkEnquiryId
        WHERE q.QuoteDate >= @fromDate AND q.QuoteDate < DATEADD(day, 1, @toDate)
          ${companyQuote} ${archiveQuote} ${companyEnquiry} ${archiveEnquiry}
        GROUP BY LTRIM(RTRIM(q.QuoteStatus))
        ORDER BY COUNT_BIG(*) DESC, LTRIM(RTRIM(q.QuoteStatus))
      `),
      makeRequest().query<SqlRow>(`
        SELECT (${projectEffectiveStatus}) AS status,
          COUNT_BIG(*) AS [count]
        FROM dbo.mProject AS p
        LEFT JOIN mkt.PRB_ProjectMkt AS projectMarketing ON projectMarketing.fkProjId=p.pkProjId
        LEFT JOIN dbo.mProjectStatus AS projectStatus ON projectStatus.pkProjStatusId=p.fkProjStatusId
        WHERE p.Active='Y' ${companyProject} ${archiveProject}
        GROUP BY (${projectEffectiveStatus})
        ORDER BY COUNT_BIG(*) DESC, status
      `),
      makeRequest().query<SqlRow>(`
        SELECT marketingUser.pkUserId AS userId, marketingUser.UserName AS name,
          SUM(CASE WHEN e.pkEnquiryId IS NOT NULL
            AND e.EnqDate >= @fromDate AND e.EnqDate < DATEADD(day, 1, @toDate)
            THEN 1 ELSE 0 END) AS enquiriesCreated,
          SUM(CASE WHEN e.pkEnquiryId IS NOT NULL
            AND LTRIM(RTRIM(e.Stage)) NOT IN (N'Won', N'Lost')
            THEN 1 ELSE 0 END) AS openEnquiries,
          SUM(CASE WHEN e.pkEnquiryId IS NOT NULL
            AND LTRIM(RTRIM(e.Stage))=N'Won'
            AND e.EnqDate >= @fromDate AND e.EnqDate < DATEADD(day, 1, @toDate)
            THEN 1 ELSE 0 END) AS wonEnquiries,
          SUM(CASE WHEN e.pkEnquiryId IS NOT NULL
            AND LTRIM(RTRIM(e.Stage))=N'Lost'
            AND e.EnqDate >= @fromDate AND e.EnqDate < DATEADD(day, 1, @toDate)
            THEN 1 ELSE 0 END) AS lostEnquiries,
          SUM(CASE WHEN e.pkEnquiryId IS NOT NULL
            AND LTRIM(RTRIM(e.Stage)) NOT IN (N'Won', N'Lost')
            AND e.NextFollowUpDate IS NOT NULL
            AND e.NextFollowUpDate < CONVERT(date, GETDATE())
            THEN 1 ELSE 0 END) AS overdueFollowUps,
          SUM(CASE WHEN e.pkEnquiryId IS NOT NULL
            AND LTRIM(RTRIM(e.Stage)) NOT IN (N'Won', N'Lost')
            THEN e.ExpectedValue ELSE 0 END) AS expectedPipelineValue,
          (SELECT COUNT_BIG(*) FROM mkt.PRB_EnquiryInteraction AS teamInteraction
           INNER JOIN mkt.PRB_Enquiry AS interactionEnquiry ON interactionEnquiry.pkEnquiryId=teamInteraction.fkEnquiryId
            WHERE teamInteraction.fkInteractionUserId=marketingUser.pkUserId
             AND teamInteraction.InteractionDate >= @fromDate AND teamInteraction.InteractionDate < DATEADD(day, 1, @toDate)
             AND teamInteraction.Kind IN (N'message', N'call')
             AND teamInteraction.Direction IS NOT NULL
             ${notCorrectedInteraction("teamInteraction")}
             ${companyInteraction.replaceAll("i.", "teamInteraction.")} ${companyEnquiry.replaceAll("e.", "interactionEnquiry.")} ${archiveEnquiry.replaceAll("e.", "interactionEnquiry.")}) AS loggedInteractions
         FROM dbo.mUser AS marketingUser
         INNER JOIN mkt.PRB_WebLogin AS marketingLogin
           ON marketingLogin.fkLoginUserId=marketingUser.pkUserId AND marketingLogin.ActiveFlg='Y'
        ${employeeJoin}
         LEFT JOIN mkt.PRB_Enquiry AS e ON e.fkOwnerUserId=marketingUser.pkUserId
          ${companyEnquiry} ${archiveEnquiry}
         WHERE marketingUser.Active='Y'
          ${companyMembership}
          ${employeeVisibility}
         GROUP BY marketingUser.pkUserId, marketingUser.UserName
         ORDER BY enquiriesCreated DESC, marketingUser.UserName
      `),
      makeRequest().query<SqlRow>(`
        SELECT TOP (20) e.pkEnquiryId AS enquiryId, e.EnqNo AS enquiryNo,
          client.CustName AS clientName, LTRIM(RTRIM(e.Stage)) AS stage,
          COALESCE(webUser.UserName, legacyUser.UserName, N'Unknown owner') AS ownerName,
          CONVERT(char(10), e.NextFollowUpDate, 23) AS nextFollowUpDate,
          DATEDIFF(day, CONVERT(date, e.NextFollowUpDate), CONVERT(date, GETDATE())) AS daysOverdue,
          e.ExpectedValue AS expectedValue
        FROM mkt.PRB_Enquiry AS e
        INNER JOIN dbo.mCustomer AS client ON client.pkCustId=e.fkCustId
        LEFT JOIN dbo.mUser AS webUser ON webUser.pkUserId=e.fkOwnerUserId
        LEFT JOIN dbo.mUser AS legacyUser ON legacyUser.pkUserId=e.fkOwnerUserId
        WHERE LTRIM(RTRIM(e.Stage)) NOT IN (N'Won', N'Lost')
          AND e.NextFollowUpDate IS NOT NULL
          AND e.NextFollowUpDate < CONVERT(date, GETDATE())
          ${companyEnquiry} ${archiveEnquiry} ${followUpEmployeeVisibility}
        ORDER BY e.NextFollowUpDate, e.pkEnquiryId
      `),
      makeRequest().query<SqlRow>(`
        SELECT TOP (100) e.pkEnquiryId AS enquiryId, e.EnqNo AS enquiryNo,
          client.pkCustId AS clientId, client.CustName AS clientName,
          COALESCE(marketingUser.UserName, marketingLegacyUser.UserName, N'Unknown owner') AS marketingOwner,
          LTRIM(RTRIM(e.Stage)) AS enquiryStage,
          e.ExpectedValue AS expectedValue,
          CONVERT(char(10), e.NextFollowUpDate, 23) AS nextFollowUpDate,
          journeyProject.projectId,
          journeyProject.projectName,
          CASE WHEN journeyProject.projectId IS NULL THEN NULL ELSE (${journeyEffectiveStatus}) END AS projectStatus,
          ${projectOwnerName} AS projectOwner
        FROM mkt.PRB_Enquiry AS e
        INNER JOIN dbo.mCustomer AS client ON client.pkCustId=e.fkCustId
        LEFT JOIN dbo.mUser AS marketingUser ON marketingUser.pkUserId=e.fkOwnerUserId
        LEFT JOIN dbo.mUser AS marketingLegacyUser ON marketingLegacyUser.pkUserId=e.fkOwnerUserId
        OUTER APPLY (
          SELECT TOP (1) journeyCandidate.pkProjId AS projectId,
            journeyCandidate.ProjName AS projectName,
            journeyMarketing.MktStatus AS marketingStatus,
            journeyDesktopStatus.ProjStatusCode AS desktopStatusCode,
            journeyMarketing.fkInChargeUserId AS projectOwnerId
          FROM dbo.mProject AS journeyCandidate
          LEFT JOIN mkt.PRB_ProjectMkt AS journeyMarketing ON journeyMarketing.fkProjId=journeyCandidate.pkProjId
          LEFT JOIN dbo.mProjectStatus AS journeyDesktopStatus ON journeyDesktopStatus.pkProjStatusId=journeyCandidate.fkProjStatusId
          WHERE journeyCandidate.Active='Y'
            AND (journeyMarketing.fkEnquiryId=e.pkEnquiryId OR journeyCandidate.pkProjId=e.fkProjId)
            ${journeyProjectCompany} ${journeyProjectArchive}
          ORDER BY CASE WHEN journeyCandidate.pkProjId=e.fkProjId THEN 0 ELSE 1 END,
            journeyCandidate.pkProjId DESC
        ) AS journeyProject
        ${employeesReady ? "LEFT JOIN mkt.Employee AS projectEmployee ON projectEmployee.WebUserId=journeyProject.projectOwnerId" : ""}
        LEFT JOIN dbo.mUser AS projectWebUser ON projectWebUser.pkUserId=journeyProject.projectOwnerId
        LEFT JOIN dbo.mUser AS projectLegacyUser ON projectLegacyUser.pkUserId=journeyProject.projectOwnerId
        WHERE LTRIM(RTRIM(e.Stage))<>N'Lost'
          ${companyEnquiry} ${archiveEnquiry} ${journeyOwnerVisibility}
        ORDER BY e.LastActivityDate DESC, e.pkEnquiryId DESC
      `),
    ]);

    const mapStatusRows = (rows: SqlRow[]) => rows.map(row => ({
      status: stringValue(row, "status", "Unknown"),
      count: numberValue(row, "count"),
    }));
    const result: PrismAnalyticsResponse = {
      from,
      to,
      summary: {
        enquiriesCreated: numberValue(summaryResult.recordset[0], "enquiriesCreated"),
        openEnquiries: numberValue(summaryResult.recordset[0], "openEnquiries"),
        overdueFollowUps: numberValue(summaryResult.recordset[0], "overdueFollowUps"),
        loggedInteractions: numberValue(summaryResult.recordset[0], "loggedInteractions"),
        activeProjects: numberValue(summaryResult.recordset[0], "activeProjects"),
        quotesCreated: numberValue(summaryResult.recordset[0], "quotesCreated"),
      },
      stages: stageResult.recordset.map(row => ({
        stage: stringValue(row, "stage", "Unknown"),
        count: numberValue(row, "count"),
        expectedValue: numberValue(row, "expectedValue"),
      })),
      monthlyTrend: trendResult.recordset.map(row => ({
        month: stringValue(row, "month"),
        enquiries: numberValue(row, "enquiries"),
        interactions: numberValue(row, "interactions"),
        quotes: numberValue(row, "quotes"),
      })),
      quoteStatuses: mapStatusRows(quoteStatusResult.recordset),
      projectStatuses: mapStatusRows(projectStatusResult.recordset),
      marketingOwners: marketingOwnerResult.recordset.map(row => ({
        userId: numberValue(row, "userId"),
        name: stringValue(row, "name", "Unknown"),
        enquiriesCreated: numberValue(row, "enquiriesCreated"),
        openEnquiries: numberValue(row, "openEnquiries"),
        wonEnquiries: numberValue(row, "wonEnquiries"),
        lostEnquiries: numberValue(row, "lostEnquiries"),
        overdueFollowUps: numberValue(row, "overdueFollowUps"),
        expectedPipelineValue: numberValue(row, "expectedPipelineValue"),
        loggedInteractions: numberValue(row, "loggedInteractions"),
      })),
      overdueFollowUps: overdueFollowUpResult.recordset.map(row => ({
        enquiryId: numberValue(row, "enquiryId"),
        enquiryNo: stringValue(row, "enquiryNo"),
        clientName: stringValue(row, "clientName", "Unknown client"),
        stage: stringValue(row, "stage"),
        ownerName: stringValue(row, "ownerName", "Unknown owner"),
        nextFollowUpDate: row.nextFollowUpDate instanceof Date ? row.nextFollowUpDate : new Date(String(row.nextFollowUpDate)),
        daysOverdue: numberValue(row, "daysOverdue"),
        expectedValue: numberValue(row, "expectedValue"),
      })),
      clientJourney: clientJourneyResult.recordset.map(row => ({
        enquiryId: numberValue(row, "enquiryId"),
        enquiryNo: stringValue(row, "enquiryNo"),
        clientId: numberValue(row, "clientId"),
        clientName: stringValue(row, "clientName", "Unknown client"),
        marketingOwner: stringValue(row, "marketingOwner", "Unknown owner"),
        enquiryStage: stringValue(row, "enquiryStage"),
        expectedValue: numberValue(row, "expectedValue"),
        nextFollowUpDate: row.nextFollowUpDate == null
          ? null
          : row.nextFollowUpDate instanceof Date
            ? row.nextFollowUpDate
            : new Date(String(row.nextFollowUpDate)),
        projectId: row.projectId == null ? null : numberValue(row, "projectId"),
        projectName: row.projectName == null ? null : stringValue(row, "projectName"),
        projectStatus: row.projectStatus == null ? null : stringValue(row, "projectStatus"),
        projectOwner: row.projectOwner == null ? null : stringValue(row, "projectOwner"),
      })),
    };
    const validated = GetPrismAnalyticsResponse.parse(result);
    response.json({
      ...validated,
      from: dateOnly(validated.from),
      to: dateOnly(validated.to),
      overdueFollowUps: validated.overdueFollowUps.map(row => ({
        ...row,
        nextFollowUpDate: dateOnly(row.nextFollowUpDate),
      })),
      clientJourney: validated.clientJourney.map(row => ({
        ...row,
        nextFollowUpDate: row.nextFollowUpDate ? dateOnly(row.nextFollowUpDate) : null,
      })),
    });
  } catch (error) {
    fail(response, error);
  }
});

export default router;
