-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Make dbo.mUser the PRISM account master.
  Employee profiles remain in mkt.Employee; WebUserId becomes an optional link
  to an existing dbo.mUser row. PRB_WebLogin continues to hold web password
  hashes and lockout state. This script does not create/drop dbo.mUser rows,
  change UserPwd, delete PRB_WebUser, or delete employee/project data.

  Review and rehearse against a restored database. Rows that still refer to
  web-only IDs absent from dbo.mUser stop the migration for manual review.
  Clear or remap those old PRISM-only records before retrying.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=16)
    RAISERROR ('Run migrations through version 016 before this migration.', 16, 1);
  IF OBJECT_ID(N'dbo.mUser', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_WebLogin', N'U') IS NULL
     OR OBJECT_ID(N'mkt.Employee', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_UserRights', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_CompanyMembership', N'U') IS NULL
    RAISERROR ('The legacy user, web login, or employee table is missing.', 16, 1);
  IF COL_LENGTH(N'mkt.Employee', N'WebUserId') IS NULL
     OR COL_LENGTH(N'mkt.Employee', N'fkCompId') IS NULL
    RAISERROR ('The employee account or company columns are missing.', 16, 1);

  DECLARE @InitialDropForeignKeys nvarchar(max) = N'';
  SELECT @InitialDropForeignKeys = @InitialDropForeignKeys
    + N'ALTER TABLE ' + QUOTENAME(OBJECT_SCHEMA_NAME(fk.parent_object_id))
    + N'.' + QUOTENAME(OBJECT_NAME(fk.parent_object_id))
    + N' DROP CONSTRAINT ' + QUOTENAME(fk.name) + N';'
  FROM sys.foreign_keys AS fk
  WHERE fk.referenced_object_id=OBJECT_ID(N'mkt.PRB_WebUser');
  IF @InitialDropForeignKeys<>N'' EXEC sys.sp_executesql @InitialDropForeignKeys;

  SET @InitialDropForeignKeys=N'';
  SELECT @InitialDropForeignKeys = @InitialDropForeignKeys
    + N'ALTER TABLE ' + QUOTENAME(OBJECT_SCHEMA_NAME(fk.parent_object_id))
    + N'.' + QUOTENAME(OBJECT_NAME(fk.parent_object_id))
    + N' DROP CONSTRAINT ' + QUOTENAME(fk.name) + N';'
  FROM sys.foreign_keys AS fk
  INNER JOIN sys.foreign_key_columns AS fkc ON fkc.constraint_object_id=fk.object_id
  INNER JOIN sys.columns AS referencedColumn
    ON referencedColumn.object_id=fkc.referenced_object_id
   AND referencedColumn.column_id=fkc.referenced_column_id
  WHERE fk.referenced_object_id=OBJECT_ID(N'mkt.Employee')
    AND referencedColumn.name=N'WebUserId';
  IF @InitialDropForeignKeys<>N'' EXEC sys.sp_executesql @InitialDropForeignKeys;

  IF EXISTS (
    SELECT 1 FROM sys.foreign_keys
    WHERE parent_object_id=OBJECT_ID(N'mkt.Employee')
      AND name=N'FK_Employee_CompanyMembership'
  )
    ALTER TABLE mkt.Employee DROP CONSTRAINT FK_Employee_CompanyMembership;
  IF EXISTS (
    SELECT 1 FROM sys.key_constraints
    WHERE parent_object_id=OBJECT_ID(N'mkt.Employee')
      AND name=N'UQ_Employee_WebUser'
  )
    ALTER TABLE mkt.Employee DROP CONSTRAINT UQ_Employee_WebUser;
  IF EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id=OBJECT_ID(N'mkt.Employee')
      AND name=N'UX_Employee_WebUserId'
  )
    DROP INDEX UX_Employee_WebUserId ON mkt.Employee;
  IF EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id=OBJECT_ID(N'mkt.Employee')
      AND name=N'IX_Employee_Owner'
  )
    DROP INDEX IX_Employee_Owner ON mkt.Employee;
  ALTER TABLE mkt.Employee ALTER COLUMN WebUserId bigint NULL;
  UPDATE employee SET WebUserId=NULL
  FROM mkt.Employee AS employee
  LEFT JOIN dbo.mUser AS prismUser ON prismUser.pkUserId=employee.WebUserId
  WHERE employee.WebUserId IS NOT NULL AND prismUser.pkUserId IS NULL;

  /*
    Old PRISM-only accounts cannot be converted into dbo.mUser accounts.
    Remove only their web sign-in, permissions, memberships, and assignments.
    Preserve employee profiles whose owner is a real dbo.mUser; discard only
    profiles whose owner no longer exists. All cleanup is inside this
    transaction, so any later preflight failure rolls it back.
  */
  IF OBJECT_ID(N'mkt.PRB_ProjectEmployee', N'U') IS NOT NULL
    DELETE assignment
    FROM mkt.PRB_ProjectEmployee AS assignment
    WHERE NOT EXISTS (SELECT 1 FROM dbo.mUser WHERE pkUserId=assignment.fkEmployeeWebUserId)
       OR NOT EXISTS (SELECT 1 FROM dbo.mUser WHERE pkUserId=assignment.fkAssignedByAdminUserId)
       OR EXISTS (
         SELECT 1 FROM mkt.Employee AS employee
         WHERE employee.WebUserId=assignment.fkEmployeeWebUserId
           AND NOT EXISTS (
             SELECT 1 FROM dbo.mUser AS ownerUser
             WHERE ownerUser.pkUserId=employee.OwnerAdminUserId
           )
       );

  IF OBJECT_ID(N'mkt.PRB_PreProjectEmployee', N'U') IS NOT NULL
    DELETE assignment
    FROM mkt.PRB_PreProjectEmployee AS assignment
    WHERE NOT EXISTS (SELECT 1 FROM dbo.mUser WHERE pkUserId=assignment.fkEmployeeWebUserId)
       OR NOT EXISTS (SELECT 1 FROM dbo.mUser WHERE pkUserId=assignment.fkAssignedByAdminUserId)
       OR EXISTS (
         SELECT 1 FROM mkt.Employee AS employee
         WHERE employee.WebUserId=assignment.fkEmployeeWebUserId
           AND NOT EXISTS (
             SELECT 1 FROM dbo.mUser AS ownerUser
             WHERE ownerUser.pkUserId=employee.OwnerAdminUserId
           )
       );

  DELETE employee
  FROM mkt.Employee AS employee
  WHERE NOT EXISTS (
    SELECT 1 FROM dbo.mUser AS ownerUser
    WHERE ownerUser.pkUserId=employee.OwnerAdminUserId
  );

  IF OBJECT_ID(N'mkt.PRB_ActionRights', N'U') IS NOT NULL
    DELETE rights
    FROM mkt.PRB_ActionRights AS rights
    WHERE NOT EXISTS (
      SELECT 1 FROM dbo.mUser AS prismUser
      WHERE prismUser.pkUserId=rights.fkRightsUserId
    );

  DELETE rights
  FROM mkt.PRB_UserRights AS rights
  WHERE NOT EXISTS (
    SELECT 1 FROM dbo.mUser AS prismUser
    WHERE prismUser.pkUserId=rights.fkRightsUserId
  );

  DELETE membership
  FROM mkt.PRB_CompanyMembership AS membership
  WHERE NOT EXISTS (
    SELECT 1 FROM dbo.mUser AS prismUser
    WHERE prismUser.pkUserId=membership.fkWebUserId
  );

  DELETE login
  FROM mkt.PRB_WebLogin AS login
  WHERE NOT EXISTS (
    SELECT 1 FROM dbo.mUser AS prismUser
    WHERE prismUser.pkUserId=login.fkLoginUserId
  );

  IF EXISTS (
    SELECT 1 FROM mkt.PRB_WebLogin AS login
    LEFT JOIN dbo.mUser AS prismUser ON prismUser.pkUserId=login.fkLoginUserId
    WHERE prismUser.pkUserId IS NULL
  )
    RAISERROR ('A web login has no matching dbo.mUser account. Review or remove that old PRISM-only login before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM mkt.PRB_CompanyMembership AS membership
    LEFT JOIN dbo.mUser AS prismUser ON prismUser.pkUserId=membership.fkWebUserId
    WHERE prismUser.pkUserId IS NULL
  )
    RAISERROR ('A company membership has no matching dbo.mUser account. Review or remove that old membership before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM mkt.PRB_WebLogin AS login
    INNER JOIN dbo.mUser AS prismUser ON prismUser.pkUserId=login.fkLoginUserId
    LEFT JOIN mkt.PRB_CompanyMembership AS membership
      ON membership.fkWebUserId=prismUser.pkUserId
     AND membership.fkCompanyId=prismUser.fkCompId
    WHERE membership.fkWebUserId IS NULL
  )
    RAISERROR ('A web account does not have matching company membership. Review company assignments before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM mkt.PRB_UserRights AS rights
    LEFT JOIN dbo.mUser AS prismUser ON prismUser.pkUserId=rights.fkRightsUserId
    WHERE prismUser.pkUserId IS NULL
  )
    RAISERROR ('User rights contain an account absent from dbo.mUser. Review or remove those old rights before retrying.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_ActionRights', N'U') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM mkt.PRB_ActionRights AS rights
       LEFT JOIN dbo.mUser AS prismUser ON prismUser.pkUserId=rights.fkRightsUserId
       WHERE prismUser.pkUserId IS NULL
     )
    RAISERROR ('Action rights contain an account absent from dbo.mUser. Review or remove those old rights before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM mkt.Employee AS employee
    LEFT JOIN dbo.mUser AS prismUser ON prismUser.pkUserId=employee.OwnerAdminUserId
    WHERE prismUser.pkUserId IS NULL
  )
    RAISERROR ('An employee profile owner is absent from dbo.mUser. Review those profiles before retrying.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_ProjectEmployee', N'U') IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM mkt.PRB_ProjectEmployee AS assignment
       LEFT JOIN dbo.mUser AS employeeUser ON employeeUser.pkUserId=assignment.fkEmployeeWebUserId
       LEFT JOIN dbo.mUser AS assigningUser ON assigningUser.pkUserId=assignment.fkAssignedByAdminUserId
       WHERE employeeUser.pkUserId IS NULL OR assigningUser.pkUserId IS NULL
     )
    RAISERROR ('A project assignment refers to an account absent from dbo.mUser. Review or remove that PRISM-only assignment before retrying.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_PreProjectEmployee', N'U') IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM mkt.PRB_PreProjectEmployee AS assignment
       LEFT JOIN dbo.mUser AS employeeUser ON employeeUser.pkUserId=assignment.fkEmployeeWebUserId
       LEFT JOIN dbo.mUser AS assigningUser ON assigningUser.pkUserId=assignment.fkAssignedByAdminUserId
       WHERE employeeUser.pkUserId IS NULL OR assigningUser.pkUserId IS NULL
     )
    RAISERROR ('A pre-project assignment refers to an account absent from dbo.mUser. Review or remove that PRISM-only assignment before retrying.', 16, 1);

  DECLARE @DropForeignKeys nvarchar(max) = N'';
  SELECT @DropForeignKeys = @DropForeignKeys
    + N'ALTER TABLE ' + QUOTENAME(OBJECT_SCHEMA_NAME(fk.parent_object_id))
    + N'.' + QUOTENAME(OBJECT_NAME(fk.parent_object_id))
    + N' DROP CONSTRAINT ' + QUOTENAME(fk.name) + N';'
  FROM sys.foreign_keys AS fk
  WHERE fk.referenced_object_id = OBJECT_ID(N'mkt.PRB_WebUser');
  IF @DropForeignKeys <> N'' EXEC sys.sp_executesql @DropForeignKeys;

  SET @DropForeignKeys = N'';
  SELECT @DropForeignKeys = @DropForeignKeys
    + N'ALTER TABLE ' + QUOTENAME(OBJECT_SCHEMA_NAME(fk.parent_object_id))
    + N'.' + QUOTENAME(OBJECT_NAME(fk.parent_object_id))
    + N' DROP CONSTRAINT ' + QUOTENAME(fk.name) + N';'
  FROM sys.foreign_keys AS fk
  INNER JOIN sys.foreign_key_columns AS fkc ON fkc.constraint_object_id=fk.object_id
  INNER JOIN sys.columns AS referencedColumn
    ON referencedColumn.object_id=fkc.referenced_object_id
   AND referencedColumn.column_id=fkc.referenced_column_id
  WHERE fk.referenced_object_id=OBJECT_ID(N'mkt.Employee')
    AND referencedColumn.name=N'WebUserId';
  IF @DropForeignKeys <> N'' EXEC sys.sp_executesql @DropForeignKeys;

  IF EXISTS (
    SELECT 1 FROM sys.key_constraints
    WHERE parent_object_id=OBJECT_ID(N'mkt.Employee')
      AND name=N'UQ_Employee_WebUser'
  )
    ALTER TABLE mkt.Employee DROP CONSTRAINT UQ_Employee_WebUser;

  IF COL_LENGTH(N'mkt.Employee', N'WebUserId') IS NOT NULL
  BEGIN
    UPDATE employee SET WebUserId=NULL
    FROM mkt.Employee AS employee
    LEFT JOIN dbo.mUser AS prismUser ON prismUser.pkUserId=employee.WebUserId
    WHERE employee.WebUserId IS NOT NULL AND prismUser.pkUserId IS NULL;

    ALTER TABLE mkt.Employee ALTER COLUMN WebUserId bigint NULL;

    IF NOT EXISTS (
      SELECT 1 FROM sys.indexes
      WHERE object_id=OBJECT_ID(N'mkt.Employee')
        AND name=N'UX_Employee_WebUserId'
    )
      CREATE UNIQUE INDEX UX_Employee_WebUserId
        ON mkt.Employee (WebUserId)
        WHERE WebUserId IS NOT NULL;
    IF NOT EXISTS (
      SELECT 1 FROM sys.indexes
      WHERE object_id=OBJECT_ID(N'mkt.Employee')
        AND name=N'IX_Employee_Owner'
    )
      CREATE INDEX IX_Employee_Owner
        ON mkt.Employee (OwnerAdminUserId, WebUserId);

    IF NOT EXISTS (
      SELECT 1 FROM sys.foreign_keys
      WHERE parent_object_id=OBJECT_ID(N'mkt.Employee')
        AND name=N'FK_Employee_MUser'
    )
      ALTER TABLE mkt.Employee WITH CHECK ADD CONSTRAINT FK_Employee_MUser
        FOREIGN KEY (WebUserId) REFERENCES dbo.mUser (pkUserId);

    IF NOT EXISTS (
      SELECT 1 FROM sys.foreign_keys
      WHERE parent_object_id=OBJECT_ID(N'mkt.Employee')
        AND name=N'FK_Employee_CompanyMembership'
    )
      ALTER TABLE mkt.Employee WITH CHECK ADD CONSTRAINT FK_Employee_CompanyMembership
        FOREIGN KEY (fkCompId, WebUserId)
        REFERENCES mkt.PRB_CompanyMembership (fkCompanyId, fkWebUserId);

    IF NOT EXISTS (
      SELECT 1 FROM sys.foreign_keys
      WHERE parent_object_id=OBJECT_ID(N'mkt.Employee')
        AND name=N'FK_Employee_Owner_MUser'
    )
      ALTER TABLE mkt.Employee WITH CHECK ADD CONSTRAINT FK_Employee_Owner_MUser
        FOREIGN KEY (OwnerAdminUserId) REFERENCES dbo.mUser (pkUserId);

    INSERT INTO mkt.Employee
      (WebUserId, EmployeeName, ContactNumber, OwnerAdminUserId, fkCompId,
       ArchivedFlg, CreatedAt, ModifiedAt)
    SELECT prismUser.pkUserId, prismUser.UserName, N'', prismUser.pkUserId,
           membership.fkCompanyId, 'N', SYSUTCDATETIME(), SYSUTCDATETIME()
    FROM dbo.mUser AS prismUser
    INNER JOIN mkt.PRB_WebLogin AS webLogin
      ON webLogin.fkLoginUserId=prismUser.pkUserId
    INNER JOIN mkt.PRB_CompanyMembership AS membership
      ON membership.fkWebUserId=prismUser.pkUserId
     AND membership.fkCompanyId=prismUser.fkCompId
    WHERE NOT EXISTS (
      SELECT 1 FROM mkt.Employee AS existingEmployee
      WHERE existingEmployee.WebUserId=prismUser.pkUserId
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_ProjectEmployee', N'U') IS NOT NULL
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id=OBJECT_ID(N'mkt.PRB_ProjectEmployee') AND name=N'FK_PRB_ProjectEmployee_MUser')
      ALTER TABLE mkt.PRB_ProjectEmployee WITH CHECK ADD CONSTRAINT FK_PRB_ProjectEmployee_MUser
        FOREIGN KEY (fkEmployeeWebUserId) REFERENCES dbo.mUser (pkUserId);
    IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id=OBJECT_ID(N'mkt.PRB_ProjectEmployee') AND name=N'FK_PRB_ProjectEmployee_AssignedBy_MUser')
      ALTER TABLE mkt.PRB_ProjectEmployee WITH CHECK ADD CONSTRAINT FK_PRB_ProjectEmployee_AssignedBy_MUser
        FOREIGN KEY (fkAssignedByAdminUserId) REFERENCES dbo.mUser (pkUserId);
  END;
  IF OBJECT_ID(N'mkt.PRB_PreProjectEmployee', N'U') IS NOT NULL
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id=OBJECT_ID(N'mkt.PRB_PreProjectEmployee') AND name=N'FK_PRB_PreProjectEmployee_MUser')
      ALTER TABLE mkt.PRB_PreProjectEmployee WITH CHECK ADD CONSTRAINT FK_PRB_PreProjectEmployee_MUser
        FOREIGN KEY (fkEmployeeWebUserId) REFERENCES dbo.mUser (pkUserId);
    IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id=OBJECT_ID(N'mkt.PRB_PreProjectEmployee') AND name=N'FK_PRB_PreProjectEmployee_AssignedBy_MUser')
      ALTER TABLE mkt.PRB_PreProjectEmployee WITH CHECK ADD CONSTRAINT FK_PRB_PreProjectEmployee_AssignedBy_MUser
        FOREIGN KEY (fkAssignedByAdminUserId) REFERENCES dbo.mUser (pkUserId);
  END;

  IF COL_LENGTH(N'mkt.PRB_WebLogin', N'ActiveFlg') IS NULL
    ALTER TABLE mkt.PRB_WebLogin ADD ActiveFlg char(1) NOT NULL
      CONSTRAINT DF_PRB_WebLogin_ActiveFlg DEFAULT ('Y');

  IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id=OBJECT_ID(N'mkt.PRB_WebLogin') AND name=N'FK_PRB_WebLogin_MUser')
    ALTER TABLE mkt.PRB_WebLogin WITH CHECK ADD CONSTRAINT FK_PRB_WebLogin_MUser
      FOREIGN KEY (fkLoginUserId) REFERENCES dbo.mUser (pkUserId);
  IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id=OBJECT_ID(N'mkt.PRB_UserRights') AND name=N'FK_PRB_UserRights_MUser')
    ALTER TABLE mkt.PRB_UserRights WITH CHECK ADD CONSTRAINT FK_PRB_UserRights_MUser
      FOREIGN KEY (fkRightsUserId) REFERENCES dbo.mUser (pkUserId);
  IF OBJECT_ID(N'mkt.PRB_ActionRights', N'U') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id=OBJECT_ID(N'mkt.PRB_ActionRights') AND name=N'FK_PRB_ActionRights_MUser')
    ALTER TABLE mkt.PRB_ActionRights WITH CHECK ADD CONSTRAINT FK_PRB_ActionRights_MUser
      FOREIGN KEY (fkRightsUserId) REFERENCES dbo.mUser (pkUserId);
  IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id=OBJECT_ID(N'mkt.PRB_CompanyMembership') AND name=N'FK_PRB_CompanyMembership_MUser')
    ALTER TABLE mkt.PRB_CompanyMembership WITH CHECK ADD CONSTRAINT FK_PRB_CompanyMembership_MUser
      FOREIGN KEY (fkWebUserId) REFERENCES dbo.mUser (pkUserId);

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=17)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (17, N'Use dbo.mUser for PRISM accounts and allow accountless employee profiles');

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
