-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Move each audit row's company ownership into mkt.PRB_AuditLog.fkCompanyId,
  preserving the existing PRB_CompanyAudit mapping exactly. Then retire only
  mkt.PRB_CompanyAudit. The audit event data remains in PRB_AuditLog.

  Stop the API, back up, and rehearse on a restored database before DBA review.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
    RAISERROR ('Install the PRISM schema before migration 027.', 16, 1);

  IF EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=27)
  BEGIN
    IF OBJECT_ID(N'mkt.PRB_CompanyAudit', N'U') IS NULL
       AND COL_LENGTH(N'mkt.PRB_AuditLog', N'fkCompanyId') IS NOT NULL
    BEGIN
      COMMIT TRANSACTION;
      RETURN;
    END;
    RAISERROR ('Version 027 is recorded but the audit ownership consolidation is incomplete. Review the database manually.', 16, 1);
  END;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=26)
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=22)
    RAISERROR ('Run migrations through version 026 before migration 027.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_AuditLog', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_CompanyAudit', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_CompanyRecord', N'U') IS NULL
     OR OBJECT_ID(N'dbo.mCompany', N'U') IS NULL
  BEGIN
    RAISERROR ('The audit log, company audit mapping, company record, or legacy company table is missing.', 16, 1);
  END;

  IF COL_LENGTH(N'mkt.PRB_AuditLog', N'LogId') IS NULL
     OR COL_LENGTH(N'mkt.PRB_CompanyAudit', N'LogId') IS NULL
     OR COL_LENGTH(N'mkt.PRB_CompanyAudit', N'fkCompanyId') IS NULL
     OR COL_LENGTH(N'dbo.mCompany', N'pkCompId') IS NULL
     OR COL_LENGTH(N'mkt.PRB_AuditLog', N'fkCompanyId') IS NOT NULL
  BEGIN
    RAISERROR ('The audit or company columns do not match the expected pre-migration schema. No tables were retired.', 16, 1);
  END;

  IF (SELECT COUNT_BIG(*) FROM sys.columns
      WHERE object_id=OBJECT_ID(N'mkt.PRB_CompanyAudit'))<>2
    RAISERROR ('PRB_CompanyAudit has additional or missing columns. Review it before retiring the table.', 16, 1);

  IF EXISTS (
    SELECT LogId
    FROM mkt.PRB_CompanyAudit
    GROUP BY LogId
    HAVING COUNT_BIG(*)>1
  )
    RAISERROR ('An audit entry has multiple company ownership mappings. Review it before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM mkt.PRB_AuditLog AS audit
    LEFT JOIN mkt.PRB_CompanyAudit AS ownership ON ownership.LogId=audit.LogId
    WHERE ownership.LogId IS NULL
  )
    RAISERROR ('Some audit entries have no company ownership mapping. Review them before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM mkt.PRB_CompanyAudit AS ownership
    LEFT JOIN mkt.PRB_AuditLog AS audit ON audit.LogId=ownership.LogId
    LEFT JOIN dbo.mCompany AS company ON company.pkCompId=ownership.fkCompanyId
    WHERE audit.LogId IS NULL OR company.pkCompId IS NULL
  )
    RAISERROR ('A company audit mapping has no matching audit entry or valid company. Review it before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM sys.foreign_keys
    WHERE referenced_object_id=OBJECT_ID(N'mkt.PRB_CompanyAudit')
  )
    RAISERROR ('Another table has a foreign key to PRB_CompanyAudit. Review it before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM sys.sql_expression_dependencies AS dependency
    WHERE dependency.referenced_id=OBJECT_ID(N'mkt.PRB_CompanyAudit')
      AND dependency.referencing_id<>OBJECT_ID(N'mkt.PRB_CompanyAudit')
      AND NOT EXISTS (
        SELECT 1
        FROM sys.objects AS ownedConstraint
        WHERE ownedConstraint.object_id=dependency.referencing_id
          AND ownedConstraint.parent_object_id=OBJECT_ID(N'mkt.PRB_CompanyAudit')
          AND ownedConstraint.type IN (N'C', N'D', N'F', N'PK', N'UQ')
      )
  )
    RAISERROR ('A database object still depends on PRB_CompanyAudit. Review it before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM sys.sql_modules
    WHERE definition LIKE N'%PRB_CompanyAudit%'
  ) OR EXISTS (
    SELECT 1 FROM sys.synonyms
    WHERE base_object_name LIKE N'%PRB_CompanyAudit%'
  )
    RAISERROR ('A database module or synonym references PRB_CompanyAudit. Review it before retrying.', 16, 1);

  EXEC sys.sp_executesql N'
    ALTER TABLE mkt.PRB_AuditLog ADD fkCompanyId bigint NULL;
  ';

  EXEC sys.sp_executesql N'
    UPDATE audit
    SET fkCompanyId=ownership.fkCompanyId
    FROM mkt.PRB_AuditLog AS audit
    INNER JOIN mkt.PRB_CompanyAudit AS ownership ON ownership.LogId=audit.LogId;

    IF EXISTS (
      SELECT 1
      FROM mkt.PRB_AuditLog AS audit
      LEFT JOIN dbo.mCompany AS company ON company.pkCompId=audit.fkCompanyId
      WHERE audit.fkCompanyId IS NULL OR company.pkCompId IS NULL
    )
      RAISERROR (''The company ownership backfill is incomplete or contains an invalid company. No table was dropped.'', 16, 1);

    ALTER TABLE mkt.PRB_AuditLog ALTER COLUMN fkCompanyId bigint NOT NULL;
  ';

  EXEC sys.sp_executesql N'
    IF NOT EXISTS (
      SELECT 1
      FROM sys.indexes
      WHERE object_id=OBJECT_ID(N''mkt.PRB_AuditLog'')
        AND name=N''IX_PRB_AuditLog_Company_LogId''
    )
      CREATE INDEX IX_PRB_AuditLog_Company_LogId
        ON mkt.PRB_AuditLog (fkCompanyId, LogId);
  ';

  DROP TABLE mkt.PRB_CompanyAudit;

  INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
  VALUES (27, N'Store audit company ownership in PRB_AuditLog');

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
