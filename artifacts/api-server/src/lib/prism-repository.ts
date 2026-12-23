import sql from "mssql";
import {
  activeEmployeeProfile,
  canAccessProject,
  canEmployeeAccessAssignedProject,
  employeeOwnsWorkspaceEnquiry,
  employeeStorageInstalled,
  projectEmployeeAssignmentsInstalled,
  resolveEmployeeMenuScope,
} from "./prism-employees";
import { preProjectStorageInstalled } from "./prism-preprojects";
import type {
  Contact,
  Customer,
  Enquiry,
  EnquiryInteraction,
  MktUser,
  PrismBootstrap,
  Project,
  Quote,
} from "@workspace/api-zod";
import type { AuthUser } from "@workspace/api-zod";
import { assertPrbSchema, requirePrismPool } from "./prism-database";
import { webUserManagementInstalled } from "./prism-web-users";
import { webClientStorageInstalled } from "./prism-web-clients";
import { listArchiveItems, listArchivedKeys } from "./prism-archive";
import { companyIsolationInstalled } from "./prism-company";
import { filterCompanySnapshot } from "./prism-company-policy";

type SqlRow = Record<string, unknown>;

function stringValue(row: SqlRow, key: string, fallback = ""): string {
  const value = row[key];
  return value === null || value === undefined ? fallback : String(value).trim();
}

function numberValue(row: SqlRow, key: string, fallback = 0): number {
  const value = row[key];
  if (value === null || value === undefined || value === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function ynValue(row: SqlRow, key: string, fallback: "Y" | "N" = "N"): "Y" | "N" {
  return stringValue(row, key, fallback).toUpperCase() === "Y" ? "Y" : "N";
}

function nullableString(row: SqlRow, key: string): string | null {
  const value = row[key];
  return value === null || value === undefined ? null : String(value).trim();
}

function nullableNumber(row: SqlRow, key: string): number | null {
  const value = row[key];
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function dateValue(row: SqlRow, key: string): Date {
  const value = row[key];
  const parsed = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(parsed.getTime())) {
    throw new Error(`Invalid SQL date in ${key}.`);
  }
  return parsed;
}

function nullableDate(row: SqlRow, key: string): Date | null {
  const value = row[key];
  if (value === null || value === undefined || value === "") return null;
  const parsed = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(parsed.getTime())) {
    throw new Error(`Invalid nullable SQL date in ${key}.`);
  }
  return parsed;
}

function safeJsonArray(value: unknown): unknown[] {
  if (typeof value !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export type MenuScope = "own" | "all";

export async function getPrismMenuScope(
  user: AuthUser,
  menuCode: string,
  usersInstalled?: boolean,
): Promise<MenuScope | null> {
  const pool = requirePrismPool();
  const managedUsers = usersInstalled ?? (await webUserManagementInstalled());
  if (!managedUsers && menuCode === "users") return null;
  if (user.AdminFlg === "Y" && !managedUsers) return "all";
  const result = await pool
    .request()
    .input("UserId", sql.BigInt, user.UserId)
    .input("MenuCode", sql.NVarChar(80), menuCode)
    .query<SqlRow>(`
      SELECT [ScopeFlg]
      FROM [mkt].[PRB_UserRights]
      WHERE [fkRightsUserId] = @UserId
        AND [ClientCode] = N'DEFAULT'
        AND [AllowFlg] = 'Y'
        AND [MenuCode] = @MenuCode
    `);
  const scope = result.recordset[0]
    ? stringValue(result.recordset[0], "ScopeFlg", "own").toLowerCase()
    : null;
  if (!scope) return null;
  const employee = user.AdminFlg === "Y" || !["clients", "contacts", "projects"].includes(menuCode)
    ? null
    : await activeEmployeeProfile(user.UserId);
  return resolveEmployeeMenuScope(user.AdminFlg === "Y", employee !== null, menuCode);
}

export async function loadPrismSnapshot(user: AuthUser): Promise<PrismBootstrap> {
  const pool = requirePrismPool();
  await assertPrbSchema(pool);
  let companyGst: string | null = null;
  let gstConfigurationError: string | null = null;
  const companyInfo: PrismBootstrap["companyInfo"] = {
    name: "",
    address: "",
    division: "",
    mobile: "",
    telephone: "",
    email: "",
    website: "",
    pan: "",
    gst: "",
  };
  try {
    const companyRows = await pool.request().input("companyId", sql.BigInt, user.CompanyId).query<SqlRow>(
      `SELECT [CompName], [CompAdd], [CompDivision], [CompMobileNo], [CompTeleOff],
              [CompEMail], [CompWebSite], [CompPANNo], [CompGstNo]
       FROM [dbo].[mCompany] WHERE [pkCompId]=@companyId`,
    );
    if (companyRows.recordset.length !== 1) {
      gstConfigurationError = "The selected company's GST details could not be found.";
    } else {
      const company = companyRows.recordset[0]!;
      companyGst = stringValue(company, "CompGstNo");
      companyInfo.name = stringValue(company, "CompName");
      companyInfo.address = stringValue(company, "CompAdd");
      companyInfo.division = stringValue(company, "CompDivision");
      companyInfo.mobile = stringValue(company, "CompMobileNo");
      companyInfo.telephone = stringValue(company, "CompTeleOff");
      companyInfo.email = stringValue(company, "CompEMail");
      companyInfo.website = stringValue(company, "CompWebSite");
      companyInfo.pan = stringValue(company, "CompPANNo");
      companyInfo.gst = companyGst;
    }
  } catch {
    gstConfigurationError = "Company GST details could not be read. Check database access to dbo.mCompany.";
  }

  const userManagementInstalled = await webUserManagementInstalled();
  const menus = new Map<string, MenuScope | null>();
  for (const menu of ["clients", "contacts", "projects", "workspace", "enquiries", "quotes", "users"]) {
    menus.set(menu, await getPrismMenuScope(user, menu, userManagementInstalled));
  }
  menus.set("activity", user.AdminFlg === "Y" ? "all" : null);
  const actionRightsReady = await pool.request().query<{ installed: number }>(`
    SELECT CASE WHEN OBJECT_ID(N'mkt.PRB_ActionRights', N'U') IS NULL THEN 0 ELSE 1 END AS installed
  `);
  let actionPermissions: string[] = [];
  if (actionRightsReady.recordset[0]?.installed === 1) {
    const rights = await pool.request().input("userId", sql.BigInt, user.UserId)
      .query<SqlRow>(`
        SELECT MenuCode, ActionCode, AllowFlg FROM mkt.PRB_ActionRights
        WHERE fkRightsUserId=@userId AND ClientCode=N'DEFAULT'
      `);
    actionPermissions = rights.recordset
      .filter(row => stringValue(row, "AllowFlg") === "Y" && Boolean(menus.get(stringValue(row, "MenuCode"))))
      .map(row => `${stringValue(row, "MenuCode")}:${stringValue(row, "ActionCode")}`);
    if (user.AdminFlg === "Y") {
      for (const [menu, scope] of menus.entries()) {
        if (!scope || menu === "workspace" || menu === "users") continue;
        actionPermissions.push(`${menu}:delete`);
      }
    }
  } else {
    for (const [menu, scope] of menus.entries()) {
      if (!scope) continue;
      actionPermissions.push(`${menu}:create`, `${menu}:edit`);
      if (user.AdminFlg === "Y") actionPermissions.push(`${menu}:delete`);
    }
  }
  const canOpenArchive = actionRightsReady.recordset[0]?.installed === 1
    && (user.AdminFlg === "Y" || actionPermissions.some(permission => permission.endsWith(":edit") || permission.endsWith(":delete")));
  const archiveItems = canOpenArchive
    ? (await listArchiveItems(user.UserId, user.AdminFlg === "Y")).filter(item =>
        Boolean(menus.get(item.Section)) &&
        (actionPermissions.includes(`${item.Section}:edit`) || actionPermissions.includes(`${item.Section}:delete`)))
    : [];
  const archivedKeys = await listArchivedKeys();
  if (canOpenArchive) menus.set("archive", "own");
  const clientScope = menus.get("clients") ?? menus.get("contacts") ?? null;
  const projectScope = menus.get("projects") ?? null;
  const dataScopes = [menus.get("workspace"), menus.get("enquiries"), menus.get("quotes")];
  const workspaceScope = dataScopes.includes("all")
    ? "all"
    : dataScopes.includes("own")
      ? "own"
      : null;
  const today = new Date();
  const fiscalStartYear =
    today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
  const fiscalYear = `${String(fiscalStartYear).slice(-2)}-${String(fiscalStartYear + 1).slice(-2)}`;
  const employeesReady = userManagementInstalled && await employeeStorageInstalled();
  const projectAssignmentsReady = employeesReady && await projectEmployeeAssignmentsInstalled();
  const preProjectsReady = await preProjectStorageInstalled(pool);
  const companiesReady = await companyIsolationInstalled();
  const employeeOwnerResult = employeesReady && user.AdminFlg !== "Y"
    ? await pool.request().input("CurrentUserId", sql.BigInt, user.UserId)
        .query<{ OwnerAdminUserId: number }>(`
          SELECT OwnerAdminUserId
          FROM mkt.Employee
          WHERE WebUserId=@CurrentUserId AND ArchivedFlg='N'
        `)
    : { recordset: [] as Array<{ OwnerAdminUserId: number }> };
  const employeeOwnerAdminId = employeeOwnerResult.recordset[0]?.OwnerAdminUserId == null
    ? null
    : Number(employeeOwnerResult.recordset[0].OwnerAdminUserId);
  const [userRows, lookupRows, counterRows] = await Promise.all([
    pool.request()
      .input("CurrentUserId", sql.BigInt, user.UserId)
      .input("CurrentEmployeeOwnerAdminId", sql.BigInt, employeeOwnerAdminId ?? 0)
      .query<SqlRow>(userManagementInstalled ? `
      SELECT webUser.WebUserId AS UserId, webUser.DisplayName AS UserName, webUser.AdminFlg,
             ${employeesReady ? "employee.EmployeeId" : "CAST(NULL AS bigint) AS EmployeeId"},
             ${employeesReady ? "employee.OwnerAdminUserId" : "CAST(NULL AS bigint) AS OwnerAdminUserId"}
      FROM mkt.PRB_WebUser AS webUser
      ${employeesReady ? "LEFT JOIN mkt.Employee AS employee ON employee.WebUserId=webUser.WebUserId AND employee.ArchivedFlg='N'" : ""}
      WHERE webUser.ActiveFlg = 'Y'
        AND (webUser.AdminFlg = 'Y' OR webUser.MarketingFlg = 'Y' OR webUser.WebUserId = @CurrentUserId
          ${employeesReady ? "OR employee.EmployeeId IS NOT NULL" : ""})
        ${employeesReady ? "AND (employee.EmployeeId IS NULL OR employee.OwnerAdminUserId=@CurrentUserId OR employee.WebUserId=@CurrentUserId OR webUser.AdminFlg='Y' OR employee.OwnerAdminUserId=@CurrentEmployeeOwnerAdminId)" : ""}
      ORDER BY webUser.DisplayName, webUser.WebUserId
    ` : `
      SELECT [pkUserId] AS [UserId], [UserName], [AdminFlg]
      FROM [dbo].[mUser]
      WHERE [Active] = 'Y' AND ([AdminFlg] <> 'Y' OR [pkUserId] = @CurrentUserId)
      ORDER BY [UserName], [pkUserId]
    `),
    pool.request().input("companyId", sql.BigInt, user.CompanyId).query<SqlRow>(`
      SELECT lookup.[Purpose], lookup.[Name], lookup.[Code], lookup.[SortOrder]
      FROM [mkt].[PRB_Lookup] AS lookup
      WHERE lookup.[ClientCode] = N'DEFAULT' AND lookup.[Active] = 'Y'
        ${companiesReady ? "AND EXISTS (SELECT 1 FROM mkt.PRB_CompanyLookup AS owned WHERE owned.fkCompanyId=@companyId AND owned.Purpose=lookup.Purpose AND owned.Code=lookup.Code)" : ""}
      ORDER BY lookup.[Purpose], lookup.[SortOrder], lookup.[Name]
    `),
    pool
      .request()
      .input("FiscalYear", sql.NVarChar(10), fiscalYear)
      .query<SqlRow>(`
        SELECT [SeriesCode], [LastNo]
        FROM [mkt].[PRB_NumberSeries]
        WHERE [ClientCode] = N'DEFAULT' AND [FaYear] = @FiscalYear
          AND [SeriesCode] IN (N'ENQ', N'QUOTE')
      `),
  ]);

  let users: MktUser[] = userRows.recordset.map((row) => {
    const isAdmin = ynValue(row, "AdminFlg") === "Y";
    return {
      UserId: numberValue(row, "UserId"),
      UserName: stringValue(row, "UserName"),
      EmployeeId: nullableNumber(row, "EmployeeId"),
      OwnerAdminUserId: nullableNumber(row, "OwnerAdminUserId"),
      Role: isAdmin ? "Admin" : "Marketing Executive",
    };
  });
  if (user.AdminFlg !== "Y") {
    users = users.filter((candidate) =>
      candidate.Role === "Admin"
      || candidate.UserId === user.UserId
      || (employeeOwnerAdminId !== null
        && candidate.EmployeeId !== null
        && candidate.OwnerAdminUserId === employeeOwnerAdminId),
    );
  }
  const currentUserIsEmployee = users.some(candidate =>
    candidate.UserId === user.UserId && candidate.EmployeeId != null
  );
  const assignmentRows = projectAssignmentsReady && user.AdminFlg !== "Y"
    ? await pool.request().input("UserId", sql.BigInt, user.UserId).query<SqlRow>(`
        SELECT assignment.fkProjId AS ProjId, project.fkCustId AS CustId
        FROM mkt.PRB_ProjectEmployee AS assignment
        INNER JOIN dbo.mProject AS project ON project.pkProjId=assignment.fkProjId
        INNER JOIN mkt.Employee AS employee
          ON employee.WebUserId=assignment.fkEmployeeWebUserId AND employee.ArchivedFlg='N'
        INNER JOIN mkt.PRB_WebUser AS webUser
          ON webUser.WebUserId=employee.WebUserId AND webUser.ActiveFlg='Y'
        WHERE assignment.fkEmployeeWebUserId=@UserId
        ${preProjectsReady ? `
        UNION ALL
        SELECT assignment.fkProjId AS ProjId, project.fkCustId AS CustId
        FROM mkt.PRB_PreProjectEmployee AS assignment
        INNER JOIN mkt.PRB_PreProject AS project ON project.ProjectId=assignment.fkProjId
        INNER JOIN mkt.Employee AS employee
          ON employee.WebUserId=assignment.fkEmployeeWebUserId AND employee.ArchivedFlg='N'
        INNER JOIN mkt.PRB_WebUser AS webUser
          ON webUser.WebUserId=employee.WebUserId AND webUser.ActiveFlg='Y'
        WHERE assignment.fkEmployeeWebUserId=@UserId` : ""}
      `)
    : { recordset: [] as SqlRow[] };
  const assignedProjectIds = new Set(assignmentRows.recordset.map(row => numberValue(row, "ProjId")));
  const assignedEmployeeByProject = new Map(
    assignmentRows.recordset.map(row => [numberValue(row, "ProjId"), user.UserId]),
  );
  const assignedClientIds = new Set(assignmentRows.recordset.map(row => numberValue(row, "CustId")));

  const lookupCollections: PrismBootstrap["lookups"] = {
    ContType: [],
    ProjType: [],
    RoleCode: [],
    AccServiceType: [],
  };
  for (const row of lookupRows.recordset) {
    const purpose = stringValue(row, "Purpose");
    const name = stringValue(row, "Name");
    if (purpose === "ContType") lookupCollections.ContType.push(name);
    if (purpose === "ProjType") lookupCollections.ProjType.push(name);
    if (purpose === "RoleCode") lookupCollections.RoleCode.push(name);
    if (purpose === "AccServiceType") lookupCollections.AccServiceType.push(name);
  }

  const seq = { enq: 0, quote: 0 };
  for (const row of counterRows.recordset) {
    const counterName = stringValue(row, "SeriesCode");
    if (counterName === "ENQ") seq.enq = numberValue(row, "LastNo");
    if (counterName === "QUOTE") seq.quote = numberValue(row, "LastNo");
  }

  let customers: Customer[] = [];
  let contacts: Contact[] = [];
  let projects: Project[] = [];
  let enquiries: Enquiry[] = [];
  let interactions: EnquiryInteraction[] = [];
  let quotes: Quote[] = [];

  if (clientScope) {
    const legacyClientColumns = await pool.request().query<{ hasTelephone: number }>(`
      SELECT CASE WHEN COL_LENGTH(N'dbo.mCustomer', N'CustTele') IS NULL THEN 0 ELSE 1 END AS hasTelephone
    `);
    const legacyTelephone = legacyClientColumns.recordset[0]?.hasTelephone === 1
      ? "[CustTele]" : "CAST(N'' AS varchar(30)) AS [CustTele]";
    const [customerRows, contactRows, webStorageInstalled] = await Promise.all([
      pool.request().query<SqlRow>(`
        SELECT [pkCustID] AS [CustId], [CustName], [CustAlias], [PanNum], [GstNum],
               [CustAddress], [CustMail], [ContactPerson], [Mobile], ${legacyTelephone},
               [Notes], [Active], [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate]
        FROM [dbo].[mCustomer]
        ORDER BY [CustName], [pkCustID]
      `),
      pool.request().query<SqlRow>(`
        SELECT c.[pkContID] AS [ContId], cc.[cpkCustId] AS [fkCustId],
               cc.[cpkSrno], c.[ContType], c.[ContPerson], c.[ContAddress],
               c.[ContMobile1], c.[ContMobile2], c.[ContTele1], c.[ContTele2],
               c.[ContMail1], c.[ContMail2], c.[Notes], c.[Active],
               cc.[DefaultFlg], c.[fkUserIDO], c.[fkUserID],
               c.[CreateDate], c.[ModifiedDate]
        FROM [dbo].[mCustomer_Contact] AS cc
        INNER JOIN [dbo].[mContact] AS c ON c.[pkContID] = cc.[fkContId]
        ORDER BY cc.[cpkCustId], cc.[cpkSrno]
      `),
      webClientStorageInstalled(),
    ]);
    let webCustomerRows: SqlRow[] = [];
    let webContactRows: SqlRow[] = [];
    if (webStorageInstalled) {
      const [webCustomers, webContacts] = await Promise.all([
        pool.request().query<SqlRow>(`
          SELECT [WebClientId] AS [CustId], [CustName], [CustAlias], [PanNum], [GstNum],
                 [CustAddress], [CustMail], [ContactPerson], [Mobile], [CustTele],
                 [Notes], [Active], [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate]
          FROM [mkt].[PRB_WebClient]
          ORDER BY [CustName], [WebClientId]
        `),
        pool.request().query<SqlRow>(`
          SELECT c.[WebContactId] AS [ContId], cc.[fkWebClientId] AS [fkCustId],
                 cc.[cpkSrno], c.[ContType], c.[ContPerson], c.[ContAddress],
                 c.[ContMobile1], c.[ContMobile2], c.[ContTele1], c.[ContTele2],
                 c.[ContMail1], c.[ContMail2], c.[Notes], c.[Active],
                 cc.[DefaultFlg], c.[fkUserIDO], c.[fkUserID],
                 c.[CreateDate], c.[ModifiedDate]
          FROM [mkt].[PRB_WebClientContact] AS cc
          INNER JOIN [mkt].[PRB_WebContact] AS c
            ON c.[WebContactId] = cc.[fkWebContactId]
          ORDER BY cc.[fkWebClientId], cc.[cpkSrno]
        `),
      ]);
      webCustomerRows = webCustomers.recordset;
      webContactRows = webContacts.recordset;
    }
    customers = [...customerRows.recordset, ...webCustomerRows].map((row) => ({
      CustId: numberValue(row, "CustId"),
      CustName: stringValue(row, "CustName"),
      CustAlias: stringValue(row, "CustAlias"),
      PanNum: stringValue(row, "PanNum"),
      GstNum: stringValue(row, "GstNum"),
      CustAddress: stringValue(row, "CustAddress"),
      CustMail: stringValue(row, "CustMail"),
      ContactPerson: stringValue(row, "ContactPerson"),
      Mobile: stringValue(row, "Mobile"),
      CustTele: stringValue(row, "CustTele"),
      Notes: stringValue(row, "Notes"),
      Active: ynValue(row, "Active"),
      fkUserIDO: numberValue(row, "fkUserIDO"),
      fkUserID: numberValue(row, "fkUserID"),
      CreateDate: dateValue(row, "CreateDate"),
      ModifiedDate: dateValue(row, "ModifiedDate"),
    }));
    contacts = [...contactRows.recordset, ...webContactRows].map((row) => ({
      ContId: numberValue(row, "ContId"),
      fkCustId: numberValue(row, "fkCustId"),
      cpkSrno: numberValue(row, "cpkSrno"),
      ContType: stringValue(row, "ContType"),
      ContPerson: stringValue(row, "ContPerson"),
      ContAddress: stringValue(row, "ContAddress"),
      ContMobile1: stringValue(row, "ContMobile1"),
      ContMobile2: stringValue(row, "ContMobile2"),
      ContTele1: stringValue(row, "ContTele1"),
      ContTele2: stringValue(row, "ContTele2"),
      ContMail1: stringValue(row, "ContMail1"),
      ContMail2: stringValue(row, "ContMail2"),
      Notes: stringValue(row, "Notes"),
      Active: ynValue(row, "Active"),
      DefaultFlg: ynValue(row, "DefaultFlg"),
      fkUserIDO: numberValue(row, "fkUserIDO"),
      fkUserID: numberValue(row, "fkUserID"),
      CreateDate: dateValue(row, "CreateDate"),
      ModifiedDate: dateValue(row, "ModifiedDate"),
    }));
    if (clientScope === "own") {
      const ownClientIds = new Set(
        customers
          .filter((customer) => customer.fkUserIDO === user.UserId || assignedClientIds.has(customer.CustId))
          .map((customer) => customer.CustId),
      );
      customers = customers.filter((customer) => ownClientIds.has(customer.CustId));
      contacts = contacts.filter((contact) => ownClientIds.has(contact.fkCustId) || contact.fkUserIDO === user.UserId);
    }
  }

  if (projectScope) {
    const [projectRows, estimateRows, roleRows, socialRows] = await Promise.all([
      pool.request().input("CurrentUserId", sql.BigInt, user.UserId).query<SqlRow>(`
        SELECT p.[pkProjId] AS [ProjId], p.[fkCustId], p.[fkContId],
               p.[ProjName], p.[ProjAlias], p.[ProjType], p.[DealHrs], p.[DealMin],
               p.[Notes], p.[Active], p.[fkUserIDO], p.[fkUserID], p.[IsPreProject],
               p.[CreateDate], p.[ModifiedDate], ps.[ProjStatusCode] AS [DesktopStatus],
               pm.[FullProjName], pm.[MktStatus], pm.[fkEnquiryId],
               pm.[fkInChargeUserId], pm.[PackageFlg], pm.[DiscountGiven],
               ${projectAssignmentsReady ? `CASE
                  WHEN (webUser.AdminFlg='Y' AND (
                    projectEmployee.fkAssignedByAdminUserId=@CurrentUserId
                    OR assignedEmployee.OwnerAdminUserId=@CurrentUserId
                  ))
                   OR (webUser.AdminFlg<>'Y' AND projectEmployee.fkEmployeeWebUserId=@CurrentUserId)
                 THEN projectEmployee.fkEmployeeWebUserId ELSE NULL END` : "CAST(NULL AS bigint)"} AS [fkProjectInChargeUserId],
               ${projectAssignmentsReady ? `CASE
                 WHEN projectEmployee.fkProjId IS NOT NULL
                    AND NOT ((webUser.AdminFlg='Y' AND (
                      projectEmployee.fkAssignedByAdminUserId=@CurrentUserId
                      OR assignedEmployee.OwnerAdminUserId=@CurrentUserId
                    ))
                     OR (webUser.AdminFlg<>'Y' AND projectEmployee.fkEmployeeWebUserId=@CurrentUserId))
                 THEN CAST(1 AS bit) ELSE CAST(0 AS bit) END` : "CAST(0 AS bit)"} AS [projectEmployeeAssignmentRestricted],
               pm.[DiscountToAdjust], pm.[DiscountAdjusted], pm.[Credits],
               sm.[AllowJobEntry], sm.[AllowChallan]
        FROM (
          SELECT pkProjId, fkCustId, fkContId, ProjName, ProjAlias, ProjType,
                 DealHrs, DealMin, Notes, Active, fkUserIDO, fkUserID,
                 CreateDate, ModifiedDate, fkProjStatusId, CAST(0 AS bit) AS IsPreProject
          FROM dbo.mProject
          ${preProjectsReady ? `
          UNION ALL
          SELECT ProjectId, fkCustId, fkContId, ProjName, ProjAlias, ProjType,
                 DealHrs, DealMin, Notes, Active, fkUserIDO, fkUserID,
                 CreateDate, ModifiedDate, CAST(NULL AS bigint), CAST(1 AS bit)
          FROM mkt.PRB_PreProject` : ""}
        ) AS p
        LEFT JOIN [dbo].[mProjectStatus] AS ps ON ps.[pkProjStatusId] = p.[fkProjStatusId]
        LEFT JOIN [mkt].[PRB_ProjectMkt] AS pm ON pm.[fkProjId] = p.[pkProjId]
        ${projectAssignmentsReady ? `LEFT JOIN (
          SELECT fkProjId, fkEmployeeWebUserId, fkAssignedByAdminUserId FROM mkt.PRB_ProjectEmployee
          ${preProjectsReady ? "UNION ALL SELECT fkProjId, fkEmployeeWebUserId, fkAssignedByAdminUserId FROM mkt.PRB_PreProjectEmployee" : ""}
        ) AS projectEmployee ON projectEmployee.[fkProjId]=p.[pkProjId]` : ""}
        ${projectAssignmentsReady ? "LEFT JOIN [mkt].[Employee] AS assignedEmployee ON assignedEmployee.WebUserId=projectEmployee.fkEmployeeWebUserId" : ""}
        ${projectAssignmentsReady ? "LEFT JOIN [mkt].[PRB_WebUser] AS webUser ON webUser.WebUserId=@CurrentUserId" : ""}
        LEFT JOIN [mkt].[PRB_StatusMap] AS sm
          ON sm.[ClientCode] = N'DEFAULT' AND sm.[MktStatus] = pm.[MktStatus]
        ORDER BY p.[ProjName], p.[pkProjId]
      `),
      pool.request().query<SqlRow>(`
        SELECT [fkProjId], [cpkSrno] AS [EstId], [AccServiceType], [EstHrs],
               [LimitValue], [AlertPct]
        FROM [mkt].[PRB_ProjectEstimate]
        ORDER BY [fkProjId], [cpkSrno]
      `),
      pool.request().query<SqlRow>(`
        SELECT [fkProjId], [cpkSrno] AS [RoleId], [RoleCode], [PersonName], [fkContId]
        FROM [mkt].[PRB_ProjectRole]
        ORDER BY [fkProjId], [cpkSrno]
      `),
      pool.request().query<SqlRow>(`
        SELECT [fkProjId], [cpkSrno] AS [LinkId], [LinkType], [Url], [Notes]
        FROM [mkt].[PRB_ProjectSocial]
        ORDER BY [fkProjId], [cpkSrno]
      `),
    ]);

    const estimatesByProject = new Map<number, Project["Estimates"]>();
    for (const row of estimateRows.recordset) {
      const projectId = numberValue(row, "fkProjId");
      const list = estimatesByProject.get(projectId) ?? [];
      list.push({
        EstId: numberValue(row, "EstId"),
        AccServiceType: stringValue(row, "AccServiceType"),
        EstHrs: numberValue(row, "EstHrs"),
        LimitValue: numberValue(row, "LimitValue"),
        AlertPct: numberValue(row, "AlertPct"),
      });
      estimatesByProject.set(projectId, list);
    }
    const rolesByProject = new Map<number, Project["Roles"]>();
    for (const row of roleRows.recordset) {
      const projectId = numberValue(row, "fkProjId");
      const list = rolesByProject.get(projectId) ?? [];
      list.push({
        RoleId: numberValue(row, "RoleId"),
        RoleCode: stringValue(row, "RoleCode"),
        PersonName: stringValue(row, "PersonName"),
        fkContId: numberValue(row, "fkContId"),
      });
      rolesByProject.set(projectId, list);
    }
    const linksByProject = new Map<number, Project["Links"]>();
    for (const row of socialRows.recordset) {
      const projectId = numberValue(row, "fkProjId");
      const linkType = stringValue(row, "LinkType");
      const list = linksByProject.get(projectId) ?? [];
      list.push({
        LinkId: numberValue(row, "LinkId"),
        LinkType: ["Instagram", "YouTube", "Facebook"].includes(linkType)
          ? (linkType as Project["Links"][number]["LinkType"])
          : "Other",
        Url: stringValue(row, "Url"),
        Notes: stringValue(row, "Notes"),
      });
      linksByProject.set(projectId, list);
    }

    projects = projectRows.recordset.map((row) => {
      const projectId = numberValue(row, "ProjId");
      const rawDesktopStatus = nullableString(row, "DesktopStatus");
      const desktopStatus: Project["fkProjStatusId"] =
        rawDesktopStatus &&
        ["WIP", "Complete", "ProfInv", "Invoice", "Paid", "Closed"].includes(
          rawDesktopStatus,
        )
          ? (rawDesktopStatus as NonNullable<Project["fkProjStatusId"]>)
          : null;
      const mappedStatus = nullableString(row, "MktStatus");
      const mktStatus: Project["MktStatus"] =
        desktopStatus === "Closed"
          ? "Closed"
          : desktopStatus && ["Complete", "ProfInv", "Invoice", "Paid"].includes(desktopStatus)
            ? "Work Done"
            : mappedStatus === "Discussion" ||
        mappedStatus === "Project Approved" ||
        mappedStatus === "Work In Progress" ||
        mappedStatus === "Work Done" ||
        mappedStatus === "Closed"
          ? mappedStatus
          : "Project Approved";
      return {
        ProjId: projectId,
        isPreProject: row.IsPreProject === true || numberValue(row, "IsPreProject") === 1,
        fkCustId: numberValue(row, "fkCustId"),
        fkContId: numberValue(row, "fkContId"),
        ProjName: stringValue(row, "ProjName"),
        ProjAlias: stringValue(row, "ProjAlias"),
        ProjType: stringValue(row, "ProjType"),
        DealHrs: numberValue(row, "DealHrs"),
        DealMin: numberValue(row, "DealMin"),
        Notes: stringValue(row, "Notes"),
        Active: ynValue(row, "Active"),
        fkProjStatusId: desktopStatus,
        FullProjName: stringValue(row, "FullProjName", stringValue(row, "ProjName")),
        MktStatus: mktStatus,
        fkInChargeUserId: numberValue(row, "fkInChargeUserId", numberValue(row, "fkUserID")),
        fkProjectInChargeUserId: nullableNumber(row, "fkProjectInChargeUserId"),
        projectEmployeeAssignmentRestricted: ynValue(row, "projectEmployeeAssignmentRestricted") === "Y" || row.projectEmployeeAssignmentRestricted === true || numberValue(row, "projectEmployeeAssignmentRestricted") === 1,
        fkEnquiryId: nullableNumber(row, "fkEnquiryId"),
        PackageFlg: ynValue(row, "PackageFlg"),
        DiscountGiven: numberValue(row, "DiscountGiven"),
        DiscountToAdjust: numberValue(row, "DiscountToAdjust"),
        DiscountAdjusted: numberValue(row, "DiscountAdjusted"),
        AllowJobEntry: ynValue(row, "AllowJobEntry"),
        AllowChallan: ynValue(row, "AllowChallan"),
        Credits: stringValue(row, "Credits"),
        Estimates: estimatesByProject.get(projectId) ?? [],
        Roles: rolesByProject.get(projectId) ?? [],
        Links: linksByProject.get(projectId) ?? [],
        fkUserIDO: numberValue(row, "fkUserIDO"),
        fkUserID: numberValue(row, "fkUserID"),
        CreateDate: dateValue(row, "CreateDate"),
        ModifiedDate: dateValue(row, "ModifiedDate"),
      };
    });
    if (projectScope === "own") {
      projects = projects.filter(
        (project) => currentUserIsEmployee
          ? canEmployeeAccessAssignedProject(user.UserId, assignedEmployeeByProject.get(project.ProjId) ?? null)
          : canAccessProject(
              user.UserId,
              false,
              project.fkUserIDO,
              assignedProjectIds.has(project.ProjId) ? user.UserId : null,
            ),
      );
    }
  }

  if (workspaceScope) {
    const quoteLineDiscountColumn = await pool.request().query<{ installed: number }>(`
      SELECT CASE WHEN COL_LENGTH(N'mkt.PRB_QuoteDet', N'LineDiscountAmt') IS NULL THEN 0 ELSE 1 END AS installed
    `);
    const lineDiscountSelect = quoteLineDiscountColumn.recordset[0]?.installed === 1
      ? "[LineDiscountAmt]"
      : "CAST(0 AS decimal(18,2)) AS [LineDiscountAmt]";
    const quoteCarryForwardSchema = await pool.request().query<{ deferredInstalled: number; creditInstalled: number }>(`
      SELECT
        CASE WHEN COL_LENGTH(N'mkt.PRB_QuoteMain', N'DiscountDeferredFlg') IS NULL THEN 0 ELSE 1 END AS deferredInstalled,
        CASE WHEN COL_LENGTH(N'mkt.PRB_QuoteMain', N'CreditAppliedAmt') IS NULL THEN 0 ELSE 1 END AS creditInstalled
    `);
    const quoteGstSchema = await pool.request().query<{ installed: number }>(`
      SELECT CASE WHEN COL_LENGTH(N'mkt.PRB_QuoteMain', N'GstTreatment') IS NOT NULL
        AND COL_LENGTH(N'mkt.PRB_QuoteMain', N'GstRate') IS NOT NULL THEN 1 ELSE 0 END AS installed
    `);
    const quoteGstSelect = quoteGstSchema.recordset[0]?.installed === 1
      ? "[GstTreatment], [GstRate]"
      : "CAST('INTRA' AS varchar(16)) AS [GstTreatment], CAST(18 AS decimal(5,2)) AS [GstRate]";
    const quoteInternalRemarksSchema = await pool.request().query<{ installed: number }>(`
      SELECT CASE WHEN COL_LENGTH(N'mkt.PRB_QuoteMain', N'InternalRemarks') IS NULL THEN 0 ELSE 1 END AS installed
    `);
    const quoteInternalRemarksSelect = quoteInternalRemarksSchema.recordset[0]?.installed === 1
      ? "[InternalRemarks]"
      : "CAST(N'' AS nvarchar(max)) AS [InternalRemarks]";
    const quoteFinanceSelect = [
      quoteCarryForwardSchema.recordset[0]?.deferredInstalled === 1
        ? "[DiscountDeferredFlg]"
        : "CAST('N' AS varchar(2)) AS [DiscountDeferredFlg]",
      quoteCarryForwardSchema.recordset[0]?.creditInstalled === 1
        ? "[CreditAppliedAmt]"
        : "CAST(0 AS decimal(18,2)) AS [CreditAppliedAmt]",
    ].join(", ");
    const [enquiryRows, interactionRows, quoteRows, quoteLineRows] = await Promise.all([
      pool.request().query<SqlRow>(`
        SELECT [pkEnquiryId] AS [EnquiryId], [EnqNo], [fkCustId], [fkContId],
               [Source], [Requirement], [ExpectedValue], [ExpectedStartDate],
               [fkOwnerUserId], [NextFollowUpDate], [FollowUpNote], [Stage],
               [PrevStage], [LostReason], [LostNotes], [HoldResumeDate], [HoldNote],
               [fkProjId], [UnreadFlg], [LastActivityDate], [fkUserIDO], [fkUserID],
               [CreateDate], [ModifiedDate]
        FROM [mkt].[PRB_Enquiry]
        ORDER BY [LastActivityDate] DESC, [pkEnquiryId] DESC
      `),
      pool.request().query<SqlRow>(`
        SELECT interaction.[pkInteractionId] AS [InteractionId],
               interaction.[fkEnquiryId], interaction.[Kind], interaction.[Direction],
               interaction.[Channel], interaction.[InteractionType], interaction.[Subject],
               interaction.[Body], interaction.[fkInteractionUserId] AS [fkUserId], interaction.[InteractionDate],
               interaction.[DeliveryStatus], interaction.[fkQuoteId],
               interaction.[fkCorrectsId],
               CASE
                 WHEN interaction.[CorrectedFlg] = 'Y' OR EXISTS (
                   SELECT 1
                   FROM [mkt].[PRB_EnquiryInteraction] AS correction
                   WHERE correction.[fkCorrectsId] = interaction.[pkInteractionId]
                 ) THEN 'Y' ELSE 'N'
               END AS [CorrectedFlg],
               interaction.[RateAsked], interaction.[RateOffered],
               interaction.[DiscReqAmt], interaction.[DiscReqPct],
               interaction.[DiscApprAmt], interaction.[DiscApprPct],
               interaction.[NegotiationReason] AS [Reason], interaction.[NegApprovalStatus],
               interaction.[CallDurationMin], interaction.[CallOutcome],
               interaction.[AttachmentsJson]
        FROM [mkt].[PRB_EnquiryInteraction] AS interaction
        ORDER BY interaction.[fkEnquiryId], interaction.[InteractionDate],
                 interaction.[cpkSrno]
      `),
      pool.request().query<SqlRow>(`
        SELECT [pkQuoteId] AS [QuoteId], [fkEnquiryId], [QuoteNo], [VersionNo],
               [QuoteDate], [ValidTill], [QuoteStatus], [ApprovalStatus],
                [ScopeOfWork], ${quoteInternalRemarksSelect}, [Terms], [DiscountAmt], [DiscountAdjustFlg],
               ${quoteFinanceSelect},
               ${quoteGstSelect},
               [SubTotal], [TotalAmt], [fkUserIDO], [fkUserID],
               [CreateDate], [ModifiedDate]
        FROM [mkt].[PRB_QuoteMain]
        ORDER BY [QuoteDate] DESC, [QuoteNo], [VersionNo] DESC
      `),
      pool.request().query<SqlRow>(`
        SELECT [fkQuoteId] AS [QuoteId], [cpkSrno] AS [QuoteDetId],
               [AccServiceType], [EstHrs], [EstMin], [Rate], [Amount],
                [AmountManualFlg], ${lineDiscountSelect}
        FROM [mkt].[PRB_QuoteDet]
        ORDER BY [fkQuoteId], [cpkSrno]
      `),
    ]);
    enquiries = enquiryRows.recordset.map((row) => ({
      EnquiryId: numberValue(row, "EnquiryId"),
      EnqNo: stringValue(row, "EnqNo"),
      fkCustId: numberValue(row, "fkCustId"),
      fkContId: numberValue(row, "fkContId"),
      Source: stringValue(row, "Source") as Enquiry["Source"],
      Requirement: stringValue(row, "Requirement"),
      ExpectedValue: numberValue(row, "ExpectedValue"),
      ExpectedStartDate: nullableDate(row, "ExpectedStartDate"),
      fkOwnerUserId: numberValue(row, "fkOwnerUserId"),
      NextFollowUpDate: nullableDate(row, "NextFollowUpDate"),
      FollowUpNote: stringValue(row, "FollowUpNote"),
      Stage: stringValue(row, "Stage") as Enquiry["Stage"],
      PrevStage: nullableString(row, "PrevStage") as Enquiry["PrevStage"],
      LostReason: stringValue(row, "LostReason"),
      LostNotes: stringValue(row, "LostNotes"),
      HoldResumeDate: nullableDate(row, "HoldResumeDate"),
      HoldNote: stringValue(row, "HoldNote"),
      fkProjId: nullableNumber(row, "fkProjId"),
      UnreadFlg: ynValue(row, "UnreadFlg"),
      LastActivityDate: dateValue(row, "LastActivityDate"),
      fkUserIDO: numberValue(row, "fkUserIDO"),
      fkUserID: numberValue(row, "fkUserID"),
      CreateDate: dateValue(row, "CreateDate"),
      ModifiedDate: dateValue(row, "ModifiedDate"),
    }));
    interactions = interactionRows.recordset.map((row) => {
      const attachmentRows = safeJsonArray(row["AttachmentsJson"]);
      const attachments = attachmentRows.filter(
        (entry): entry is EnquiryInteraction["Attachments"][number] => {
          if (typeof entry !== "object" || entry === null) return false;
          const attachment = entry as Record<string, unknown>;
          return (
            typeof attachment["FileId"] === "number" &&
            typeof attachment["FileName"] === "string" &&
            typeof attachment["FileSize"] === "number" &&
            ["PDF", "Image", "Word", "Excel", "Other"].includes(
              String(attachment["FileType"]),
            ) &&
            (attachment["DataUrl"] === undefined ||
              typeof attachment["DataUrl"] === "string") &&
            (attachment["StorageId"] === undefined ||
              typeof attachment["StorageId"] === "string") &&
            (typeof attachment["DataUrl"] === "string" ||
              typeof attachment["StorageId"] === "string")
          );
        },
      );
      const publicAttachments = attachments.map((attachment) => ({
        FileId: attachment.FileId,
        FileName: attachment.FileName,
        FileSize: attachment.FileSize,
        FileType: attachment.FileType,
        ...(typeof (attachment as unknown as Record<string, unknown>)["DataUrl"] === "string"
          ? { DataUrl: (attachment as unknown as Record<string, unknown>)["DataUrl"] as string }
          : {}),
        ...(typeof (attachment as unknown as Record<string, unknown>)["StorageId"] === "string"
          ? { StorageId: (attachment as unknown as Record<string, unknown>)["StorageId"] as string }
          : {}),
      }));
      const interaction: EnquiryInteraction = {
        InteractionId: numberValue(row, "InteractionId"),
        fkEnquiryId: numberValue(row, "fkEnquiryId"),
        Kind: stringValue(row, "Kind") as EnquiryInteraction["Kind"],
        Direction: nullableString(row, "Direction") as EnquiryInteraction["Direction"],
        Channel: nullableString(row, "Channel") as EnquiryInteraction["Channel"],
        InteractionType: nullableString(row, "InteractionType") as EnquiryInteraction["InteractionType"],
        Subject: stringValue(row, "Subject"),
        Body: stringValue(row, "Body"),
        fkUserId: numberValue(row, "fkUserId"),
        InteractionDate: dateValue(row, "InteractionDate"),
        DeliveryStatus: nullableString(row, "DeliveryStatus") as EnquiryInteraction["DeliveryStatus"],
        fkQuoteId: nullableNumber(row, "fkQuoteId"),
        fkCorrectsId: nullableNumber(row, "fkCorrectsId"),
        CorrectedFlg: ynValue(row, "CorrectedFlg"),
        Attachments: publicAttachments,
      };
      const numericOptionalKeys = [
        ["RateAsked", "RateAsked"],
        ["RateOffered", "RateOffered"],
        ["DiscReqAmt", "DiscReqAmt"],
        ["DiscReqPct", "DiscReqPct"],
        ["DiscApprAmt", "DiscApprAmt"],
        ["DiscApprPct", "DiscApprPct"],
        ["CallDurationMin", "CallDurationMin"],
      ] as const;
      for (const [sourceKey, targetKey] of numericOptionalKeys) {
        const parsed = nullableNumber(row, sourceKey);
        if (parsed !== null) {
          (interaction as unknown as Record<string, unknown>)[targetKey] = parsed;
        }
      }
      const reason = nullableString(row, "Reason");
      const callOutcome = nullableString(row, "CallOutcome");
      if (reason !== null) {
        (interaction as unknown as Record<string, unknown>)["Reason"] = reason;
      }
      if (callOutcome !== null) {
        (interaction as unknown as Record<string, unknown>)["CallOutcome"] = callOutcome;
      }
      const approvalStatus = nullableString(row, "NegApprovalStatus");
      if (approvalStatus !== null) {
        (interaction as unknown as Record<string, unknown>)["NegApprovalStatus"] =
          approvalStatus;
      }
      return interaction;
    });
    const linesByQuote = new Map<number, Quote["Lines"]>();
    for (const row of quoteLineRows.recordset) {
      const quoteId = numberValue(row, "QuoteId");
      const list = linesByQuote.get(quoteId) ?? [];
      list.push({
        QuoteDetId: numberValue(row, "QuoteDetId"),
        AccServiceType: stringValue(row, "AccServiceType"),
        EstHrs: numberValue(row, "EstHrs"),
        EstMin: numberValue(row, "EstMin"),
        Rate: numberValue(row, "Rate"),
        Amount: numberValue(row, "Amount"),
        AmountManualFlg: ynValue(row, "AmountManualFlg"),
        LineDiscountAmt: numberValue(row, "LineDiscountAmt"),
      });
      linesByQuote.set(quoteId, list);
    }
    quotes = quoteRows.recordset.map((row) => {
      const quoteId = numberValue(row, "QuoteId");
      return {
        QuoteId: quoteId,
        fkEnquiryId: numberValue(row, "fkEnquiryId"),
        QuoteNo: stringValue(row, "QuoteNo"),
        VersionNo: numberValue(row, "VersionNo"),
        QuoteDate: dateValue(row, "QuoteDate"),
        ValidTill: dateValue(row, "ValidTill"),
        QuoteStatus: stringValue(row, "QuoteStatus") as Quote["QuoteStatus"],
        ApprovalStatus: stringValue(row, "ApprovalStatus") as Quote["ApprovalStatus"],
        ScopeOfWork: stringValue(row, "ScopeOfWork"),
        InternalRemarks: stringValue(row, "InternalRemarks"),
        Terms: stringValue(row, "Terms"),
        DiscountAmt: numberValue(row, "DiscountAmt"),
        DiscountAdjustFlg: ynValue(row, "DiscountAdjustFlg"),
        DiscountDeferredFlg: ynValue(row, "DiscountDeferredFlg"),
        CreditAppliedAmt: numberValue(row, "CreditAppliedAmt"),
        GstTreatment: stringValue(row, "GstTreatment") as NonNullable<Quote["GstTreatment"]>,
        GstRate: numberValue(row, "GstRate", 18),
        SubTotal: numberValue(row, "SubTotal"),
        TotalAmt: numberValue(row, "TotalAmt"),
        Lines: linesByQuote.get(quoteId) ?? [],
        fkUserIDO: numberValue(row, "fkUserIDO"),
        fkUserID: numberValue(row, "fkUserID"),
        CreateDate: dateValue(row, "CreateDate"),
        ModifiedDate: dateValue(row, "ModifiedDate"),
      };
    });
    if (workspaceScope === "own") {
      const ownEnquiryIds = new Set(
        enquiries
          .filter((enquiry) => currentUserIsEmployee
            ? employeeOwnsWorkspaceEnquiry(user.UserId, enquiry.fkOwnerUserId)
            : enquiry.fkUserIDO === user.UserId
              || enquiry.fkOwnerUserId === user.UserId
              || (enquiry.fkProjId !== null && assignedProjectIds.has(enquiry.fkProjId)),
          )
          .map((enquiry) => enquiry.EnquiryId),
      );
      enquiries = enquiries.filter((enquiry) => ownEnquiryIds.has(enquiry.EnquiryId));
      interactions = interactions.filter((item) =>
        ownEnquiryIds.has(item.fkEnquiryId),
      );
      quotes = quotes.filter((quote) => ownEnquiryIds.has(quote.fkEnquiryId));
    }
    if (!menus.get("quotes")) {
      quotes = [];
      interactions = interactions.filter((interaction) => interaction.fkQuoteId === null);
    }
    if (!menus.get("workspace")) interactions = [];
    if (!menus.get("enquiries") && !menus.get("workspace")) enquiries = [];
  }

  let clientCredits: { CustId: number; AvailableAmt: number }[] = [];
  if (workspaceScope) {
    const creditRows = await pool.request().input("companyId", sql.BigInt, user.CompanyId).query<SqlRow>(`
      SELECT legacy.fkCustId AS CustId,
             SUM(pm.DiscountToAdjust - pm.DiscountAdjusted) AS AvailableAmt
      FROM mkt.PRB_ProjectMkt AS pm
      INNER JOIN dbo.mProject AS legacy ON legacy.pkProjId=pm.fkProjId
      WHERE pm.DiscountToAdjust > pm.DiscountAdjusted
        ${companiesReady ? "AND EXISTS (SELECT 1 FROM mkt.PRB_CompanyRecord AS owned WHERE owned.fkCompanyId=@companyId AND owned.EntityType=N'project' AND owned.EntityId=pm.fkProjId)" : ""}
      GROUP BY legacy.fkCustId
    `);
    const visibleClientIds = new Set([
      ...customers.map((customer) => customer.CustId),
      ...contacts.map((contact) => contact.fkCustId),
      ...projects.map((project) => project.fkCustId),
      ...enquiries.map((enquiry) => enquiry.fkCustId),
    ]);
    clientCredits = creditRows.recordset
      .map((row) => ({
        CustId: numberValue(row, "CustId"),
        AvailableAmt: numberValue(row, "AvailableAmt"),
      }))
      .filter((credit) =>
        user.AdminFlg === "Y" || workspaceScope === "all" || visibleClientIds.has(credit.CustId),
      );
  }

  const snapshot: PrismBootstrap = {
    menus: [...menus.entries()]
      .filter(([, scope]) => scope !== null)
      .map(([menu]) => menu),
    actionPermissions,
    archiveItems,
    archivedKeys,
    users,
    customers,
    contacts,
    projects,
    clientCredits,
    companyGst,
    gstConfigurationError,
    companyInfo,
    enquiries,
    interactions,
    quotes,
    lookups: lookupCollections,
    seq,
    employeeAssignmentsReady: projectAssignmentsReady,
    preProjectStorageReady: preProjectsReady,
  };
  if (companiesReady) {
    const [records, memberships] = await Promise.all([
      pool.request().input("companyId", sql.BigInt, user.CompanyId).query<{ EntityType: string; EntityId: number }>(
        "SELECT EntityType, EntityId FROM mkt.PRB_CompanyRecord WHERE fkCompanyId=@companyId",
      ),
      pool.request().input("companyId", sql.BigInt, user.CompanyId).query<{ UserId: number }>(
        "SELECT fkWebUserId AS UserId FROM mkt.PRB_CompanyMembership WHERE fkCompanyId=@companyId",
      ),
    ]);
    return filterCompanySnapshot(snapshot, records.recordset, memberships.recordset.map(row => row.UserId));
  }

  return snapshot;
}
