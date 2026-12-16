-- DISABLED: draft migration that deleted legacy dbo project data.
-- The original is preserved in ../v1/do-not-run/.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase.', 16, 1);
  RETURN;
END;
RAISERROR ('DISABLED: this draft deletes legacy dbo project data. Do not run it.', 16, 1);
RETURN;
