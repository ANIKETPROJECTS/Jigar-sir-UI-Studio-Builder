-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Copy company-visible lookup values into dbo.VCComboData without changing
  that legacy table's columns or key. Company and purpose are encoded in
  VCPurpose (PRB_<companyId>_<purpose>); VCCode is a ten-character SHA-1
  prefix, and VCData holds the existing display name.

  This migration permanently drops only PRB_Lookup and PRB_CompanyLookup
  after copying their rows and checking database dependencies. It does not
  alter the dbo.VCComboData schema. Stop the application, back up, and rehearse
  on a restored database before DBA approval.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=25)
     AND OBJECT_ID(N'mkt.PRB_Lookup', N'U') IS NULL
     AND OBJECT_ID(N'mkt.PRB_CompanyLookup', N'U') IS NULL
  BEGIN
    COMMIT TRANSACTION;
    RETURN;
  END;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=24)
    RAISERROR ('Run migrations through version 024 before migration 025.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_Lookup', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_CompanyLookup', N'U') IS NULL
     OR OBJECT_ID(N'dbo.VCComboData', N'U') IS NULL
     OR OBJECT_ID(N'dbo.mCompany', N'U') IS NULL
     OR DATABASE_PRINCIPAL_ID(N'prism_app_crud') IS NULL
  BEGIN
    RAISERROR ('Required lookup tables, company table, or PRISM application role are missing.', 16, 1);
  END;

  IF COL_LENGTH(N'mkt.PRB_Lookup', N'ClientCode') IS NULL
     OR COL_LENGTH(N'mkt.PRB_Lookup', N'Purpose') IS NULL
     OR COL_LENGTH(N'mkt.PRB_Lookup', N'Code') IS NULL
     OR COL_LENGTH(N'mkt.PRB_Lookup', N'Name') IS NULL
     OR COL_LENGTH(N'mkt.PRB_Lookup', N'SortOrder') IS NULL
     OR COL_LENGTH(N'mkt.PRB_Lookup', N'Active') IS NULL
     OR COL_LENGTH(N'mkt.PRB_Lookup', N'CreateDate') IS NULL
     OR COL_LENGTH(N'mkt.PRB_Lookup', N'ModifiedDate') IS NULL
     OR COL_LENGTH(N'mkt.PRB_CompanyLookup', N'fkCompanyId') IS NULL
     OR COL_LENGTH(N'mkt.PRB_CompanyLookup', N'Purpose') IS NULL
     OR COL_LENGTH(N'mkt.PRB_CompanyLookup', N'Code') IS NULL
     OR COL_LENGTH(N'dbo.VCComboData', N'VCPurpose') IS NULL
     OR COL_LENGTH(N'dbo.VCComboData', N'VCCode') IS NULL
     OR COL_LENGTH(N'dbo.VCComboData', N'VCData') IS NULL
     OR COL_LENGTH(N'dbo.VCComboData', N'VCSrtOrd') IS NULL
     OR COL_LENGTH(N'dbo.VCComboData', N'VCActive') IS NULL
     OR COL_LENGTH(N'dbo.VCComboData', N'VCDesc') IS NULL
     OR COL_LENGTH(N'dbo.VCComboData', N'CrtDt') IS NULL
     OR COL_LENGTH(N'dbo.VCComboData', N'ModDt') IS NULL
  BEGIN
    RAISERROR ('One or more expected lookup columns are missing. Review the installed schemas before retrying.', 16, 1);
  END;

  IF EXISTS (
    SELECT 1 FROM mkt.PRB_Lookup
    WHERE ClientCode<>N'DEFAULT'
  )
    RAISERROR ('PRB_Lookup contains non-DEFAULT client rows that need a reviewed company mapping before retirement.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM mkt.PRB_Lookup AS lookup
    WHERE NOT EXISTS (
      SELECT 1 FROM mkt.PRB_CompanyLookup AS owned
      WHERE owned.Purpose=lookup.Purpose AND owned.Code=lookup.Code
    )
  )
    RAISERROR ('A PRB lookup value has no company mapping. Review it before retiring the lookup tables.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM mkt.PRB_CompanyLookup AS owned
    LEFT JOIN dbo.mCompany AS company ON company.pkCompId=owned.fkCompanyId
    LEFT JOIN mkt.PRB_Lookup AS lookup
      ON lookup.ClientCode=N'DEFAULT'
     AND lookup.Purpose=owned.Purpose
     AND lookup.Code=owned.Code
    WHERE company.pkCompId IS NULL OR lookup.Code IS NULL
  )
    RAISERROR ('A company lookup mapping has no matching company or PRB lookup value.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM mkt.PRB_CompanyLookup AS owned
    INNER JOIN mkt.PRB_Lookup AS lookup
      ON lookup.ClientCode=N'DEFAULT'
     AND lookup.Purpose=owned.Purpose
     AND lookup.Code=owned.Code
    WHERE owned.fkCompanyId<=0
       OR LEN(N'PRB_'+CONVERT(nvarchar(20), owned.fkCompanyId)+N'_'+lookup.Purpose)>50
       OR LEN(lookup.Name)>50
       OR (lookup.Purpose=N'ContType' AND LEN(lookup.Name)>15)
       OR (lookup.Purpose=N'ProjType' AND LEN(lookup.Name)>10)
       OR UPPER(lookup.Active) NOT IN ('Y', 'N')
       OR CONVERT(varbinary(100),
            CONVERT(nvarchar(50), CONVERT(varchar(50), lookup.Name)))
          <> CONVERT(varbinary(100), CONVERT(nvarchar(50), lookup.Name))
       OR CONVERT(varbinary(100),
            CONVERT(nvarchar(50), CONVERT(varchar(50),
              N'PRB_'+CONVERT(nvarchar(20), owned.fkCompanyId)+N'_'+lookup.Purpose)))
          <> CONVERT(varbinary(100),
               CONVERT(nvarchar(50),
                 N'PRB_'+CONVERT(nvarchar(20), owned.fkCompanyId)+N'_'+lookup.Purpose))
  )
    RAISERROR ('A company, purpose, or lookup label exceeds VCComboData limits or cannot be represented without loss.', 16, 1);

  CREATE TABLE #PRBLookupMove (
    [VCPurpose] varchar(50) NOT NULL,
    [VCCode] varchar(10) NOT NULL,
    [VCData] varchar(50) NOT NULL,
    [VCSrtOrd] decimal(5, 3) NOT NULL,
    [VCActive] varchar(2) NOT NULL,
    [VCDesc] varchar(100) NOT NULL,
    [CrtDt] datetime NOT NULL,
    [ModDt] datetime NOT NULL
  );

  INSERT INTO #PRBLookupMove
    (VCPurpose, VCCode, VCData, VCSrtOrd, VCActive, VCDesc, CrtDt, ModDt)
  SELECT
    CONVERT(varchar(50), N'PRB_'+CONVERT(nvarchar(20), owned.fkCompanyId)+N'_'+lookup.Purpose),
    LEFT(CONVERT(varchar(40), HASHBYTES('SHA1', CONVERT(varbinary(8000), UPPER(lookup.Name))), 2), 10),
    CONVERT(varchar(50), lookup.Name),
    CASE
      WHEN lookup.SortOrder>=100 THEN CONVERT(decimal(5, 3), 99.999)
      WHEN lookup.SortOrder<=-100 THEN CONVERT(decimal(5, 3), -99.999)
      ELSE CONVERT(decimal(5, 3), lookup.SortOrder)
    END,
    CASE WHEN UPPER(lookup.Active)='Y' THEN 'Y' ELSE 'N' END,
    '',
    CONVERT(datetime, lookup.CreateDate),
    CONVERT(datetime, lookup.ModifiedDate)
  FROM mkt.PRB_CompanyLookup AS owned
  INNER JOIN mkt.PRB_Lookup AS lookup
    ON lookup.ClientCode=N'DEFAULT'
   AND lookup.Purpose=owned.Purpose
   AND lookup.Code=owned.Code;

  IF EXISTS (
    SELECT VCPurpose, VCCode
    FROM #PRBLookupMove
    GROUP BY VCPurpose, VCCode
    HAVING COUNT_BIG(*)>1
  )
    RAISERROR ('Short-code collision detected while preparing the lookup copy. No tables were retired.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM #PRBLookupMove AS source
    INNER JOIN dbo.VCComboData AS existing
      ON existing.VCPurpose=source.VCPurpose
     AND existing.VCCode=source.VCCode
    WHERE existing.VCData<>source.VCData
       OR existing.VCSrtOrd<>source.VCSrtOrd
       OR existing.VCActive<>source.VCActive
  )
    RAISERROR ('VCComboData already contains a conflicting PRISM lookup row. Review it before retrying.', 16, 1);

  INSERT INTO dbo.VCComboData
    (VCPurpose, VCCode, VCData, VCSrtOrd, VCActive, VCDesc, CrtDt, ModDt)
  SELECT source.VCPurpose, source.VCCode, source.VCData, source.VCSrtOrd,
         source.VCActive, source.VCDesc, source.CrtDt, source.ModDt
  FROM #PRBLookupMove AS source
  WHERE NOT EXISTS (
    SELECT 1 FROM dbo.VCComboData AS existing
    WHERE existing.VCPurpose=source.VCPurpose AND existing.VCCode=source.VCCode
  );

  IF EXISTS (
    SELECT 1
    FROM sys.foreign_keys
    WHERE referenced_object_id IN (
      OBJECT_ID(N'mkt.PRB_Lookup'),
      OBJECT_ID(N'mkt.PRB_CompanyLookup')
    )
  )
    RAISERROR ('Another table has a foreign key to a PRB lookup table. Review it before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM sys.sql_expression_dependencies AS dependency
    WHERE dependency.referenced_id IN (
      OBJECT_ID(N'mkt.PRB_Lookup'),
      OBJECT_ID(N'mkt.PRB_CompanyLookup')
    )
      AND dependency.referencing_id NOT IN (
        OBJECT_ID(N'mkt.PRB_Lookup'),
        OBJECT_ID(N'mkt.PRB_CompanyLookup')
      )
      AND NOT EXISTS (
        SELECT 1 FROM sys.objects AS ownedConstraint
        WHERE ownedConstraint.object_id=dependency.referencing_id
          AND ownedConstraint.parent_object_id IN (
            OBJECT_ID(N'mkt.PRB_Lookup'),
            OBJECT_ID(N'mkt.PRB_CompanyLookup')
          )
          AND ownedConstraint.type IN (N'C', N'D', N'F', N'PK', N'UQ')
      )
  )
    RAISERROR ('A database module still references a PRB lookup table. Remove or migrate that dependency before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM sys.sql_modules
    WHERE definition LIKE N'%PRB_Lookup%'
       OR definition LIKE N'%PRB_CompanyLookup%'
  ) OR EXISTS (
    SELECT 1 FROM sys.synonyms
    WHERE base_object_name LIKE N'%PRB_Lookup%'
       OR base_object_name LIKE N'%PRB_CompanyLookup%'
  )
    RAISERROR ('A database module or synonym references a PRB lookup table. Review it before retrying.', 16, 1);

  GRANT SELECT ON OBJECT::dbo.VCComboData
    (VCPurpose, VCCode, VCData, VCSrtOrd, VCActive) TO prism_app_crud;
  GRANT INSERT ON OBJECT::dbo.VCComboData TO prism_app_crud;

  DROP TABLE mkt.PRB_CompanyLookup;
  DROP TABLE mkt.PRB_Lookup;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=25)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (25, N'Use company-scoped dbo.VCComboData for PRISM lookup values');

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
