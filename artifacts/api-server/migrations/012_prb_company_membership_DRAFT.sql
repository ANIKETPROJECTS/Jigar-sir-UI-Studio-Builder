USE [Prism];
GO

/*
  DRAFT: Do not run until the company-isolation feature is complete.
  This migration is only a foundation for company membership. It does not
  isolate business records or enforce access by itself.

  It creates an mkt table and preserves existing web users by assigning them
  to the sole existing company. It refuses to guess when more than one
  company is already present. Existing login IDs remain globally unique.
  No legacy dbo table is modified.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_WebUser', N'U') IS NULL
    RAISERROR ('Install the PRISM web-user schema first.', 16, 1);

  IF (SELECT COUNT_BIG(*) FROM dbo.mCompany) <> 1
    RAISERROR ('Company backfill requires exactly one company. Review assignments manually.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_CompanyMembership', N'U') IS NULL
  BEGIN
    CREATE TABLE mkt.PRB_CompanyMembership (
      fkCompanyId bigint NOT NULL,
      fkWebUserId bigint NOT NULL,
      CreatedAt datetime2(3) NOT NULL
        CONSTRAINT DF_PRB_CompanyMembership_CreatedAt DEFAULT SYSUTCDATETIME(),
      CONSTRAINT PK_PRB_CompanyMembership PRIMARY KEY (fkCompanyId, fkWebUserId)
    );
  END;

  EXEC sys.sp_executesql N'
    INSERT INTO mkt.PRB_CompanyMembership (fkCompanyId, fkWebUserId)
    SELECT company.pkCompId, webUser.WebUserId
    FROM dbo.mCompany AS company
    CROSS JOIN mkt.PRB_WebUser AS webUser
    WHERE NOT EXISTS (
      SELECT 1 FROM mkt.PRB_CompanyMembership AS membership
      WHERE membership.fkCompanyId = company.pkCompId
        AND membership.fkWebUserId = webUser.WebUserId
    );
  ';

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
