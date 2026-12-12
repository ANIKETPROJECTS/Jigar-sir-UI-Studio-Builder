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
import { executePrismCommand } from "../lib/prism-mutations";
import { loadCurrentWebUser } from "../lib/prism-web-users";
import { webClientStorageInstalled } from "../lib/prism-web-clients";
import { actionRightsInstalled, assertActionRight } from "../lib/prism-action-rights";
import { archiveSection } from "../lib/prism-archive";

const router: IRouter = Router();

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
  const user = await loadCurrentWebUser(sessionUser.UserId);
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
    if (user.AdminFlg !== "Y") throw new ApiError(403, "Only a Prism administrator can add shared lookup values.");
    return;
  }
  if (scope === "all") return;
  const pool = requirePrismPool();

  if (command.action === "saveClient") {
    if (command.client.CustId === 0) return;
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
      if (Number(result.recordset[0]?.CreatedBy) !== user.UserId) {
        throw new ApiError(403, "You can only edit clients you created.");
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
    if (!row || Number(row.CreatedBy) !== user.UserId) {
      throw new ApiError(403, "You can only edit clients you created.");
    }
    return;
  }

  if (command.action === "saveProject") {
    if (command.project.ProjId <= 0) {
        if (command.project.fkInChargeUserId !== user.UserId) {
          throw new ApiError(403, "You can only create projects under your own account.");
      }
      return;
    }
    const result = await pool
      .request()
      .input("ProjId", sql.BigInt, command.project.ProjId)
      .query<{ CreatedBy: number; InChargeUserId: number | null }>(`
        SELECT p.[fkUserIDO] AS [CreatedBy], pm.[fkInChargeUserId] AS [InChargeUserId]
        FROM [dbo].[mProject] AS p
        LEFT JOIN [mkt].[PRB_ProjectMkt] AS pm ON pm.[fkProjId] = p.[pkProjId]
        WHERE p.[pkProjId] = @ProjId
      `);
    const row = result.recordset[0];
    if (!row || Number(row.CreatedBy) !== user.UserId) {
      throw new ApiError(403, "You can only edit projects you created.");
    }
    return;
  }

  let enquiryId: number | null = null;
  if (command.action === "saveEnquiry") {
    if (command.enquiry.EnquiryId <= 0) {
      if (command.enquiry.fkOwnerUserId !== user.UserId) {
        throw new ApiError(403, "Assign this enquiry to your own account.");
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

  if (command.action === "saveEnquiry" && command.enquiry.fkOwnerUserId !== user.UserId) {
    throw new ApiError(403, "You can only assign enquiries to your own account.");
  }
  if (enquiryId === null) {
    throw new ApiError(404, "The requested workspace record no longer exists.");
  }
  const ownerResult = await pool
    .request()
    .input("EnquiryId", sql.BigInt, enquiryId)
    .query<{ CreatedBy: number }>(`
      SELECT [fkUserIDO] AS [CreatedBy]
      FROM [mkt].[PRB_Enquiry]
      WHERE [pkEnquiryId] = @EnquiryId
    `);
  const createdBy = ownerResult.recordset[0]?.CreatedBy;
  if (createdBy === undefined || Number(createdBy) !== user.UserId) {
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

router.post("/prism/commands", async (request, response) => {
  setNoStore(response);
  const parsed = ExecutePrismCommandBody.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: "The requested PRISM change is invalid." });
    return;
  }
  const command = parsed.data as PrismCommandInput;
  let failureStage = "authenticate";

  try {
    const user = await requireUser(request, response);
    if (!user) {
      response.status(401).json({ error: "Sign in to save PRISM changes." });
      return;
    }
    if (user.UserId < 0 && command.action === "saveProject") {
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
    if (command.action === "saveClient" && await actionRightsInstalled()) {
      const contacts = command.client.contacts;
      const web = user.UserId < 0 || command.client.CustId < 0;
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
    failureStage = "execute-command";
    const affectedId = await executePrismCommand(user, command);
    failureStage = "reload-workspace";
    const snapshot = await loadPrismSnapshot(user);
    response.json({
      affectedId,
      snapshot: GetPrismBootstrapResponse.parse(snapshot),
    });
  } catch (error) {
    sendPrismError(response, error, {
      action: command.action,
      failureStage,
    });
  }
});

export default router;
