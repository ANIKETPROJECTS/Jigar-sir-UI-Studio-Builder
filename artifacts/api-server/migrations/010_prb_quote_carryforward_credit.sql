USE [Prism];
GO

/*
  Stores quote discounts deferred to a future project and credits applied
  from earlier projects. Existing non-draft quote totals remain unchanged.
  Review and run as a Prism database administrator.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_QuoteMain', N'U') IS NULL
    RAISERROR ('Install migration 001 before this migration.', 16, 1);

  IF COL_LENGTH(N'mkt.PRB_QuoteMain', N'DiscountDeferredFlg') IS NULL
  BEGIN
    ALTER TABLE [mkt].[PRB_QuoteMain]
      ADD [DiscountDeferredFlg] varchar(2) NOT NULL
        CONSTRAINT [DF_PRB_QuoteMain_DiscountDeferredFlg] DEFAULT ('N');
  END;

  IF COL_LENGTH(N'mkt.PRB_QuoteMain', N'CreditAppliedAmt') IS NULL
  BEGIN
    ALTER TABLE [mkt].[PRB_QuoteMain]
      ADD [CreditAppliedAmt] decimal(18,2) NOT NULL
        CONSTRAINT [DF_PRB_QuoteMain_CreditAppliedAmt] DEFAULT (0);
  END;

  -- An unsent draft can adopt the new "defer, do not discount this quote" rule.
  -- Sent and accepted historical quotes retain their recorded totals.
  EXEC sys.sp_executesql N'
    UPDATE [mkt].[PRB_QuoteMain]
    SET [DiscountDeferredFlg] = ''Y''
    WHERE [QuoteStatus] = N''Draft''
      AND [DiscountAdjustFlg] = ''Y''
      AND [DiscountDeferredFlg] = ''N'';
  ';

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM [mkt].[PRB_SchemaVersion] WHERE [VersionNo] = 10)
  BEGIN
    INSERT INTO [mkt].[PRB_SchemaVersion] ([VersionNo], [Description])
    VALUES (10, N'Quote carry-forward discounts and client credit application');
  END;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
GO
