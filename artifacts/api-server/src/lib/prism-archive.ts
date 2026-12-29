import sql, { type Transaction } from "mssql";
import type { ArchiveRecord, ArchiveCommand } from "@workspace/api-zod";
import { ApiError, insertPrbAudit, requirePrismPool } from "./prism-database";
import {
  hasCrossCompanyPurgeDependencies,
  hasPreservedDesktopRecords,
  purgeLinkedRecords,
} from "./prism-archive-purge";

type EntityType = ArchiveCommand["EntityType"];
type Operation = ArchiveCommand["Operation"];
type Target = { CreatorUserId: number | string; Active: string | null; Label: string };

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
  if (entityType === "client") {
    const result = await transaction.request().input("id", sql.BigInt, entityId)
      .query<Target>("SELECT fkUserIDO AS CreatorUserId, Active, CustName AS Label FROM dbo.mCustomer WHERE pkCustID=@id");
    return result.recordset[0];
  }
  if (entityType === "contact") {
    const result = await transaction.request().input("id", sql.BigInt, entityId)
      .query<Target>("SELECT fkUserIDO AS CreatorUserId, Active, ContPerson AS Label FROM dbo.mContact WHERE pkContID=@id");
    return result.recordset[0];
  }
  if (entityType === "project") {
    const result = await transaction.request().input("id", sql.BigInt, entityId)
      .query<Target>("SELECT fkUserIDO AS CreatorUserId, Active, ProjName AS Label FROM dbo.mProject WHERE pkProjId=@id");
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
  const definition = entityType === "client"
    ? ["dbo.mCustomer", "pkCustID"]
    : entityType === "contact"
      ? ["dbo.mContact", "pkContID"]
      : entityType === "project"
        ? ["dbo.mProject", "pkProjId"]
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
  switch (entityType) {
    case "client": {
      const refs = await request.query<{ Count: number }>(`
            SELECT (SELECT COUNT_BIG(*) FROM mkt.PRB_Enquiry WHERE fkCustId=@id)
                 + (SELECT COUNT_BIG(*) FROM dbo.mProject WHERE fkCustId=@id)
                 + (SELECT COUNT_BIG(*) FROM dbo.mCustomer_Contact WHERE cpkCustId=@id) AS [Count]
          `);
      if (Number(refs.recordset[0]?.Count ?? 0) > 0) {
        throw new ApiError(409, "Some linked records remain outside the safe deletion scope. Nothing was deleted; the record remains archived.");
      }
      break;
    }
    case "contact": {
      const refs = await request.query<{ Count: number }>(`
            SELECT (SELECT COUNT_BIG(*) FROM mkt.PRB_Enquiry WHERE fkContId=@id)
                 + (SELECT COUNT_BIG(*) FROM dbo.mProject WHERE fkContId=@id)
                 + (SELECT COUNT_BIG(*) FROM mkt.PRB_ProjectRole WHERE fkContId=@id)
                 + (SELECT COUNT_BIG(*) FROM dbo.mCustomer_Contact WHERE fkContId=@id) AS [Count]
          `);
      if (Number(refs.recordset[0]?.Count ?? 0) > 0) {
        throw new ApiError(409, "Some linked records remain outside the safe deletion scope. Nothing was deleted; the record remains archived.");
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
        throw new ApiError(409, "Some linked records remain outside the safe deletion scope. Nothing was deleted; the record remains archived.");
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
        throw new ApiError(409, "Some linked records remain outside the safe deletion scope. Nothing was deleted; the record remains archived.");
      }
      break;
    }
    case "quote": {
      const refs = await request.query<{ Count: number }>(`
        SELECT COUNT_BIG(*) AS [Count] FROM mkt.PRB_EnquiryInteraction WHERE fkQuoteId=@id
      `);
      if (Number(refs.recordset[0]?.Count ?? 0) > 0) {
        throw new ApiError(409, "Some linked records remain outside the safe deletion scope. Nothing was deleted; the record remains archived.");
      }
      break;
    }
  }
}

export async function applyArchiveOperation(
  transaction: Transaction,
  actorId: number,
  canManageAll: boolean,
  command: ArchiveCommand,
  companyId: number,
  companyIsolation: boolean,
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
    if (!canManageAll && Number(target.CreatorUserId) !== actorId) {
      throw new ApiError(403, "You can only archive records you created.");
    }
    const previousActive = target.Active;
    if (EntityType === "client") {
      await transaction.request().input("id", sql.BigInt, EntityId)
        .query("UPDATE dbo.mCustomer SET Active='N' WHERE pkCustID=@id");
    } else if (EntityType === "contact") {
      await transaction.request().input("id", sql.BigInt, EntityId)
        .query("UPDATE dbo.mContact SET Active='N' WHERE pkContID=@id");
    } else if (EntityType === "project") {
      await transaction.request().input("id", sql.BigInt, EntityId)
        .query("UPDATE dbo.mProject SET Active='N' WHERE pkProjId=@id");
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
  if (!canManageAll && Number(existing.CreatorUserId) !== actorId) {
    throw new ApiError(403, "You can only manage Archive records you created.");
  }
  if (Operation === "restore") {
    const target = await getTarget(transaction, EntityType, EntityId);
    if (!target) throw new ApiError(404, "This archived record no longer exists.");
    if (EntityType === "client" && existing.PreviousActive) {
      await transaction.request().input("id", sql.BigInt, EntityId)
        .input("active", sql.Char(1), existing.PreviousActive)
        .query("UPDATE dbo.mCustomer SET Active=@active WHERE pkCustID=@id");
    } else if (EntityType === "contact" && existing.PreviousActive) {
      await transaction.request().input("id", sql.BigInt, EntityId)
        .input("active", sql.Char(1), existing.PreviousActive)
        .query("UPDATE dbo.mContact SET Active=@active WHERE pkContID=@id");
    } else if (EntityType === "project" && existing.PreviousActive) {
      await transaction.request().input("id", sql.BigInt, EntityId)
        .input("active", sql.Char(1), existing.PreviousActive)
        .query("UPDATE dbo.mProject SET Active=@active WHERE pkProjId=@id");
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
  if (await hasCrossCompanyPurgeDependencies(transaction, EntityType, EntityId, companyId, companyIsolation)) {
    throw new ApiError(409, "Some linked records are not registered to this company. Nothing was deleted; keep the record archived until an administrator reviews the company links.");
  }
  if (await hasPreservedDesktopRecords(transaction, EntityType, EntityId)) {
    throw new ApiError(409, "A desktop booking or challan uses this record. It was preserved, and nothing was deleted; the record remains archived.");
  }
  const purgeSnapshot = await getPurgeSnapshot(transaction, EntityType, EntityId);
  try {
    purgeSnapshot.cascade = await purgeLinkedRecords(transaction, EntityType, EntityId);
    await assertPurgeSafe(transaction, EntityType, EntityId);
    if (EntityType === "client") {
      await transaction.request().input("id", sql.BigInt, EntityId)
        .query("DELETE FROM dbo.mCustomer WHERE pkCustID=@id");
    } else if (EntityType === "contact") {
      await transaction.request().input("id", sql.BigInt, EntityId)
        .query("DELETE FROM dbo.mContact WHERE pkContID=@id");
    } else if (EntityType === "project") {
      await transaction.request().input("id", sql.BigInt, EntityId)
        .query(`
          IF OBJECT_ID(N'mkt.PRB_ProjectEmployee', N'U') IS NOT NULL
            EXEC sp_executesql N'DELETE FROM mkt.PRB_ProjectEmployee WHERE fkProjId=@id',
              N'@id bigint', @id=@id;
          DELETE FROM mkt.PRB_ProjectMkt WHERE fkProjId=@id;
          DELETE FROM dbo.mProject WHERE pkProjId=@id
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
      throw new ApiError(409, "A linked desktop record prevents this deletion. Nothing was deleted; the record remains archived.");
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

export async function listArchiveItems(userId: number, canManageAll: boolean): Promise<ArchiveRecord[]> {
  const pool = requirePrismPool();
  const ready = await pool.request().query<{ installed: number }>(`
    SELECT CASE WHEN OBJECT_ID(N'mkt.PRB_Archive', N'U') IS NULL THEN 0 ELSE 1 END AS installed
  `);
  if (ready.recordset[0]?.installed !== 1) return [];
  const result = await pool.request().input("userId", sql.BigInt, userId)
    .input("canManageAll", sql.Char(1), canManageAll ? "Y" : "N")
    .query<ArchiveRecord>(`
      SELECT a.EntityType, a.EntityId, a.ParentId,
        CASE a.EntityType WHEN N'client' THEN N'clients' WHEN N'contact' THEN N'contacts'
          WHEN N'project' THEN N'projects' WHEN N'enquiry' THEN N'enquiries' ELSE N'quotes' END AS Section,
        CASE a.EntityType
          WHEN N'client' THEN COALESCE((SELECT CustName FROM dbo.mCustomer WHERE pkCustID=a.EntityId), N'Client record')
          WHEN N'contact' THEN COALESCE((SELECT ContPerson FROM dbo.mContact WHERE pkContID=a.EntityId), N'Contact record')
          WHEN N'project' THEN COALESCE((SELECT ProjName FROM dbo.mProject WHERE pkProjId=a.EntityId), N'Project record')
          WHEN N'enquiry' THEN COALESCE((SELECT EnqNo FROM mkt.PRB_Enquiry WHERE pkEnquiryId=a.EntityId), N'Enquiry record')
          ELSE COALESCE((SELECT QuoteNo FROM mkt.PRB_QuoteMain WHERE pkQuoteId=a.EntityId), N'Quote record')
        END AS Label,
        a.CreatorUserId, a.ArchivedByUserId, a.ArchivedAt
      FROM mkt.PRB_Archive AS a
      WHERE @canManageAll='Y' OR a.CreatorUserId=@userId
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
