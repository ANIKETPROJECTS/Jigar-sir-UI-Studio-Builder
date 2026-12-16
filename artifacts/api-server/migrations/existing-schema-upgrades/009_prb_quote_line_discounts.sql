-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Adds per-service discounts to web quote lines.
  Run after migration 001. This changes only the new mkt PRB table.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_QuoteDet', N'U') IS NULL
    RAISERROR ('Install migration 001 before this migration.', 16, 1);

  IF COL_LENGTH(N'mkt.PRB_QuoteDet', N'LineDiscountAmt') IS NULL
  BEGIN
    ALTER TABLE [mkt].[PRB_QuoteDet]
      ADD [LineDiscountAmt] decimal(18,2) NOT NULL
        CONSTRAINT [DF_PRB_QuoteDet_LineDiscountAmt] DEFAULT (0);
  END;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
GO
