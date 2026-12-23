import { Router, type IRouter, type Request, type Response } from "express";
import sql from "mssql";
import {
  ExecutePrismCommandBody,
  GetPrismBootstrapResponse,
  type AuthUser,
  type PrismCommandInput,
} from "@workspace/api-zod";
import { clearSessionCookie, getSessionUser, setNoStore } from "../lib/prism-auth";
import { ApiError, requirePrismPool } from "../lib/prism-database";
import { logger } from "../lib/logger";
import {
  getPrismMenuScope,
  loadPrismSnapshot,
} from "../lib/prism-repository";
import { assertCompanyCommand, executePrismCommand } from "../lib/prism-mutations";
import { loadCurrentWebUser } from "../lib/prism-web-users";
import { companyIsolationInstalled } from "../lib/prism-company";
import { webClientStorageInstalled } from "../lib/prism-web-clients";
import {
  activeEmployeeProfile,
  employeeOwnsWorkspaceEnquiry,
  employeeStorageInstalled,
  projectEmployeeAssignmentsInstalled,
} from "../lib/prism-employees";
import { preProjectStorageInstalled } from "../lib/prism-preprojects";
import { actionRightsInstalled, assertActionRight } from "../lib/prism-action-rights";
import { clientRecordStore } from "../lib/prism-record-store";
import { archiveSection } from "../lib/prism-archive";
import {
  communicationDocumentContentType,
  readCommunicationAttachment,
  removeStagedCommunicationAttachments,
  storeCommunicationAttachments,
} from "../lib/prism-document-storage";

const router: IRouter = Router();

async function employeeHasProjectForClient(userId: number, customerId: number): Promise<boolean> {
  if (!(await projectEmployeeAssignmentsInstalled())) return false;
  const preReady = await preProjectStorageInstalled(requirePrismPool());
  const result = await requirePrismPool().request()
    .input("userId", sql.BigInt, userId)
    .input("customerId", sql.BigInt, customerId)
    .query<{ assigned: number }>(`
      SELECT TOP (1) 1 AS assigned
      FROM mkt.PRB_ProjectEmployee AS assignment
      INNER JOIN dbo.mProject AS project ON project.pkProjId=assignment.fkProjId
      INNER JOIN mkt.Employee AS employee
        ON employee.WebUserId=assignment.fkEmployeeWebUserId AND employee.ArchivedFlg='N'
      INNER JOIN mkt.PRB_WebUser AS webUser
        ON webUser.WebUserId=employee.WebUserId AND webUser.ActiveFlg='Y'
      WHERE assignment.fkEmployeeWebUserId=@userId AND project.fkCustId=@customerId
      ${preReady ? `
      UNION ALL
      SELECT TOP (1) 1 AS assigned
      FROM mkt.PRB_PreProjectEmployee AS assignment
      INNER JOIN mkt.PRB_PreProject AS project ON project.ProjectId=assignment.fkProjId
      INNER JOIN mkt.Employee AS employee
        ON employee.WebUserId=assignment.fkEmployeeWebUserId AND employee.ArchivedFlg='N'
      INNER JOIN mkt.PRB_WebUser AS webUser
        ON webUser.WebUserId=employee.WebUserId AND webUser.ActiveFlg='Y'
      WHERE assignment.fkEmployeeWebUserId=@userId AND project.fkCustId=@customerId` : ""}
    `);
  return result.recordset.length > 0;
}

async function employeeHasAssignedProject(userId: number, projectId: number): Promise<boolean> {
  if (!(await projectEmployeeAssignmentsInstalled())) return false;
  const preReady = await preProjectStorageInstalled(requirePrismPool());
  const result = await requirePrismPool().request()
    .input("userId", sql.BigInt, userId)
    .input("projectId", sql.BigInt, projectId)
    .query<{ assigned: number }>(`
      SELECT TOP (1) 1 AS assigned
      FROM mkt.PRB_ProjectEmployee AS assignment
      INNER JOIN mkt.Employee AS employee
        ON employee.WebUserId=assignment.fkEmployeeWebUserId AND employee.ArchivedFlg='N'
      INNER JOIN mkt.PRB_WebUser AS webUser
        ON webUser.WebUserId=employee.WebUserId AND webUser.ActiveFlg='Y'
      WHERE assignment.fkEmployeeWebUserId=@userId AND assignment.fkProjId=@projectId
      ${preReady ? `
      UNION ALL
      SELECT TOP (1) 1 AS assigned
      FROM mkt.PRB_PreProjectEmployee AS assignment
      INNER JOIN mkt.Employee AS employee
        ON employee.WebUserId=assignment.fkEmployeeWebUserId AND employee.ArchivedFlg='N'
      INNER JOIN mkt.PRB_WebUser AS webUser
        ON webUser.WebUserId=employee.WebUserId AND webUser.ActiveFlg='Y'
      WHERE assignment.fkEmployeeWebUserId=@userId AND assignment.fkProjId=@projectId` : ""}
    `);
  return result.recordset.length > 0;
}

function sendPrismError(
  response: Response,
  error: unknown,
  context: Record<string, unknown> = {},
): void {
  if (error instanceof ApiError) {
    response.status(error.status).json({ error: error.message });
    return;
  }
  const details =
    error instanceof Error
      ? {
          ...context,
          errorName: error.name,
          errorMessage: error.message.slice(0, 500),
          errorCode:
            "code" in error && typeof error.code === "string"
              ? error.code
              : undefined,
          sqlNumber:
            "number" in error && typeof error.number === "number"
              ? error.number
              : undefined,
          sqlState:
            "state" in error && typeof error.state === "number"
              ? error.state
              : undefined,
          sqlClass:
            "class" in error && typeof error.class === "number"
              ? error.class
              : undefined,
          sqlLine:
            "lineNumber" in error && typeof error.lineNumber === "number"
              ? error.lineNumber
              : undefined,
        }
      : { ...context, errorName: "UnknownError" };
  logger.error(
    details,
    "PRISM workspace request failed",
  );
  response.status(500).json({ error: "The PRISM workspace request failed." });
}

async function requireUser(
  request: Request,
  response: Response,
): Promise<AuthUser | null> {
  const sessionUser = getSessionUser(request);
  if (!sessionUser) return null;
  const user = await loadCurrentWebUser(sessionUser.UserId, sessionUser.CompanyId);
  if (!user) {
    clearSessionCookie(response);
    return null;
  }
  return user;
}

function requiredMenu(command: PrismCommandInput): string {
  if (command.action === "saveClient") return "clients";
  if (command.action === "saveProject") return "projects";
  if (command.action === "saveEnquiry") return "enquiries";
  if (command.action === "saveQuote" || command.action === "updateQuoteStatus") return "quotes";
  if (command.action === "archiveRecord") return archiveSection(command.EntityType);
  return "workspace";
}

async function assertRecordScope(
  user: AuthUser,
  scope: "own" | "all",
  command: PrismCommandInput,
): Promise<void> {
  if (command.action === "addLookup") {
    if (user.AdminFlg !== "Y") throw new ApiError(403, "Only a Prism Management user (Admin) can add shared lookup values.");
    return;
  }
  const needsEmployeeCheck = scope === "own"
    || command.action === "saveProject" && command.project.ProjId <= 0;
  const employeeProfile = needsEmployeeCheck && user.AdminFlg !== "Y"
    ? await activeEmployeeProfile(user.UserId)
    : null;
  if (command.action === "saveProject" && command.project.ProjId <= 0 && employeeProfile) {
    if (command.project.fkInChargeUserId !== employeeProfile.ownerAdminUserId) {
      throw new ApiError(403, "Studio In Charge must be your Management administrator.");
    }
    return;
  }
  if (scope === "all") return;
  const pool = requirePrismPool();

  if (command.action === "saveClient") {
    if (command.client.CustId === 0 || command.client.CustId === -1) return;
    if (command.client.CustId < 0) {
      if (!(await webClientStorageInstalled())) {
        throw new ApiError(503, "Independent web-user client storage is not installed.");
      }
      const result = await pool
        .request()
        .input("CustId", sql.BigInt, command.client.CustId)
        .query<{ CreatedBy: number }>(`
          SELECT [fkUserIDO] AS [CreatedBy]
          FROM [mkt].[PRB_WebClient]
          WHERE [WebClientId] = @CustId
        `);
      if (Number(result.recordset[0]?.CreatedBy) !== user.UserId &&
          !(await employeeHasProjectForClient(user.UserId, command.client.CustId))) {
        throw new ApiError(403, "You can edit clients you created or clients linked to an assigned project.");
      }
      return;
    }
    const result = await pool
      .request()
      .input("CustId", sql.BigInt, command.client.CustId)
      .query<{ CreatedBy: number }>(`
        SELECT [fkUserIDO] AS [CreatedBy]
        FROM [dbo].[mCustomer]
        WHERE [pkCustID] = @CustId
      `);
    const row = result.recordset[0];
    if (!row || (Number(row.CreatedBy) !== user.UserId &&
        !(await employeeHasProjectForClient(user.UserId, command.client.CustId)))) {
      throw new ApiError(403, "You can edit clients you created or clients linked to an assigned project.");
    }
    return;
  }

  if (command.action === "saveProject") {
    if (command.project.ProjId <= 0) {
        const employee = await employeeStorageInstalled() ? await pool.request().input("UserId", sql.BigInt, user.UserId)
          .query<{ OwnerAdminUserId: number }>(`
            SELECT OwnerAdminUserId FROM mkt.Employee
            WHERE WebUserId=@UserId AND ArchivedFlg='N'
          `) : { recordset: [] as Array<{ OwnerAdminUserId: number }> };
        if (employee.recordset.length > 0) {
          throw new ApiError(403, "A Management user (Admin) must create and assign your project before you can manage it.");
        }
        if (command.project.fkInChargeUserId !== user.UserId &&
            Number(employee.recordset[0]?.OwnerAdminUserId) !== command.project.fkInChargeUserId) {
          throw new ApiError(403, "Choose your Management user (Admin) as Studio In Charge.");
      }
      return;
    }
    const preReady = await preProjectStorageInstalled(pool);
    const result = await pool
      .request()
      .input("ProjId", sql.BigInt, command.project.ProjId)
      .query<{ CreatedBy: number; InChargeUserId: number | null; CustomerId: number }>(`
        SELECT p.[fkUserIDO] AS [CreatedBy], pm.[fkInChargeUserId] AS [InChargeUserId],
               p.[fkCustId] AS [CustomerId]
        FROM [dbo].[mProject] AS p
        LEFT JOIN [mkt].[PRB_ProjectMkt] AS pm ON pm.[fkProjId] = p.[pkProjId]
        WHERE p.[pkProjId] = @ProjId
        ${preReady ? `
        UNION ALL
        SELECT p.fkUserIDO AS CreatedBy, pm.fkInChargeUserId AS InChargeUserId,
               p.fkCustId AS CustomerId
        FROM mkt.PRB_PreProject AS p
        LEFT JOIN mkt.PRB_ProjectMkt AS pm ON pm.fkProjId=p.ProjectId
        WHERE p.ProjectId=@ProjId` : ""}
      `);
    const row = result.recordset[0];
    const employeesReady = await employeeStorageInstalled();
    const employeeProfile = employeesReady
      ? await pool.request()
          .input("userId", sql.BigInt, user.UserId)
          .query<{ exists: number }>(`
            SELECT TOP (1) 1 AS exists
            FROM mkt.Employee
            WHERE WebUserId=@userId AND ArchivedFlg='N'
          `)
      : { recordset: [] as Array<{ exists: number }> };
    const assigned = await employeeHasAssignedProject(user.UserId, command.project.ProjId);
    if (!row || (employeeProfile.recordset.length > 0
      ? !assigned
      : Number(row.CreatedBy) !== user.UserId && !assigned)) {
      throw new ApiError(403, "You can only edit projects you created or that are assigned to you.");
    }
    return;
  }

  let enquiryId: number | null = null;
  if (command.action === "saveEnquiry") {
    if (employeeProfile && command.enquiry.fkOwnerUserId !== user.UserId) {
      throw new ApiError(403, "Employees can create Workspace enquiries only for themselves.");
    }
    if (command.enquiry.EnquiryId <= 0) {
      if (employeeProfile) {
        if (command.enquiry.fkProjId !== null
            && !(await employeeHasAssignedProject(user.UserId, command.enquiry.fkProjId))) {
          throw new ApiError(403, "Claim the unassigned project before starting its Workspace enquiry.");
        }
        return;
      }
      const ownerIsAssignedEmployee = command.enquiry.fkProjId !== null
        && await employeeHasAssignedProject(command.enquiry.fkOwnerUserId, command.enquiry.fkProjId);
      if (command.enquiry.fkOwnerUserId !== user.UserId
          && !ownerIsAssignedEmployee
          && user.AdminFlg !== "Y") {
        throw new ApiError(403, "Assign the enquiry to the selected project's assigned employee.");
      }
      return;
    }
    enquiryId = command.enquiry.EnquiryId;
  } else if (command.action === "appendInteraction") {
    enquiryId = command.interaction.fkEnquiryId;
  } else if (command.action === "saveQuote") {
    enquiryId = command.quote.fkEnquiryId;
  } else if (command.action === "updateQuoteStatus") {
    const result = await pool
      .request()
      .input("QuoteId", sql.BigInt, command.QuoteId)
      .query<{ EnquiryId: number }>(`
        SELECT [fkEnquiryId] AS [EnquiryId]
        FROM [mkt].[PRB_QuoteMain]
        WHERE [pkQuoteId] = @QuoteId
      `);
    enquiryId = result.recordset[0]?.EnquiryId ?? null;
  } else if (
    command.action === "updateDeliveryStatus" ||
    command.action === "updateNegotiationApproval"
  ) {
    const result = await pool
      .request()
      .input("InteractionId", sql.BigInt, command.InteractionId)
      .query<{ EnquiryId: number }>(`
        SELECT [fkEnquiryId] AS [EnquiryId]
        FROM [mkt].[PRB_EnquiryInteraction]
        WHERE [pkInteractionId] = @InteractionId
      `);
    enquiryId = result.recordset[0]?.EnquiryId ?? null;
  }

  if (command.action === "saveEnquiry") {
    const ownerIsAssignedEmployee = command.enquiry.fkProjId !== null
      && await employeeHasAssignedProject(command.enquiry.fkOwnerUserId, command.enquiry.fkProjId);
    if (command.enquiry.fkOwnerUserId !== user.UserId
        && !ownerIsAssignedEmployee
        && user.AdminFlg !== "Y") {
      throw new ApiError(403, "Assign the enquiry to the selected project's assigned employee.");
    }
  }
  if (enquiryId === null) {
    throw new ApiError(404, "The requested workspace record no longer exists.");
  }
  const ownerResult = await pool
    .request()
    .input("EnquiryId", sql.BigInt, enquiryId)
    .query<{ CreatedBy: number; OwnerUserId: number; ProjectId: number | null }>(`
      SELECT [fkUserIDO] AS [CreatedBy], [fkOwnerUserId] AS [OwnerUserId],
             [fkProjId] AS [ProjectId]
      FROM [mkt].[PRB_Enquiry]
      WHERE [pkEnquiryId] = @EnquiryId
    `);
  const createdBy = ownerResult.recordset[0]?.CreatedBy;
  const ownerUserId = ownerResult.recordset[0]?.OwnerUserId;
  const projectId = ownerResult.recordset[0]?.ProjectId;
  if (employeeProfile && !employeeOwnsWorkspaceEnquiry(user.UserId, Number(ownerUserId))) {
    throw new ApiError(403, "Employees can access Workspace records only when they own the enquiry.");
  }
  const assignedProjectAccess = projectId != null
    && await employeeHasAssignedProject(user.UserId, Number(projectId));
  if (!employeeProfile && (createdBy === undefined ||
      (Number(createdBy) !== user.UserId
        && Number(ownerUserId) !== user.UserId
        && !assignedProjectAccess))) {
    logger.warn(
      {
        action: command.action,
        actorUserId: user.UserId,
        recordId: enquiryId,
        creatorUserId: createdBy === undefined ? null : Number(createdBy),
      },
      "PRISM workspace ownership check denied",
    );
    throw new ApiError(403, "You can only change enquiries you created.");
  }
}

router.get("/prism/bootstrap", async (request, response) => {
  setNoStore(response);
  try {
    const user = await requireUser(request, response);
    if (!user) {
      response.status(401).json({ error: "Sign in to open the PRISM workspace." });
      return;
    }
    const snapshot = await loadPrismSnapshot(user);
    response.json(GetPrismBootstrapResponse.parse(snapshot));
  } catch (error) {
    sendPrismError(response, error);
  }
});

router.get(
  "/prism/attachments",
  async (request, response): Promise<void> => {
    setNoStore(response);
    const interactionIdRaw = request.query["interactionId"];
    const storageId = request.query["storageId"];
    const interactionId = Number(interactionIdRaw);
    if (
      typeof interactionIdRaw !== "string" ||
      !/^[1-9]\d*$/.test(interactionIdRaw) ||
      !Number.isSafeInteger(interactionId) ||
      typeof storageId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(storageId)
    ) {
      response.status(400).json({ error: "The requested document is invalid." });
      return;
    }

    try {
      const user = await requireUser(request, response);
      if (!user) {
        response.status(401).json({ error: "Sign in to download documents." });
        return;
      }

      const scope = await getPrismMenuScope(user, "workspace");
      if (!scope) {
        throw new ApiError(403, "Your Prism account cannot access Workspace documents.");
      }

      const companiesReady = await companyIsolationInstalled();
      const result = await requirePrismPool()
        .request()
        .input("InteractionId", sql.BigInt, interactionId)
        .input("companyId", sql.BigInt, user.CompanyId)
        .query<{
          CreatedBy: number;
          AttachmentsJson: string | null;
        }>(`
          SELECT enquiry.[fkUserIDO] AS [CreatedBy], interaction.[AttachmentsJson]
          FROM [mkt].[PRB_EnquiryInteraction] AS interaction
          INNER JOIN [mkt].[PRB_Enquiry] AS enquiry
            ON enquiry.[pkEnquiryId] = interaction.[fkEnquiryId]
          WHERE interaction.[pkInteractionId] = @InteractionId
            ${companiesReady ? "AND EXISTS (SELECT 1 FROM mkt.PRB_CompanyRecord AS owned WHERE owned.fkCompanyId=@companyId AND owned.EntityType=N'interaction' AND owned.EntityId=interaction.pkInteractionId)" : ""}
        `);
      const row = result.recordset[0];
      if (!row) {
        response.status(404).json({ error: "The requested document could not be found." });
        return;
      }
      if (scope === "own" && Number(row.CreatedBy) !== user.UserId) {
        throw new ApiError(403, "You do not have access to this Workspace document.");
      }

      let attachmentRows: unknown[] = [];
      try {
        const value: unknown = JSON.parse(row.AttachmentsJson ?? "[]");
        if (Array.isArray(value)) attachmentRows = value;
      } catch {
        attachmentRows = [];
      }
      const attachment = attachmentRows.find(
        (item): item is Record<string, unknown> =>
          typeof item === "object" &&
          item !== null &&
          "StorageId" in item &&
          item.StorageId === storageId,
      );
      const fileName =
        attachment && typeof attachment["FileName"] === "string"
          ? attachment["FileName"]
          : null;
      const storageKey =
        attachment && typeof attachment["StorageKey"] === "string"
          ? attachment["StorageKey"]
          : null;
      if (
        !fileName ||
        !storageKey ||
        !storageKey.split("/").at(-1)?.startsWith(`${storageId}-`)
      ) {
        response.status(404).json({ error: "The requested document could not be found." });
        return;
      }

      const bytes = await readCommunicationAttachment(storageKey);
      const asDownload =
        request.query["download"] === "1" ||
        request.query["download"] === "true";
      const safeHeaderName = fileName.replace(/[\r\n"\\]/g, "_");
      response.setHeader(
        "Content-Disposition",
        `${asDownload ? "attachment" : "inline"}; filename="${safeHeaderName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      );
      response.setHeader("Content-Type", communicationDocumentContentType(fileName));
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.send(bytes);
    } catch (error) {
      sendPrismError(response, error, { failureStage: "download-attachment" });
    }
  },
);

router.post("/prism/commands", async (request, response) => {
  setNoStore(response);
  const parsed = ExecutePrismCommandBody.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: "The requested PRISM change is invalid." });
    return;
  }
  const command = parsed.data as PrismCommandInput;
  let failureStage = "authenticate";
  let stagedAttachmentPaths: string[] = [];
  let attachmentCommandCommitted = false;

  try {
    const user = await requireUser(request, response);
    if (!user) {
      response.status(401).json({ error: "Sign in to save PRISM changes." });
      return;
    }
    if (await companyIsolationInstalled()) {
      const preflight = new sql.Transaction(requirePrismPool());
      await preflight.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      try {
        await assertCompanyCommand(preflight, user, command);
      } finally {
        await preflight.rollback();
      }
    }
    if (user.UserId < 0 && command.action === "saveProject" && command.project.MktStatus !== "Discussion") {
      throw new ApiError(403, "Independent web users cannot create legacy Prism projects.");
    }
    if (command.action === "archiveRecord") {
      failureStage = "check-action-rights";
      if (!(await actionRightsInstalled())) {
        throw new ApiError(503, "Install the PRB permissions and Archive migration before using Archive.");
      }
      const archiveAction = command.Operation === "restore" ? "edit" : "delete";
      await assertActionRight(user, archiveSection(command.EntityType), archiveAction);
      failureStage = "execute-archive";
      const affectedId = await executePrismCommand(user, command);
      failureStage = "reload-workspace";
      const snapshot = await loadPrismSnapshot(user);
      response.json({
        affectedId,
        snapshot: GetPrismBootstrapResponse.parse(snapshot),
      });
      return;
    }
    const menuCodes = [requiredMenu(command)];
    const availableScopes = await Promise.all(
      menuCodes.map((menuCode) => getPrismMenuScope(user, menuCode)),
    );
    const scope: "own" | "all" | null = availableScopes.includes("all")
      ? "all"
      : availableScopes.includes("own")
        ? "own"
        : null;
    if (!scope) {
      throw new ApiError(403, "Your Prism account cannot make this change.");
    }
    let action: "create" | "edit" = "edit";
    if (command.action === "saveClient") action = command.client.CustId === 0 ? "create" : "edit";
    if (command.action === "saveProject") action = command.project.ProjId <= 0 ? "create" : "edit";
    if (command.action === "saveEnquiry") action = command.enquiry.EnquiryId <= 0 ? "create" : "edit";
    if (command.action === "appendInteraction") action = "create";
    if (command.action === "saveQuote") action = command.quote.QuoteId <= 0 ? "create" : "edit";
    await assertActionRight(user, requiredMenu(command), action);
    if (command.action === "saveProject" && command.project.convertFromEnquiry) {
      const workspaceScope = await getPrismMenuScope(user, "workspace");
      if (!workspaceScope) throw new ApiError(403, "Workspace access is required to convert an enquiry.");
      await assertActionRight(user, "workspace", "edit");
      if (command.project.conversionQuoteId != null) {
        if (!(await getPrismMenuScope(user, "quotes"))) {
          throw new ApiError(403, "Quote access is required to accept the linked quote.");
        }
        await assertActionRight(user, "quotes", "edit");
      }
      if (workspaceScope === "own") {
        const enquiry = await requirePrismPool().request()
          .input("id", sql.BigInt, command.project.fkEnquiryId)
          .query<{ Creator: number }>("SELECT fkUserIDO AS Creator FROM mkt.PRB_Enquiry WHERE pkEnquiryId=@id");
        if (Number(enquiry.recordset[0]?.Creator) !== user.UserId) {
          throw new ApiError(403, "You can only convert enquiries you created.");
        }
      }
    }
    if (command.action === "saveClient" && await actionRightsInstalled()) {
      const contacts = command.client.contacts;
      const web = clientRecordStore(user.UserId, command.client.CustId) === "independent-web";
      const isNewContact = (id: number) => web ? id === 0 || id === -1 || id <= -1_000_000_000_000 : id <= 0;
      const newContacts = contacts.filter(contact => isNewContact(contact.ContId));
      if (newContacts.length)
        await assertActionRight(user, "contacts", "create");
      const linked = command.client.CustId === 0
        ? { recordset: [] as Array<Record<string, unknown>> }
        : await requirePrismPool().request()
          .input("clientId", sql.BigInt, command.client.CustId)
          .query<Record<string, unknown>>(web
            ? `SELECT c.WebContactId AS ContactId, c.ContType, c.ContPerson, c.ContAddress,
                      c.ContMobile1, c.ContMobile2, c.ContTele1, c.ContTele2,
                      c.ContMail1, c.ContMail2, c.Notes, c.Active, cc.DefaultFlg
               FROM mkt.PRB_WebClientContact cc
               INNER JOIN mkt.PRB_WebContact c ON c.WebContactId=cc.fkWebContactId
               WHERE cc.fkWebClientId=@clientId`
            : `SELECT c.pkContID AS ContactId, c.ContType, c.ContPerson, c.ContAddress,
                      c.ContMobile1, c.ContMobile2, c.ContTele1, c.ContTele2,
                      c.ContMail1, c.ContMail2, c.Notes, c.Active, cc.DefaultFlg
               FROM dbo.mCustomer_Contact cc
               INNER JOIN dbo.mContact c ON c.pkContID=cc.fkContId
               WHERE cc.cpkCustId=@clientId`);
      const currentContacts = new Map(linked.recordset.map(row => [Number(row.ContactId), row]));
      const retainedIds = new Set(contacts.filter(contact => !isNewContact(contact.ContId)).map(contact => contact.ContId));
      const removed = [...currentContacts.keys()].some(id => !retainedIds.has(id));
      const fields = ["ContType", "ContPerson", "ContAddress", "ContMobile1", "ContMobile2", "ContTele1", "ContTele2", "ContMail1", "ContMail2", "Notes", "Active", "DefaultFlg"] as const;
      const changed = contacts.some(contact => {
        if (isNewContact(contact.ContId)) return false;
        const current = currentContacts.get(contact.ContId);
        return !current || fields.some(field => String(current[field] ?? "").trim() !== String(contact[field] ?? "").trim());
      });
      if (changed) await assertActionRight(user, "contacts", "edit");
      if (removed) await assertActionRight(user, "contacts", "delete");
    }
    failureStage = "check-record-scope";
    await assertRecordScope(user, scope, command);
    if (
      command.action === "appendInteraction" &&
      command.interaction.Attachments.length > 0
    ) {
      failureStage = "stage-attachments";
      const parentResult = await requirePrismPool()
        .request()
        .input("EnquiryId", sql.BigInt, command.interaction.fkEnquiryId)
        .query<{ CustomerId: number; ProjectId: number | null }>(`
          SELECT enquiry.[fkCustId] AS [CustomerId],
                 COALESCE(enquiry.[fkProjId], linkedProject.[fkProjId]) AS [ProjectId]
          FROM [mkt].[PRB_Enquiry] AS enquiry
          OUTER APPLY (
            SELECT TOP (1) project.[fkProjId]
            FROM [mkt].[PRB_ProjectMkt] AS project
            WHERE project.[fkEnquiryId] = enquiry.[pkEnquiryId]
            ORDER BY project.[fkProjId] DESC
          ) AS linkedProject
          WHERE enquiry.[pkEnquiryId] = @EnquiryId
        `);
      const parent = parentResult.recordset[0];
      if (!parent) {
        throw new ApiError(404, "The enquiry no longer exists.");
      }
      const staged = await storeCommunicationAttachments(
        Number(parent.CustomerId),
        parent.ProjectId === null ? 0 : Number(parent.ProjectId),
        command.interaction.Attachments,
      );
      stagedAttachmentPaths = staged.createdPaths;
      command.interaction.Attachments = staged.attachments;
    }
    failureStage = "execute-command";
    const affectedId = await executePrismCommand(user, command);
    attachmentCommandCommitted = true;
    failureStage = "reload-workspace";
    const snapshot = await loadPrismSnapshot(user);
    response.json({
      affectedId,
      snapshot: GetPrismBootstrapResponse.parse(snapshot),
    });
  } catch (error) {
    if (!attachmentCommandCommitted && stagedAttachmentPaths.length > 0) {
      await removeStagedCommunicationAttachments(stagedAttachmentPaths).catch(
        (cleanupError: unknown) => {
          logger.warn(
            {
              errorName:
                cleanupError instanceof Error
                  ? cleanupError.name
                  : "UnknownError",
            },
            "Failed to clean up staged PRISM documents",
          );
        },
      );
    }
    sendPrismError(response, error, {
      action: command.action,
      failureStage,
    });
  }
});

export default router;
