-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Keep all section and create/edit/delete permissions in mkt.PRB_UserRights.
  Empty ActionCode rows retain section access and ScopeFlg; create/edit/delete
  rows retain the values from mkt.PRB_ActionRights. The script then drops only
  mkt.PRB_ActionRights. Back up and rehearse on a restored database before DBA
  approval. Stop the API while applying it, then start the updated release.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=23)
     AND OBJECT_ID(N'mkt.PRB_ActionRights', N'U') IS NULL
     AND COL_LENGTH(N'mkt.PRB_UserRights', N'ActionCode') IS NOT NULL
  BEGIN
    COMMIT TRANSACTION;
    RETURN;
  END;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=22)
    RAISERROR ('Run migration 022 before migration 023.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_UserRights', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_ActionRights', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
  BEGIN
    RAISERROR ('The two permission tables or schema-version table are missing.', 16, 1);
  END;

  IF COL_LENGTH(N'mkt.PRB_UserRights', N'fkRightsUserId') IS NULL
     OR COL_LENGTH(N'mkt.PRB_UserRights', N'ClientCode') IS NULL
     OR COL_LENGTH(N'mkt.PRB_UserRights', N'MenuCode') IS NULL
     OR COL_LENGTH(N'mkt.PRB_UserRights', N'AllowFlg') IS NULL
     OR COL_LENGTH(N'mkt.PRB_UserRights', N'ScopeFlg') IS NULL
     OR COL_LENGTH(N'mkt.PRB_ActionRights', N'fkRightsUserId') IS NULL
     OR COL_LENGTH(N'mkt.PRB_ActionRights', N'ClientCode') IS NULL
     OR COL_LENGTH(N'mkt.PRB_ActionRights', N'MenuCode') IS NULL
     OR COL_LENGTH(N'mkt.PRB_ActionRights', N'ActionCode') IS NULL
     OR COL_LENGTH(N'mkt.PRB_ActionRights', N'AllowFlg') IS NULL
  BEGIN
    RAISERROR ('The permission table columns do not match the reviewed schema.', 16, 1);
  END;

  IF COL_LENGTH(N'mkt.PRB_UserRights', N'ActionCode') IS NOT NULL
    RAISERROR ('PRB_UserRights already has ActionCode without a completed version-23 migration. Review the database before retrying.', 16, 1);

  IF NOT EXISTS (
    SELECT 1 FROM sys.key_constraints
    WHERE parent_object_id=OBJECT_ID(N'mkt.PRB_UserRights')
      AND name=N'PK_PRB_UserRights' AND type=N'PK'
  )
    RAISERROR ('The expected PRB_UserRights primary key is missing.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM sys.foreign_keys
    WHERE referenced_object_id=OBJECT_ID(N'mkt.PRB_UserRights')
  )
    RAISERROR ('Another table has a foreign key to PRB_UserRights. Review it before changing the primary key.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM sys.foreign_keys
    WHERE referenced_object_id=OBJECT_ID(N'mkt.PRB_ActionRights')
  )
    RAISERROR ('Another table has a foreign key to PRB_ActionRights. Review it before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM sys.sql_expression_dependencies AS dependency
    WHERE dependency.referenced_id=OBJECT_ID(N'mkt.PRB_ActionRights')
      AND dependency.referencing_id<>OBJECT_ID(N'mkt.PRB_ActionRights')
      AND NOT EXISTS (
        SELECT 1 FROM sys.objects AS ownedConstraint
        WHERE ownedConstraint.object_id=dependency.referencing_id
          AND ownedConstraint.parent_object_id=OBJECT_ID(N'mkt.PRB_ActionRights')
          AND ownedConstraint.type IN (N'C', N'D', N'F', N'PK', N'UQ')
      )
  )
    RAISERROR ('A database module still references PRB_ActionRights. Remove that dependency before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM sys.sql_modules
    WHERE definition LIKE N'%PRB_ActionRights%'
       OR definition LIKE N'%PRB_UserRights%'
  ) OR EXISTS (
    SELECT 1 FROM sys.synonyms
    WHERE base_object_name LIKE N'%PRB_ActionRights%'
       OR base_object_name LIKE N'%PRB_UserRights%'
  )
    RAISERROR ('A database module or synonym references a permissions table. Review it before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM mkt.PRB_ActionRights
    WHERE ActionCode NOT IN (N'create', N'edit', N'delete')
  )
    RAISERROR ('PRB_ActionRights contains an unsupported ActionCode. Review it before retrying.', 16, 1);

  -- SQL Server binds the whole batch before this new column exists, so defer
  -- every statement that refers to ActionCode until after the ALTER TABLE.
  EXEC sys.sp_executesql N'
    ALTER TABLE mkt.PRB_UserRights
      ADD ActionCode nvarchar(16) NOT NULL
        CONSTRAINT DF_PRB_UserRights_ActionCode DEFAULT (N'''') WITH VALUES;
  ';

  EXEC sys.sp_executesql N'
    ALTER TABLE mkt.PRB_UserRights
      DROP CONSTRAINT PK_PRB_UserRights;

    ALTER TABLE mkt.PRB_UserRights
      ADD CONSTRAINT PK_PRB_UserRights
        PRIMARY KEY (fkRightsUserId, ClientCode, MenuCode, ActionCode);

    ALTER TABLE mkt.PRB_UserRights WITH CHECK
      ADD CONSTRAINT CK_PRB_UserRights_ActionCode
        CHECK (ActionCode IN (N'''', N''create'', N''edit'', N''delete''));

    INSERT INTO mkt.PRB_UserRights
      (fkRightsUserId, ClientCode, MenuCode, ActionCode, AllowFlg, ScopeFlg,
       fkUserIDO, fkUserID, CreateDate, ModifiedDate)
    SELECT actionRight.fkRightsUserId, actionRight.ClientCode, actionRight.MenuCode,
           actionRight.ActionCode, actionRight.AllowFlg, COALESCE(sectionRight.ScopeFlg, N''own''),
           actionRight.fkUserIDO, actionRight.fkUserID,
           actionRight.CreateDate, actionRight.ModifiedDate
    FROM mkt.PRB_ActionRights AS actionRight
    LEFT JOIN mkt.PRB_UserRights AS sectionRight
      ON sectionRight.fkRightsUserId=actionRight.fkRightsUserId
     AND sectionRight.ClientCode=actionRight.ClientCode
     AND sectionRight.MenuCode=actionRight.MenuCode
     AND sectionRight.ActionCode=N''''
    WHERE NOT EXISTS (
      SELECT 1 FROM mkt.PRB_UserRights AS existing
      WHERE existing.fkRightsUserId=actionRight.fkRightsUserId
        AND existing.ClientCode=actionRight.ClientCode
        AND existing.MenuCode=actionRight.MenuCode
        AND existing.ActionCode=actionRight.ActionCode
    );

    IF EXISTS (
      SELECT 1
      FROM mkt.PRB_ActionRights AS actionRight
      LEFT JOIN mkt.PRB_UserRights AS mergedRight
        ON mergedRight.fkRightsUserId=actionRight.fkRightsUserId
       AND mergedRight.ClientCode=actionRight.ClientCode
       AND mergedRight.MenuCode=actionRight.MenuCode
       AND mergedRight.ActionCode=actionRight.ActionCode
      WHERE mergedRight.fkRightsUserId IS NULL
         OR mergedRight.AllowFlg<>actionRight.AllowFlg
         OR mergedRight.fkUserIDO<>actionRight.fkUserIDO
         OR mergedRight.fkUserID<>actionRight.fkUserID
         OR mergedRight.CreateDate<>actionRight.CreateDate
         OR mergedRight.ModifiedDate<>actionRight.ModifiedDate
    )
      RAISERROR (''Not all action permissions were copied to PRB_UserRights. No table was dropped.'', 16, 1);

    DROP TABLE mkt.PRB_ActionRights;
  ';

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=23)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (23, N'Keep section and action permissions in PRB_UserRights');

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
