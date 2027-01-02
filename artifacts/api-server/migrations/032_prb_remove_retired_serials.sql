-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Remove only the dbo.IdSerial rows for retired PRB_MessageOut and PRB_WebUser.
  Their tables and runtime features have already been retired. Active PRB
  serial rows and all legacy serial rows remain unchanged.

  Review and rehearse on a restored database; stop the API while applying it.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
     OR OBJECT_ID(N'dbo.IdSerial', N'U') IS NULL
    RAISERROR ('The PRISM schema or dbo.IdSerial is missing. No serial rows were removed.', 16, 1);

  IF EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=32)
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM dbo.IdSerial
      WHERE pkSerialId IN ('MPRB_MESSAGEOUT!PKMSGID', 'MPRB_WEBUSER!PKWEBUSERID')
    )
    BEGIN
      COMMIT TRANSACTION;
      RETURN;
    END;
    RAISERROR ('Version 032 is recorded but a retired PRB serial row still exists. Review dbo.IdSerial manually.', 16, 1);
  END;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=31)
    RAISERROR ('Run migration 031 before migration 032.', 16, 1);

  IF NOT EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId='MPRB_ENQUIRY!PKENQUIRYID')
     OR NOT EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId='MPRB_ENQUIRYINTERACTION!PKINTERACTIONID')
     OR NOT EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId='MPRB_QUOTEMAIN!PKQUOTEID')
     OR NOT EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId='MPRB_AUDITLOG!PKLOGID')
    RAISERROR ('An active PRB serial row is missing. No retired rows were removed.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM dbo.IdSerial
    WHERE (pkSerialId='MPRB_MESSAGEOUT!PKMSGID'
           AND SerialDesc<>'PRISM Pre-Booking Message Out Table (retired)')
       OR (pkSerialId='MPRB_WEBUSER!PKWEBUSERID'
           AND SerialDesc<>'PRISM Pre-Booking Web User Table (retired)')
  )
    RAISERROR ('A retired PRB serial key has an unexpected description. Review it before deletion.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM dbo.IdSerial
    WHERE pkSerialId IN ('PRB!Message', 'PRB!WebUser')
  )
    RAISERROR ('Migration 031 has not renamed all retired PRB serial keys. Run it before migration 032.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM sys.foreign_keys
    WHERE referenced_object_id=OBJECT_ID(N'dbo.IdSerial')
  )
    RAISERROR ('A foreign key references dbo.IdSerial. Review it before removing retired serial rows.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM sys.sql_modules
    WHERE definition LIKE N'%MPRB_MESSAGEOUT!PKMSGID%'
       OR definition LIKE N'%MPRB_WEBUSER!PKWEBUSERID%'
  )
    RAISERROR ('A database module refers to a retired PRB serial key. Review it before deletion.', 16, 1);

  DELETE FROM dbo.IdSerial
  WHERE pkSerialId IN ('MPRB_MESSAGEOUT!PKMSGID', 'MPRB_WEBUSER!PKWEBUSERID');

  PRINT N'Retired PRB serial rows removed: ' + CONVERT(nvarchar(10), @@ROWCOUNT);

  IF EXISTS (
    SELECT 1 FROM dbo.IdSerial
    WHERE pkSerialId IN ('MPRB_MESSAGEOUT!PKMSGID', 'MPRB_WEBUSER!PKWEBUSERID')
  )
    RAISERROR ('A retired PRB serial row remains after deletion. The transaction will be rolled back.', 16, 1);

  INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
  VALUES (32, N'Remove unused serial rows for retired PRB tables');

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
