-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Move every PRB_IdCounter value to its own PRB!-prefixed dbo.IdSerial row.
  Raise active PRISM counters to at least the maximum ID already stored in
  their tables, grant the API role permission to advance the legacy serials,
  then drop only mkt.PRB_IdCounter.

  Stop the API, back up, and rehearse on a restored database before DBA review.
  This migration changes only PRISM counter rows in dbo.IdSerial and the
  PRISM-owned mkt.PRB_IdCounter table; it does not change dbo table columns.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
    RAISERROR ('Install the PRISM schema before migration 026.', 16, 1);

  IF EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=26)
  BEGIN
    IF OBJECT_ID(N'mkt.PRB_IdCounter', N'U') IS NULL
    BEGIN
      COMMIT TRANSACTION;
      RETURN;
    END;
    RAISERROR ('Version 026 is recorded but PRB_IdCounter still exists. Review the database manually.', 16, 1);
  END;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=25)
    RAISERROR ('Run migrations through version 025 before migration 026.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_IdCounter', N'U') IS NULL
     OR OBJECT_ID(N'dbo.IdSerial', N'U') IS NULL
     OR DATABASE_PRINCIPAL_ID(N'prism_app_crud') IS NULL
  BEGIN
    RAISERROR ('The PRB counter table, dbo.IdSerial table, or PRISM application role is missing.', 16, 1);
  END;

  IF COL_LENGTH(N'mkt.PRB_IdCounter', N'CounterName') IS NULL
     OR COL_LENGTH(N'mkt.PRB_IdCounter', N'LastId') IS NULL
     OR COL_LENGTH(N'dbo.IdSerial', N'pkSerialId') IS NULL
     OR COL_LENGTH(N'dbo.IdSerial', N'LastId') IS NULL
     OR COL_LENGTH(N'dbo.IdSerial', N'SerialDesc') IS NULL
     OR COL_LENGTH(N'dbo.IdSerial', N'LastId')<>8
  BEGIN
    RAISERROR ('The counter or legacy serial columns do not match the expected schema. No counter was moved.', 16, 1);
  END;

  IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes AS serialIndex
    INNER JOIN sys.index_columns AS serialIndexColumn
      ON serialIndexColumn.object_id=serialIndex.object_id
     AND serialIndexColumn.index_id=serialIndex.index_id
    INNER JOIN sys.columns AS serialColumn
      ON serialColumn.object_id=serialIndexColumn.object_id
     AND serialColumn.column_id=serialIndexColumn.column_id
    WHERE serialIndex.object_id=OBJECT_ID(N'dbo.IdSerial')
      AND serialIndex.is_unique=1
      AND serialIndex.is_disabled=0
      AND serialIndexColumn.key_ordinal=1
      AND serialColumn.name=N'pkSerialId'
      AND (
        SELECT COUNT_BIG(*)
        FROM sys.index_columns AS keyColumn
        WHERE keyColumn.object_id=serialIndex.object_id
          AND keyColumn.index_id=serialIndex.index_id
          AND keyColumn.key_ordinal>0
      )=1
  )
    RAISERROR ('dbo.IdSerial must have a unique key on pkSerialId before it can safely allocate PRISM IDs.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM mkt.PRB_IdCounter
    WHERE CounterName IS NULL
       OR LTRIM(RTRIM(CounterName))=N''
       OR LastId<0
       OR CONVERT(varbinary(160), CounterName)
          <> CONVERT(varbinary(160), CONVERT(nvarchar(80), CONVERT(varchar(80), CounterName)))
  )
    RAISERROR ('A PRB counter name or value is invalid or cannot be represented in dbo.IdSerial.', 16, 1);

  IF EXISTS (
    SELECT CONVERT(varchar(100), 'PRB!'+CounterName)
    FROM mkt.PRB_IdCounter
    GROUP BY CONVERT(varchar(100), 'PRB!'+CounterName)
    HAVING COUNT_BIG(*)>1
  )
    RAISERROR ('Two PRB counter names map to the same legacy serial key. Review the rows before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM sys.foreign_keys
    WHERE referenced_object_id=OBJECT_ID(N'mkt.PRB_IdCounter')
  )
    RAISERROR ('Another table has a foreign key to PRB_IdCounter. Review it before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM sys.sql_expression_dependencies AS dependency
    WHERE dependency.referenced_id=OBJECT_ID(N'mkt.PRB_IdCounter')
      AND dependency.referencing_id<>OBJECT_ID(N'mkt.PRB_IdCounter')
      AND NOT EXISTS (
        SELECT 1
        FROM sys.objects AS ownedConstraint
        WHERE ownedConstraint.object_id=dependency.referencing_id
          AND ownedConstraint.parent_object_id=OBJECT_ID(N'mkt.PRB_IdCounter')
          AND ownedConstraint.type IN (N'C', N'D', N'F', N'PK', N'UQ')
      )
  )
    RAISERROR ('A database object still depends on PRB_IdCounter. Review it before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM sys.sql_modules
    WHERE definition LIKE N'%PRB_IdCounter%'
  ) OR EXISTS (
    SELECT 1 FROM sys.synonyms
    WHERE base_object_name LIKE N'%PRB_IdCounter%'
  )
    RAISERROR ('A database module or synonym references PRB_IdCounter. Review it before retrying.', 16, 1);

  CREATE TABLE #PRBCounterMove (
    CounterName nvarchar(80) NOT NULL PRIMARY KEY,
    SerialKey varchar(100) NOT NULL UNIQUE,
    LastId bigint NOT NULL,
    SerialDesc varchar(150) NOT NULL
  );

  INSERT INTO #PRBCounterMove (CounterName, SerialKey, LastId, SerialDesc)
  SELECT CounterName,
         CONVERT(varchar(100), 'PRB!'+CounterName),
         LastId,
         CONVERT(varchar(150), 'PRISM Pre-Booking counter: '+CounterName)
  FROM mkt.PRB_IdCounter;

  IF EXISTS (
    SELECT 1 FROM #PRBCounterMove
    WHERE DATALENGTH(SerialKey)>COL_LENGTH(N'dbo.IdSerial', N'pkSerialId')
       OR DATALENGTH(SerialDesc)>COL_LENGTH(N'dbo.IdSerial', N'SerialDesc')
  )
    RAISERROR ('A PRB counter name or description exceeds the dbo.IdSerial field size.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM (VALUES (N'Enquiry'), (N'Interaction'), (N'Quote'), (N'AuditLog')) AS required(CounterName)
    LEFT JOIN #PRBCounterMove AS currentCounter
      ON currentCounter.CounterName=required.CounterName
    WHERE currentCounter.CounterName IS NULL
  )
    RAISERROR ('An active PRISM counter is missing. Review the PRB counter table before retiring it.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM dbo.IdSerial AS existing
    INNER JOIN #PRBCounterMove AS source
      ON existing.pkSerialId=source.SerialKey
    WHERE existing.SerialDesc NOT LIKE 'PRISM Pre-Booking counter:%'
  )
    RAISERROR ('A PRB-prefixed IdSerial key already exists for another purpose. Review it before retrying.', 16, 1);

  CREATE TABLE #PRBIdHighWater (
    CounterName nvarchar(80) NOT NULL PRIMARY KEY,
    LastId bigint NOT NULL
  );

  INSERT INTO #PRBIdHighWater (CounterName, LastId)
  SELECT N'Enquiry', ISNULL(MAX(pkEnquiryId), CONVERT(bigint, 0))
  FROM mkt.PRB_Enquiry
  UNION ALL
  SELECT N'Interaction', ISNULL(MAX(pkInteractionId), CONVERT(bigint, 0))
  FROM mkt.PRB_EnquiryInteraction
  UNION ALL
  SELECT N'Quote', ISNULL(MAX(pkQuoteId), CONVERT(bigint, 0))
  FROM mkt.PRB_QuoteMain
  UNION ALL
  SELECT N'AuditLog', ISNULL(MAX(LogId), CONVERT(bigint, 0))
  FROM mkt.PRB_AuditLog;

  UPDATE currentCounter
  SET LastId=highWater.LastId
  FROM #PRBCounterMove AS currentCounter
  INNER JOIN #PRBIdHighWater AS highWater
    ON highWater.CounterName=currentCounter.CounterName
  WHERE currentCounter.LastId<highWater.LastId;

  INSERT INTO dbo.IdSerial (pkSerialId, LastId, SerialDesc)
  SELECT source.SerialKey, source.LastId, source.SerialDesc
  FROM #PRBCounterMove AS source
  WHERE NOT EXISTS (
    SELECT 1 FROM dbo.IdSerial AS existing
    WHERE existing.pkSerialId=source.SerialKey
  );

  UPDATE existing
  SET LastId=source.LastId
  FROM dbo.IdSerial AS existing
  INNER JOIN #PRBCounterMove AS source
    ON existing.pkSerialId=source.SerialKey
  WHERE existing.LastId<source.LastId;

  IF EXISTS (
    SELECT 1
    FROM #PRBCounterMove AS source
    LEFT JOIN dbo.IdSerial AS existing
      ON existing.pkSerialId=source.SerialKey
    WHERE existing.pkSerialId IS NULL OR existing.LastId<source.LastId
  )
    RAISERROR ('A PRB counter did not copy to dbo.IdSerial at its required high-water value.', 16, 1);

  GRANT UPDATE ON OBJECT::dbo.IdSerial TO prism_app_crud;

  DROP TABLE mkt.PRB_IdCounter;

  INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
  VALUES (26, N'Use dbo.IdSerial for PRISM ID counters');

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
