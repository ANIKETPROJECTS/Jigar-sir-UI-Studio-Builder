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

const router: IRouter = Router();

function sendPrismError(response: Response, error: unknown): void {
  if (error instanceof ApiError) {
    response.status(error.status).json({ error: error.message });
    return;
  }
  logger.error(
    { errorName: error instanceof Error ? error.name : "UnknownError" },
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
  const result = await requirePrismPool()
    .request()
    .input("UserId", sql.BigInt, sessionUser.UserId)
    .query<{ UserId: number; UserName: string; UserLoginId: string; AdminFlg: string }>(`
      SELECT [pkUserId] AS [UserId], [UserName], [UserLoginId], [AdminFlg]
      FROM [dbo].[mUser]
      WHERE [pkUserId] = @UserId AND [Active] = 'Y'
    `);
  const row = result.recordset[0];
  if (!row) {
    clearSessionCookie(response);
    return null;
  }
  const isAdmin = row.AdminFlg.trim().toUpperCase() === "Y";
  return {
    UserId: Number(row.UserId),
    UserName: row.UserName.trim(),
    UserLoginId: row.UserLoginId.trim(),
    Role: isAdmin ? "Admin" : "Marketing Executive",
    AdminFlg: isAdmin ? "Y" : "N",
  };
}

function requiredMenu(command: PrismCommandInput): string {
  if (command.action === "saveClient") return "clients";
  if (command.action === "saveProject") return "projects";
  return "workspace";
}

async function assertRecordScope(
  user: AuthUser,
  scope: "own" | "all",
  command: PrismCommandInput,
): Promise<void> {
  if (scope === "all") return;
  const pool = requirePrismPool();

  if (command.action === "addLookup") {
    throw new ApiError(403, "Only a Prism administrator can add shared lookup values.");
  }

  if (command.action === "saveClient") {
    if (command.client.CustId <= 0) return;
    const result = await pool
      .request()
      .input("CustId", sql.BigInt, command.client.CustId)
      .query<{ CreatedBy: number; ModifiedBy: number }>(`
        SELECT [fkUserIDO] AS [CreatedBy], [fkUserID] AS [ModifiedBy]
        FROM [dbo].[mCustomer]
        WHERE [pkCustID] = @CustId
      `);
    const row = result.recordset[0];
    if (!row || (row.CreatedBy !== user.UserId && row.ModifiedBy !== user.UserId)) {
      throw new ApiError(403, "You can only edit clients assigned to your account.");
    }
    return;
  }

  if (command.action === "saveProject") {
    if (command.project.ProjId <= 0) {
      if (command.project.fkInChargeUserId !== user.UserId) {
        throw new ApiError(403, "Assign this project to your own account.");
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
    if (
      !row ||
      (row.CreatedBy !== user.UserId && row.InChargeUserId !== user.UserId)
    ) {
      throw new ApiError(403, "You can only edit projects assigned to your account.");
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
    .query<{ OwnerUserId: number }>(`
      SELECT [fkOwnerUserId] AS [OwnerUserId]
      FROM [mkt].[PRB_Enquiry]
      WHERE [pkEnquiryId] = @EnquiryId
    `);
  if (ownerResult.recordset[0]?.OwnerUserId !== user.UserId) {
    throw new ApiError(403, "You can only change enquiries assigned to your account.");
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

  try {
    const user = await requireUser(request, response);
    if (!user) {
      response.status(401).json({ error: "Sign in to save PRISM changes." });
      return;
    }
    const menuCodes =
      command.action === "saveClient"
        ? ["clients", "contacts"]
        : [requiredMenu(command)];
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
    await assertRecordScope(user, scope, command);
    const affectedId = await executePrismCommand(user, command);
    const snapshot = await loadPrismSnapshot(user);
    response.json({
      affectedId,
      snapshot: GetPrismBootstrapResponse.parse(snapshot),
    });
  } catch (error) {
    sendPrismError(response, error);
  }
});

export default router;
