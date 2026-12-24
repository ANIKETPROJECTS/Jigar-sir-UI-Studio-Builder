-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Retires the separate web-only client/contact tables after PRISM Pre-Booking
  has switched to dbo.mCustomer, dbo.mContact, and dbo.mCustomer_Contact.
  It does not change any legacy dbo table or delete enquiries/projects.

  The script refuses to proceed while any active enquiry, pre-project,
  desktop project, or project role still points at a negative web-only client
  or contact ID. Resolve those references before rerunning this script.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
    RAISERROR ('Install the PRISM web schema before retiring web client tables.', 16, 1);

  DECLARE @WebClientObjects int =
    CASE WHEN OBJECT_ID(N'mkt.PRB_WebClient', N'U') IS NULL THEN 0 ELSE 1 END
    + CASE WHEN OBJECT_ID(N'mkt.PRB_WebContact', N'U') IS NULL THEN 0 ELSE 1 END
    + CASE WHEN OBJECT_ID(N'mkt.PRB_WebClientContact', N'U') IS NULL THEN 0 ELSE 1 END;
  IF @WebClientObjects NOT IN (0, 3)
    RAISERROR ('Web client storage is only partially installed. Review the database before continuing.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_Enquiry', N'U') IS NOT NULL
     AND EXISTS (SELECT 1 FROM mkt.PRB_Enquiry WHERE fkCustId < 0 OR fkContId < -1)
    RAISERROR ('Negative web-only client/contact IDs remain in PRB_Enquiry. Resolve them before retiring these tables.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_PreProject', N'U') IS NOT NULL
     AND EXISTS (SELECT 1 FROM mkt.PRB_PreProject WHERE fkCustId < 0 OR fkContId < -1)
    RAISERROR ('Negative web-only client/contact IDs remain in PRB_PreProject. Resolve them before retiring these tables.', 16, 1);

  IF EXISTS (SELECT 1 FROM dbo.mProject WHERE fkCustId < 0 OR fkContId < -1)
    RAISERROR ('Negative client/contact IDs remain in dbo.mProject. Resolve them before retiring these tables.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_ProjectRole', N'U') IS NOT NULL
     AND EXISTS (SELECT 1 FROM mkt.PRB_ProjectRole WHERE fkContId < -1)
    RAISERROR ('Negative web-only contact IDs remain in PRB_ProjectRole. Resolve them before retiring these tables.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_CompanyRecord', N'U') IS NOT NULL
    DELETE FROM mkt.PRB_CompanyRecord
    WHERE EntityType IN (N'client', N'contact') AND EntityId < 0;

  IF OBJECT_ID(N'mkt.PRB_Archive', N'U') IS NOT NULL
    DELETE FROM mkt.PRB_Archive
    WHERE EntityType IN (N'client', N'contact') AND EntityId < 0;

  IF OBJECT_ID(N'mkt.PRB_IdCounter', N'U') IS NOT NULL
    DELETE FROM mkt.PRB_IdCounter
    WHERE CounterName IN (N'WebClient', N'WebContact');

  IF OBJECT_ID(N'mkt.PRB_WebClientContact', N'U') IS NOT NULL
    DROP TABLE mkt.PRB_WebClientContact;
  IF OBJECT_ID(N'mkt.PRB_WebContact', N'U') IS NOT NULL
    DROP TABLE mkt.PRB_WebContact;
  IF OBJECT_ID(N'mkt.PRB_WebClient', N'U') IS NOT NULL
    DROP TABLE mkt.PRB_WebClient;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 16)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (16, N'Use legacy Prism tables for clients and contacts');

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  DECLARE @ErrorMessage nvarchar(4000) = ERROR_MESSAGE();
  DECLARE @ErrorSeverity int = ERROR_SEVERITY();
  DECLARE @ErrorState int = ERROR_STATE();
  RAISERROR (@ErrorMessage, @ErrorSeverity, @ErrorState);
END CATCH;
GO
