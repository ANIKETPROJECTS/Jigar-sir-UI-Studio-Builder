import type { Transaction } from "mssql";
import type { ArchiveCommand } from "@workspace/api-zod";
import sql from "mssql";

type ArchiveEntity = ArchiveCommand["EntityType"];
export type PurgeCascadeSummary = Record<string, number>;

const companyScopeSql: Record<ArchiveEntity, string> = {
  client: `
    SELECT CASE WHEN
      EXISTS (
        SELECT 1 FROM dbo.mProject AS item
        WHERE item.fkCustId=@id AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'project' AND owner.EntityId=item.pkProjId
        )
      )
      OR EXISTS (
        SELECT 1 FROM mkt.PRB_Enquiry AS item
        WHERE item.fkCustId=@id AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'enquiry' AND owner.EntityId=item.pkEnquiryId
        )
      )
      OR EXISTS (
        SELECT 1 FROM mkt.PRB_QuoteMain AS item
        INNER JOIN mkt.PRB_Enquiry AS parent ON parent.pkEnquiryId=item.fkEnquiryId
        WHERE parent.fkCustId=@id AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'quote' AND owner.EntityId=item.pkQuoteId
        )
      )
      OR EXISTS (
        SELECT 1 FROM mkt.PRB_EnquiryInteraction AS item
        INNER JOIN mkt.PRB_Enquiry AS parent ON parent.pkEnquiryId=item.fkEnquiryId
        WHERE parent.fkCustId=@id AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'interaction' AND owner.EntityId=item.pkInteractionId
        )
      )
      OR EXISTS (
        SELECT 1 FROM mkt.PRB_ProjectMkt AS item
        INNER JOIN mkt.PRB_Enquiry AS parent ON parent.pkEnquiryId=item.fkEnquiryId
        WHERE parent.fkCustId=@id AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'project' AND owner.EntityId=item.fkProjId
        )
      )
      OR EXISTS (
        SELECT 1 FROM dbo.mCustomer_Contact AS link
        WHERE link.cpkCustId=@id
          AND NOT EXISTS (SELECT 1 FROM dbo.mCustomer_Contact AS shared WHERE shared.fkContId=link.fkContId AND shared.cpkCustId<>@id)
          AND NOT EXISTS (
            SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
            WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'contact' AND owner.EntityId=link.fkContId
          )
      )
    THEN 1 ELSE 0 END AS blocked
  `,
  contact: `
    SELECT CASE WHEN
      EXISTS (
        SELECT 1 FROM dbo.mProject AS item
        WHERE item.fkContId=@id AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'project' AND owner.EntityId=item.pkProjId
        )
      )
      OR EXISTS (
        SELECT 1 FROM mkt.PRB_Enquiry AS item
        WHERE item.fkContId=@id AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'enquiry' AND owner.EntityId=item.pkEnquiryId
        )
      )
      OR EXISTS (
        SELECT 1 FROM mkt.PRB_ProjectRole AS item
        WHERE item.fkContId=@id AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'project' AND owner.EntityId=item.fkProjId
        )
      )
      OR EXISTS (
        SELECT 1 FROM mkt.PRB_QuoteMain AS item
        INNER JOIN mkt.PRB_Enquiry AS parent ON parent.pkEnquiryId=item.fkEnquiryId
        WHERE parent.fkContId=@id AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'quote' AND owner.EntityId=item.pkQuoteId
        )
      )
      OR EXISTS (
        SELECT 1 FROM mkt.PRB_EnquiryInteraction AS item
        INNER JOIN mkt.PRB_Enquiry AS parent ON parent.pkEnquiryId=item.fkEnquiryId
        WHERE parent.fkContId=@id AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'interaction' AND owner.EntityId=item.pkInteractionId
        )
      )
      OR EXISTS (
        SELECT 1 FROM mkt.PRB_ProjectMkt AS item
        INNER JOIN mkt.PRB_Enquiry AS parent ON parent.pkEnquiryId=item.fkEnquiryId
        WHERE parent.fkContId=@id AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'project' AND owner.EntityId=item.fkProjId
        )
      )
      OR EXISTS (
        SELECT 1 FROM dbo.mCustomer_Contact AS link
        LEFT JOIN mkt.PRB_CompanyRecord AS owner
          ON owner.EntityType=N'client' AND owner.EntityId=link.cpkCustId
        WHERE link.fkContId=@id
          AND (owner.EntityId IS NULL OR owner.fkCompanyId<>@companyId)
      )
    THEN 1 ELSE 0 END AS blocked
  `,
  project: `
    SELECT CASE WHEN
      EXISTS (
        SELECT 1 FROM mkt.PRB_Enquiry AS item
        WHERE (item.fkProjId=@id OR EXISTS (
          SELECT 1 FROM mkt.PRB_ProjectMkt AS projectMkt
          WHERE projectMkt.fkProjId=@id AND projectMkt.fkEnquiryId=item.pkEnquiryId
        )) AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'enquiry' AND owner.EntityId=item.pkEnquiryId
        )
      )
      OR EXISTS (
        SELECT 1 FROM mkt.PRB_QuoteMain AS item
        INNER JOIN mkt.PRB_Enquiry AS parent ON parent.pkEnquiryId=item.fkEnquiryId
        WHERE (parent.fkProjId=@id OR EXISTS (
          SELECT 1 FROM mkt.PRB_ProjectMkt AS projectMkt
          WHERE projectMkt.fkProjId=@id AND projectMkt.fkEnquiryId=parent.pkEnquiryId
        )) AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'quote' AND owner.EntityId=item.pkQuoteId
        )
      )
      OR EXISTS (
        SELECT 1 FROM mkt.PRB_EnquiryInteraction AS item
        INNER JOIN mkt.PRB_Enquiry AS parent ON parent.pkEnquiryId=item.fkEnquiryId
        WHERE (parent.fkProjId=@id OR EXISTS (
          SELECT 1 FROM mkt.PRB_ProjectMkt AS projectMkt
          WHERE projectMkt.fkProjId=@id AND projectMkt.fkEnquiryId=parent.pkEnquiryId
        )) AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'interaction' AND owner.EntityId=item.pkInteractionId
        )
      )
      OR EXISTS (
        SELECT 1 FROM mkt.PRB_ProjectMkt AS item
        INNER JOIN mkt.PRB_Enquiry AS parent ON parent.pkEnquiryId=item.fkEnquiryId
        WHERE (parent.fkProjId=@id OR EXISTS (
          SELECT 1 FROM mkt.PRB_ProjectMkt AS linked
          WHERE linked.fkProjId=@id AND linked.fkEnquiryId=parent.pkEnquiryId
        ))
          AND item.fkProjId<>@id
          AND NOT EXISTS (
            SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
            WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'project' AND owner.EntityId=item.fkProjId
          )
      )
    THEN 1 ELSE 0 END AS blocked
  `,
  enquiry: `
    SELECT CASE WHEN
      EXISTS (
        SELECT 1 FROM dbo.mProject AS item
        WHERE item.pkProjId IN (
          SELECT fkProjId FROM mkt.PRB_Enquiry WHERE pkEnquiryId=@id AND fkProjId IS NOT NULL
          UNION
          SELECT fkProjId FROM mkt.PRB_ProjectMkt WHERE fkEnquiryId=@id
        )
        AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'project' AND owner.EntityId=item.pkProjId
        )
      )
      OR EXISTS (
        SELECT 1 FROM mkt.PRB_ProjectMkt AS item
        WHERE item.fkEnquiryId=@id AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'project' AND owner.EntityId=item.fkProjId
        )
      )
      OR EXISTS (
        SELECT 1 FROM mkt.PRB_QuoteMain AS item
        WHERE item.fkEnquiryId=@id AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'quote' AND owner.EntityId=item.pkQuoteId
        )
      )
      OR EXISTS (
        SELECT 1 FROM mkt.PRB_EnquiryInteraction AS item
        WHERE item.fkEnquiryId=@id AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
          WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'interaction' AND owner.EntityId=item.pkInteractionId
        )
      )
    THEN 1 ELSE 0 END AS blocked
  `,
  quote: `
    SELECT CASE WHEN EXISTS (
      SELECT 1 FROM mkt.PRB_EnquiryInteraction AS item
      WHERE item.fkQuoteId=@id AND NOT EXISTS (
        SELECT 1 FROM mkt.PRB_CompanyRecord AS owner
        WHERE owner.fkCompanyId=@companyId AND owner.EntityType=N'interaction' AND owner.EntityId=item.pkInteractionId
      )
    ) THEN 1 ELSE 0 END AS blocked
  `,
};

export function getArchiveCompanyScopeSql(entityType: ArchiveEntity): string {
  return companyScopeSql[entityType];
}

export async function hasCrossCompanyPurgeDependencies(
  transaction: Transaction,
  entityType: ArchiveEntity,
  entityId: number,
  companyId: number,
  companyIsolation: boolean,
): Promise<boolean> {
  if (!companyIsolation) return false;
  const result = await transaction.request()
    .input("id", sql.BigInt, entityId)
    .input("companyId", sql.BigInt, companyId)
    .query<{ blocked: boolean | number }>(getArchiveCompanyScopeSql(entityType));
  return result.recordset[0]?.blocked === true || Number(result.recordset[0]?.blocked ?? 0) === 1;
}

const bookingProjectScope: Record<Exclude<ArchiveEntity, "quote">, string> = {
  client: "(booking.fkCustId=@id OR booking.fkProjId IN (SELECT project.pkProjId FROM dbo.mProject AS project WHERE project.fkCustId=@id))",
  contact: "booking.fkProjId IN (SELECT project.pkProjId FROM dbo.mProject AS project WHERE project.fkContId=@id)",
  project: "booking.fkProjId=@id",
  enquiry: "booking.fkProjId IN (SELECT enquiry.fkProjId FROM mkt.PRB_Enquiry AS enquiry WHERE enquiry.pkEnquiryId=@id AND enquiry.fkProjId IS NOT NULL UNION SELECT projectMkt.fkProjId FROM mkt.PRB_ProjectMkt AS projectMkt WHERE projectMkt.fkEnquiryId=@id)",
};

export function getDesktopBookingBlockerSql(entityType: ArchiveEntity): string {
  if (entityType === "quote") return "SELECT CAST(0 AS bit) AS blocked;";
  const scope = bookingProjectScope[entityType];
  const query = (table: string) => `
    IF OBJECT_ID(N'dbo.${table}', N'U') IS NOT NULL
    BEGIN
      EXEC sys.sp_executesql
        N'IF EXISTS (SELECT 1 FROM dbo.${table} AS booking WITH (UPDLOCK, HOLDLOCK) WHERE ${scope}) SET @blocked=1;',
        N'@id bigint, @blocked bit OUTPUT',
        @id=@id, @blocked=@blocked OUTPUT;
    END;
  `;
  const challanCheck = entityType === "client" ? `
    IF OBJECT_ID(N'dbo.tChallan_Main', N'U') IS NOT NULL
    BEGIN
      EXEC sys.sp_executesql
        N'IF EXISTS (SELECT 1 FROM dbo.tChallan_Main WITH (UPDLOCK, HOLDLOCK) WHERE fkCustId=@id) SET @blocked=1;',
        N'@id bigint, @blocked bit OUTPUT',
        @id=@id, @blocked=@blocked OUTPUT;
    END;
  ` : "";
  return `
    SET NOCOUNT ON;
    DECLARE @blocked bit=0;
    ${query("tBooking_Main")}
    ${query("tBooking_Main_AT")}
    ${challanCheck}
    SELECT @blocked AS blocked;
  `;
}

const purgeSql: Record<ArchiveEntity, string> = {
  client: `
    SET NOCOUNT ON;
    DECLARE @Contacts TABLE (Id bigint NOT NULL PRIMARY KEY);
    DECLARE @ContactsToDelete TABLE (Id bigint NOT NULL PRIMARY KEY);
    DECLARE @Projects TABLE (Id bigint NOT NULL PRIMARY KEY);
    DECLARE @Enquiries TABLE (Id bigint NOT NULL PRIMARY KEY);
    DECLARE @Quotes TABLE (Id bigint NOT NULL PRIMARY KEY);
    DECLARE @Interactions TABLE (Id bigint NOT NULL PRIMARY KEY);

    INSERT INTO @Contacts (Id)
    SELECT DISTINCT link.fkContId
    FROM dbo.mCustomer_Contact AS link WITH (UPDLOCK, HOLDLOCK)
    WHERE link.cpkCustId=@id;

    INSERT INTO @Projects (Id)
    SELECT project.pkProjId
    FROM dbo.mProject AS project WITH (UPDLOCK, HOLDLOCK)
    WHERE project.fkCustId=@id;

    INSERT INTO @Enquiries (Id)
    SELECT enquiry.pkEnquiryId
    FROM mkt.PRB_Enquiry AS enquiry WITH (UPDLOCK, HOLDLOCK)
    WHERE enquiry.fkCustId=@id;

    INSERT INTO @Quotes (Id)
    SELECT quote.pkQuoteId
    FROM mkt.PRB_QuoteMain AS quote WITH (UPDLOCK, HOLDLOCK)
    INNER JOIN @Enquiries AS enquiry ON enquiry.Id=quote.fkEnquiryId;

    INSERT INTO @Interactions (Id)
    SELECT interaction.pkInteractionId
    FROM mkt.PRB_EnquiryInteraction AS interaction WITH (UPDLOCK, HOLDLOCK)
    INNER JOIN @Enquiries AS enquiry ON enquiry.Id=interaction.fkEnquiryId;

    INSERT INTO @ContactsToDelete (Id)
    SELECT contact.Id
    FROM @Contacts AS contact
    WHERE NOT EXISTS (
      SELECT 1 FROM dbo.mCustomer_Contact AS otherLink
      WHERE otherLink.fkContId=contact.Id AND otherLink.cpkCustId<>@id
    )
      AND NOT EXISTS (
        SELECT 1 FROM dbo.mProject AS project
        WHERE project.fkContId=contact.Id
          AND NOT EXISTS (SELECT 1 FROM @Projects AS targetProject WHERE targetProject.Id=project.pkProjId)
      )
      AND NOT EXISTS (
        SELECT 1 FROM mkt.PRB_Enquiry AS enquiry
        WHERE enquiry.fkContId=contact.Id
          AND NOT EXISTS (SELECT 1 FROM @Enquiries AS targetEnquiry WHERE targetEnquiry.Id=enquiry.pkEnquiryId)
      )
      AND NOT EXISTS (
        SELECT 1 FROM mkt.PRB_ProjectRole AS role
        WHERE role.fkContId=contact.Id
          AND NOT EXISTS (SELECT 1 FROM @Projects AS targetProject WHERE targetProject.Id=role.fkProjId)
      );

    UPDATE projectMkt
    SET fkEnquiryId=NULL
    FROM mkt.PRB_ProjectMkt AS projectMkt
    INNER JOIN @Enquiries AS enquiry ON enquiry.Id=projectMkt.fkEnquiryId
    WHERE NOT EXISTS (SELECT 1 FROM @Projects AS targetProject WHERE targetProject.Id=projectMkt.fkProjId);

    DELETE archiveRow
    FROM mkt.PRB_Archive AS archiveRow
    WHERE (archiveRow.EntityType=N'contact' AND EXISTS (SELECT 1 FROM @ContactsToDelete AS contact WHERE contact.Id=archiveRow.EntityId))
       OR (archiveRow.EntityType=N'project' AND EXISTS (SELECT 1 FROM @Projects AS project WHERE project.Id=archiveRow.EntityId))
       OR (archiveRow.EntityType=N'enquiry' AND EXISTS (SELECT 1 FROM @Enquiries AS enquiry WHERE enquiry.Id=archiveRow.EntityId))
       OR (archiveRow.EntityType=N'quote' AND EXISTS (SELECT 1 FROM @Quotes AS quote WHERE quote.Id=archiveRow.EntityId));

    DELETE companyRecord
    FROM mkt.PRB_CompanyRecord AS companyRecord
    WHERE (companyRecord.EntityType=N'contact' AND EXISTS (SELECT 1 FROM @ContactsToDelete AS contact WHERE contact.Id=companyRecord.EntityId))
       OR (companyRecord.EntityType=N'project' AND EXISTS (SELECT 1 FROM @Projects AS project WHERE project.Id=companyRecord.EntityId))
       OR (companyRecord.EntityType=N'enquiry' AND EXISTS (SELECT 1 FROM @Enquiries AS enquiry WHERE enquiry.Id=companyRecord.EntityId))
       OR (companyRecord.EntityType=N'quote' AND EXISTS (SELECT 1 FROM @Quotes AS quote WHERE quote.Id=companyRecord.EntityId))
       OR (companyRecord.EntityType=N'interaction' AND EXISTS (SELECT 1 FROM @Interactions AS interaction WHERE interaction.Id=companyRecord.EntityId));

    DELETE FROM mkt.PRB_MessageOut
    WHERE fkEnquiryId IN (SELECT Id FROM @Enquiries);
    DELETE FROM mkt.PRB_EnquiryInteraction
    WHERE fkEnquiryId IN (SELECT Id FROM @Enquiries);
    DELETE FROM mkt.PRB_QuoteDet
    WHERE fkQuoteId IN (SELECT Id FROM @Quotes);
    DELETE FROM mkt.PRB_QuoteMain
    WHERE pkQuoteId IN (SELECT Id FROM @Quotes);
    DELETE FROM mkt.PRB_Enquiry
    WHERE pkEnquiryId IN (SELECT Id FROM @Enquiries);

    DELETE FROM mkt.PRB_ProjectEmployee
    WHERE fkProjId IN (SELECT Id FROM @Projects);
    DELETE FROM mkt.PRB_ProjectEstimate
    WHERE fkProjId IN (SELECT Id FROM @Projects);
    DELETE FROM mkt.PRB_ProjectRole
    WHERE fkProjId IN (SELECT Id FROM @Projects);
    DELETE FROM mkt.PRB_ProjectSocial
    WHERE fkProjId IN (SELECT Id FROM @Projects);
    DELETE FROM mkt.PRB_ProjectMkt
    WHERE fkProjId IN (SELECT Id FROM @Projects);

    DELETE FROM dbo.mCustomer_Contact WHERE cpkCustId=@id;
    DELETE contact
    FROM dbo.mContact AS contact
    INNER JOIN @ContactsToDelete AS targetContact ON targetContact.Id=contact.pkContID;
    DELETE project
    FROM dbo.mProject AS project
    INNER JOIN @Projects AS targetProject ON targetProject.Id=project.pkProjId;
    DELETE FROM dbo.mCustomer WHERE pkCustID=@id;

    SELECT
      (SELECT COUNT(*) FROM @ContactsToDelete) AS contacts,
      (SELECT COUNT(*) FROM @Projects) AS projects,
      (SELECT COUNT(*) FROM @Enquiries) AS enquiries,
      (SELECT COUNT(*) FROM @Interactions) AS interactions,
      (SELECT COUNT(*) FROM @Quotes) AS quotes;
  `,
  contact: `
    SET NOCOUNT ON;
    DECLARE @Projects TABLE (Id bigint NOT NULL PRIMARY KEY);
    DECLARE @Enquiries TABLE (Id bigint NOT NULL PRIMARY KEY);
    DECLARE @Quotes TABLE (Id bigint NOT NULL PRIMARY KEY);
    DECLARE @Interactions TABLE (Id bigint NOT NULL PRIMARY KEY);
    DECLARE @ProjectRoleCount int;

    INSERT INTO @Projects (Id)
    SELECT project.pkProjId
    FROM dbo.mProject AS project WITH (UPDLOCK, HOLDLOCK)
    WHERE project.fkContId=@id;

    INSERT INTO @Enquiries (Id)
    SELECT enquiry.pkEnquiryId
    FROM mkt.PRB_Enquiry AS enquiry WITH (UPDLOCK, HOLDLOCK)
    WHERE enquiry.fkContId=@id;

    INSERT INTO @Quotes (Id)
    SELECT quote.pkQuoteId
    FROM mkt.PRB_QuoteMain AS quote WITH (UPDLOCK, HOLDLOCK)
    INNER JOIN @Enquiries AS enquiry ON enquiry.Id=quote.fkEnquiryId;

    INSERT INTO @Interactions (Id)
    SELECT interaction.pkInteractionId
    FROM mkt.PRB_EnquiryInteraction AS interaction WITH (UPDLOCK, HOLDLOCK)
    INNER JOIN @Enquiries AS enquiry ON enquiry.Id=interaction.fkEnquiryId;

    SELECT @ProjectRoleCount=COUNT(*)
    FROM mkt.PRB_ProjectRole
    WHERE fkContId=@id;

    UPDATE projectMkt
    SET fkEnquiryId=NULL
    FROM mkt.PRB_ProjectMkt AS projectMkt
    INNER JOIN @Enquiries AS enquiry ON enquiry.Id=projectMkt.fkEnquiryId
    WHERE NOT EXISTS (SELECT 1 FROM @Projects AS targetProject WHERE targetProject.Id=projectMkt.fkProjId);

    DELETE archiveRow
    FROM mkt.PRB_Archive AS archiveRow
    WHERE (archiveRow.EntityType=N'project' AND EXISTS (SELECT 1 FROM @Projects AS project WHERE project.Id=archiveRow.EntityId))
       OR (archiveRow.EntityType=N'enquiry' AND EXISTS (SELECT 1 FROM @Enquiries AS enquiry WHERE enquiry.Id=archiveRow.EntityId))
       OR (archiveRow.EntityType=N'quote' AND EXISTS (SELECT 1 FROM @Quotes AS quote WHERE quote.Id=archiveRow.EntityId));

    DELETE companyRecord
    FROM mkt.PRB_CompanyRecord AS companyRecord
    WHERE (companyRecord.EntityType=N'project' AND EXISTS (SELECT 1 FROM @Projects AS project WHERE project.Id=companyRecord.EntityId))
       OR (companyRecord.EntityType=N'enquiry' AND EXISTS (SELECT 1 FROM @Enquiries AS enquiry WHERE enquiry.Id=companyRecord.EntityId))
       OR (companyRecord.EntityType=N'quote' AND EXISTS (SELECT 1 FROM @Quotes AS quote WHERE quote.Id=companyRecord.EntityId))
       OR (companyRecord.EntityType=N'interaction' AND EXISTS (SELECT 1 FROM @Interactions AS interaction WHERE interaction.Id=companyRecord.EntityId));

    DELETE FROM mkt.PRB_MessageOut
    WHERE fkEnquiryId IN (SELECT Id FROM @Enquiries);
    DELETE FROM mkt.PRB_EnquiryInteraction
    WHERE fkEnquiryId IN (SELECT Id FROM @Enquiries);
    DELETE FROM mkt.PRB_QuoteDet
    WHERE fkQuoteId IN (SELECT Id FROM @Quotes);
    DELETE FROM mkt.PRB_QuoteMain
    WHERE pkQuoteId IN (SELECT Id FROM @Quotes);
    DELETE FROM mkt.PRB_Enquiry
    WHERE pkEnquiryId IN (SELECT Id FROM @Enquiries);

    DELETE FROM mkt.PRB_ProjectEmployee
    WHERE fkProjId IN (SELECT Id FROM @Projects);
    DELETE FROM mkt.PRB_ProjectEstimate
    WHERE fkProjId IN (SELECT Id FROM @Projects);
    DELETE FROM mkt.PRB_ProjectRole
    WHERE fkProjId IN (SELECT Id FROM @Projects);
    DELETE FROM mkt.PRB_ProjectRole WHERE fkContId=@id;
    DELETE FROM mkt.PRB_ProjectSocial
    WHERE fkProjId IN (SELECT Id FROM @Projects);
    DELETE FROM mkt.PRB_ProjectMkt
    WHERE fkProjId IN (SELECT Id FROM @Projects);

    DELETE FROM dbo.mCustomer_Contact WHERE fkContId=@id;
    DELETE project
    FROM dbo.mProject AS project
    INNER JOIN @Projects AS targetProject ON targetProject.Id=project.pkProjId;
    DELETE FROM dbo.mContact WHERE pkContID=@id;

    SELECT
      (SELECT COUNT(*) FROM @Projects) AS projects,
      (SELECT COUNT(*) FROM @Enquiries) AS enquiries,
      (SELECT COUNT(*) FROM @Interactions) AS interactions,
      (SELECT COUNT(*) FROM @Quotes) AS quotes,
      @ProjectRoleCount AS projectRoles;
  `,
  project: `
    SET NOCOUNT ON;
    DECLARE @Projects TABLE (Id bigint NOT NULL PRIMARY KEY);
    DECLARE @Enquiries TABLE (Id bigint NOT NULL PRIMARY KEY);
    DECLARE @Quotes TABLE (Id bigint NOT NULL PRIMARY KEY);
    DECLARE @Interactions TABLE (Id bigint NOT NULL PRIMARY KEY);

    INSERT INTO @Projects (Id) VALUES (@id);
    INSERT INTO @Enquiries (Id)
    SELECT enquiry.pkEnquiryId
    FROM mkt.PRB_Enquiry AS enquiry WITH (UPDLOCK, HOLDLOCK)
    WHERE enquiry.fkProjId=@id
       OR EXISTS (
         SELECT 1 FROM mkt.PRB_ProjectMkt AS projectMkt
         WHERE projectMkt.fkProjId=@id AND projectMkt.fkEnquiryId=enquiry.pkEnquiryId
       );

    INSERT INTO @Quotes (Id)
    SELECT quote.pkQuoteId
    FROM mkt.PRB_QuoteMain AS quote WITH (UPDLOCK, HOLDLOCK)
    INNER JOIN @Enquiries AS enquiry ON enquiry.Id=quote.fkEnquiryId;

    INSERT INTO @Interactions (Id)
    SELECT interaction.pkInteractionId
    FROM mkt.PRB_EnquiryInteraction AS interaction WITH (UPDLOCK, HOLDLOCK)
    INNER JOIN @Enquiries AS enquiry ON enquiry.Id=interaction.fkEnquiryId;

    UPDATE projectMkt
    SET fkEnquiryId=NULL
    FROM mkt.PRB_ProjectMkt AS projectMkt
    INNER JOIN @Enquiries AS enquiry ON enquiry.Id=projectMkt.fkEnquiryId
    WHERE projectMkt.fkProjId<>@id;

    DELETE archiveRow
    FROM mkt.PRB_Archive AS archiveRow
    WHERE (archiveRow.EntityType=N'enquiry' AND EXISTS (SELECT 1 FROM @Enquiries AS enquiry WHERE enquiry.Id=archiveRow.EntityId))
       OR (archiveRow.EntityType=N'quote' AND EXISTS (SELECT 1 FROM @Quotes AS quote WHERE quote.Id=archiveRow.EntityId));

    DELETE companyRecord
    FROM mkt.PRB_CompanyRecord AS companyRecord
    WHERE (companyRecord.EntityType=N'enquiry' AND EXISTS (SELECT 1 FROM @Enquiries AS enquiry WHERE enquiry.Id=companyRecord.EntityId))
       OR (companyRecord.EntityType=N'quote' AND EXISTS (SELECT 1 FROM @Quotes AS quote WHERE quote.Id=companyRecord.EntityId))
       OR (companyRecord.EntityType=N'interaction' AND EXISTS (SELECT 1 FROM @Interactions AS interaction WHERE interaction.Id=companyRecord.EntityId));

    DELETE FROM mkt.PRB_MessageOut WHERE fkEnquiryId IN (SELECT Id FROM @Enquiries);
    DELETE FROM mkt.PRB_EnquiryInteraction WHERE fkEnquiryId IN (SELECT Id FROM @Enquiries);
    DELETE FROM mkt.PRB_QuoteDet WHERE fkQuoteId IN (SELECT Id FROM @Quotes);
    DELETE FROM mkt.PRB_QuoteMain WHERE pkQuoteId IN (SELECT Id FROM @Quotes);
    DELETE FROM mkt.PRB_Enquiry WHERE pkEnquiryId IN (SELECT Id FROM @Enquiries);

    DELETE FROM mkt.PRB_ProjectEmployee WHERE fkProjId=@id;
    DELETE FROM mkt.PRB_ProjectEstimate WHERE fkProjId=@id;
    DELETE FROM mkt.PRB_ProjectRole WHERE fkProjId=@id;
    DELETE FROM mkt.PRB_ProjectSocial WHERE fkProjId=@id;
    DELETE FROM mkt.PRB_ProjectMkt WHERE fkProjId=@id;
    DELETE FROM dbo.mProject WHERE pkProjId=@id;

    SELECT
      (SELECT COUNT(*) FROM @Enquiries) AS enquiries,
      (SELECT COUNT(*) FROM @Interactions) AS interactions,
      (SELECT COUNT(*) FROM @Quotes) AS quotes;
  `,
  enquiry: `
    SET NOCOUNT ON;
    DECLARE @Projects TABLE (Id bigint NOT NULL PRIMARY KEY);
    DECLARE @Enquiries TABLE (Id bigint NOT NULL PRIMARY KEY);
    DECLARE @Quotes TABLE (Id bigint NOT NULL PRIMARY KEY);
    DECLARE @Interactions TABLE (Id bigint NOT NULL PRIMARY KEY);

    INSERT INTO @Enquiries (Id) VALUES (@id);
    INSERT INTO @Projects (Id)
    SELECT linkedProject.Id
    FROM (
      SELECT enquiry.fkProjId AS Id
      FROM mkt.PRB_Enquiry AS enquiry
      WHERE enquiry.pkEnquiryId=@id AND enquiry.fkProjId IS NOT NULL
      UNION
      SELECT projectMkt.fkProjId AS Id
      FROM mkt.PRB_ProjectMkt AS projectMkt
      WHERE projectMkt.fkEnquiryId=@id
    ) AS linkedProject;

    INSERT INTO @Quotes (Id)
    SELECT quote.pkQuoteId FROM mkt.PRB_QuoteMain AS quote WITH (UPDLOCK, HOLDLOCK)
    WHERE quote.fkEnquiryId=@id;

    INSERT INTO @Interactions (Id)
    SELECT interaction.pkInteractionId FROM mkt.PRB_EnquiryInteraction AS interaction WITH (UPDLOCK, HOLDLOCK)
    WHERE interaction.fkEnquiryId=@id;

    DELETE archiveRow
    FROM mkt.PRB_Archive AS archiveRow
    WHERE (archiveRow.EntityType=N'project' AND EXISTS (SELECT 1 FROM @Projects AS project WHERE project.Id=archiveRow.EntityId))
       OR (archiveRow.EntityType=N'quote' AND EXISTS (SELECT 1 FROM @Quotes AS quote WHERE quote.Id=archiveRow.EntityId));

    DELETE companyRecord
    FROM mkt.PRB_CompanyRecord AS companyRecord
    WHERE (companyRecord.EntityType=N'project' AND EXISTS (SELECT 1 FROM @Projects AS project WHERE project.Id=companyRecord.EntityId))
       OR (companyRecord.EntityType=N'quote' AND EXISTS (SELECT 1 FROM @Quotes AS quote WHERE quote.Id=companyRecord.EntityId))
       OR (companyRecord.EntityType=N'interaction' AND EXISTS (SELECT 1 FROM @Interactions AS interaction WHERE interaction.Id=companyRecord.EntityId));

    DELETE FROM mkt.PRB_MessageOut WHERE fkEnquiryId=@id;
    DELETE FROM mkt.PRB_EnquiryInteraction WHERE fkEnquiryId=@id;
    DELETE FROM mkt.PRB_QuoteDet WHERE fkQuoteId IN (SELECT Id FROM @Quotes);
    DELETE FROM mkt.PRB_QuoteMain WHERE pkQuoteId IN (SELECT Id FROM @Quotes);

    DELETE FROM mkt.PRB_ProjectEmployee WHERE fkProjId IN (SELECT Id FROM @Projects);
    DELETE FROM mkt.PRB_ProjectEstimate WHERE fkProjId IN (SELECT Id FROM @Projects);
    DELETE FROM mkt.PRB_ProjectRole WHERE fkProjId IN (SELECT Id FROM @Projects);
    DELETE FROM mkt.PRB_ProjectSocial WHERE fkProjId IN (SELECT Id FROM @Projects);
    DELETE FROM mkt.PRB_ProjectMkt WHERE fkProjId IN (SELECT Id FROM @Projects);
    DELETE FROM mkt.PRB_ProjectMkt WHERE fkEnquiryId=@id;
    DELETE FROM dbo.mProject WHERE pkProjId IN (SELECT Id FROM @Projects);
    DELETE FROM mkt.PRB_Enquiry WHERE pkEnquiryId=@id;

    SELECT
      (SELECT COUNT(*) FROM @Projects) AS projects,
      (SELECT COUNT(*) FROM @Quotes) AS quotes,
      (SELECT COUNT(*) FROM @Interactions) AS interactions;
  `,
  quote: `
    SET NOCOUNT ON;
    DECLARE @Interactions TABLE (Id bigint NOT NULL PRIMARY KEY);
    INSERT INTO @Interactions (Id)
    SELECT interaction.pkInteractionId
    FROM mkt.PRB_EnquiryInteraction AS interaction WITH (UPDLOCK, HOLDLOCK)
    WHERE interaction.fkQuoteId=@id;

    UPDATE remaining
    SET fkCorrectsId=NULL, CorrectedFlg='N'
    FROM mkt.PRB_EnquiryInteraction AS remaining
    WHERE remaining.fkCorrectsId IN (SELECT Id FROM @Interactions)
      AND remaining.pkInteractionId NOT IN (SELECT Id FROM @Interactions);

    DELETE companyRecord
    FROM mkt.PRB_CompanyRecord AS companyRecord
    WHERE companyRecord.EntityType=N'interaction'
      AND EXISTS (SELECT 1 FROM @Interactions AS interaction WHERE interaction.Id=companyRecord.EntityId);

    DELETE FROM mkt.PRB_EnquiryInteraction
    WHERE pkInteractionId IN (SELECT Id FROM @Interactions);
    DELETE FROM mkt.PRB_QuoteDet WHERE fkQuoteId=@id;
    DELETE FROM mkt.PRB_QuoteMain WHERE pkQuoteId=@id;

    SELECT (SELECT COUNT(*) FROM @Interactions) AS interactions;
  `,
};

export function getArchivePurgeSql(entityType: ArchiveEntity): string {
  return purgeSql[entityType];
}

export async function hasPreservedDesktopRecords(
  transaction: Transaction,
  entityType: ArchiveEntity,
  entityId: number,
): Promise<boolean> {
  const result = await transaction.request()
    .input("id", sql.BigInt, entityId)
    .query<{ blocked: boolean | number }>(getDesktopBookingBlockerSql(entityType));
  return result.recordset[0]?.blocked === true || Number(result.recordset[0]?.blocked ?? 0) === 1;
}

export async function purgeLinkedRecords(
  transaction: Transaction,
  entityType: ArchiveEntity,
  entityId: number,
): Promise<PurgeCascadeSummary> {
  const result = await transaction.request()
    .input("id", sql.BigInt, entityId)
    .query<Record<string, number | string>>(getArchivePurgeSql(entityType));
  const summary = result.recordset[0] ?? {};
  return Object.fromEntries(
    Object.entries(summary).map(([key, value]) => [key, Number(value)]),
  );
}
