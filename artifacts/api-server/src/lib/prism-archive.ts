import sql, { type Transaction } from "mssql";
import type { ArchiveRecord, ArchiveCommand } from "@workspace/api-zod";
import { ApiError, insertPrbAudit, requirePrismPool } from "./prism-database";
import { preProjectStorageInstalled } from "./prism-preprojects";

type EntityType = ArchiveCommand["EntityType"];
type Operation = ArchiveCommand["Operation"];
type Target = { CreatorUserId: number | string; Active: string | null; Label: string };

async function isPreProject(transaction: Transaction, id: number): Promise<boolean> {
  if (!(await preProjectStorageInstalled(transaction))) return false;
  const result = await transaction.request().input("id", sql.BigInt, id)
    .query<{ present: number }>("SELECT TOP (1) 1 AS present FROM mkt.PRB_PreProject WHERE ProjectId=@id");
  return result.recordset.length > 0;
}

export function archiveSection(entityType: EntityType): string {
  switch (entityType) {
    case "client": return "clients";
    case "contact": return "contacts";
    case "project": return "projects";
    case "enquiry": return "enquiries";
    case "quote": return "quotes";
  }
}

async function getTarget(
  transaction: Transaction,
  entityType: EntityType,
  entityId: number,
): Promise<Target | undefined> {
  if (entityType === "client" && entityId < 0) {
    const result = await transaction.request().input("id", sql.BigInt, entityId)
      .query<Target>("SELECT fkUserIDO AS CreatorUserId, Active, CustName AS Label FROM mkt.PRB_WebClient WHERE WebClientId=@id");
    return result.recordset[0];
  }
  if (entityType === "client") {
    const result = await transaction.request().input("id", sql.BigInt, entityId)
      .query<Target>("SELECT fkUserIDO AS CreatorUserId, Active, CustName AS Label FROM dbo.mCustomer WHERE pkCustID=@id");
    return result.recordset[0];
  }
  if (entityType === "contact" && entityId < 0) {
    const result = await transaction.request().input("id", sql.BigInt, entityId)
      .query<Target>("SELECT fkUserIDO AS CreatorUserId, Active, ContPerson AS Label FROM mkt.PRB_WebContact WHERE WebContactId=@id");
    return result.recordset[0];
  }
  if (entityType === "contact") {
    const result = await transaction.request().input("id", sql.BigInt, entityId)
      .query<Target>("SELECT fkUserIDO AS CreatorUserId, Active, ContPerson AS Label FROM dbo.mContact WHERE pkContID=@id");
    return result.recordset[0];
  }
  if (entityType === "project") {
    const pre = await isPreProject(transaction, entityId);
    const result = await transaction.request().input("id", sql.BigInt, entityId)
      .query<Target>(pre
        ? "SELECT fkUserIDO AS CreatorUserId, Active, ProjName AS Label FROM mkt.PRB_PreProject WHERE ProjectId=@id"
        : "SELECT fkUserIDO AS CreatorUserId, Active, ProjName AS Label FROM dbo.mProject WHERE pkProjId=@id");
    return result.recordset[0];
  }
  if (entityType === "enquiry") {
    const result = await transaction.request().input("id", sql.BigInt, entityId)
    .query<Target>("SELECT fkUserIDO AS CreatorUserId, CAST(NULL AS varchar(1)) AS Active, EnqNo AS Label FROM mkt.PRB_Enquiry WHERE pkEnquiryId=@id");
    return result.recordset[0];
  }
  const result = await transaction.request().input("id", sql.BigInt, entityId)
    .query<Target>("SELECT fkUserIDO AS CreatorUserId, CAST(NULL AS varchar(1)) AS Active, QuoteNo + N' v' + CONVERT(nvarchar(10), VersionNo) AS Label FROM mkt.PRB_QuoteMain WHERE pkQuoteId=@id");
  return result.recordset[0];
}

async function getPurgeSnapshot(
  transaction: Transaction,
  entityType: EntityType,
  entityId: number,
): Promise<Record<string, unknown>> {
  const projectIsPre = entityType === "project" && await isPreProject(transaction, entityId);
  const definition = entityType === "client"
    ? entityId < 0 ? ["mkt.PRB_WebClient", "WebClientId"] : ["dbo.mCustomer", "pkCustID"]
    : entityType === "contact"
      ? entityId < 0 ? ["mkt.PRB_WebContact", "WebContactId"] : ["dbo.mContact", "pkContID"]
      : entityType === "project"
        ? projectIsPre ? ["mkt.PRB_PreProject", "ProjectId"] : ["dbo.mProject", "pkProjId"]
        : entityType === "enquiry"
          ? ["mkt.PRB_Enquiry", "pkEnquiryId"]
          : ["mkt.PRB_QuoteMain", "pkQuoteId"];
  const record = await transaction.request().input("id", sql.BigInt, entityId)
    .query<Record<string, unknown>>(`SELECT * FROM ${definition[0]} WHERE ${definition[1]}=@id`);
  const snapshot: Record<string, unknown> = { record: record.recordset[0] ?? null };
  if (entityType === "project") {
    const extension = await transaction.request().input("id", sql.BigInt, entityId)
      .query<Record<string, unknown>>("SELECT * FROM mkt.PRB_ProjectMkt WHERE fkProjId=@id");
    snapshot.marketing = extension.recordset[0] ?? null;
  } else if (entityType === "quote") {
    const lines = await transaction.request().input("id", sql.BigInt, entityId)
      .query<Record<string, unknown>>("SELECT * FROM mkt.PRB_QuoteDet WHERE fkQuoteId=@id ORDER BY cpkSrno");
    snapshot.lines = lines.recordset;
  }
  return snapshot;
}

async function assertPurgeSafe(
  transaction: Transaction,
  entityType: EntityType,
  entityId: number,
): Promise<void> {
  const request = transaction.request().input("id", sql.BigInt, entityId);
  const preReady = await preProjectStorageInstalled(transaction);
  switch (entityType) {
    case "client": {
      const refs = entityId < 0
        ? await request.query<{ Count: number }>(`
            SELECT (SELECT COUNT_BIG(*) FROM mkt.PRB_Enquiry WHERE fkCustId=@id)
                 ${preReady ? "+ (SELECT COUNT_BIG(*) FROM mkt.PRB_PreProject WHERE fkCustId=@id)" : ""}
                 + (SELECT COUNT_BIG(*) FROM mkt.PRB_WebClientContact WHERE fkWebClientId=@id) AS [Count]
          `)
        : await request.query<{ Count: number }>(`
            SELECT (SELECT COUNT_BIG(*) FROM mkt.PRB_Enquiry WHERE fkCustId=@id)
                 + (SELECT COUNT_BIG(*) FROM dbo.mProject WHERE fkCustId=@id)
                 ${preReady ? "+ (SELECT COUNT_BIG(*) FROM mkt.PRB_PreProject WHERE fkCustId=@id)" : ""}
                 + (SELECT COUNT_BIG(*) FROM dbo.mCustomer_Contact WHERE cpkCustId=@id) AS [Count]
          `);
      if (Number(refs.recordset[0]?.Count ?? 0) > 0) {
        throw new ApiError(409, "This client still has linked contacts, enquiries, or projects. Keep it archived to preserve those records.");
      }
      break;
    }
    case "contact": {
      const refs = entityId < 0
        ? await request.query<{ Count: number }>(`
            SELECT (SELECT COUNT_BIG(*) FROM mkt.PRB_Enquiry WHERE fkContId=@id)
                 ${preReady ? "+ (SELECT COUNT_BIG(*) FROM mkt.PRB_PreProject WHERE fkContId=@id)" : ""}
                 + (SELECT COUNT_BIG(*) FROM mkt.PRB_ProjectRole WHERE fkContId=@id)
                 + (SELECT COUNT_BIG(*) FROM mkt.PRB_WebClientContact WHERE fkWebContactId=@id) AS [Count]
          `)
        : await request.query<{ Count: number }>(`
            SELECT (SELECT COUNT_BIG(*) FROM mkt.PRB_Enquiry WHERE fkContId=@id)
                 + (SELECT COUNT_BIG(*) FROM dbo.mProject WHERE fkContId=@id)
                 ${preReady ? "+ (SELECT COUNT_BIG(*) FROM mkt.PRB_PreProject WHERE fkContId=@id)" : ""}
                 + (SELECT COUNT_BIG(*) FROM mkt.PRB_ProjectRole WHERE fkContId=@id)
                 + (SELECT COUNT_BIG(*) FROM dbo.mCustomer_Contact WHERE fkContId=@id) AS [Count]
          `);
      if (Number(refs.recordset[0]?.Count ?? 0) > 0) {
        throw new ApiError(409, "This contact is still linked to a client, enquiry, or project. Keep it archived to preserve those records.");
      }
      break;
    }
    case "project": {
      const refs = await request.query<{ Count: number }>(`
        SELECT (SELECT COUNT_BIG(*) FROM mkt.PRB_Enquiry WHERE fkProjId=@id)
             + (SELECT COUNT_BIG(*) FROM mkt.PRB_ProjectEstimate WHERE fkProjId=@id)
             + (SELECT COUNT_BIG(*) FROM mkt.PRB_ProjectRole WHERE fkProjId=@id)
             + (SELECT COUNT_BIG(*) FROM mkt.PRB_ProjectSocial WHERE fkProjId=@id) AS [Count]
      `);
      if (Number(refs.recordset[0]?.Count ?? 0) > 0) {
        throw new ApiError(409, "This project has linked enquiries or marketing details. Keep it archived to preserve its history.");
      }
      break;
    }
    case "enquiry": {
      const refs = await request.query<{ Count: number }>(`
        SELECT (SELECT COUNT_BIG(*) FROM mkt.PRB_EnquiryInteraction WHERE fkEnquiryId=@id)
             + (SELECT COUNT_BIG(*) FROM mkt.PRB_QuoteMain WHERE fkEnquiryId=@id)
             + (SELECT COUNT_BIG(*) FROM mkt.PRB_ProjectMkt WHERE fkEnquiryId=@id) AS [Count]
      `);
      if (Number(refs.recordset[0]?.Count ?? 0) > 0) {
        throw new ApiError(409, "This enquiry has conversation or quote history. It can remain archived, but cannot be permanently deleted.");
      }
      break;
    }
    case "quote": {
      const refs = await request.query<{ Count: number }>(`
        SELECT COUNT_BIG(*) AS [Count] FROM mkt.PRB_EnquiryInteraction WHERE fkQuoteId=@id
      `);
      if (Number(refs.recordset[0]?.Count ?? 0) > 0) {
        throw new ApiError(409, "This quote is referenced in conversation history and cannot be permanently deleted.");
      }
      break;
    }
  }
}

export async function applyArchiveOperation(
  transaction: Transaction,
  actorId: number,
  isAdmin: boolean,
  command: ArchiveCommand,
): Promise<number> {
  const { EntityType, EntityId, ParentId, Operation } = command;
  const archived = await transaction.request()
    .input("type", sql.NVarChar(24), EntityType)
    .input("id", sql.BigInt, EntityId)
    .input("parent", sql.BigInt, ParentId)
    .query<{ CreatorUserId: number | string; PreviousActive: string | null }>(`
      SELECT CreatorUserId, PreviousActive FROM mkt.PRB_Archive WITH (UPDLOCK, HOLDLOCK)
      WHERE EntityType=@type AND EntityId=@id AND ParentId=@parent
    `);
  const existing = archived.recordset[0];

  if (Operation === "archive") {
    if (existing) throw new ApiError(409, "This record is already in Archive.");
    const target = await getTarget(transaction, EntityType, EntityId);
    if (!target) throw new ApiError(404, "This record no longer exists.");
    if (!isAdmin && Number(target.CreatorUserId) !== actorId) {
      throw new ApiError(403, "You can only archive records you created.");
    }
    const previousActive = target.Active;
    if (EntityType === "client") {
      const table = EntityId < 0 ? "mkt.PRB_WebClient" : "dbo.mCustomer";
      const key = EntityId < 0 ? "WebClientId" : "pkCustID";
      await transaction.request().input("id", sql.BigInt, EntityId)
        .query(`UPDATE ${table} SET Active='N' WHERE ${key}=@id`);
    } else if (EntityType === "contact") {
      const table = EntityId < 0 ? "mkt.PRB_WebContact" : "dbo.mContact";
      const key = EntityId < 0 ? "WebContactId" : "pkContID";
      await transaction.request().input("id", sql.BigInt, EntityId)
        .query(`UPDATE ${table} SET Active='N' WHERE ${key}=@id`);
    } else if (EntityType === "project") {
      const pre = await isPreProject(transaction, EntityId);
      await transaction.request().input("id", sql.BigInt, EntityId)
        .query(pre ? "UPDATE mkt.PRB_PreProject SET Active='N' WHERE ProjectId=@id" : "UPDATE dbo.mProject SET Active='N' WHERE pkProjId=@id");
    }
    await transaction.request()
      .input("type", sql.NVarChar(24), EntityType)
      .input("id", sql.BigInt, EntityId)
      .input("parent", sql.BigInt, ParentId)
      .input("creator", sql.BigInt, target.CreatorUserId)
      .input("actor", sql.BigInt, actorId)
      .input("active", sql.Char(1), previousActive)
      .query(`
        INSERT INTO mkt.PRB_Archive
          (EntityType, EntityId, ParentId, CreatorUserId, ArchivedByUserId, ArchivedAt, PreviousActive)
        VALUES (@type, @id, @parent, @creator, @actor, SYSUTCDATETIME(), @active)
      `);
    await insertPrbAudit(transaction, {
      userId: actorId,
      tableName: `Archive:${EntityType}`,
      recordId: String(EntityId),
      action: "UPDATE",
      entityType: "archive",
      recordLabel: target.Label,
      summary: `Archived ${EntityType} ${target.Label}`,
      oldValue: JSON.stringify({ archived: false, active: previousActive }),
      newValue: JSON.stringify({ archived: true, active: previousActive === null ? null : "N" }),
    });
    return EntityId;
  }

  if (!existing) throw new ApiError(404, "This Archive entry no longer exists.");
  if (!isAdmin && Number(existing.CreatorUserId) !== actorId) {
    throw new ApiError(403, "You can only manage Archive records you created.");
  }
  if (Operation === "restore") {
    const target = await getTarget(transaction, EntityType, EntityId);
    if (!target) throw new ApiError(404, "This archived record no longer exists.");
    if (EntityType === "client" && existing.PreviousActive) {
      const table = EntityId < 0 ? "mkt.PRB_WebClient" : "dbo.mCustomer";
      const key = EntityId < 0 ? "WebClientId" : "pkCustID";
      await transaction.request().input("id", sql.BigInt, EntityId)
        .input("active", sql.Char(1), existing.PreviousActive)
        .query(`UPDATE ${table} SET Active=@active WHERE ${key}=@id`);
    } else if (EntityType === "contact" && existing.PreviousActive) {
      const table = EntityId < 0 ? "mkt.PRB_WebContact" : "dbo.mContact";
      const key = EntityId < 0 ? "WebContactId" : "pkContID";
      await transaction.request().input("id", sql.BigInt, EntityId)
        .input("active", sql.Char(1), existing.PreviousActive)
        .query(`UPDATE ${table} SET Active=@active WHERE ${key}=@id`);
    } else if (EntityType === "project" && existing.PreviousActive) {
      const pre = await isPreProject(transaction, EntityId);
      await transaction.request().input("id", sql.BigInt, EntityId)
        .input("active", sql.Char(1), existing.PreviousActive)
        .query(pre ? "UPDATE mkt.PRB_PreProject SET Active=@active WHERE ProjectId=@id" : "UPDATE dbo.mProject SET Active=@active WHERE pkProjId=@id");
    }
    await transaction.request().input("type", sql.NVarChar(24), EntityType)
      .input("id", sql.BigInt, EntityId).input("parent", sql.BigInt, ParentId)
      .query("DELETE FROM mkt.PRB_Archive WHERE EntityType=@type AND EntityId=@id AND ParentId=@parent");
    await insertPrbAudit(transaction, {
      userId: actorId,
      tableName: `Archive:${EntityType}`,
      recordId: String(EntityId),
      action: "UPDATE",
      entityType: "archive",
      recordLabel: target.Label,
      summary: `Restored ${EntityType} ${target.Label}`,
      oldValue: JSON.stringify({ archived: true }),
      newValue: JSON.stringify({ archived: false, active: existing.PreviousActive ?? target.Active }),
    });
    return EntityId;
  }

  const purgeTarget = await getTarget(transaction, EntityType, EntityId);
  if (!purgeTarget) throw new ApiError(404, "This archived record no longer exists.");
  await assertPurgeSafe(transaction, EntityType, EntityId);
  const purgeSnapshot = await getPurgeSnapshot(transaction, EntityType, EntityId);
  try {
    if (EntityType === "client" && EntityId < 0) {
      await transaction.request().input("id", sql.BigInt, EntityId)
        .query("DELETE FROM mkt.PRB_WebClient WHERE WebClientId=@id");
    } else if (EntityType === "client") {
      await transaction.request().input("id", sql.BigInt, EntityId)
        .query("DELETE FROM dbo.mCustomer WHERE pkCustID=@id");
    } else if (EntityType === "contact" && EntityId < 0) {
      await transaction.request().input("id", sql.BigInt, EntityId)
        .query("DELETE FROM mkt.PRB_WebContact WHERE WebContactId=@id");
    } else if (EntityType === "contact") {
      await transaction.request().input("id", sql.BigInt, EntityId)
        .query("DELETE FROM dbo.mContact WHERE pkContID=@id");
    } else if (EntityType === "project") {
      const pre = await isPreProject(transaction, EntityId);
      await transaction.request().input("id", sql.BigInt, EntityId)
        .query(`
          ${pre ? "DELETE FROM mkt.PRB_PreProjectEmployee WHERE fkProjId=@id;" : `IF OBJECT_ID(N'mkt.PRB_ProjectEmployee', N'U') IS NOT NULL
            EXEC sp_executesql N'DELETE FROM mkt.PRB_ProjectEmployee WHERE fkProjId=@id',
              N'@id bigint', @id=@id;`}
          DELETE FROM mkt.PRB_ProjectMkt WHERE fkProjId=@id;
          ${pre ? "DELETE FROM mkt.PRB_PreProject WHERE ProjectId=@id" : "DELETE FROM dbo.mProject WHERE pkProjId=@id"}
        `);
    } else if (EntityType === "enquiry") {
      await transaction.request().input("id", sql.BigInt, EntityId)
        .query("DELETE FROM mkt.PRB_Enquiry WHERE pkEnquiryId=@id");
    } else if (EntityType === "quote") {
      await transaction.request().input("id", sql.BigInt, EntityId)
        .query("DELETE FROM mkt.PRB_QuoteDet WHERE fkQuoteId=@id; DELETE FROM mkt.PRB_QuoteMain WHERE pkQuoteId=@id");
    }
  } catch (error) {
    if (typeof error === "object" && error !== null && "number" in error && error.number === 547) {
      throw new ApiError(409, "Prism found linked data that prevents permanent deletion. The record remains archived.");
    }
    throw error;
  }
  await insertPrbAudit(transaction, {
    userId: actorId,
    tableName: `Archive:${EntityType}`,
    recordId: String(EntityId),
    action: "DELETE",
    entityType: "archive",
    recordLabel: purgeTarget.Label,
    summary: `Permanently deleted ${EntityType} ${purgeTarget.Label}`,
    oldValue: JSON.stringify({ archived: true, ...purgeSnapshot }),
    newValue: null,
  });
  await transaction.request().input("type", sql.NVarChar(24), EntityType)
    .input("id", sql.BigInt, EntityId).input("parent", sql.BigInt, ParentId)
    .query("DELETE FROM mkt.PRB_Archive WHERE EntityType=@type AND EntityId=@id AND ParentId=@parent");
  return EntityId;
}

export async function listArchiveItems(userId: number, isAdmin: boolean): Promise<ArchiveRecord[]> {
  const pool = requirePrismPool();
  const ready = await pool.request().query<{ installed: number }>(`
    SELECT CASE WHEN OBJECT_ID(N'mkt.PRB_Archive', N'U') IS NULL THEN 0 ELSE 1 END AS installed
  `);
  if (ready.recordset[0]?.installed !== 1) return [];
  const preReady = await preProjectStorageInstalled(pool);
  const result = await pool.request().input("userId", sql.BigInt, userId)
    .input("isAdmin", sql.Char(1), isAdmin ? "Y" : "N")
    .query<ArchiveRecord>(`
      SELECT a.EntityType, a.EntityId, a.ParentId,
        CASE a.EntityType WHEN N'client' THEN N'clients' WHEN N'contact' THEN N'contacts'
          WHEN N'project' THEN N'projects' WHEN N'enquiry' THEN N'enquiries' ELSE N'quotes' END AS Section,
        CASE a.EntityType
          WHEN N'client' THEN COALESCE(
            (SELECT CustName FROM dbo.mCustomer WHERE pkCustID=a.EntityId),
            (SELECT CustName FROM mkt.PRB_WebClient WHERE WebClientId=a.EntityId), N'Client record')
          WHEN N'contact' THEN COALESCE(
            (SELECT ContPerson FROM dbo.mContact WHERE pkContID=a.EntityId),
            (SELECT ContPerson FROM mkt.PRB_WebContact WHERE WebContactId=a.EntityId), N'Contact record')
          WHEN N'project' THEN COALESCE((SELECT ProjName FROM dbo.mProject WHERE pkProjId=a.EntityId),
            ${preReady ? "(SELECT ProjName FROM mkt.PRB_PreProject WHERE ProjectId=a.EntityId)," : ""} N'Project record')
          WHEN N'enquiry' THEN COALESCE((SELECT EnqNo FROM mkt.PRB_Enquiry WHERE pkEnquiryId=a.EntityId), N'Enquiry record')
          ELSE COALESCE((SELECT QuoteNo FROM mkt.PRB_QuoteMain WHERE pkQuoteId=a.EntityId), N'Quote record')
        END AS Label,
        a.CreatorUserId, a.ArchivedByUserId, a.ArchivedAt
      FROM mkt.PRB_Archive AS a
      WHERE @isAdmin='Y' OR a.CreatorUserId=@userId
      ORDER BY a.ArchivedAt DESC, a.EntityType, a.EntityId
    `);
  return result.recordset.map(row => ({ ...row, EntityId: Number(row.EntityId), ParentId: Number(row.ParentId), CreatorUserId: Number(row.CreatorUserId), ArchivedByUserId: Number(row.ArchivedByUserId) }));
}

export async function listArchivedKeys(): Promise<string[]> {
  const pool = requirePrismPool();
  const ready = await pool.request().query<{ installed: number }>(`
    SELECT CASE WHEN OBJECT_ID(N'mkt.PRB_Archive', N'U') IS NULL THEN 0 ELSE 1 END AS installed
  `);
  if (ready.recordset[0]?.installed !== 1) return [];
  const result = await pool.request().query<{ EntityType: string; EntityId: number | string }>(`
    SELECT EntityType, EntityId FROM mkt.PRB_Archive
  `);
  return result.recordset.map(row => `${row.EntityType}:${Number(row.EntityId)}`);
}
