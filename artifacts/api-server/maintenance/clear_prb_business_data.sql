/*
  One-time, operator-run PRISM business-data reset.

  This script preserves:
    - dbo legacy masters, including dbo.mProject
    - PRB_SchemaVersion, PRB_Config, PRB_Lookup, PRB_StatusMap
    - PRB_NumberSeries, PRB_IdCounter
    - PRB_WebLogin, Employee, PRB_UserRights, PRB_ActionRights
    - company memberships, lookup ownership, legacy client/contact/project
      ownership, and audit history
    - PRB_MsgTemplate

  It clears PRISM enquiries, interactions, quotes, project-side marketing
  details and assignments, queued messages, and their company ownership links.
  Existing dbo.mProject rows remain, but their PRISM marketing sidecar details
  and employee assignments are removed.

  Archive markers for enquiries and quotes are removed with those records.
  Archive markers for legacy clients, contacts, and projects are preserved.
  Review those markers in the application's Archive section before execution.

  First run with @Execute = 0 to review counts. Back up the database, verify
  the target, then change @Execute to 1 only if this is the intended reset.
  This file is not a migration and is never run by application startup.
*/

DECLARE @ExpectedDatabase sysname = N'Prism';
DECLARE @Execute bit = 0;

IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No reset was run.', 16, 1);
  RETURN;
END;

IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
   OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 19)
BEGIN
  RAISERROR ('PRISM schema version 19 is required. No reset was run.', 16, 1);
  RETURN;
END;

IF OBJECT_ID(N'mkt.PRB_PreProject', N'U') IS NOT NULL
   OR OBJECT_ID(N'mkt.PRB_PreProjectEmployee', N'U') IS NOT NULL
BEGIN
  RAISERROR ('Retire the pre-project tables with migration 019 before this reset. No reset was run.', 16, 1);
  RETURN;
END;

DECLARE @RequiredTables TABLE (TableName sysname NOT NULL PRIMARY KEY);
INSERT INTO @RequiredTables (TableName)
VALUES
  (N'PRB_Enquiry'),
  (N'PRB_EnquiryInteraction'),
  (N'PRB_QuoteMain'),
  (N'PRB_QuoteDet'),
  (N'PRB_ProjectMkt'),
  (N'PRB_ProjectEmployee'),
  (N'PRB_ProjectEstimate'),
  (N'PRB_ProjectRole'),
  (N'PRB_ProjectSocial'),
  (N'PRB_MessageOut'),
  (N'PRB_CompanyRecord'),
  (N'PRB_Archive');

IF EXISTS (
  SELECT 1
  FROM @RequiredTables AS requiredTable
  WHERE OBJECT_ID(N'mkt.' + QUOTENAME(requiredTable.TableName), N'U') IS NULL
)
BEGIN
  RAISERROR ('A required PRISM table is missing. Review the installed schema; no reset was run.', 16, 1);
  RETURN;
END;

-- Preview the exact row counts before any deletion.
SELECT planned.TableName, planned.RowsToDelete
FROM (
  SELECT N'mkt.PRB_MessageOut' AS TableName, COUNT_BIG(*) AS RowsToDelete FROM mkt.PRB_MessageOut
  UNION ALL
  SELECT N'mkt.PRB_ProjectSocial', COUNT_BIG(*) FROM mkt.PRB_ProjectSocial
  UNION ALL
  SELECT N'mkt.PRB_ProjectRole', COUNT_BIG(*) FROM mkt.PRB_ProjectRole
  UNION ALL
  SELECT N'mkt.PRB_ProjectEstimate', COUNT_BIG(*) FROM mkt.PRB_ProjectEstimate
  UNION ALL
  SELECT N'mkt.PRB_ProjectEmployee', COUNT_BIG(*) FROM mkt.PRB_ProjectEmployee
  UNION ALL
  SELECT N'mkt.PRB_ProjectMkt', COUNT_BIG(*) FROM mkt.PRB_ProjectMkt
  UNION ALL
  SELECT N'mkt.PRB_QuoteDet', COUNT_BIG(*) FROM mkt.PRB_QuoteDet
  UNION ALL
  SELECT N'mkt.PRB_EnquiryInteraction', COUNT_BIG(*) FROM mkt.PRB_EnquiryInteraction
  UNION ALL
  SELECT N'mkt.PRB_QuoteMain', COUNT_BIG(*) FROM mkt.PRB_QuoteMain
  UNION ALL
  SELECT N'mkt.PRB_Enquiry', COUNT_BIG(*) FROM mkt.PRB_Enquiry
  UNION ALL
  SELECT N'mkt.PRB_CompanyRecord (enquiry/interaction/quote)',
         COUNT_BIG(*)
  FROM mkt.PRB_CompanyRecord
  WHERE EntityType IN (N'enquiry', N'interaction', N'quote')
  UNION ALL
  SELECT N'mkt.PRB_Archive (enquiry/quote)',
         COUNT_BIG(*)
  FROM mkt.PRB_Archive
  WHERE EntityType IN (N'enquiry', N'quote')
) AS planned
ORDER BY planned.TableName;

SELECT EntityType, COUNT_BIG(*) AS CurrentArchiveRows,
       CASE
         WHEN EntityType IN (N'enquiry', N'quote') THEN N'Will be removed with reset records'
         ELSE N'Will be preserved for legacy dbo records'
       END AS PlannedAction
FROM mkt.PRB_Archive
GROUP BY EntityType
ORDER BY EntityType;

IF @Execute = 0
BEGIN
  PRINT 'Preview only. No rows were deleted. Review the counts and Archive entries, back up the database, then set @Execute = 1 to run.';
  RETURN;
END;

SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  -- Delete child/sidecar rows before their parent business rows.
  DELETE FROM mkt.PRB_MessageOut;
  DELETE FROM mkt.PRB_ProjectSocial;
  DELETE FROM mkt.PRB_ProjectRole;
  DELETE FROM mkt.PRB_ProjectEstimate;
  DELETE FROM mkt.PRB_ProjectEmployee;
  DELETE FROM mkt.PRB_ProjectMkt;
  DELETE FROM mkt.PRB_QuoteDet;
  DELETE FROM mkt.PRB_EnquiryInteraction;
  DELETE FROM mkt.PRB_QuoteMain;
  DELETE FROM mkt.PRB_Enquiry;

  -- Remove ownership/archive entries only for the PRISM records just cleared.
  DELETE FROM mkt.PRB_CompanyRecord
  WHERE EntityType IN (N'enquiry', N'interaction', N'quote');

  DELETE FROM mkt.PRB_Archive
  WHERE EntityType IN (N'enquiry', N'quote');

  COMMIT TRANSACTION;

  PRINT 'PRISM business-data reset completed. Legacy dbo rows, setup, accounts, permissions, ownership for legacy records, and audit history were preserved.';
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  DECLARE @ErrorMessage nvarchar(4000) = ERROR_MESSAGE();
  DECLARE @ErrorSeverity int = ERROR_SEVERITY();
  DECLARE @ErrorState int = ERROR_STATE();
  RAISERROR (@ErrorMessage, @ErrorSeverity, @ErrorState);
END CATCH;
GO
