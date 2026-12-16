-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Preserve the GST treatment used for each quotation.
  Historical quotations retain their existing 9% CGST + 9% SGST treatment.
  This script changes only the web module's mkt schema.
  Review and run as a Prism database administrator.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_QuoteMain', N'U') IS NULL
    RAISERROR ('Install migration 001 before this migration.', 16, 1);

  IF COL_LENGTH(N'mkt.PRB_QuoteMain', N'GstTreatment') IS NULL
  BEGIN
    ALTER TABLE [mkt].[PRB_QuoteMain]
      ADD [GstTreatment] varchar(16) NOT NULL
        CONSTRAINT [DF_PRB_QuoteMain_GstTreatment] DEFAULT ('INTRA');
  END;

  IF COL_LENGTH(N'mkt.PRB_QuoteMain', N'GstRate') IS NULL
  BEGIN
    ALTER TABLE [mkt].[PRB_QuoteMain]
      ADD [GstRate] decimal(5,2) NOT NULL
        CONSTRAINT [DF_PRB_QuoteMain_GstRate] DEFAULT (18);
  END;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM [mkt].[PRB_SchemaVersion] WHERE [VersionNo] = 11)
  BEGIN
    INSERT INTO [mkt].[PRB_SchemaVersion] ([VersionNo], [Description])
    VALUES (11, N'Quotation GST treatment and rate snapshot');
  END;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
GO
