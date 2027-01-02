-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Keep PRISM-generated IDs in dbo.IdSerial, using the same key naming pattern
  as legacy rows: M<table>!PK<primary-key-column>. Rename only PRISM-owned
  serial keys and descriptions; preserve every LastId value.

  The current PRISM tables already have primary keys. This migration verifies
  that before changing serial names and stops if a required key is missing.
  Review and rehearse on a restored database; stop the API while applying it.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
     OR OBJECT_ID(N'dbo.IdSerial', N'U') IS NULL
    RAISERROR ('The PRISM schema or dbo.IdSerial is missing. No serial keys were changed.', 16, 1);

  CREATE TABLE #SerialKeyMap (
    OldSerialId varchar(100) NOT NULL PRIMARY KEY,
    NewSerialId varchar(100) NOT NULL UNIQUE,
    OldDescription varchar(150) NOT NULL,
    NewDescription varchar(150) NOT NULL,
    IsRequired bit NOT NULL
  );

  INSERT INTO #SerialKeyMap
    (OldSerialId, NewSerialId, OldDescription, NewDescription, IsRequired)
  VALUES
    ('PRB!Enquiry', 'MPRB_ENQUIRY!PKENQUIRYID',
     'PRISM Pre-Booking counter: Enquiry', 'PRISM Pre-Booking Enquiry Table', 1),
    ('PRB!Interaction', 'MPRB_ENQUIRYINTERACTION!PKINTERACTIONID',
     'PRISM Pre-Booking counter: Interaction', 'PRISM Pre-Booking Enquiry Interaction Table', 1),
    ('PRB!Quote', 'MPRB_QUOTEMAIN!PKQUOTEID',
     'PRISM Pre-Booking counter: Quote', 'PRISM Pre-Booking Quote Main Table', 1),
    ('PRB!AuditLog', 'MPRB_AUDITLOG!PKLOGID',
     'PRISM Pre-Booking counter: AuditLog', 'PRISM Pre-Booking Audit Log Table', 1),
    ('PRB!Message', 'MPRB_MESSAGEOUT!PKMSGID',
     'PRISM Pre-Booking counter: Message', 'PRISM Pre-Booking Message Out Table (retired)', 0),
    ('PRB!WebUser', 'MPRB_WEBUSER!PKWEBUSERID',
     'PRISM Pre-Booking counter: WebUser', 'PRISM Pre-Booking Web User Table (retired)', 0);

  IF EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=31)
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId='MPRB_ENQUIRY!PKENQUIRYID')
       OR NOT EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId='MPRB_ENQUIRYINTERACTION!PKINTERACTIONID')
       OR NOT EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId='MPRB_QUOTEMAIN!PKQUOTEID')
       OR NOT EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId='MPRB_AUDITLOG!PKLOGID')
       OR EXISTS (
         SELECT 1 FROM dbo.IdSerial AS serial
         INNER JOIN #SerialKeyMap AS mapping ON mapping.OldSerialId=serial.pkSerialId
       )
      RAISERROR ('Version 031 is recorded but the PRB serial names are not fully migrated. Review dbo.IdSerial manually.', 16, 1);

    COMMIT TRANSACTION;
    RETURN;
  END;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=30)
    RAISERROR ('Run migrations through version 030 before migration 031.', 16, 1);

  IF COL_LENGTH(N'dbo.IdSerial', N'pkSerialId') IS NULL
     OR COL_LENGTH(N'dbo.IdSerial', N'LastId') IS NULL
     OR COL_LENGTH(N'dbo.IdSerial', N'SerialDesc') IS NULL
    RAISERROR ('dbo.IdSerial does not have the expected legacy columns.', 16, 1);

  DECLARE @RequiredTables TABLE (TableName sysname NOT NULL PRIMARY KEY);
  INSERT INTO @RequiredTables (TableName)
  VALUES
    (N'Employee'),
    (N'PRB_Archive'),
    (N'PRB_AuditLog'),
    (N'PRB_CompanyRecord'),
    (N'PRB_Enquiry'),
    (N'PRB_EnquiryInteraction'),
    (N'PRB_NumberSeries'),
    (N'PRB_ProjectEmployee'),
    (N'PRB_ProjectEstimate'),
    (N'PRB_ProjectMkt'),
    (N'PRB_ProjectRole'),
    (N'PRB_ProjectSocial'),
    (N'PRB_QuoteDet'),
    (N'PRB_QuoteMain'),
    (N'PRB_SchemaVersion'),
    (N'PRB_StatusMap'),
    (N'PRB_UserRights'),
    (N'PRB_WebLogin');

  IF EXISTS (
    SELECT 1
    FROM @RequiredTables AS required
    LEFT JOIN sys.tables AS tableInfo
      ON tableInfo.schema_id=SCHEMA_ID(N'mkt')
     AND tableInfo.name=required.TableName
    WHERE tableInfo.object_id IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM sys.key_constraints AS primaryKey
         WHERE primaryKey.parent_object_id=tableInfo.object_id
           AND primaryKey.type=N'PK'
       )
  )
  BEGIN
    SELECT required.TableName AS TableMissingOrWithoutPrimaryKey
    FROM @RequiredTables AS required
    LEFT JOIN sys.tables AS tableInfo
      ON tableInfo.schema_id=SCHEMA_ID(N'mkt')
     AND tableInfo.name=required.TableName
    WHERE tableInfo.object_id IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM sys.key_constraints AS primaryKey
         WHERE primaryKey.parent_object_id=tableInfo.object_id
           AND primaryKey.type=N'PK'
       );
    RAISERROR ('One or more current PRB tables are missing or lack a primary key. Review the reported tables before changing serial keys.', 16, 1);
  END;

  IF EXISTS (
    SELECT 1
    FROM #SerialKeyMap AS mapping
    LEFT JOIN dbo.IdSerial AS oldSerial
      ON oldSerial.pkSerialId=mapping.OldSerialId
    WHERE (mapping.IsRequired=1 AND oldSerial.pkSerialId IS NULL)
       OR (oldSerial.pkSerialId IS NOT NULL
           AND oldSerial.SerialDesc<>mapping.OldDescription)
  )
    RAISERROR ('A required PRB serial row is missing or has an unexpected description. No serial keys were changed.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM #SerialKeyMap AS mapping
    INNER JOIN dbo.IdSerial AS existing
      ON existing.pkSerialId=mapping.NewSerialId
  )
    RAISERROR ('A target legacy-format serial key already exists. Review dbo.IdSerial before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM sys.foreign_keys
    WHERE referenced_object_id=OBJECT_ID(N'dbo.IdSerial')
  )
    RAISERROR ('A foreign key references dbo.IdSerial. Review it before renaming PRB serial keys.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM sys.sql_modules
    WHERE definition LIKE N'%PRB!Enquiry%'
       OR definition LIKE N'%PRB!Interaction%'
       OR definition LIKE N'%PRB!Quote%'
       OR definition LIKE N'%PRB!AuditLog%'
       OR definition LIKE N'%PRB!Message%'
       OR definition LIKE N'%PRB!WebUser%'
  )
    RAISERROR ('A database module refers to an old PRB serial key. Review it before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM #SerialKeyMap
    WHERE DATALENGTH(NewSerialId)>COL_LENGTH(N'dbo.IdSerial', N'pkSerialId')
       OR DATALENGTH(NewDescription)>COL_LENGTH(N'dbo.IdSerial', N'SerialDesc')
  )
    RAISERROR ('A new serial key or description exceeds the legacy column size.', 16, 1);

  UPDATE serial
  SET pkSerialId=mapping.NewSerialId,
      SerialDesc=mapping.NewDescription
  FROM dbo.IdSerial AS serial
  INNER JOIN #SerialKeyMap AS mapping
    ON mapping.OldSerialId=serial.pkSerialId;

  IF EXISTS (
    SELECT 1
    FROM #SerialKeyMap AS mapping
    INNER JOIN dbo.IdSerial AS oldSerial
      ON oldSerial.pkSerialId=mapping.OldSerialId
  ) OR EXISTS (
    SELECT 1
    FROM #SerialKeyMap AS mapping
    LEFT JOIN dbo.IdSerial AS newSerial
      ON newSerial.pkSerialId=mapping.NewSerialId
    WHERE mapping.IsRequired=1
      AND (newSerial.pkSerialId IS NULL
           OR newSerial.SerialDesc<>mapping.NewDescription)
  )
    RAISERROR ('PRB serial key verification failed. The transaction will be rolled back.', 16, 1);

  INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
  VALUES (31, N'Use legacy-format dbo.IdSerial keys for PRB tables');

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
