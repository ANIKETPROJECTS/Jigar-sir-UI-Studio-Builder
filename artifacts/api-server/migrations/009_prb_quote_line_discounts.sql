USE [Prism];
GO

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
