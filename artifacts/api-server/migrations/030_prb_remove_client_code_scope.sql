-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  PRISM now uses one scope per database. Preserve status mappings, number
  series, and user rights while removing their ClientCode scope column.
  Drop the unused PRB_Config table and its rows. Review and rehearse on a
  restored database; stop the application while applying this migration.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
    RAISERROR ('Install the PRISM schema before migration 030.', 16, 1);

  IF EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=30)
  BEGIN
    IF OBJECT_ID(N'mkt.PRB_Config', N'U') IS NULL
       AND OBJECT_ID(N'mkt.PRB_StatusMap', N'U') IS NOT NULL
       AND OBJECT_ID(N'mkt.PRB_NumberSeries', N'U') IS NOT NULL
       AND OBJECT_ID(N'mkt.PRB_UserRights', N'U') IS NOT NULL
       AND COL_LENGTH(N'mkt.PRB_StatusMap', N'ClientCode') IS NULL
       AND COL_LENGTH(N'mkt.PRB_NumberSeries', N'ClientCode') IS NULL
       AND COL_LENGTH(N'mkt.PRB_UserRights', N'ClientCode') IS NULL
    BEGIN
      COMMIT TRANSACTION;
      RETURN;
    END;
    RAISERROR ('Version 030 is recorded but ClientCode retirement is incomplete. Review the database manually.', 16, 1);
  END;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=29)
    RAISERROR ('Run migrations through version 029 before migration 030.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_Config', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_StatusMap', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_NumberSeries', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_UserRights', N'U') IS NULL
  BEGIN
    RAISERROR ('PRB_Config or a table being simplified is missing. Review the installed schema before retrying.', 16, 1);
  END;

  IF COL_LENGTH(N'mkt.PRB_StatusMap', N'ClientCode') IS NULL
     OR COL_LENGTH(N'mkt.PRB_NumberSeries', N'ClientCode') IS NULL
     OR COL_LENGTH(N'mkt.PRB_UserRights', N'ClientCode') IS NULL
     OR COL_LENGTH(N'mkt.PRB_StatusMap', N'MktStatus') IS NULL
     OR COL_LENGTH(N'mkt.PRB_NumberSeries', N'SeriesCode') IS NULL
     OR COL_LENGTH(N'mkt.PRB_NumberSeries', N'FaYear') IS NULL
     OR COL_LENGTH(N'mkt.PRB_UserRights', N'ActionCode') IS NULL
  BEGIN
    RAISERROR ('A ClientCode or replacement key column is missing. Review the installed schema before retrying.', 16, 1);
  END;

  DECLARE @ConfigRowCount bigint;
  EXEC sys.sp_executesql N'
    IF EXISTS (SELECT 1 FROM mkt.PRB_StatusMap WHERE ClientCode<>N''DEFAULT'')
       OR EXISTS (SELECT 1 FROM mkt.PRB_NumberSeries WHERE ClientCode<>N''DEFAULT'')
       OR EXISTS (SELECT 1 FROM mkt.PRB_UserRights WHERE ClientCode<>N''DEFAULT'')
       OR EXISTS (SELECT 1 FROM mkt.PRB_Config WHERE ClientCode<>N''DEFAULT'')
      RAISERROR (''A non-DEFAULT ClientCode exists. Review the rows before removing ClientCode.'', 16, 1);

    SELECT @ConfigRowCount=COUNT_BIG(*) FROM mkt.PRB_Config;
  ',
  N'@ConfigRowCount bigint OUTPUT',
  @ConfigRowCount=@ConfigRowCount OUTPUT;
  PRINT N'PRB_Config rows that will be removed: ' + CONVERT(nvarchar(20), @ConfigRowCount);

  IF EXISTS (
    SELECT MktStatus FROM mkt.PRB_StatusMap
    GROUP BY MktStatus HAVING COUNT_BIG(*)>1
  ) OR EXISTS (
    SELECT SeriesCode, FaYear FROM mkt.PRB_NumberSeries
    GROUP BY SeriesCode, FaYear HAVING COUNT_BIG(*)>1
  ) OR EXISTS (
    SELECT fkRightsUserId, MenuCode, ActionCode FROM mkt.PRB_UserRights
    GROUP BY fkRightsUserId, MenuCode, ActionCode HAVING COUNT_BIG(*)>1
  )
    RAISERROR ('Rows would collide under the simplified primary keys. Review the duplicate rows before retrying.', 16, 1);

  IF NOT EXISTS (
    SELECT 1 FROM sys.key_constraints
    WHERE parent_object_id=OBJECT_ID(N'mkt.PRB_StatusMap')
      AND name=N'PK_PRB_StatusMap' AND type=N'PK'
  ) OR NOT EXISTS (
    SELECT 1 FROM sys.key_constraints
    WHERE parent_object_id=OBJECT_ID(N'mkt.PRB_NumberSeries')
      AND name=N'PK_PRB_NumberSeries' AND type=N'PK'
  ) OR NOT EXISTS (
    SELECT 1 FROM sys.key_constraints
    WHERE parent_object_id=OBJECT_ID(N'mkt.PRB_UserRights')
      AND name=N'PK_PRB_UserRights' AND type=N'PK'
  )
    RAISERROR ('An expected primary key is missing. Review the installed schema before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM sys.indexes AS idx
    INNER JOIN sys.index_columns AS indexColumn
      ON indexColumn.object_id=idx.object_id AND indexColumn.index_id=idx.index_id
    INNER JOIN sys.columns AS col
      ON col.object_id=indexColumn.object_id AND col.column_id=indexColumn.column_id
    WHERE idx.object_id IN (
        OBJECT_ID(N'mkt.PRB_StatusMap'),
        OBJECT_ID(N'mkt.PRB_NumberSeries'),
        OBJECT_ID(N'mkt.PRB_UserRights')
      )
      AND col.name=N'ClientCode'
      AND idx.is_primary_key=0
  )
    RAISERROR ('A non-primary-key index or unique constraint uses ClientCode. Review it before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM sys.foreign_key_columns AS fkColumn
    INNER JOIN sys.columns AS parentColumn
      ON parentColumn.object_id=fkColumn.parent_object_id
     AND parentColumn.column_id=fkColumn.parent_column_id
    INNER JOIN sys.columns AS referencedColumn
      ON referencedColumn.object_id=fkColumn.referenced_object_id
     AND referencedColumn.column_id=fkColumn.referenced_column_id
    WHERE fkColumn.parent_object_id=OBJECT_ID(N'mkt.PRB_Config')
       OR fkColumn.referenced_object_id=OBJECT_ID(N'mkt.PRB_Config')
       OR (fkColumn.parent_object_id IN (
             OBJECT_ID(N'mkt.PRB_StatusMap'),
             OBJECT_ID(N'mkt.PRB_NumberSeries'),
             OBJECT_ID(N'mkt.PRB_UserRights')
           ) AND parentColumn.name=N'ClientCode')
       OR (fkColumn.referenced_object_id IN (
             OBJECT_ID(N'mkt.PRB_StatusMap'),
             OBJECT_ID(N'mkt.PRB_NumberSeries'),
             OBJECT_ID(N'mkt.PRB_UserRights')
           ) AND referencedColumn.name=N'ClientCode')
  )
    RAISERROR ('A foreign key depends on PRB_Config or ClientCode. Review it before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM sys.sql_expression_dependencies AS dependency
    INNER JOIN sys.columns AS referencedColumn
      ON referencedColumn.object_id=dependency.referenced_id
     AND referencedColumn.column_id=dependency.referenced_minor_id
    WHERE dependency.referenced_id IN (
        OBJECT_ID(N'mkt.PRB_StatusMap'),
        OBJECT_ID(N'mkt.PRB_NumberSeries'),
        OBJECT_ID(N'mkt.PRB_UserRights')
      )
      AND referencedColumn.name=N'ClientCode'
  ) OR EXISTS (
    SELECT 1 FROM sys.sql_expression_dependencies
    WHERE referenced_id=OBJECT_ID(N'mkt.PRB_Config')
  ) OR EXISTS (
    SELECT 1 FROM sys.synonyms
    WHERE base_object_name LIKE N'%mkt.PRB_Config%'
       OR base_object_name LIKE N'%mkt.PRB_StatusMap%'
       OR base_object_name LIKE N'%mkt.PRB_NumberSeries%'
       OR base_object_name LIKE N'%mkt.PRB_UserRights%'
  )
    RAISERROR ('A database module or synonym still depends on PRB_Config or ClientCode. Review it before retrying.', 16, 1);

  -- Run each schema change in a later dynamic batch so SQL Server binds the
  -- statements against the current table shape.
  EXEC sys.sp_executesql N'
    ALTER TABLE mkt.PRB_StatusMap DROP CONSTRAINT PK_PRB_StatusMap;
    ALTER TABLE mkt.PRB_NumberSeries DROP CONSTRAINT PK_PRB_NumberSeries;
    ALTER TABLE mkt.PRB_UserRights DROP CONSTRAINT PK_PRB_UserRights;
  ';

  EXEC sys.sp_executesql N'
    ALTER TABLE mkt.PRB_StatusMap
      ADD CONSTRAINT PK_PRB_StatusMap PRIMARY KEY (MktStatus);
    ALTER TABLE mkt.PRB_NumberSeries
      ADD CONSTRAINT PK_PRB_NumberSeries PRIMARY KEY (SeriesCode, FaYear);
    ALTER TABLE mkt.PRB_UserRights
      ADD CONSTRAINT PK_PRB_UserRights PRIMARY KEY (fkRightsUserId, MenuCode, ActionCode);
  ';

  EXEC sys.sp_executesql N'ALTER TABLE mkt.PRB_StatusMap DROP COLUMN ClientCode;';
  EXEC sys.sp_executesql N'ALTER TABLE mkt.PRB_NumberSeries DROP COLUMN ClientCode;';
  EXEC sys.sp_executesql N'ALTER TABLE mkt.PRB_UserRights DROP COLUMN ClientCode;';
  EXEC sys.sp_executesql N'DROP TABLE mkt.PRB_Config;';

  INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
  VALUES (30, N'Remove ClientCode scope and unused PRB_Config');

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
