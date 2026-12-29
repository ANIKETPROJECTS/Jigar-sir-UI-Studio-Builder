-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Retire PRB_CompanyMembership while the API is stopped and before starting
  the PRISM application release that reads company ownership from
  dbo.mUser.fkCompId. This removes the
  employee-to-membership foreign keys, validates that the existing mappings
  agree with dbo.mUser, adds an employee-to-company foreign key, and drops only
  mkt.PRB_CompanyMembership. It does not change dbo rows or PRB_CompanyRecord.

  Dropping the table permanently removes its mapping rows. Back up and rehearse
  this script on a restored database before DBA approval.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF EXISTS (
    SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=22
  ) AND OBJECT_ID(N'mkt.PRB_CompanyMembership', N'U') IS NULL
  BEGIN
    COMMIT TRANSACTION;
    RETURN;
  END;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=21)
    RAISERROR ('Run migrations through version 021 before migration 022.', 16, 1);

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=12)
     OR OBJECT_ID(N'dbo.mUser', N'U') IS NULL
     OR OBJECT_ID(N'dbo.mCompany', N'U') IS NULL
     OR OBJECT_ID(N'mkt.Employee', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_WebLogin', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_CompanyMembership', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_CompanyRecord', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_CompanyLookup', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_CompanyAudit', N'U') IS NULL
  BEGIN
    RAISERROR ('Required PRISM company and employee tables are missing.', 16, 1);
  END;

  IF COL_LENGTH(N'dbo.mUser', N'pkUserId') IS NULL
     OR COL_LENGTH(N'dbo.mUser', N'fkCompId') IS NULL
     OR COL_LENGTH(N'dbo.mCompany', N'pkCompId') IS NULL
     OR COL_LENGTH(N'mkt.PRB_CompanyMembership', N'fkCompanyId') IS NULL
     OR COL_LENGTH(N'mkt.PRB_CompanyMembership', N'fkWebUserId') IS NULL
     OR COL_LENGTH(N'mkt.Employee', N'fkCompId') IS NULL
     OR COL_LENGTH(N'mkt.Employee', N'WebUserId') IS NULL
     OR COL_LENGTH(N'mkt.Employee', N'OwnerAdminUserId') IS NULL
  BEGIN
    RAISERROR ('Required company ownership columns are missing.', 16, 1);
  END;

  IF EXISTS (
    SELECT 1
    FROM mkt.PRB_CompanyMembership AS membership
    LEFT JOIN dbo.mUser AS prismUser ON prismUser.pkUserId=membership.fkWebUserId
    LEFT JOIN dbo.mCompany AS company ON company.pkCompId=membership.fkCompanyId
    WHERE prismUser.pkUserId IS NULL
       OR prismUser.fkCompId<>membership.fkCompanyId
       OR company.pkCompId IS NULL
  )
    RAISERROR ('Company membership rows do not match dbo.mUser.fkCompId. Review them before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM mkt.PRB_WebLogin AS webLogin
    LEFT JOIN dbo.mUser AS prismUser ON prismUser.pkUserId=webLogin.fkLoginUserId
    LEFT JOIN dbo.mCompany AS company ON company.pkCompId=prismUser.fkCompId
    WHERE prismUser.pkUserId IS NULL OR company.pkCompId IS NULL
  )
    RAISERROR ('A PRISM web login has no valid desktop-user company. Review it before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM mkt.Employee AS employee
    LEFT JOIN dbo.mCompany AS company ON company.pkCompId=employee.fkCompId
    LEFT JOIN dbo.mUser AS webUser ON webUser.pkUserId=employee.WebUserId
    LEFT JOIN dbo.mUser AS ownerUser ON ownerUser.pkUserId=employee.OwnerAdminUserId
    WHERE company.pkCompId IS NULL
       OR ownerUser.pkUserId IS NULL
       OR ownerUser.fkCompId<>employee.fkCompId
       OR (employee.WebUserId IS NOT NULL
           AND (webUser.pkUserId IS NULL OR webUser.fkCompId<>employee.fkCompId))
  )
    RAISERROR ('An employee or owner company does not match dbo.mUser.fkCompId. Review employee assignments before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM sys.foreign_keys
    WHERE referenced_object_id=OBJECT_ID(N'mkt.PRB_CompanyMembership')
      AND NOT (
        parent_object_id=OBJECT_ID(N'mkt.Employee')
        AND name IN (N'FK_Employee_CompanyMembership', N'FK_Employee_OwnerCompany')
      )
  )
    RAISERROR ('An unexpected foreign key references PRB_CompanyMembership. Review it before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM sys.sql_expression_dependencies
    WHERE referenced_id=OBJECT_ID(N'mkt.PRB_CompanyMembership')
      AND referencing_id<>OBJECT_ID(N'mkt.PRB_CompanyMembership')
  )
    RAISERROR ('A database module still references PRB_CompanyMembership. Remove that dependency before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM sys.foreign_keys
    WHERE parent_object_id=OBJECT_ID(N'mkt.Employee')
      AND name=N'FK_Employee_CompanyMembership'
  )
    ALTER TABLE mkt.Employee DROP CONSTRAINT FK_Employee_CompanyMembership;

  IF EXISTS (
    SELECT 1 FROM sys.foreign_keys
    WHERE parent_object_id=OBJECT_ID(N'mkt.Employee')
      AND name=N'FK_Employee_OwnerCompany'
  )
    ALTER TABLE mkt.Employee DROP CONSTRAINT FK_Employee_OwnerCompany;

  IF EXISTS (
    SELECT 1
    FROM sys.foreign_keys
    WHERE parent_object_id=OBJECT_ID(N'mkt.Employee')
      AND name=N'FK_Employee_Company'
      AND referenced_object_id<>OBJECT_ID(N'dbo.mCompany')
  )
    RAISERROR ('FK_Employee_Company already exists with an unexpected target.', 16, 1);

  IF NOT EXISTS (
    SELECT 1 FROM sys.foreign_keys
    WHERE parent_object_id=OBJECT_ID(N'mkt.Employee')
      AND name=N'FK_Employee_Company'
  )
    ALTER TABLE mkt.Employee WITH CHECK ADD CONSTRAINT FK_Employee_Company
      FOREIGN KEY (fkCompId) REFERENCES dbo.mCompany (pkCompId);

  IF EXISTS (
    SELECT 1
    FROM sys.foreign_keys
    WHERE referenced_object_id=OBJECT_ID(N'mkt.PRB_CompanyMembership')
  )
    RAISERROR ('A foreign key still references PRB_CompanyMembership. No table was dropped.', 16, 1);

  DROP TABLE mkt.PRB_CompanyMembership;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=22)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (22, N'Retire company membership; use dbo.mUser.fkCompId');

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
