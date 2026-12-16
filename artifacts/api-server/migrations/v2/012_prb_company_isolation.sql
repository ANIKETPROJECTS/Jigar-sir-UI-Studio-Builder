-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Company isolation for PRISM Pre-Booking. An administrator must review and
  execute this script. It assigns all existing web users, records, lookups and
  audit entries to the sole existing company; it refuses to guess if there
  is not exactly one company after the optional empty-table demo seed.
  Existing dbo.mCompany rows are never updated or deleted. Existing login IDs
  remain globally unique. Take a database backup before running. Existing web
  sessions must sign in again afterwards.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_WebUser', N'U') IS NULL
    RAISERROR ('Install the PRISM web-user schema first.', 16, 1);
  IF OBJECT_ID(N'mkt.PRB_WebClient', N'U') IS NULL OR OBJECT_ID(N'mkt.PRB_WebContact', N'U') IS NULL
    RAISERROR ('Install the PRISM web-client schema first.', 16, 1);
  IF OBJECT_ID(N'mkt.PRB_ActionRights', N'U') IS NULL
    RAISERROR ('Install the PRISM action-rights schema first.', 16, 1);

  /*
    DEMO/TEST ONLY: if dbo.mCompany is completely empty, insert the same
    example company included in the supplied database snapshot. This is not
    the actual client's company information. Do not use this seed for a live
    client that needs its real company details. Existing rows are untouched.
  */
  IF NOT EXISTS (
    SELECT 1 FROM dbo.mCompany WITH (UPDLOCK, HOLDLOCK)
  )
  BEGIN
    INSERT INTO dbo.mCompany
      (pkCompId, CompName, CompAdd, LocNotes, CompDivision, CompMobileNo,
       CompTeleOff, CompEMail, CompWebSite, CompPANNo, CompGstNo, Active,
       fkUserIDO, fkUserID, CrtDt, ModDt)
    VALUES
      (1, 'Demo Studios Pvt. Ltd', '83, Clive Road, Fort, Mumbai 400 001',
       '', 'VcTer', '9876543210', '022-2345678901', 'contact@demo.com',
       'www.demo.com', 'ABCDE1234F', '27ABCDE1234FQWE', 'Y',
       1, 1, GETDATE(), GETDATE());
  END;

  IF (SELECT COUNT_BIG(*) FROM dbo.mCompany) <> 1
    RAISERROR ('Company backfill requires exactly one company. Review assignments manually.', 16, 1);
  IF EXISTS (
    SELECT 1 FROM mkt.PRB_Enquiry AS enquiry
    WHERE enquiry.fkCompId IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM dbo.mCompany AS company WHERE company.pkCompId=enquiry.fkCompId)
  )
    RAISERROR ('Some enquiries refer to an unknown company. Review them before backfilling.', 16, 1);
  IF EXISTS (
    SELECT 1 FROM mkt.PRB_WebUser AS webUser
    INNER JOIN dbo.mUser AS legacyUser ON legacyUser.pkUserId=webUser.WebUserId
    WHERE legacyUser.fkCompId IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM dbo.mCompany AS company WHERE company.pkCompId=legacyUser.fkCompId)
  )
    RAISERROR ('Some web users refer to an unknown company. Review them before backfilling.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_CompanyMembership', N'U') IS NULL
  BEGIN
    CREATE TABLE mkt.PRB_CompanyMembership (
      fkCompanyId bigint NOT NULL,
      fkWebUserId bigint NOT NULL,
      CreatedAt datetime2(3) NOT NULL
        CONSTRAINT DF_PRB_CompanyMembership_CreatedAt DEFAULT SYSUTCDATETIME(),
      CONSTRAINT PK_PRB_CompanyMembership PRIMARY KEY (fkCompanyId, fkWebUserId),
      CONSTRAINT UQ_PRB_CompanyMembership_User UNIQUE (fkWebUserId)
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_CompanyRecord', N'U') IS NULL
  BEGIN
    CREATE TABLE mkt.PRB_CompanyRecord (
      EntityType nvarchar(24) NOT NULL,
      EntityId bigint NOT NULL,
      fkCompanyId bigint NOT NULL,
      CONSTRAINT PK_PRB_CompanyRecord PRIMARY KEY (EntityType, EntityId)
    );
    CREATE INDEX IX_PRB_CompanyRecord_Company
      ON mkt.PRB_CompanyRecord (fkCompanyId, EntityType, EntityId);
  END;

  IF OBJECT_ID(N'mkt.PRB_CompanyLookup', N'U') IS NULL
  BEGIN
    CREATE TABLE mkt.PRB_CompanyLookup (
      fkCompanyId bigint NOT NULL,
      Purpose nvarchar(80) NOT NULL,
      Code nvarchar(80) NOT NULL,
      CONSTRAINT PK_PRB_CompanyLookup PRIMARY KEY (fkCompanyId, Purpose, Code)
    );
  END;
  IF OBJECT_ID(N'mkt.PRB_CompanyAudit', N'U') IS NULL
  BEGIN
    CREATE TABLE mkt.PRB_CompanyAudit (
      LogId bigint NOT NULL CONSTRAINT PK_PRB_CompanyAudit PRIMARY KEY,
      fkCompanyId bigint NOT NULL
    );
    CREATE INDEX IX_PRB_CompanyAudit_Company ON mkt.PRB_CompanyAudit (fkCompanyId, LogId);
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

  EXEC sys.sp_executesql N'
    DECLARE @companyId bigint;
    SELECT @companyId = pkCompId FROM dbo.mCompany;
    INSERT INTO mkt.PRB_CompanyRecord (EntityType, EntityId, fkCompanyId)
    SELECT records.EntityType, records.EntityId, @companyId
    FROM (
      SELECT N''client'' AS EntityType, pkCustID AS EntityId FROM dbo.mCustomer
      UNION SELECT N''contact'', pkContID FROM dbo.mContact
      UNION SELECT N''project'', pkProjId FROM dbo.mProject
      UNION SELECT N''enquiry'', pkEnquiryId FROM mkt.PRB_Enquiry
      UNION SELECT N''quote'', pkQuoteId FROM mkt.PRB_QuoteMain
      UNION SELECT N''interaction'', pkInteractionId FROM mkt.PRB_EnquiryInteraction
      UNION SELECT N''client'', WebClientId FROM mkt.PRB_WebClient
      UNION SELECT N''contact'', WebContactId FROM mkt.PRB_WebContact
    ) AS records
    WHERE NOT EXISTS (
      SELECT 1 FROM mkt.PRB_CompanyRecord AS existing
      WHERE existing.EntityType = records.EntityType AND existing.EntityId = records.EntityId
    );
  ';

  IF OBJECT_ID(N'mkt.PRB_PreProject', N'U') IS NOT NULL
    EXEC sys.sp_executesql N'
      INSERT INTO mkt.PRB_CompanyRecord (EntityType, EntityId, fkCompanyId)
      SELECT N''project'', project.ProjectId, company.pkCompId
      FROM mkt.PRB_PreProject AS project CROSS JOIN dbo.mCompany AS company
      WHERE NOT EXISTS (SELECT 1 FROM mkt.PRB_CompanyRecord AS existing
        WHERE existing.EntityType=N''project'' AND existing.EntityId=project.ProjectId);
    ';

  EXEC sys.sp_executesql N'
    INSERT INTO mkt.PRB_CompanyLookup (fkCompanyId, Purpose, Code)
    SELECT company.pkCompId, lookup.Purpose, lookup.Code
    FROM dbo.mCompany AS company CROSS JOIN mkt.PRB_Lookup AS lookup
    WHERE lookup.ClientCode=N''DEFAULT''
      AND NOT EXISTS (SELECT 1 FROM mkt.PRB_CompanyLookup AS existing
        WHERE existing.fkCompanyId=company.pkCompId AND existing.Purpose=lookup.Purpose AND existing.Code=lookup.Code);
  ';

  EXEC sys.sp_executesql N'
    INSERT INTO mkt.PRB_CompanyAudit (LogId, fkCompanyId)
    SELECT audit.LogId, company.pkCompId FROM mkt.PRB_AuditLog AS audit CROSS JOIN dbo.mCompany AS company
    WHERE NOT EXISTS (SELECT 1 FROM mkt.PRB_CompanyAudit AS existing WHERE existing.LogId=audit.LogId);
  ';

  GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::mkt.PRB_CompanyMembership TO prism_app_crud;
  GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::mkt.PRB_CompanyRecord TO prism_app_crud;
  GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::mkt.PRB_CompanyLookup TO prism_app_crud;
  GRANT SELECT, INSERT ON OBJECT::mkt.PRB_CompanyAudit TO prism_app_crud;
  GRANT SELECT ON OBJECT::dbo.mCompany TO prism_app_crud;
  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=12)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (12, N'Company membership and business-record isolation');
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
