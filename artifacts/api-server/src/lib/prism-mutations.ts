import sql, { type Transaction } from "mssql";
import type {
  ClientInput,
  ArchiveCommand,
  EnquiryInput,
  InteractionInput,
  PrismCommandInput,
  ProjectInput,
  QuoteInput,
} from "@workspace/api-zod";
import {
  ApiError,
  assertPrbSchema,
  insertPrbAudit,
  nextPrbId,
  requirePrismPool,
} from "./prism-database";
import type { AuthUser } from "@workspace/api-zod";
import { webUserManagementInstalled } from "./prism-web-users";
import { assertWebClientStorageInstalled } from "./prism-web-clients";
import { applyArchiveOperation } from "./prism-archive";
import { assertProjectLock, projectStatus } from "./prism-project-lock";
import {
  canEmployeeAssignProjectToTeammate,
  canEmployeeSelfAssignProject,
  canManageProjectEmployeeAssignment,
  projectEmployeeAssignmentsInstalled,
} from "./prism-employees";
import { preProjectStorageInstalled, requirePreProjectStorage, validateProjectPersistence } from "./prism-preprojects";
import { assertCompanyMember, assertCompanyRecord, companyIsolationInstalled, registerCompanyChildren, registerCompanyRecord } from "./prism-company";
import { clientRecordStore, isNewIndependentWebClientId } from "./prism-record-store";

type SqlRow = Record<string, unknown>;

const WEB_CONTACT_TEMP_ID_CUTOFF = -1_000_000_000_000;

async function auditContacts(
  transaction: Transaction,
  actorId: number,
  tableName: string,
  oldContacts: SqlRow[],
  contacts: ClientInput["contacts"],
  ids: number[],
): Promise<void> {
  for (const [index, contact] of contacts.entries()) {
    const id = ids[index];
    if (id === undefined) continue;
    const previous = oldContacts.find((row) => Number(row.ContId) === id);
    const next = {
      ContId: id,
      ContType: contact.ContType.trim(),
      ContPerson: contact.ContPerson.trim(),
      ContAddress: contact.ContAddress.trim(),
      ContMobile1: contact.ContMobile1.trim(),
      ContMobile2: contact.ContMobile2.trim(),
      ContTele1: contact.ContTele1.trim(),
      ContTele2: contact.ContTele2.trim(),
      ContMail1: contact.ContMail1.trim(),
      ContMail2: contact.ContMail2.trim(),
      Notes: contact.Notes.trim(),
      Active: contact.Active,
      DefaultFlg: contact.DefaultFlg,
    };
    if (previous && Object.entries(next).every(([key, value]) =>
      String(previous[key] ?? "") === String(value ?? "")
    )) continue;
    await insertPrbAudit(transaction, {
      userId: actorId,
      tableName,
      recordId: String(id),
      action: previous ? "UPDATE" : "INSERT",
      entityType: "contacts",
      recordLabel: contact.ContPerson.trim(),
      oldValue: previous ? JSON.stringify(previous) : null,
      newValue: JSON.stringify(next),
    });
  }
}

function setLegacyCustomerFields(
  request: sql.Request,
  value: ClientInput,
  actorId: number,
): sql.Request {
  return request
    .input("CustName", sql.VarChar(50), value.CustName.trim())
    .input("CustAlias", sql.VarChar(15), value.CustAlias.trim())
    .input("PanNum", sql.VarChar(20), value.PanNum.trim())
    .input("GstNum", sql.VarChar(20), value.GstNum.trim())
    .input("CustAddress", sql.VarChar(250), value.CustAddress.trim())
    .input("CustTele", sql.VarChar(30), value.CustTele.trim())
    .input("CustMail", sql.VarChar(35), value.CustMail.trim())
    .input("ContactPerson", sql.VarChar(30), value.ContactPerson.trim())
    .input("Mobile", sql.VarChar(20), value.Mobile.trim())
    .input("Notes", sql.VarChar(500), value.Notes.trim())
    .input("Active", sql.VarChar(2), value.Active)
    .input("UserId", sql.BigInt, actorId)
    .input("Now", sql.DateTime, new Date());
}

function setLegacyContactFields(
  request: sql.Request,
  value: ClientInput["contacts"][number],
  actorId: number,
): sql.Request {
  return request
    .input("ContType", sql.VarChar(15), value.ContType.trim())
    .input("ContPerson", sql.VarChar(30), value.ContPerson.trim())
    .input("ContAddress", sql.VarChar(250), value.ContAddress.trim())
    .input("ContMobile1", sql.VarChar(30), value.ContMobile1.trim())
    .input("ContMobile2", sql.VarChar(30), value.ContMobile2.trim())
    .input("ContTele1", sql.VarChar(30), value.ContTele1.trim())
    .input("ContTele2", sql.VarChar(30), value.ContTele2.trim())
    .input("ContMail1", sql.VarChar(35), value.ContMail1.trim())
    .input("ContMail2", sql.VarChar(35), value.ContMail2.trim())
    .input("Notes", sql.VarChar(500), value.Notes.trim())
    .input("Active", sql.VarChar(2), value.Active)
    .input("UserId", sql.BigInt, actorId)
    .input("Now", sql.DateTime, new Date());
}

async function nextLegacyId(
  transaction: Transaction,
  serialKey: string,
): Promise<number> {
  const result = await transaction
    .request()
    .input("SerialKey", sql.VarChar(100), serialKey)
    .query<{ LastId: number | string }>(`
      UPDATE [dbo].[IdSerial] WITH (UPDLOCK, ROWLOCK)
      SET [LastId] = [LastId] + 1
      OUTPUT INSERTED.[LastId]
      WHERE [pkSerialId] = @SerialKey
    `);
  const id = result.recordset[0]?.LastId;
  if (id === undefined) {
    throw new ApiError(503, `The Prism ID serial "${serialKey}" is unavailable.`);
  }
  return Number(id);
}

async function nextWebId(
  transaction: Transaction,
  counterName: "WebClient" | "WebContact",
): Promise<number> {
  const result = await transaction
    .request()
    .input("CounterName", sql.NVarChar(80), counterName)
    .query<{ LastId: number | string }>(`
      UPDATE [mkt].[PRB_IdCounter] WITH (UPDLOCK, ROWLOCK)
      SET [LastId] = [LastId] + 1, [ModifiedAt] = SYSUTCDATETIME()
      OUTPUT INSERTED.[LastId]
      WHERE [CounterName] = @CounterName
    `);
  const lastId = result.recordset[0]?.LastId;
  if (lastId === undefined) {
    throw new ApiError(503, `The mkt ${counterName} ID counter is not installed.`);
  }
  return -Number(lastId) - 1;
}

async function saveWebClient(
  transaction: Transaction,
  actorId: number,
  input: ClientInput,
  isAdmin: boolean,
): Promise<number> {
  await assertWebClientStorageInstalled();
  if (input.contacts.filter((contact) => contact.DefaultFlg === "Y").length > 1) {
    throw new ApiError(400, "Choose no more than one default contact.");
  }

  const isNew = isNewIndependentWebClientId(input.CustId);
  const clientId = isNew ? await nextWebId(transaction, "WebClient") : input.CustId;
  if (clientId >= -1) {
    throw new ApiError(400, "The independent web client ID is invalid.");
  }
  const oldClientResult = isNew
    ? { recordset: [] as SqlRow[] }
    : await transaction.request().input("ClientId", sql.BigInt, clientId).query<SqlRow>(`
        SELECT CustName, CustAlias, PanNum, GstNum, CustAddress, CustMail,
               ContactPerson, Mobile, CustTele, Notes, Active
        FROM mkt.PRB_WebClient WITH (UPDLOCK, HOLDLOCK)
        WHERE WebClientId=@ClientId
      `);
  const oldContactsResult = isNew
    ? { recordset: [] as SqlRow[] }
    : await transaction.request().input("ClientId", sql.BigInt, clientId).query<SqlRow>(`
        SELECT c.WebContactId AS ContId, c.ContType, c.ContPerson, c.ContAddress,
               c.ContMobile1, c.ContMobile2, c.ContTele1, c.ContTele2,
               c.ContMail1, c.ContMail2, c.Notes, c.Active, cc.DefaultFlg
        FROM mkt.PRB_WebClientContact AS cc
        INNER JOIN mkt.PRB_WebContact AS c ON c.WebContactId=cc.fkWebContactId
        WHERE cc.fkWebClientId=@ClientId
        ORDER BY cc.cpkSrno
      `);
  const oldClient = oldClientResult.recordset[0];

  const now = new Date();
  const clientRequest = transaction
    .request()
    .input("ClientId", sql.BigInt, clientId)
    .input("CustName", sql.VarChar(50), input.CustName.trim())
    .input("CustAlias", sql.VarChar(15), input.CustAlias.trim())
    .input("PanNum", sql.VarChar(20), input.PanNum.trim())
    .input("GstNum", sql.VarChar(20), input.GstNum.trim())
    .input("CustAddress", sql.VarChar(250), input.CustAddress.trim())
    .input("CustMail", sql.VarChar(35), input.CustMail.trim())
    .input("ContactPerson", sql.VarChar(30), input.ContactPerson.trim())
    .input("Mobile", sql.VarChar(20), input.Mobile.trim())
    .input("CustTele", sql.VarChar(30), input.CustTele.trim())
    .input("Notes", sql.VarChar(500), input.Notes.trim())
    .input("Active", sql.Char(1), input.Active)
    .input("UserId", sql.BigInt, actorId)
    .input("Now", sql.DateTime2(3), now);

  if (isNew) {
    await clientRequest.query(`
      INSERT INTO [mkt].[PRB_WebClient]
        ([WebClientId], [CustName], [CustAlias], [PanNum], [GstNum], [CustAddress],
         [CustMail], [ContactPerson], [Mobile], [CustTele], [Notes], [Active],
         [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
      VALUES
        (@ClientId, @CustName, @CustAlias, @PanNum, @GstNum, @CustAddress,
         @CustMail, @ContactPerson, @Mobile, @CustTele, @Notes, @Active,
         @UserId, @UserId, @Now, @Now)
    `);
  } else {
    const updated = await clientRequest.query(`
      UPDATE [mkt].[PRB_WebClient]
      SET [CustName] = @CustName, [CustAlias] = @CustAlias, [PanNum] = @PanNum,
          [GstNum] = @GstNum, [CustAddress] = @CustAddress, [CustMail] = @CustMail,
          [ContactPerson] = @ContactPerson, [Mobile] = @Mobile, [CustTele] = @CustTele,
          [Notes] = @Notes, [Active] = @Active, [fkUserID] = @UserId,
          [ModifiedDate] = @Now
      WHERE [WebClientId] = @ClientId
    `);
    if (updated.rowsAffected[0] === 0) {
      throw new ApiError(404, "The requested web client no longer exists.");
    }
  }

  const links = await transaction
    .request()
    .input("ClientId", sql.BigInt, clientId)
    .query<{ ContactId: number | string; Sequence: number }>(`
      SELECT [fkWebContactId] AS [ContactId], [cpkSrno] AS [Sequence]
      FROM [mkt].[PRB_WebClientContact] WITH (UPDLOCK, HOLDLOCK)
      WHERE [fkWebClientId] = @ClientId
    `);
  const existingLinks = new Map(
    links.recordset.map((row) => [Number(row.ContactId), Number(row.Sequence)]),
  );
  const retainedContactIds = new Set<number>();
  const resolvedContactIds: number[] = [];
  let nextSequence = links.recordset.reduce(
    (maximum, row) => Math.max(maximum, Number(row.Sequence) || 0),
    0,
  );

  for (const contact of input.contacts) {
    await addLookup(transaction, actorId, "ContType", contact.ContType);
    const isNewContact =
      contact.ContId === 0 ||
      contact.ContId === -1 ||
      contact.ContId < WEB_CONTACT_TEMP_ID_CUTOFF;
    const contactId = isNewContact
      ? await nextWebId(transaction, "WebContact")
      : contact.ContId;
    if (contactId >= -1 || retainedContactIds.has(contactId)) {
      throw new ApiError(400, "A web contact ID is invalid or repeated.");
    }
    if (!isNewContact) await assertNotArchived(transaction, "contact", contactId);
    retainedContactIds.add(contactId);
    resolvedContactIds.push(contactId);

    const contactRequest = transaction
      .request()
      .input("ContactId", sql.BigInt, contactId)
      .input("ContType", sql.VarChar(15), contact.ContType.trim())
      .input("ContPerson", sql.VarChar(30), contact.ContPerson.trim())
      .input("ContAddress", sql.VarChar(250), contact.ContAddress.trim())
      .input("ContMobile1", sql.VarChar(30), contact.ContMobile1.trim())
      .input("ContMobile2", sql.VarChar(30), contact.ContMobile2.trim())
      .input("ContTele1", sql.VarChar(30), contact.ContTele1.trim())
      .input("ContTele2", sql.VarChar(30), contact.ContTele2.trim())
      .input("ContMail1", sql.VarChar(35), contact.ContMail1.trim())
      .input("ContMail2", sql.VarChar(35), contact.ContMail2.trim())
      .input("Notes", sql.VarChar(500), contact.Notes.trim())
      .input("Active", sql.Char(1), contact.Active)
      .input("UserId", sql.BigInt, actorId)
      .input("Now", sql.DateTime2(3), now);

    if (isNewContact) {
      await contactRequest.query(`
        INSERT INTO [mkt].[PRB_WebContact]
          ([WebContactId], [ContType], [ContPerson], [ContAddress], [ContMobile1],
           [ContMobile2], [ContTele1], [ContTele2], [ContMail1], [ContMail2], [Notes],
           [Active], [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
        VALUES
          (@ContactId, @ContType, @ContPerson, @ContAddress, @ContMobile1,
           @ContMobile2, @ContTele1, @ContTele2, @ContMail1, @ContMail2, @Notes,
           @Active, @UserId, @UserId, @Now, @Now)
      `);
    } else {
      const existing = await transaction
        .request()
        .input("ContactId", sql.BigInt, contactId)
        .input("ClientId", sql.BigInt, clientId)
        .query<{ OwnerId: number | string }>(`
          SELECT c.[fkUserIDO] AS [OwnerId]
          FROM [mkt].[PRB_WebContact] AS c
          INNER JOIN [mkt].[PRB_WebClientContact] AS cc
            ON cc.[fkWebContactId] = c.[WebContactId]
          WHERE c.[WebContactId] = @ContactId AND cc.[fkWebClientId] = @ClientId
        `);
      if (!existing.recordset[0]) {
        throw new ApiError(404, "The selected web contact is not linked to this client.");
      }
      if (!isAdmin && Number(existing.recordset[0].OwnerId) !== actorId) {
        throw new ApiError(403, "You can only change web contacts you created.");
      }
      await contactRequest.query(`
        UPDATE [mkt].[PRB_WebContact]
        SET [ContType] = @ContType, [ContPerson] = @ContPerson,
            [ContAddress] = @ContAddress, [ContMobile1] = @ContMobile1,
            [ContMobile2] = @ContMobile2, [ContTele1] = @ContTele1,
            [ContTele2] = @ContTele2, [ContMail1] = @ContMail1,
            [ContMail2] = @ContMail2, [Notes] = @Notes, [Active] = @Active,
            [fkUserID] = @UserId, [ModifiedDate] = @Now
        WHERE [WebContactId] = @ContactId
      `);
    }

    const sequence = existingLinks.get(contactId);
    if (sequence === undefined) {
      nextSequence += 1;
      await transaction
        .request()
        .input("ClientId", sql.BigInt, clientId)
        .input("Sequence", sql.Int, nextSequence)
        .input("ContactId", sql.BigInt, contactId)
        .input("DefaultFlg", sql.Char(1), contact.DefaultFlg)
        .input("UserId", sql.BigInt, actorId)
        .input("Now", sql.DateTime2(3), now)
        .query(`
          INSERT INTO [mkt].[PRB_WebClientContact]
            ([fkWebClientId], [cpkSrno], [fkWebContactId], [DefaultFlg],
             [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
          VALUES
            (@ClientId, @Sequence, @ContactId, @DefaultFlg,
             @UserId, @UserId, @Now, @Now)
        `);
    } else {
      await transaction
        .request()
        .input("ClientId", sql.BigInt, clientId)
        .input("ContactId", sql.BigInt, contactId)
        .input("DefaultFlg", sql.Char(1), contact.DefaultFlg)
        .input("UserId", sql.BigInt, actorId)
        .input("Now", sql.DateTime2(3), now)
        .query(`
          UPDATE [mkt].[PRB_WebClientContact]
          SET [DefaultFlg] = @DefaultFlg, [fkUserID] = @UserId, [ModifiedDate] = @Now
          WHERE [fkWebClientId] = @ClientId AND [fkWebContactId] = @ContactId
        `);
    }
  }

  for (const contactId of existingLinks.keys()) {
    if (retainedContactIds.has(contactId)) continue;
    await transaction
      .request()
      .input("ClientId", sql.BigInt, clientId)
      .input("ContactId", sql.BigInt, contactId)
      .query(`
        DELETE FROM [mkt].[PRB_WebClientContact]
        WHERE [fkWebClientId] = @ClientId AND [fkWebContactId] = @ContactId
      `);
  }

  const defaultIndex = input.contacts.findIndex(
    (contact) => contact.DefaultFlg === "Y",
  );
  const resolvedDefaultId = defaultIndex >= 0 ? resolvedContactIds[defaultIndex] : null;
  if (resolvedDefaultId !== null && resolvedDefaultId !== undefined) {
      await transaction
        .request()
        .input("ClientId", sql.BigInt, clientId)
        .input("ContactId", sql.BigInt, resolvedDefaultId)
        .input("Now", sql.DateTime2(3), now)
        .query(`
          UPDATE [mkt].[PRB_WebClientContact]
          SET [DefaultFlg] = CASE WHEN [fkWebContactId] = @ContactId THEN 'Y' ELSE 'N' END,
              [ModifiedDate] = @Now
          WHERE [fkWebClientId] = @ClientId
        `);
  }

  await insertPrbAudit(transaction, {
    userId: actorId,
    tableName: "mkt.PRB_WebClient",
    recordId: String(clientId),
    action: isNew ? "INSERT" : "UPDATE",
    entityType: "clients",
    recordLabel: input.CustName.trim(),
    oldRecordLabel: oldClient ? String(oldClient.CustName ?? clientId) : undefined,
    oldValue: oldClient ? JSON.stringify({
      client: oldClient,
      contacts: oldContactsResult.recordset,
    }) : null,
    newValue: JSON.stringify({
      client: {
        CustName: input.CustName.trim(),
        CustAlias: input.CustAlias.trim(),
        PanNum: input.PanNum.trim(),
        GstNum: input.GstNum.trim(),
        CustAddress: input.CustAddress.trim(),
        CustMail: input.CustMail.trim(),
        ContactPerson: input.ContactPerson.trim(),
        Mobile: input.Mobile.trim(),
        CustTele: input.CustTele.trim(),
        Notes: input.Notes.trim(),
        Active: input.Active,
      },
      contacts: input.contacts.map((contact, index) => ({
        ContId: resolvedContactIds[index],
        ContType: contact.ContType.trim(),
        ContPerson: contact.ContPerson.trim(),
        ContAddress: contact.ContAddress.trim(),
        ContMobile1: contact.ContMobile1.trim(),
        ContMobile2: contact.ContMobile2.trim(),
        ContTele1: contact.ContTele1.trim(),
        ContTele2: contact.ContTele2.trim(),
        ContMail1: contact.ContMail1.trim(),
        ContMail2: contact.ContMail2.trim(),
        Notes: contact.Notes.trim(),
        Active: contact.Active,
        DefaultFlg: contact.DefaultFlg,
      })),
    }),
  });
  await auditContacts(transaction, actorId, "mkt.PRB_WebContact", oldContactsResult.recordset, input.contacts, resolvedContactIds);
  return clientId;
}

async function saveClient(
  transaction: Transaction,
  actorId: number,
  input: ClientInput,
  isAdmin: boolean,
): Promise<number> {
  if (clientRecordStore(actorId, input.CustId) === "independent-web") {
    return saveWebClient(transaction, actorId, input, isAdmin);
  }
  if (input.contacts.filter((contact) => contact.DefaultFlg === "Y").length > 1) {
    throw new ApiError(400, "Choose no more than one default contact.");
  }

  const isNew = input.CustId <= 0;
  const legacyClientColumns = await transaction.request().query<{ hasTelephone: number }>(`
    SELECT CASE WHEN COL_LENGTH(N'dbo.mCustomer', N'CustTele') IS NULL THEN 0 ELSE 1 END AS hasTelephone
  `);
  const hasTelephone = legacyClientColumns.recordset[0]?.hasTelephone === 1;
  if (!hasTelephone && input.CustTele.trim()) {
    throw new ApiError(409, "This Prism database does not have a client telephone field. Leave it blank or add the number to a contact.");
  }
  const customerId = isNew
    ? await nextLegacyId(transaction, "MCUSTOMER!PKCUSTID")
    : input.CustId;
  const current = await transaction
    .request()
    .input("CustId", sql.BigInt, customerId)
    .query<SqlRow>(`
      SELECT [CustName], [CustAlias], [PanNum], [GstNum],
             [CustAddress], ${hasTelephone ? "[CustTele]" : "CAST(N'' AS varchar(30)) AS [CustTele]"}, [CustMail], [ContactPerson], [Mobile],
             [Notes], [Active]
      FROM [dbo].[mCustomer] WITH (UPDLOCK, HOLDLOCK)
      WHERE [pkCustID] = @CustId
    `);

  if (isNew && current.recordset.length > 0) {
    throw new ApiError(409, "The generated Prism customer ID is already in use.");
  }
  if (!isNew && current.recordset.length === 0) {
    throw new ApiError(404, "The requested client no longer exists.");
  }
  const oldClient = current.recordset[0];
  const oldContactsResult = isNew
    ? { recordset: [] as SqlRow[] }
    : await transaction.request().input("CustId", sql.BigInt, customerId).query<SqlRow>(`
        SELECT c.pkContID AS ContId, c.ContType, c.ContPerson, c.ContAddress,
               c.ContMobile1, c.ContMobile2, c.ContTele1, c.ContTele2,
               c.ContMail1, c.ContMail2, c.Notes, c.Active, cc.DefaultFlg
        FROM dbo.mCustomer_Contact AS cc
        INNER JOIN dbo.mContact AS c ON c.pkContID=cc.fkContId
        WHERE cc.cpkCustId=@CustId
        ORDER BY cc.cpkSrno
      `);

  const customerRequest = setLegacyCustomerFields(
    transaction.request().input("CustId", sql.BigInt, customerId),
    input,
    actorId,
  );
  if (isNew) {
    await customerRequest.query(`
      INSERT INTO [dbo].[mCustomer]
        ([pkCustID], [CustName], [CustAlias], [PanNum], [GstNum], [CustAddress],
         ${hasTelephone ? "[CustTele]," : ""} [CustMail], [ContactPerson], [Mobile], [Notes], [Active],
         [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
      VALUES
        (@CustId, @CustName, @CustAlias, @PanNum, @GstNum, @CustAddress,
         ${hasTelephone ? "@CustTele," : ""} @CustMail, @ContactPerson, @Mobile, @Notes, @Active,
         @UserId, @UserId, @Now, @Now)
    `);
  } else {
    await customerRequest.query(`
      UPDATE [dbo].[mCustomer]
      SET [CustName] = @CustName, [CustAlias] = @CustAlias, [PanNum] = @PanNum,
          [GstNum] = @GstNum, [CustAddress] = @CustAddress, ${hasTelephone ? "[CustTele] = @CustTele," : ""}
          [CustMail] = @CustMail, [ContactPerson] = @ContactPerson, [Mobile] = @Mobile,
          [Notes] = @Notes, [Active] = @Active, [fkUserID] = @UserId, [ModifiedDate] = @Now
      WHERE [pkCustID] = @CustId
    `);
  }

  const associationResult = await transaction
    .request()
    .input("CustId", sql.BigInt, customerId)
    .query<{ fkContId: number; cpkSrno: number }>(`
      SELECT [fkContId], [cpkSrno]
      FROM [dbo].[mCustomer_Contact] WITH (UPDLOCK, HOLDLOCK)
      WHERE [cpkCustId] = @CustId
    `);
  const existingByContact = new Map(
    associationResult.recordset.map((row) => [
      Number(row.fkContId),
      Number(row.cpkSrno),
    ]),
  );
  let nextContactSequence = associationResult.recordset.reduce(
    (maximum, row) => Math.max(maximum, Number(row.cpkSrno) || 0),
    0,
  );
  const retainedContactIds = new Set<number>();
  const resolvedContactIds: number[] = [];

  for (const contact of input.contacts) {
    await addLookup(transaction, actorId, "ContType", contact.ContType);
    const isNewContact = contact.ContId <= 0;
    const contactId = isNewContact
      ? await nextLegacyId(transaction, "MCONTACT!PKCONTID")
      : contact.ContId;
    if (retainedContactIds.has(contactId)) {
      throw new ApiError(400, "A contact cannot appear more than once on a client.");
    }
    retainedContactIds.add(contactId);
    resolvedContactIds.push(contactId);
    const contactCurrent = await transaction
      .request()
      .input("ContId", sql.BigInt, contactId)
      .query<{ ContId: number }>(`
        SELECT [pkContID] AS [ContId]
        FROM [dbo].[mContact] WITH (UPDLOCK, HOLDLOCK)
        WHERE [pkContID] = @ContId
      `);

    if (isNewContact && contactCurrent.recordset.length > 0) {
      throw new ApiError(409, "The generated Prism contact ID is already in use.");
    }
    if (!isNewContact && contactCurrent.recordset.length === 0) {
      throw new ApiError(404, "A selected contact no longer exists.");
    }
    if (!isNewContact) await assertNotArchived(transaction, "contact", contactId);

    const contactRequest = setLegacyContactFields(
      transaction.request().input("ContId", sql.BigInt, contactId),
      contact,
      actorId,
    );
    if (isNewContact) {
      await contactRequest.query(`
        INSERT INTO [dbo].[mContact]
          ([pkContID], [ContType], [ContPerson], [ContAddress], [ContMobile1],
           [ContMobile2], [ContTele1], [ContTele2], [ContMail1], [ContMail2],
           [Notes], [Active], [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
        VALUES
          (@ContId, @ContType, @ContPerson, @ContAddress, @ContMobile1,
           @ContMobile2, @ContTele1, @ContTele2, @ContMail1, @ContMail2,
           @Notes, @Active, @UserId, @UserId, @Now, @Now)
      `);
    } else {
      await contactRequest.query(`
        UPDATE [dbo].[mContact]
        SET [ContType] = @ContType, [ContPerson] = @ContPerson,
            [ContAddress] = @ContAddress, [ContMobile1] = @ContMobile1,
            [ContMobile2] = @ContMobile2, [ContTele1] = @ContTele1,
            [ContTele2] = @ContTele2, [ContMail1] = @ContMail1,
            [ContMail2] = @ContMail2, [Notes] = @Notes, [Active] = @Active,
            [fkUserID] = @UserId, [ModifiedDate] = @Now
        WHERE [pkContID] = @ContId
      `);
    }

    const linkedSequence = existingByContact.get(contactId);
    if (linkedSequence === undefined) {
      nextContactSequence += 1;
      await transaction
        .request()
        .input("CustId", sql.BigInt, customerId)
        .input("Sequence", sql.Int, nextContactSequence)
        .input("ContId", sql.BigInt, contactId)
        .input("DefaultFlg", sql.VarChar(2), contact.DefaultFlg)
        .input("UserId", sql.BigInt, actorId)
        .input("Now", sql.DateTime, new Date())
        .query(`
          INSERT INTO [dbo].[mCustomer_Contact]
            ([cpkCustId], [cpkSrno], [fkContId], [DefaultFlg],
             [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
          VALUES
            (@CustId, @Sequence, @ContId, @DefaultFlg, @UserId, @UserId, @Now, @Now)
        `);
    } else {
      await transaction
        .request()
        .input("CustId", sql.BigInt, customerId)
        .input("ContId", sql.BigInt, contactId)
        .input("DefaultFlg", sql.VarChar(2), contact.DefaultFlg)
        .input("UserId", sql.BigInt, actorId)
        .input("Now", sql.DateTime, new Date())
        .query(`
          UPDATE [dbo].[mCustomer_Contact]
          SET [DefaultFlg] = @DefaultFlg, [fkUserID] = @UserId, [ModifiedDate] = @Now
          WHERE [cpkCustId] = @CustId AND [fkContId] = @ContId
        `);
    }
  }

  for (const currentContactId of existingByContact.keys()) {
    if (retainedContactIds.has(currentContactId)) continue;
    await transaction
      .request()
      .input("CustId", sql.BigInt, customerId)
      .input("ContId", sql.BigInt, currentContactId)
      .query(`
        DELETE FROM [dbo].[mCustomer_Contact]
        WHERE [cpkCustId] = @CustId AND [fkContId] = @ContId
      `);
  }

  const defaultIndex = input.contacts.findIndex(
    (contact) => contact.DefaultFlg === "Y",
  );
  const defaultId = defaultIndex >= 0 ? resolvedContactIds[defaultIndex] : null;
  if (defaultId !== null && defaultId !== undefined) {
    await transaction
      .request()
      .input("CustId", sql.BigInt, customerId)
      .input("ContId", sql.BigInt, defaultId)
      .input("Now", sql.DateTime, new Date())
      .query(`
        UPDATE [dbo].[mCustomer_Contact]
        SET [DefaultFlg] = CASE WHEN [fkContId] = @ContId THEN 'Y' ELSE 'N' END,
            [ModifiedDate] = @Now
        WHERE [cpkCustId] = @CustId
      `);
  }

  await insertPrbAudit(transaction, {
    userId: actorId,
    tableName: "dbo.mCustomer",
    recordId: String(customerId),
    action: isNew ? "INSERT" : "UPDATE",
    entityType: "clients",
    recordLabel: input.CustName.trim(),
    oldRecordLabel: oldClient ? String(oldClient["CustName"] ?? customerId) : undefined,
    oldValue: oldClient ? JSON.stringify({
      client: oldClient,
      contacts: oldContactsResult.recordset,
    }) : null,
    newValue: JSON.stringify({
      client: {
        CustName: input.CustName.trim(),
        CustAlias: input.CustAlias.trim(),
        PanNum: input.PanNum.trim(),
        GstNum: input.GstNum.trim(),
        CustAddress: input.CustAddress.trim(),
        CustTele: input.CustTele.trim(),
        CustMail: input.CustMail.trim(),
        ContactPerson: input.ContactPerson.trim(),
        Mobile: input.Mobile.trim(),
        Notes: input.Notes.trim(),
        Active: input.Active,
      },
      contacts: input.contacts.map((contact, index) => ({
        ContId: resolvedContactIds[index],
        ContType: contact.ContType.trim(),
        ContPerson: contact.ContPerson.trim(),
        ContAddress: contact.ContAddress.trim(),
        ContMobile1: contact.ContMobile1.trim(),
        ContMobile2: contact.ContMobile2.trim(),
        ContTele1: contact.ContTele1.trim(),
        ContTele2: contact.ContTele2.trim(),
        ContMail1: contact.ContMail1.trim(),
        ContMail2: contact.ContMail2.trim(),
        Notes: contact.Notes.trim(),
        Active: contact.Active,
        DefaultFlg: contact.DefaultFlg,
      })),
    }),
  });
  await auditContacts(transaction, actorId, "dbo.mContact", oldContactsResult.recordset, input.contacts, resolvedContactIds);
  return customerId;
}

async function saveProject(
  transaction: Transaction,
  user: AuthUser,
  input: ProjectInput,
): Promise<number> {
  const actorId = user.UserId;
  const isNew = input.ProjId <= 0;
  if (isNew && !["Discussion", "Project Approved"].includes(input.MktStatus)) {
    throw new ApiError(409, "Confirm the project before starting work or booking.");
  }
  const preStorageReady = await preProjectStorageInstalled(transaction);
  if (isNew && input.MktStatus === "Discussion") await requirePreProjectStorage(transaction);
  const converting = input.convertFromEnquiry === true;
  const projectId = isNew
    ? await nextLegacyId(transaction, "MPROJECT!PKPROJECTID")
    : input.ProjId;
  const preExisting = !isNew && preStorageReady
    ? (await transaction.request().input("ProjId", sql.BigInt, projectId)
        .query<{ present: number }>("SELECT TOP (1) 1 AS present FROM mkt.PRB_PreProject WITH (UPDLOCK, HOLDLOCK) WHERE ProjectId=@ProjId"))
        .recordset.length > 0
    : false;
  const isPreProject = preExisting || (isNew && input.MktStatus === "Discussion");
  validateProjectPersistence(isNew, preExisting, input.MktStatus, converting, input.fkEnquiryId);
  let projectDiscountGiven = input.DiscountGiven;
  let projectDiscountToAdjust = input.DiscountToAdjust;
  let projectDiscountAdjusted = input.DiscountAdjusted;
  if (converting) {
    await requirePreProjectStorage(transaction);
    await assertNotArchived(transaction, "enquiry", input.fkEnquiryId!);
    if (input.conversionQuoteId != null) await assertNotArchived(transaction, "quote", input.conversionQuoteId);
    if (input.conversionQuoteId != null) {
      const financeSchema = await transaction.request().query<{ deferredInstalled: number; creditInstalled: number }>(`
        SELECT
          CASE WHEN COL_LENGTH(N'mkt.PRB_QuoteMain', N'DiscountDeferredFlg') IS NULL THEN 0 ELSE 1 END AS deferredInstalled,
          CASE WHEN COL_LENGTH(N'mkt.PRB_QuoteMain', N'CreditAppliedAmt') IS NULL THEN 0 ELSE 1 END AS creditInstalled
      `);
      if (financeSchema.recordset[0]?.deferredInstalled !== 1 || financeSchema.recordset[0]?.creditInstalled !== 1) {
        throw new ApiError(409, "Quote carry-forward is not enabled yet. Ask your PRISM database administrator to review and run migration 010_prb_quote_carryforward_credit.sql.");
      }
    }
    const enquiry = await transaction.request().input("EnquiryId", sql.BigInt, input.fkEnquiryId)
      .query<{ CustId: number; ProjId: number | null; Stage: string }>(`
        SELECT fkCustId AS CustId, fkProjId AS ProjId, Stage
        FROM mkt.PRB_Enquiry WITH (UPDLOCK, HOLDLOCK) WHERE pkEnquiryId=@EnquiryId
      `);
    const row = enquiry.recordset[0];
    if (!row || Number(row.CustId) !== input.fkCustId) {
      throw new ApiError(400, "The project customer must match its enquiry.");
    }
    if (row.Stage === "Won" || (row.ProjId !== null && Number(row.ProjId) !== projectId)) {
      throw new ApiError(409, "This enquiry already has a converted project.");
    }
    if (input.fkCustId < 0 || input.fkContId < -1) {
      throw new ApiError(409, "The customer and contact must exist in desktop Prism before conversion.");
    }
    if (input.conversionQuoteId != null) {
      const quoteResult = await transaction.request()
        .input("QuoteId", sql.BigInt, input.conversionQuoteId)
        .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
        .query<{ QuoteStatus: string; DiscountAmt: number | string; DiscountDeferredFlg: string; CreditAppliedAmt: number | string }>(`
          SELECT QuoteStatus, DiscountAmt, DiscountDeferredFlg, CreditAppliedAmt
          FROM mkt.PRB_QuoteMain WITH (UPDLOCK, HOLDLOCK)
          WHERE pkQuoteId=@QuoteId AND fkEnquiryId=@EnquiryId
        `);
      const conversionQuote = quoteResult.recordset[0];
      if (!conversionQuote) throw new ApiError(409, "The selected quote is not linked to this enquiry.");
      projectDiscountGiven = Number(conversionQuote.CreditAppliedAmt) || 0;
      projectDiscountToAdjust = conversionQuote.DiscountDeferredFlg === "Y"
        ? Number(conversionQuote.DiscountAmt) || 0
        : 0;
      projectDiscountAdjusted = 0;

      let creditRemaining = projectDiscountGiven;
      if (creditRemaining > 0) {
        const companiesReady = await companyIsolationInstalled();
        const creditRows = await transaction.request()
          .input("CustId", sql.BigInt, input.fkCustId)
          .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
          .input("CompanyId", sql.BigInt, user.CompanyId)
          .query<{ ProjId: number; EnquiryId: number | null; ToAdjust: number | string; Adjusted: number | string }>(`
            SELECT pm.fkProjId AS ProjId, pm.fkEnquiryId AS EnquiryId,
                   pm.DiscountToAdjust AS ToAdjust, pm.DiscountAdjusted AS Adjusted
            FROM mkt.PRB_ProjectMkt AS pm WITH (UPDLOCK, HOLDLOCK)
            INNER JOIN dbo.mProject AS legacy ON legacy.pkProjId=pm.fkProjId
            WHERE legacy.fkCustId=@CustId
              AND (pm.fkEnquiryId IS NULL OR pm.fkEnquiryId<>@EnquiryId)
              AND pm.DiscountToAdjust>pm.DiscountAdjusted
              ${companiesReady ? "AND EXISTS (SELECT 1 FROM mkt.PRB_CompanyRecord AS owned WHERE owned.fkCompanyId=@CompanyId AND owned.EntityType=N'project' AND owned.EntityId=pm.fkProjId)" : ""}
            ORDER BY pm.fkProjId
          `);
        const totalAvailable = creditRows.recordset.reduce((sum, source) =>
          sum + Math.max(0, Number(source.ToAdjust) - Number(source.Adjusted)), 0);
        if (totalAvailable + 0.005 < creditRemaining) {
          throw new ApiError(409, "This client's available credit changed after the quote was prepared. Refresh and revise the quote before converting the project.");
        }
        for (const source of creditRows.recordset) {
          if (creditRemaining <= 0) break;
          const priorAdjusted = Number(source.Adjusted) || 0;
          const outstanding = Math.max(0, (Number(source.ToAdjust) || 0) - priorAdjusted);
          const applyAmount = Math.min(outstanding, creditRemaining);
          if (applyAmount <= 0) continue;
          const nextAdjusted = Math.round((priorAdjusted + applyAmount) * 100) / 100;
          await transaction.request()
            .input("SourceProjectId", sql.BigInt, source.ProjId)
            .input("Adjusted", sql.Decimal(18, 2), nextAdjusted)
            .input("UserId", sql.BigInt, actorId)
            .input("Now", sql.DateTime2(3), new Date())
            .query(`
              UPDATE mkt.PRB_ProjectMkt
              SET DiscountAdjusted=@Adjusted, fkUserID=@UserId, ModifiedDate=@Now
              WHERE fkProjId=@SourceProjectId
            `);
          await insertPrbAudit(transaction, {
            userId: actorId,
            tableName: "mkt.PRB_ProjectMkt",
            recordId: String(source.ProjId),
            action: "UPDATE",
            entityType: "projects",
            summary: `Applied ${applyAmount.toFixed(2)} of client credit to project ${input.ProjName.trim()}`,
            oldValue: JSON.stringify({ DiscountAdjusted: priorAdjusted }),
            newValue: JSON.stringify({ DiscountAdjusted: nextAdjusted }),
          });
          creditRemaining = Math.round((creditRemaining - applyAmount) * 100) / 100;
        }
      }
    } else {
      projectDiscountGiven = 0;
      projectDiscountToAdjust = 0;
      projectDiscountAdjusted = 0;
    }
  }
  const dealHrs = isNew ? 0 : input.DealHrs;
  const dealMin = isNew ? 0 : input.DealMin;
  const customerResult = await transaction
    .request()
    .input("CustId", sql.BigInt, input.fkCustId)
    .query<{ CustId: number }>(isPreProject && input.fkCustId < 0 ? `
      SELECT WebClientId AS CustId FROM mkt.PRB_WebClient WITH (UPDLOCK, HOLDLOCK)
      WHERE WebClientId = @CustId
    ` : `
      SELECT [pkCustID] AS [CustId]
      FROM [dbo].[mCustomer] WITH (UPDLOCK, HOLDLOCK)
      WHERE [pkCustID] = @CustId
    `);
  if (customerResult.recordset.length === 0) {
    throw new ApiError(400, "Select an existing client for the project.");
  }
  if (input.fkEnquiryId !== null) {
    const enquiryLink = await transaction.request()
      .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
      .input("ProjectId", sql.BigInt, projectId)
      .query<{ CustId: number; CreatedBy: number; OtherProjectId: number | null; AlreadyLinked: number }>(`
        SELECT e.fkCustId AS CustId, e.fkUserIDO AS CreatedBy,
          (SELECT TOP (1) p.fkProjId FROM mkt.PRB_ProjectMkt AS p
           WHERE p.fkEnquiryId=e.pkEnquiryId AND p.fkProjId<>@ProjectId) AS OtherProjectId,
          CASE WHEN EXISTS (SELECT 1 FROM mkt.PRB_ProjectMkt AS p
           WHERE p.fkEnquiryId=e.pkEnquiryId AND p.fkProjId=@ProjectId) THEN 1 ELSE 0 END AS AlreadyLinked
        FROM mkt.PRB_Enquiry AS e WITH (UPDLOCK, HOLDLOCK) WHERE e.pkEnquiryId=@EnquiryId
      `);
    const linked = enquiryLink.recordset[0];
    if (!linked || Number(linked.CustId) !== input.fkCustId) {
      throw new ApiError(400, "Choose an enquiry belonging to this customer.");
    }
    if (user.AdminFlg !== "Y" && Number(linked.CreatedBy) !== actorId && !linked.AlreadyLinked) {
      throw new ApiError(403, "You can only link enquiries you created.");
    }
    if (linked.OtherProjectId !== null) {
      throw new ApiError(409, "This enquiry is already linked to another project.");
    }
  }

  const statusResult = await transaction
    .request()
    .input("MktStatus", sql.NVarChar(40), input.MktStatus)
    .query<{ fkProjStatusId: number | string | null }>(`
      SELECT [fkProjStatusId]
      FROM [mkt].[PRB_StatusMap] WITH (UPDLOCK, HOLDLOCK)
      WHERE [ClientCode] = N'DEFAULT' AND [MktStatus] = @MktStatus AND [Active] = 'Y'
    `);
  const legacyStatusId = statusResult.recordset[0]?.fkProjStatusId;
  if (legacyStatusId === null || legacyStatusId === undefined) {
    throw new ApiError(400, "The selected project status has no desktop mapping.");
  }

  const current = await transaction
    .request()
    .input("ProjId", sql.BigInt, projectId)
    .query<SqlRow>(`
      SELECT p.[fkCustId], p.[fkContId], p.[ProjName],
             p.[ProjAlias], p.[ProjType], p.[DealHrs], p.[DealMin], p.[Notes],
             p.[Active], ${preExisting ? "CAST(NULL AS bigint)" : "p.[fkProjStatusId]"} AS [fkProjStatusId],
             p.[fkUserIDO], p.[fkUserID], p.[CreateDate], ps.[ProjStatusCode] AS [DesktopStatus],
             pm.[fkEnquiryId], pm.[MktStatus],
             pm.[FullProjName], pm.[fkInChargeUserId], pm.[PackageFlg],
             pm.[DiscountGiven], pm.[DiscountToAdjust], pm.[DiscountAdjusted], pm.[Credits]
      FROM ${preExisting ? "[mkt].[PRB_PreProject]" : "[dbo].[mProject]"} AS p WITH (UPDLOCK, HOLDLOCK)
      ${preExisting ? "OUTER APPLY (SELECT CAST(NULL AS varchar(30)) AS ProjStatusCode) AS ps" : "LEFT JOIN [dbo].[mProjectStatus] AS ps ON ps.[pkProjStatusId] = p.[fkProjStatusId]"}
      LEFT JOIN [mkt].[PRB_ProjectMkt] AS pm ON pm.[fkProjId] = p.${preExisting ? "[ProjectId]" : "[pkProjId]"}
      WHERE p.${preExisting ? "[ProjectId]" : "[pkProjId]"} = @ProjId
    `);
  if (isNew && current.recordset.length > 0) {
    throw new ApiError(409, "The generated Prism project ID is already in use.");
  }
  if (!isNew && current.recordset.length === 0) {
    throw new ApiError(404, "The requested project no longer exists.");
  }
  const oldProject = current.recordset[0];
  if (oldProject && user.AdminFlg !== "Y"
      && Number(input.fkInChargeUserId) !== Number(oldProject.fkInChargeUserId ?? oldProject.fkUserID ?? 0)) {
    throw new ApiError(403, "Only Management can change the Studio In Charge.");
  }
  if (oldProject && !converting) {
    // These project credit fields are ledger values; only quote conversion or
    // the guarded credit-allocation path may change them.
    projectDiscountGiven = Number(oldProject["DiscountGiven"]) || 0;
    projectDiscountToAdjust = Number(oldProject["DiscountToAdjust"]) || 0;
    projectDiscountAdjusted = Number(oldProject["DiscountAdjusted"]) || 0;
  }
  if (
    oldProject?.["fkEnquiryId"] != null
    && Number(oldProject["fkEnquiryId"]) !== input.fkEnquiryId
  ) {
    throw new ApiError(409, "A linked enquiry cannot be changed for this project.");
  }
  if (converting && !isNew && !preExisting) {
    throw new ApiError(409, "This project already exists in desktop Prism and cannot be converted again.");
  }
  if (oldProject && !preExisting && oldProject.MktStatus === "Discussion" && input.MktStatus !== "Discussion") {
    throw new ApiError(409, "This legacy project must be reviewed and migrated before confirmation.");
  }
  const oldEstimates = isNew ? [] : (await transaction.request().input("ProjId", sql.BigInt, projectId).query<SqlRow>(`
    SELECT [AccServiceType], [EstHrs], [LimitValue], [PackageFlg], [AlertPct]
    FROM [mkt].[PRB_ProjectEstimate] WHERE [fkProjId]=@ProjId ORDER BY [cpkSrno]
  `)).recordset;
  const oldRoles = isNew ? [] : (await transaction.request().input("ProjId", sql.BigInt, projectId).query<SqlRow>(`
    SELECT [RoleCode], [PersonName], [fkContId]
    FROM [mkt].[PRB_ProjectRole] WHERE [fkProjId]=@ProjId ORDER BY [cpkSrno]
  `)).recordset;
  const oldLinks = isNew ? [] : (await transaction.request().input("ProjId", sql.BigInt, projectId).query<SqlRow>(`
    SELECT [LinkType], [Url], [Notes]
    FROM [mkt].[PRB_ProjectSocial] WHERE [fkProjId]=@ProjId ORDER BY [cpkSrno]
  `)).recordset;

  const locked = oldProject ? assertProjectLock(input, oldProject, oldEstimates, oldRoles) : false;
  const assignmentMigrationReady = await projectEmployeeAssignmentsInstalled();
  const actorEmployeeResult = user.AdminFlg !== "Y" && assignmentMigrationReady
    ? await transaction.request().input("ActorId", sql.BigInt, actorId)
        .query<{ OwnerAdminUserId: number }>(`
          SELECT OwnerAdminUserId
          FROM mkt.Employee
          WHERE WebUserId=@ActorId AND ArchivedFlg='N'
        `)
    : { recordset: [] as Array<{ OwnerAdminUserId: number }> };
  const actorEmployee = actorEmployeeResult.recordset[0];
  const assignmentRecord = !isNew && assignmentMigrationReady
    ? (await transaction.request().input("ProjId", sql.BigInt, projectId)
        .query<{
          EmployeeWebUserId: number;
          AssignedByAdminUserId: number;
          EmployeeOwnerAdminUserId: number | null;
        }>(`
          SELECT assignment.fkEmployeeWebUserId AS EmployeeWebUserId,
                 assignment.fkAssignedByAdminUserId AS AssignedByAdminUserId,
                 employee.OwnerAdminUserId AS EmployeeOwnerAdminUserId
          FROM mkt.${isPreProject ? "PRB_PreProjectEmployee" : "PRB_ProjectEmployee"} AS assignment WITH (UPDLOCK, HOLDLOCK)
          LEFT JOIN mkt.Employee AS employee ON employee.WebUserId=assignment.fkEmployeeWebUserId
          WHERE assignment.fkProjId=@ProjId
        `)).recordset[0]
    : undefined;
  const currentAssignment = assignmentRecord?.EmployeeWebUserId ?? null;
  const assignmentRestricted = assignmentRecord != null && !canManageProjectEmployeeAssignment(
    actorId,
    user.AdminFlg === "Y",
    Number(assignmentRecord.AssignedByAdminUserId),
    Number(currentAssignment),
    assignmentRecord.EmployeeOwnerAdminUserId === null
      ? null
      : Number(assignmentRecord.EmployeeOwnerAdminUserId),
  );
  if (assignmentRestricted && input.fkProjectInChargeUserId !== null &&
      Number(input.fkProjectInChargeUserId) !== Number(currentAssignment)) {
    throw new ApiError(403, "Only the Management user (Admin) who assigned this employee can change the assignment.");
  }
  const requestedAssignment = assignmentRestricted ? currentAssignment : input.fkProjectInChargeUserId;
  const assignmentChanged = Number(requestedAssignment ?? 0) !== Number(currentAssignment ?? 0);
  const selfClaim = actorEmployee !== undefined && canEmployeeSelfAssignProject(
    actorId,
    currentAssignment === null ? null : Number(currentAssignment),
    requestedAssignment === null ? null : Number(requestedAssignment),
    projectStatus(oldProject ?? {}),
  ) && ["Discussion", "Project Approved", "Work In Progress"].includes(input.MktStatus);
  const employeeTargetResult = isNew && actorEmployee && assignmentChanged && requestedAssignment !== null
    ? await transaction.request()
        .input("EmployeeUserId", sql.BigInt, requestedAssignment)
        .query<{ OwnerAdminUserId: number }>(`
          SELECT employee.OwnerAdminUserId
          FROM mkt.Employee AS employee
          INNER JOIN mkt.PRB_WebUser AS webUser ON webUser.WebUserId=employee.WebUserId
          WHERE employee.WebUserId=@EmployeeUserId
            AND employee.ArchivedFlg='N' AND webUser.ActiveFlg='Y' AND webUser.AdminFlg<>'Y'
        `)
    : { recordset: [] as Array<{ OwnerAdminUserId: number }> };
  const employeeCreationAssignment = actorEmployee !== undefined
    && isNew
    && assignmentChanged
    && requestedAssignment !== null
    && canEmployeeAssignProjectToTeammate(
      Number(actorEmployee.OwnerAdminUserId),
      employeeTargetResult.recordset[0]?.OwnerAdminUserId == null
        ? null
        : Number(employeeTargetResult.recordset[0].OwnerAdminUserId),
      employeeTargetResult.recordset.length > 0,
    );
  if (isNew && actorEmployee && requestedAssignment == null) {
    throw new ApiError(400, "Choose an active Project In-charge employee before creating the project.");
  }
  if (locked && assignmentChanged && !selfClaim) {
    throw new ApiError(409, "Project assignments are locked after confirmation.");
  }
  const userManagementReady = await webUserManagementInstalled();
  const adminRequest = transaction.request()
    .input("StudioUserId", sql.BigInt, input.fkInChargeUserId);
  const adminResult = userManagementReady
    ? await adminRequest.query<{ valid: number }>(`
        SELECT TOP (1) 1 AS valid
        FROM mkt.PRB_WebUser
        WHERE WebUserId=@StudioUserId AND AdminFlg='Y' AND ActiveFlg='Y'
      `)
    : await adminRequest.query<{ valid: number }>(`
        SELECT TOP (1) 1 AS valid
        FROM dbo.mUser
        WHERE pkUserId=@StudioUserId AND AdminFlg='Y' AND Active='Y'
      `);
  const existingStudioId = oldProject ? Number(oldProject.fkInChargeUserId ?? 0) : 0;
  if (adminResult.recordset.length === 0 &&
      (!locked || existingStudioId !== input.fkInChargeUserId)) {
    throw new ApiError(400, "Studio In Charge must be an active Management user (Admin).");
  }
  if (!assignmentMigrationReady && input.fkProjectInChargeUserId !== null) {
    throw new ApiError(503, "Run migration 007 before assigning a project employee.");
  }
  if (user.AdminFlg !== "Y" && assignmentChanged && !selfClaim && !employeeCreationAssignment) {
    throw new ApiError(403, "Employees may assign a teammate only when creating a project; existing projects can only be self-claimed.");
  }
  let assignmentOwnerAdminId: number | null = user.AdminFlg === "Y" ? actorId : null;
  if (assignmentChanged && requestedAssignment !== null) {
    if (selfClaim || employeeCreationAssignment) {
      const ownerAdminId = Number(actorEmployee?.OwnerAdminUserId ?? 0);
      const ownerAdmin = await transaction.request()
        .input("OwnerAdminId", sql.BigInt, ownerAdminId)
        .query<{ valid: number }>(`
          SELECT TOP (1) 1 AS valid
          FROM mkt.PRB_WebUser
          WHERE WebUserId=@OwnerAdminId AND AdminFlg='Y' AND ActiveFlg='Y'
        `);
      if (ownerAdmin.recordset.length === 0) {
        throw new ApiError(400, "Your employee profile does not have an active Management owner.");
      }
      // Preserve the existing assignment table's administrator-ownership rule;
      // the audit log below records the employee who actually self-assigned.
      assignmentOwnerAdminId = ownerAdminId;
    } else if (user.AdminFlg !== "Y") {
      throw new ApiError(403, "Only an employee can self-assign an unassigned project.");
    } else {
      const employeeResult = await transaction.request()
        .input("EmployeeUserId", sql.BigInt, requestedAssignment)
        .input("OwnerAdminUserId", sql.BigInt, actorId)
        .query<{ valid: number }>(`
          SELECT TOP (1) 1 AS valid
          FROM mkt.Employee AS employee
          INNER JOIN mkt.PRB_WebUser AS webUser ON webUser.WebUserId=employee.WebUserId
          WHERE employee.WebUserId=@EmployeeUserId
            AND employee.OwnerAdminUserId=@OwnerAdminUserId
            AND employee.ArchivedFlg='N' AND webUser.ActiveFlg='Y' AND webUser.AdminFlg<>'Y'
        `);
      if (employeeResult.recordset.length === 0) {
        throw new ApiError(400, "Select an active employee profile that you created.");
      }
    }
  }
  if (!locked) {
    await addLookup(transaction, actorId, "ProjType", input.ProjType);
    for (const estimate of input.Estimates) {
      await addLookup(transaction, actorId, "AccServiceType", estimate.AccServiceType);
    }
    for (const role of input.Roles) {
      await addLookup(transaction, actorId, "RoleCode", role.RoleCode);
    }
  }
  const now = new Date();
  const legacyRequest = transaction
    .request()
    .input("ProjId", sql.BigInt, projectId)
    .input("CustId", sql.BigInt, input.fkCustId)
    .input("ContId", sql.BigInt, input.fkContId)
    .input("ProjName", sql.VarChar(30), input.ProjName.trim())
    .input("ProjAlias", sql.VarChar(15), input.ProjAlias.trim())
    .input("ProjType", sql.VarChar(10), input.ProjType.trim())
    .input("DealHrs", sql.Int, dealHrs)
    .input("DealMin", sql.Int, dealMin)
    .input("Notes", sql.VarChar(500), input.Notes.trim())
    .input("Active", sql.VarChar(2), input.Active)
    .input("StatusId", sql.BigInt, Number(legacyStatusId))
    .input("UserId", sql.BigInt, actorId)
    .input("OriginalUserId", sql.BigInt, preExisting && Number(oldProject?.fkUserIDO) > 0 ? Number(oldProject?.fkUserIDO) : actorId)
    .input("OriginalCreateDate", sql.DateTime, preExisting ? oldProject?.CreateDate : now)
    .input("Now", sql.DateTime, now);

  if (isPreProject && isNew && !converting) {
    await legacyRequest.query(`
      INSERT INTO mkt.PRB_PreProject
        (ProjectId, fkCustId, fkContId, ProjName, ProjAlias, ProjType,
         DealHrs, DealMin, Notes, Active, fkUserIDO, fkUserID, CreateDate, ModifiedDate)
      VALUES
        (@ProjId, @CustId, @ContId, @ProjName, @ProjAlias, @ProjType,
         @DealHrs, @DealMin, @Notes, @Active, @UserId, @UserId, @Now, @Now)
    `);
  } else if (isPreProject && !converting) {
    await legacyRequest.query(`
      UPDATE mkt.PRB_PreProject SET fkCustId=@CustId, fkContId=@ContId,
        ProjName=@ProjName, ProjAlias=@ProjAlias, ProjType=@ProjType,
        DealHrs=@DealHrs, DealMin=@DealMin, Notes=@Notes, Active=@Active,
        fkUserID=@UserId, ModifiedDate=@Now
      WHERE ProjectId=@ProjId
    `);
  } else if (isNew || converting) {
    await legacyRequest.query(`
      INSERT INTO [dbo].[mProject]
        ([pkProjId], [fkCustId], [fkContId], [ProjName], [ProjAlias], [ProjType],
         [DealHrs], [DealMin], [Notes], [Active], [fkUserIDO], [fkUserID],
         [CreateDate], [ModifiedDate], [fkProjStatusId])
      VALUES
        (@ProjId, @CustId, @ContId, @ProjName, @ProjAlias, @ProjType,
         @DealHrs, @DealMin, @Notes, @Active, @OriginalUserId, @UserId,
         @OriginalCreateDate, @Now, @StatusId)
    `);
  } else if (locked) {
    await legacyRequest.query(`
      UPDATE [dbo].[mProject]
      SET [fkUserID] = @UserId, [ModifiedDate] = @Now, [fkProjStatusId] = @StatusId
      WHERE [pkProjId] = @ProjId
    `);
  } else {
    await legacyRequest.query(`
      UPDATE [dbo].[mProject]
      SET [fkCustId] = @CustId, [fkContId] = @ContId, [ProjName] = @ProjName,
          [ProjAlias] = @ProjAlias, [ProjType] = @ProjType, [DealHrs] = @DealHrs,
          [DealMin] = @DealMin, [Notes] = @Notes, [Active] = @Active,
          [fkUserID] = @UserId, [ModifiedDate] = @Now, [fkProjStatusId] = @StatusId
      WHERE [pkProjId] = @ProjId
    `);
  }

  if (assignmentMigrationReady && assignmentChanged) {
    if (requestedAssignment === null) {
      await transaction.request().input("ProjId", sql.BigInt, projectId)
        .query(`DELETE FROM mkt.${isPreProject ? "PRB_PreProjectEmployee" : "PRB_ProjectEmployee"} WHERE fkProjId=@ProjId`);
    } else if (currentAssignment === null) {
      await transaction.request()
        .input("ProjId", sql.BigInt, projectId)
        .input("EmployeeUserId", sql.BigInt, requestedAssignment)
          .input("AdminUserId", sql.BigInt, assignmentOwnerAdminId)
        .input("Now", sql.DateTime2(3), now)
        .query(`
          INSERT INTO mkt.${isPreProject ? "PRB_PreProjectEmployee" : "PRB_ProjectEmployee"}
            (fkProjId, fkEmployeeWebUserId, fkAssignedByAdminUserId, CreatedAt, ModifiedAt)
          VALUES (@ProjId, @EmployeeUserId, @AdminUserId, @Now, @Now)
        `);
    } else {
      await transaction.request()
        .input("ProjId", sql.BigInt, projectId)
        .input("EmployeeUserId", sql.BigInt, requestedAssignment)
          .input("AdminUserId", sql.BigInt, assignmentOwnerAdminId)
        .input("Now", sql.DateTime2(3), now)
        .query(`
          UPDATE mkt.${isPreProject ? "PRB_PreProjectEmployee" : "PRB_ProjectEmployee"}
          SET fkEmployeeWebUserId=@EmployeeUserId, fkAssignedByAdminUserId=@AdminUserId,
              ModifiedAt=@Now
          WHERE fkProjId=@ProjId
        `);
    }
    await insertPrbAudit(transaction, {
      userId: actorId,
      tableName: isPreProject ? "mkt.PRB_PreProjectEmployee" : "mkt.PRB_ProjectEmployee",
      recordId: String(projectId),
      action: requestedAssignment === null ? "DELETE" : currentAssignment === null ? "INSERT" : "UPDATE",
      entityType: "projects",
      recordLabel: input.ProjName,
      summary: requestedAssignment === null
        ? `Removed employee assignment from ${input.ProjName}`
        : selfClaim
          ? `Self-assigned ${input.ProjName}`
          : `Changed employee assignment for ${input.ProjName}`,
      oldValue: currentAssignment === null ? null : JSON.stringify({ assigned: true }),
      newValue: requestedAssignment === null ? null : JSON.stringify({ assigned: true }),
    });
  }

  if (converting && preExisting) {
    await transaction.request().input("ProjId", sql.BigInt, projectId).query(`
      INSERT INTO mkt.PRB_ProjectEmployee
        (fkProjId, fkEmployeeWebUserId, fkAssignedByAdminUserId, CreatedAt, ModifiedAt)
      SELECT fkProjId, fkEmployeeWebUserId, fkAssignedByAdminUserId, CreatedAt, ModifiedAt
      FROM mkt.PRB_PreProjectEmployee WHERE fkProjId=@ProjId;
      DELETE FROM mkt.PRB_PreProjectEmployee WHERE fkProjId=@ProjId;
      DELETE FROM mkt.PRB_PreProject WHERE ProjectId=@ProjId;
    `);
  }

  const extensionExists = await transaction
    .request()
    .input("ProjId", sql.BigInt, projectId)
    .query<{ ProjId: number }>(`
      SELECT [fkProjId] AS [ProjId]
      FROM [mkt].[PRB_ProjectMkt] WITH (UPDLOCK, HOLDLOCK)
      WHERE [fkProjId] = @ProjId
    `);
  const extensionRequest = transaction
    .request()
    .input("ProjId", sql.BigInt, projectId)
    .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
    .input("MktStatus", sql.NVarChar(40), input.MktStatus)
    .input("FullProjName", sql.NVarChar(200), input.FullProjName.trim() || input.ProjName.trim())
    .input("InChargeUserId", sql.BigInt, input.fkInChargeUserId)
    .input("PackageFlg", sql.VarChar(2), input.PackageFlg)
    .input("DiscountGiven", sql.Decimal(18, 2), projectDiscountGiven)
    .input("DiscountToAdjust", sql.Decimal(18, 2), projectDiscountToAdjust)
    .input("DiscountAdjusted", sql.Decimal(18, 2), projectDiscountAdjusted)
    .input("Credits", sql.NVarChar(sql.MAX), input.Credits)
    .input("UserId", sql.BigInt, actorId)
    .input("Now", sql.DateTime2(3), now);
  if (extensionExists.recordset.length === 0) {
    await extensionRequest.query(`
      INSERT INTO [mkt].[PRB_ProjectMkt]
        ([fkProjId], [fkEnquiryId], [MktStatus], [FullProjName], [fkInChargeUserId],
         [PackageFlg], [DiscountGiven], [DiscountToAdjust], [DiscountAdjusted], [Credits],
         [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
      VALUES
        (@ProjId, @EnquiryId, @MktStatus, @FullProjName, @InChargeUserId,
         @PackageFlg, @DiscountGiven, @DiscountToAdjust, @DiscountAdjusted, @Credits,
         @UserId, @UserId, @Now, @Now)
    `);
  } else if (locked) {
    await extensionRequest.query(`
      UPDATE [mkt].[PRB_ProjectMkt]
      SET [MktStatus] = @MktStatus, [Credits] = @Credits,
          [fkUserID] = @UserId, [ModifiedDate] = @Now
      WHERE [fkProjId] = @ProjId
    `);
  } else {
    await extensionRequest.query(`
      UPDATE [mkt].[PRB_ProjectMkt]
      SET [fkEnquiryId] = @EnquiryId, [MktStatus] = @MktStatus,
          [FullProjName] = @FullProjName, [fkInChargeUserId] = @InChargeUserId,
          [PackageFlg] = @PackageFlg, [DiscountGiven] = @DiscountGiven,
          [DiscountToAdjust] = @DiscountToAdjust, [DiscountAdjusted] = @DiscountAdjusted,
          [Credits] = @Credits, [fkUserID] = @UserId, [ModifiedDate] = @Now
      WHERE [fkProjId] = @ProjId
    `);
  }

  for (const [tableName, rows] of [
    ["PRB_ProjectEstimate", input.Estimates],
    ["PRB_ProjectRole", input.Roles],
    ["PRB_ProjectSocial", input.Links],
  ] as const) {
    if (locked && tableName !== "PRB_ProjectSocial") continue;
    await transaction
      .request()
      .input("ProjId", sql.BigInt, projectId)
      .query(`DELETE FROM [mkt].[${tableName}] WHERE [fkProjId] = @ProjId`);
    if (tableName === "PRB_ProjectEstimate") {
      for (const [index, estimate] of input.Estimates.entries()) {
        await transaction
          .request()
          .input("ProjId", sql.BigInt, projectId)
          .input("Sequence", sql.Int, index + 1)
          .input("ServiceType", sql.NVarChar(80), estimate.AccServiceType)
          .input("Hours", sql.Decimal(10, 2), estimate.EstHrs)
          .input("LimitValue", sql.Decimal(18, 2), estimate.LimitValue)
          .input("PackageFlg", sql.VarChar(2), input.PackageFlg)
          .input("AlertPct", sql.Decimal(5, 2), estimate.AlertPct)
          .input("UserId", sql.BigInt, actorId)
          .input("Now", sql.DateTime2(3), now)
          .query(`
            INSERT INTO [mkt].[PRB_ProjectEstimate]
              ([fkProjId], [cpkSrno], [AccServiceType], [EstHrs], [LimitValue],
               [PackageFlg], [AlertPct], [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
            VALUES
              (@ProjId, @Sequence, @ServiceType, @Hours, @LimitValue,
               @PackageFlg, @AlertPct, @UserId, @UserId, @Now, @Now)
          `);
      }
    } else if (tableName === "PRB_ProjectRole") {
      for (const [index, role] of input.Roles.entries()) {
        await transaction
          .request()
          .input("ProjId", sql.BigInt, projectId)
          .input("Sequence", sql.Int, index + 1)
          .input("RoleCode", sql.NVarChar(80), role.RoleCode)
          .input("PersonName", sql.NVarChar(120), role.PersonName)
          .input("ContId", sql.BigInt, role.fkContId > 0 ? role.fkContId : null)
          .input("UserId", sql.BigInt, actorId)
          .input("Now", sql.DateTime2(3), now)
          .query(`
            INSERT INTO [mkt].[PRB_ProjectRole]
              ([fkProjId], [cpkSrno], [RoleCode], [PersonName], [fkContId],
               [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
            VALUES
              (@ProjId, @Sequence, @RoleCode, @PersonName, @ContId,
               @UserId, @UserId, @Now, @Now)
          `);
      }
    } else {
      for (const [index, link] of input.Links.entries()) {
        await transaction
          .request()
          .input("ProjId", sql.BigInt, projectId)
          .input("Sequence", sql.Int, index + 1)
          .input("LinkType", sql.NVarChar(40), link.LinkType)
          .input("Url", sql.NVarChar(2048), link.Url.trim())
          .input("Notes", sql.NVarChar(1000), link.Notes.trim())
          .input("UserId", sql.BigInt, actorId)
          .input("Now", sql.DateTime2(3), now)
          .query(`
            INSERT INTO [mkt].[PRB_ProjectSocial]
              ([fkProjId], [cpkSrno], [LinkType], [Url], [Notes],
               [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
            VALUES
              (@ProjId, @Sequence, @LinkType, @Url, @Notes,
               @UserId, @UserId, @Now, @Now)
          `);
      }
    }
  }

  if (converting) {
    if (input.conversionQuoteId != null) {
      const previousQuote = await transaction.request()
        .input("QuoteId", sql.BigInt, input.conversionQuoteId)
        .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
        .query<{ QuoteStatus: string }>(`
          SELECT QuoteStatus FROM mkt.PRB_QuoteMain WITH (UPDLOCK, HOLDLOCK)
          WHERE pkQuoteId=@QuoteId AND fkEnquiryId=@EnquiryId
        `);
      if (!previousQuote.recordset.length) throw new ApiError(409, "The selected quote is not linked to this enquiry.");
      const quote = await transaction.request()
        .input("QuoteId", sql.BigInt, input.conversionQuoteId)
        .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
        .input("UserId", sql.BigInt, actorId)
        .input("Now", sql.DateTime2(3), now)
        .query<{ QuoteId: number }>(`
          UPDATE mkt.PRB_QuoteMain SET QuoteStatus=N'Accepted', fkUserID=@UserId, ModifiedDate=@Now
          OUTPUT INSERTED.pkQuoteId AS QuoteId
          WHERE pkQuoteId=@QuoteId AND fkEnquiryId=@EnquiryId
        `);
      if (!quote.recordset.length) throw new ApiError(409, "The selected quote is not linked to this enquiry.");
      if (previousQuote.recordset[0].QuoteStatus !== "Accepted") {
        await insertPrbAudit(transaction, {
          userId: actorId,
          tableName: "mkt.PRB_QuoteMain",
          recordId: String(input.conversionQuoteId),
          action: "UPDATE",
          entityType: "quotes",
          summary: `Accepted quote for project ${input.ProjName.trim()}`,
          oldValue: JSON.stringify({ QuoteStatus: previousQuote.recordset[0].QuoteStatus }),
          newValue: JSON.stringify({ QuoteStatus: "Accepted" }),
        });
      }
    }
    await transaction.request()
      .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
      .input("ProjId", sql.BigInt, projectId)
      .input("UserId", sql.BigInt, actorId)
      .input("Now", sql.DateTime2(3), now)
      .query(`
        UPDATE mkt.PRB_Enquiry SET PrevStage=Stage, Stage=N'Won', OutcomeFlg=N'Won', fkProjId=@ProjId,
          NextFollowUpDate=NULL, LastActivityDate=@Now, fkUserID=@UserId, ModifiedDate=@Now
        WHERE pkEnquiryId=@EnquiryId
      `);
    await insertPrbAudit(transaction, {
      userId: actorId,
      tableName: "mkt.PRB_Enquiry",
      recordId: String(input.fkEnquiryId),
      action: "UPDATE",
      entityType: "enquiries",
      summary: `Converted enquiry to project ${input.ProjName.trim()}`,
      newValue: JSON.stringify({ Stage: "Won", fkProjId: projectId }),
    });
  }

  await insertPrbAudit(transaction, {
    userId: actorId,
    tableName: isPreProject ? "mkt.PRB_PreProject + mkt.PRB_ProjectMkt" : "dbo.mProject + mkt.PRB_ProjectMkt",
    recordId: String(projectId),
    action: isNew ? "INSERT" : "UPDATE",
    entityType: "projects",
    recordLabel: input.ProjName.trim(),
    oldRecordLabel: oldProject ? String(oldProject["ProjName"] ?? projectId) : undefined,
    oldValue: oldProject ? JSON.stringify({
      project: oldProject,
      estimates: oldEstimates,
      roles: oldRoles,
      socialLinks: oldLinks,
    }) : null,
    newValue: JSON.stringify({
      project: {
        fkCustId: input.fkCustId,
        fkContId: input.fkContId,
        ProjName: input.ProjName.trim(),
        ProjAlias: input.ProjAlias.trim(),
        ProjType: input.ProjType.trim(),
        DealHrs: dealHrs,
        DealMin: dealMin,
        Notes: input.Notes.trim(),
        Active: input.Active,
        fkProjStatusId: Number(legacyStatusId),
        fkEnquiryId: input.fkEnquiryId,
        MktStatus: input.MktStatus,
        FullProjName: input.FullProjName.trim() || input.ProjName.trim(),
        fkInChargeUserId: input.fkInChargeUserId,
        PackageFlg: input.PackageFlg,
        DiscountGiven: projectDiscountGiven,
        DiscountToAdjust: projectDiscountToAdjust,
        DiscountAdjusted: projectDiscountAdjusted,
        Credits: input.Credits,
      },
      estimates: input.Estimates,
      roles: input.Roles,
      socialLinks: input.Links,
    }),
  });
  return projectId;
}

async function nextBusinessNumber(
  transaction: Transaction,
  seriesCode: "ENQ" | "QUOTE",
  actorId: number,
): Promise<string> {
  const fyResult = await transaction.request().query<{ FaYear: string }>(`
    DECLARE @Year int = YEAR(GETDATE());
    DECLARE @StartYear int = @Year - CASE WHEN MONTH(GETDATE()) < 4 THEN 1 ELSE 0 END;
    SELECT RIGHT(CONVERT(varchar(4), @StartYear), 2)
      + '-' + RIGHT(CONVERT(varchar(4), @StartYear + 1), 2) AS [FaYear]
  `);
  const faYear = fyResult.recordset[0]?.FaYear;
  if (!faYear) throw new ApiError(503, "The financial-year number series is unavailable.");

  const format = seriesCode === "ENQ" ? "ENQ/{FY}/{0000}" : "QT/{FY}/{0000}";
  await transaction
    .request()
    .input("SeriesCode", sql.NVarChar(40), seriesCode)
    .input("FaYear", sql.NVarChar(12), faYear)
    .input("FormatStr", sql.NVarChar(100), format)
    .input("UserId", sql.BigInt, actorId)
    .input("Now", sql.DateTime2(3), new Date())
    .query(`
      IF NOT EXISTS (
        SELECT 1 FROM [mkt].[PRB_NumberSeries] WITH (UPDLOCK, HOLDLOCK)
        WHERE [ClientCode] = N'DEFAULT'
          AND [SeriesCode] = @SeriesCode AND [FaYear] = @FaYear
      )
      BEGIN
        INSERT INTO [mkt].[PRB_NumberSeries]
          ([ClientCode], [SeriesCode], [FaYear], [LastNo], [FormatStr],
           [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
        VALUES
          (N'DEFAULT', @SeriesCode, @FaYear, 0, @FormatStr,
           @UserId, @UserId, @Now, @Now)
      END
    `);
  const result = await transaction
    .request()
    .input("SeriesCode", sql.NVarChar(40), seriesCode)
    .input("FaYear", sql.NVarChar(12), faYear)
    .input("UserId", sql.BigInt, actorId)
    .query<{ LastNo: number | string; FormatStr: string }>(`
      UPDATE [mkt].[PRB_NumberSeries] WITH (UPDLOCK, ROWLOCK)
      SET [LastNo] = [LastNo] + 1, [ModifiedDate] = SYSUTCDATETIME(), [fkUserID] = @UserId
      OUTPUT INSERTED.[LastNo], INSERTED.[FormatStr]
      WHERE [ClientCode] = N'DEFAULT'
        AND [SeriesCode] = @SeriesCode AND [FaYear] = @FaYear
    `);
  const row = result.recordset[0];
  if (!row) throw new ApiError(503, `The ${seriesCode} number series could not be advanced.`);
  const number = String(Number(row.LastNo));
  return row.FormatStr.replace("{FY}", faYear).replace(/\{(0+)\}/g, (_match, zeros: string) =>
    number.padStart(zeros.length, "0"),
  );
}

async function saveEnquiry(
  transaction: Transaction,
  actorId: number,
  input: EnquiryInput,
  isAdmin: boolean,
  companyId: number,
): Promise<number> {
  const webClientId = input.fkCustId < 0;
  if (webClientId) await assertWebClientStorageInstalled();
  const customer = await transaction
    .request()
    .input("CustId", sql.BigInt, input.fkCustId)
    .input("ActorId", sql.BigInt, actorId)
    .input("IsAdmin", sql.Char(1), isAdmin ? "Y" : "N")
    .query<{ CustId: number }>(webClientId ? `
      SELECT [WebClientId] AS [CustId]
      FROM [mkt].[PRB_WebClient] WITH (UPDLOCK, HOLDLOCK)
      WHERE [WebClientId] = @CustId AND [Active] = 'Y'
        AND (@IsAdmin = 'Y' OR [fkUserIDO] = @ActorId)
    ` : `
      SELECT [pkCustID] AS [CustId]
      FROM [dbo].[mCustomer] WITH (UPDLOCK, HOLDLOCK)
      WHERE [pkCustID] = @CustId AND [Active] = 'Y'
        AND (@IsAdmin = 'Y' OR [fkUserIDO] = @ActorId)
    `);
  if (!customer.recordset[0]) {
    throw new ApiError(400, "Select an active client for the enquiry.");
  }
  if (input.fkContId > 0 || input.fkContId <= -2) {
    const webContactId = input.fkContId < 0;
    if (webContactId !== webClientId) {
      throw new ApiError(400, "Select a contact from the same client store.");
    }
    const contact = await transaction
      .request()
      .input("CustId", sql.BigInt, input.fkCustId)
      .input("ContId", sql.BigInt, input.fkContId)
      .query<{ ContactId: number }>(webContactId ? `
        SELECT contact.[WebContactId] AS [ContactId]
        FROM [mkt].[PRB_WebClientContact] AS link
        INNER JOIN [mkt].[PRB_WebContact] AS contact
          ON contact.[WebContactId] = link.[fkWebContactId]
        WHERE link.[fkWebClientId] = @CustId AND link.[fkWebContactId] = @ContId
          AND contact.[Active] = 'Y'
      ` : `
        SELECT contact.[pkContID] AS [ContactId]
        FROM [dbo].[mCustomer_Contact] AS link
        INNER JOIN [dbo].[mContact] AS contact
          ON contact.[pkContID] = link.[fkContId]
        WHERE link.[cpkCustId] = @CustId AND link.[fkContId] = @ContId
          AND contact.[Active] = 'Y'
      `);
    if (!contact.recordset[0]) {
      throw new ApiError(400, "Select an active contact linked to the selected client.");
    }
  }
  if (input.fkProjId !== null) await requirePreProjectStorage(transaction);
  const projectAssignmentsReady = input.fkProjId !== null
    && await projectEmployeeAssignmentsInstalled();
  const managedUsers = await webUserManagementInstalled();
  const owner = await transaction
    .request()
    .input("UserId", sql.BigInt, input.fkOwnerUserId)
    .input("ActorId", sql.BigInt, actorId)
    .input("ProjectId", sql.BigInt, input.fkProjId)
    .input("IsAdmin", sql.Char(1), isAdmin ? "Y" : "N")
    .query<{ UserId: number }>(managedUsers ? `
      SELECT WebUserId AS UserId FROM mkt.PRB_WebUser
      WHERE WebUserId = @UserId AND ActiveFlg = 'Y'
        AND (
          MarketingFlg = 'Y'
          OR WebUserId = @ActorId
          OR EXISTS (
            SELECT 1
            FROM mkt.PRB_PreProjectEmployee AS assignment
            INNER JOIN mkt.Employee AS employee
              ON employee.WebUserId=assignment.fkEmployeeWebUserId
                AND employee.ArchivedFlg='N'
            WHERE assignment.fkProjId=@ProjectId
              AND assignment.fkEmployeeWebUserId=@UserId
          )
          OR (
            @IsAdmin='Y'
            AND @ProjectId IS NOT NULL
            AND EXISTS (
              SELECT 1
              FROM mkt.Employee AS employee
              WHERE employee.WebUserId=@UserId
                AND employee.OwnerAdminUserId=@ActorId
                AND employee.ArchivedFlg='N'
            )
          )
          ${projectAssignmentsReady ? `OR EXISTS (
            SELECT 1
            FROM mkt.PRB_ProjectEmployee AS assignment
            INNER JOIN mkt.Employee AS employee
              ON employee.WebUserId=assignment.fkEmployeeWebUserId
                AND employee.ArchivedFlg='N'
            WHERE assignment.fkProjId=@ProjectId
              AND assignment.fkEmployeeWebUserId=@UserId
          )` : ""}
        )
    ` : `
      SELECT [pkUserId] AS [UserId]
      FROM [dbo].[mUser]
      WHERE [pkUserId] = @UserId AND [Active] = 'Y'
        AND ([AdminFlg] <> 'Y' OR [pkUserId] = @ActorId)
    `);
  if (!owner.recordset[0]) {
    throw new ApiError(400, "Select an active PRISM user to own the enquiry.");
  }

  const isNew = input.EnquiryId <= 0;
  const enquiryId = isNew ? await nextPrbId(transaction, "Enquiry") : input.EnquiryId;
  const current = await transaction
    .request()
    .input("EnquiryId", sql.BigInt, enquiryId)
    .query<SqlRow>(`
      SELECT [fkCustId], [fkContId], [EnqNo], [EnqDate], [Source], [Requirement],
             [ExpectedValue], [ExpectedStartDate], [Stage], [PrevStage], [OutcomeFlg],
             [fkOwnerUserId], [NextFollowUpDate], [FollowUpNote], [LostReason],
             [LostNotes], [HoldResumeDate], [HoldNote], [fkProjId], [UnreadFlg]
      FROM [mkt].[PRB_Enquiry] WITH (UPDLOCK, HOLDLOCK)
      WHERE [pkEnquiryId] = @EnquiryId
    `);
  if (isNew && current.recordset.length > 0) {
    throw new ApiError(409, "The generated PRB_ enquiry ID is already in use.");
  }
  if (!isNew && !current.recordset[0]) {
    throw new ApiError(404, "The requested enquiry no longer exists.");
  }
  const oldEnquiry = current.recordset[0];
  if (isNew && input.fkProjId === null) {
    throw new ApiError(400, "Select a web pre-project for the enquiry.");
  }
  const alreadyConvertedProject = !isNew
    && oldEnquiry?.["Stage"] === "Won"
    && Number(oldEnquiry?.["fkProjId"]) === input.fkProjId;
  let needsProjectEmployeeAssignment = false;
  if (input.fkProjId !== null && !alreadyConvertedProject) {
    await requirePreProjectStorage(transaction);
    const selectedProject = await transaction.request()
      .input("ProjectId", sql.BigInt, input.fkProjId)
      .input("CustId", sql.BigInt, input.fkCustId)
      .input("ActorId", sql.BigInt, actorId)
      .input("OwnerUserId", sql.BigInt, input.fkOwnerUserId)
      .input("IsAdmin", sql.Char(1), isAdmin ? "Y" : "N")
      .input("EnquiryId", sql.BigInt, enquiryId)
      .query<{ ProjectId: number; ProjectContactId: number; AssignedEmployeeUserId: number | null }>(`
        SELECT project.ProjectId, project.fkContId AS ProjectContactId,
               assignment.fkEmployeeWebUserId AS AssignedEmployeeUserId
        FROM mkt.PRB_PreProject AS project WITH (UPDLOCK, HOLDLOCK)
        INNER JOIN mkt.PRB_ProjectMkt AS marketing WITH (UPDLOCK, HOLDLOCK)
          ON marketing.fkProjId=project.ProjectId
        LEFT JOIN mkt.PRB_PreProjectEmployee AS assignment WITH (UPDLOCK, HOLDLOCK)
          ON assignment.fkProjId=project.ProjectId
        WHERE project.ProjectId=@ProjectId
          AND project.fkCustId=@CustId
          AND project.Active='Y'
          AND marketing.MktStatus=N'Discussion'
          AND (marketing.fkEnquiryId IS NULL OR marketing.fkEnquiryId=@EnquiryId)
          AND (
            assignment.fkEmployeeWebUserId=@OwnerUserId
            OR (
              assignment.fkProjId IS NULL
              AND @IsAdmin='Y'
              AND EXISTS (
                SELECT 1
                FROM mkt.Employee AS employee
                INNER JOIN mkt.PRB_WebUser AS webUser
                  ON webUser.WebUserId=employee.WebUserId AND webUser.ActiveFlg='Y'
                WHERE employee.WebUserId=@OwnerUserId
                  AND employee.OwnerAdminUserId=@ActorId
                  AND employee.ArchivedFlg='N'
              )
            )
          )
          AND (
            @IsAdmin='Y'
            OR (
              EXISTS (
                SELECT 1 FROM mkt.Employee
                WHERE WebUserId=@ActorId AND ArchivedFlg='N'
              )
              AND EXISTS (
                SELECT 1 FROM mkt.PRB_PreProjectEmployee AS assignment
                WHERE assignment.fkProjId=project.ProjectId
                  AND assignment.fkEmployeeWebUserId=@ActorId
              )
            )
            OR (
              NOT EXISTS (
                SELECT 1 FROM mkt.Employee
                WHERE WebUserId=@ActorId AND ArchivedFlg='N'
              )
              AND (
                project.fkUserIDO=@ActorId
                OR EXISTS (
                  SELECT 1 FROM mkt.PRB_PreProjectEmployee AS assignment
                  WHERE assignment.fkProjId=project.ProjectId
                    AND assignment.fkEmployeeWebUserId=@ActorId
                )
              )
            )
          )
      `);
    if (!selectedProject.recordset.length) {
      throw new ApiError(400, "Select an available pre-project for this customer.");
    }
    const projectContactId = Number(selectedProject.recordset[0].ProjectContactId);
    if (!projectContactId || projectContactId === -1 || projectContactId !== input.fkContId) {
      throw new ApiError(400, "Select the active contact assigned to this project.");
    }
    needsProjectEmployeeAssignment = selectedProject.recordset[0].AssignedEmployeeUserId === null;
    if (needsProjectEmployeeAssignment && !isAdmin) {
      throw new ApiError(403, "Only a Management user (Admin) can assign a Project In-charge employee.");
    }
  }
  if (input.Stage === "Won" && oldEnquiry?.Stage !== "Won") {
    throw new ApiError(409, "Submit the project conversion form to mark an enquiry Won.");
  }
  const enqNo = isNew
    ? await nextBusinessNumber(transaction, "ENQ", actorId)
    : String(oldEnquiry!["EnqNo"]);
  const now = new Date();
  const outcome =
    input.Stage === "Won" || input.Stage === "Lost" ? input.Stage : null;

  const request = transaction
    .request()
    .input("EnquiryId", sql.BigInt, enquiryId)
    .input("CompanyId", sql.BigInt, companyId)
    .input("CustId", sql.BigInt, input.fkCustId)
    .input(
      "ContId",
      sql.BigInt,
      input.fkContId > 0 || input.fkContId <= -2 ? input.fkContId : null,
    )
    .input("EnqNo", sql.NVarChar(40), enqNo)
    .input("EnqDate", sql.DateTime2(3), now)
    .input("Source", sql.NVarChar(40), input.Source.trim())
    .input("Requirement", sql.NVarChar(sql.MAX), input.Requirement.trim())
    .input("ExpectedValue", sql.Decimal(18, 2), input.ExpectedValue)
    .input("ExpectedStartDate", sql.Date, input.ExpectedStartDate)
    .input("Stage", sql.NVarChar(40), input.Stage.trim())
    .input("PrevStage", sql.NVarChar(40), input.PrevStage)
    .input("OutcomeFlg", sql.NVarChar(12), outcome)
    .input("OwnerUserId", sql.BigInt, input.fkOwnerUserId)
    .input("NextFollowUpDate", sql.DateTime2(3), input.NextFollowUpDate)
    .input("FollowUpNote", sql.NVarChar(2000), input.FollowUpNote.trim())
    .input("LostReason", sql.NVarChar(100), input.LostReason.trim())
    .input("LostNotes", sql.NVarChar(2000), input.LostNotes.trim())
    .input("HoldResumeDate", sql.DateTime2(3), input.HoldResumeDate)
    .input("HoldNote", sql.NVarChar(2000), input.HoldNote.trim())
    .input("ProjectId", sql.BigInt, input.fkProjId)
    .input("UnreadFlg", sql.VarChar(2), input.UnreadFlg)
    .input("UserId", sql.BigInt, actorId)
    .input("Now", sql.DateTime2(3), now);

  if (isNew) {
    await request.query(`
      INSERT INTO [mkt].[PRB_Enquiry]
        ([pkEnquiryId], [fkCompId], [fkCustId], [fkContId], [EnqNo], [EnqDate], [Source],
         [Requirement], [ExpectedValue], [ExpectedStartDate], [Stage], [PrevStage],
         [OutcomeFlg], [fkOwnerUserId], [NextFollowUpDate], [FollowUpNote], [LostReason], [LostNotes],
         [HoldResumeDate], [HoldNote], [fkProjId], [UnreadFlg], [LastActivityDate],
         [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
      VALUES
        (@EnquiryId, @CompanyId, @CustId, @ContId, @EnqNo, @EnqDate, @Source, @Requirement,
         @ExpectedValue, @ExpectedStartDate, @Stage, @PrevStage, @OutcomeFlg, @OwnerUserId,
         @NextFollowUpDate, @FollowUpNote, @LostReason, @LostNotes, @HoldResumeDate,
         @HoldNote, @ProjectId, @UnreadFlg, @Now, @UserId, @UserId, @Now, @Now)
    `);
  } else {
    await request.query(`
      UPDATE [mkt].[PRB_Enquiry]
      SET [fkCustId] = @CustId, [fkContId] = @ContId, [Source] = @Source,
          [Requirement] = @Requirement, [ExpectedValue] = @ExpectedValue,
          [ExpectedStartDate] = @ExpectedStartDate, [Stage] = @Stage,
          [PrevStage] = @PrevStage, [OutcomeFlg] = @OutcomeFlg,
          [fkOwnerUserId] = @OwnerUserId,
          [NextFollowUpDate] = @NextFollowUpDate, [FollowUpNote] = @FollowUpNote,
          [LostReason] = @LostReason, [LostNotes] = @LostNotes,
          [HoldResumeDate] = @HoldResumeDate, [HoldNote] = @HoldNote,
          [fkProjId] = @ProjectId, [UnreadFlg] = @UnreadFlg,
          [LastActivityDate] = @Now, [fkUserID] = @UserId, [ModifiedDate] = @Now
      WHERE [pkEnquiryId] = @EnquiryId
    `);
  }

  if (needsProjectEmployeeAssignment && input.fkProjId !== null) {
    await transaction.request()
      .input("ProjectId", sql.BigInt, input.fkProjId)
      .input("EmployeeUserId", sql.BigInt, input.fkOwnerUserId)
      .input("AdminUserId", sql.BigInt, actorId)
      .input("Now", sql.DateTime2(3), now)
      .query(`
        INSERT INTO mkt.PRB_PreProjectEmployee
          (fkProjId, fkEmployeeWebUserId, fkAssignedByAdminUserId, CreatedAt, ModifiedAt)
        VALUES (@ProjectId, @EmployeeUserId, @AdminUserId, @Now, @Now)
      `);
    await insertPrbAudit(transaction, {
      userId: actorId,
      tableName: "mkt.PRB_PreProjectEmployee",
      recordId: String(input.fkProjId),
      action: "INSERT",
      entityType: "projects",
      summary: `Assigned employee to pre-project ${input.fkProjId}`,
      newValue: JSON.stringify({ fkEmployeeWebUserId: input.fkOwnerUserId }),
    });
  }

  if (isNew && input.fkProjId !== null) {
    const linkedProject = await transaction.request()
      .input("ProjectId", sql.BigInt, input.fkProjId)
      .input("EnquiryId", sql.BigInt, enquiryId)
      .input("UserId", sql.BigInt, actorId)
      .input("Now", sql.DateTime2(3), now)
      .query<{ ProjectId: number }>(`
        UPDATE mkt.PRB_ProjectMkt
        SET fkEnquiryId=@EnquiryId, fkUserID=@UserId, ModifiedDate=@Now
        OUTPUT INSERTED.fkProjId AS ProjectId
        WHERE fkProjId=@ProjectId AND fkEnquiryId IS NULL
          AND MktStatus=N'Discussion'
      `);
    if (!linkedProject.recordset.length) {
      throw new ApiError(409, "The selected pre-project is already linked to another enquiry.");
    }
    await insertPrbAudit(transaction, {
      userId: actorId,
      tableName: "mkt.PRB_ProjectMkt",
      recordId: String(input.fkProjId),
      action: "UPDATE",
      entityType: "projects",
      summary: `Linked pre-project to enquiry ${enqNo}`,
      newValue: JSON.stringify({ fkEnquiryId: enquiryId }),
    });
  }

  await insertPrbAudit(transaction, {
    userId: actorId,
    tableName: "mkt.PRB_Enquiry",
    recordId: String(enquiryId),
    action: isNew ? "INSERT" : "UPDATE",
    entityType: "enquiries",
    recordLabel: enqNo,
    oldRecordLabel: oldEnquiry ? String(oldEnquiry["EnqNo"] ?? enqNo) : undefined,
    oldValue: oldEnquiry ? JSON.stringify(oldEnquiry) : null,
    newValue: JSON.stringify({
      fkCustId: input.fkCustId,
      fkContId: input.fkContId > 0 || input.fkContId <= -2 ? input.fkContId : null,
      EnqNo: enqNo,
      EnqDate: oldEnquiry?.["EnqDate"] ?? now,
      Source: input.Source.trim(),
      Requirement: input.Requirement.trim(),
      ExpectedValue: input.ExpectedValue,
      ExpectedStartDate: input.ExpectedStartDate,
      Stage: input.Stage.trim(),
      PrevStage: input.PrevStage,
      OutcomeFlg: outcome,
      fkOwnerUserId: input.fkOwnerUserId,
      NextFollowUpDate: input.NextFollowUpDate,
      FollowUpNote: input.FollowUpNote.trim(),
      LostReason: input.LostReason.trim(),
      LostNotes: input.LostNotes.trim(),
      HoldResumeDate: input.HoldResumeDate,
      HoldNote: input.HoldNote.trim(),
      fkProjId: input.fkProjId,
      UnreadFlg: input.UnreadFlg,
    }),
  });
  if (isNew) {
    await appendInteraction(transaction, actorId, {
      fkEnquiryId: enquiryId,
      Kind: "system",
      Direction: null,
      Channel: null,
      InteractionType: null,
      Subject: "Enquiry created",
      Body: `Enquiry ${enqNo} created from ${input.Source.trim()}`,
      Attachments: [],
      DeliveryStatus: null,
      fkQuoteId: null,
      fkCorrectsId: null,
      RateAsked: null,
      RateOffered: null,
      DiscReqAmt: null,
      DiscReqPct: null,
      DiscApprAmt: null,
      DiscApprPct: null,
      Reason: null,
      NegApprovalStatus: null,
      CallDurationMin: null,
      CallOutcome: null,
    });
  }
  return enquiryId;
}

async function appendInteraction(
  transaction: Transaction,
  actorId: number,
  input: InteractionInput,
): Promise<number> {
  const parent = await transaction
    .request()
    .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
    .query<{ EnquiryId: number }>(`
      SELECT [pkEnquiryId] AS [EnquiryId]
      FROM [mkt].[PRB_Enquiry] WITH (UPDLOCK, HOLDLOCK)
      WHERE [pkEnquiryId] = @EnquiryId
    `);
  if (!parent.recordset[0]) {
    throw new ApiError(404, "The enquiry no longer exists.");
  }

  const attachmentJson = JSON.stringify(input.Attachments);
  if (Buffer.byteLength(attachmentJson, "utf8") > 6 * 1024 * 1024) {
    throw new ApiError(
      413,
      "These attachments are too large to store in PRISM. Use smaller files.",
    );
  }
  const interactionId = await nextPrbId(transaction, "Interaction");
  const sequenceResult = await transaction
    .request()
    .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
    .query<{ NextSequence: number }>(`
      SELECT COALESCE(MAX([cpkSrno]), 0) + 1 AS [NextSequence]
      FROM [mkt].[PRB_EnquiryInteraction] WITH (UPDLOCK, HOLDLOCK)
      WHERE [fkEnquiryId] = @EnquiryId
    `);
  const sequence = Number(sequenceResult.recordset[0]?.NextSequence ?? 1);
  const now = new Date();

  await transaction
    .request()
    .input("InteractionId", sql.BigInt, interactionId)
    .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
    .input("Sequence", sql.Int, sequence)
    .input("Kind", sql.NVarChar(24), input.Kind)
    .input("Direction", sql.NVarChar(32), input.Direction)
    .input("Channel", sql.NVarChar(24), input.Channel)
    .input("InteractionType", sql.NVarChar(40), input.InteractionType)
    .input("Subject", sql.NVarChar(500), input.Subject.trim())
    .input("Body", sql.NVarChar(sql.MAX), input.Body)
    .input("AttachmentsJson", sql.NVarChar(sql.MAX), attachmentJson)
    .input("UserId", sql.BigInt, actorId)
    .input("Now", sql.DateTime2(3), now)
    .input("DeliveryStatus", sql.NVarChar(24), input.DeliveryStatus)
    .input("QuoteId", sql.BigInt, input.fkQuoteId)
    .input("CorrectsId", sql.BigInt, input.fkCorrectsId)
    .input("RateAsked", sql.Decimal(18, 2), input.RateAsked ?? null)
    .input("RateOffered", sql.Decimal(18, 2), input.RateOffered ?? null)
    .input("DiscReqAmt", sql.Decimal(18, 2), input.DiscReqAmt ?? null)
    .input("DiscReqPct", sql.Decimal(9, 4), input.DiscReqPct ?? null)
    .input("DiscApprAmt", sql.Decimal(18, 2), input.DiscApprAmt ?? null)
    .input("DiscApprPct", sql.Decimal(9, 4), input.DiscApprPct ?? null)
    .input("Reason", sql.NVarChar(2000), input.Reason ?? null)
    .input("NegApprovalStatus", sql.NVarChar(24), input.NegApprovalStatus ?? null)
    .input("CallDurationMin", sql.Int, input.CallDurationMin ?? null)
    .input("CallOutcome", sql.NVarChar(100), input.CallOutcome ?? null)
    .query(`
      INSERT INTO [mkt].[PRB_EnquiryInteraction]
        ([pkInteractionId], [fkEnquiryId], [cpkSrno], [Kind], [Direction], [Channel],
         [InteractionType], [Subject], [Body], [AttachmentsJson], [fkInteractionUserId],
         [InteractionDate], [DeliveryStatus], [fkQuoteId], [fkCorrectsId],
         [CorrectedFlg], [RateAsked], [RateOffered], [DiscReqAmt], [DiscReqPct],
         [DiscApprAmt], [DiscApprPct], [NegotiationReason], [NegApprovalStatus],
         [CallDurationMin], [CallOutcome], [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
      VALUES
        (@InteractionId, @EnquiryId, @Sequence, @Kind, @Direction, @Channel,
         @InteractionType, @Subject, @Body, @AttachmentsJson, @UserId, @Now,
         @DeliveryStatus, @QuoteId, @CorrectsId, 'N', @RateAsked, @RateOffered,
         @DiscReqAmt, @DiscReqPct, @DiscApprAmt, @DiscApprPct, @Reason,
         @NegApprovalStatus, @CallDurationMin, @CallOutcome, @UserId, @UserId, @Now, @Now)
    `);

  await transaction
    .request()
    .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
    .input("UserId", sql.BigInt, actorId)
    .input("Now", sql.DateTime2(3), now)
    .query(`
      UPDATE [mkt].[PRB_Enquiry]
      SET [LastActivityDate] = @Now, [fkUserID] = @UserId, [ModifiedDate] = @Now
      WHERE [pkEnquiryId] = @EnquiryId
    `);

  await insertPrbAudit(transaction, {
    userId: actorId,
    tableName: "mkt.PRB_EnquiryInteraction",
    recordId: String(interactionId),
    action: "INSERT",
    entityType: "interactions",
    recordLabel: input.Subject.trim() || `Interaction ${interactionId}`,
    summary: `Logged ${input.Kind} on enquiry ${input.fkEnquiryId}`,
    newValue: JSON.stringify({
      EnquiryId: input.fkEnquiryId,
      Kind: input.Kind,
      Direction: input.Direction,
      Channel: input.Channel,
      InteractionType: input.InteractionType,
      Subject: input.Subject,
      Body: input.Body,
      Attachments: input.Attachments.map(({ FileId, FileName, FileSize, FileType }) => ({
        FileId, FileName, FileSize, FileType,
      })),
      fkQuoteId: input.fkQuoteId,
      fkCorrectsId: input.fkCorrectsId,
      RateAsked: input.RateAsked,
      RateOffered: input.RateOffered,
      DiscReqAmt: input.DiscReqAmt,
      DiscReqPct: input.DiscReqPct,
      DiscApprAmt: input.DiscApprAmt,
      DiscApprPct: input.DiscApprPct,
      Reason: input.Reason,
      NegApprovalStatus: input.NegApprovalStatus,
      CallDurationMin: input.CallDurationMin,
      CallOutcome: input.CallOutcome,
    }),
  });
  return interactionId;
}

async function updateInteractionStatus(
  transaction: Transaction,
  actorId: number,
  interactionId: number,
  field: "DeliveryStatus" | "NegApprovalStatus",
  value: string,
): Promise<number> {
  const result = await transaction
    .request()
    .input("InteractionId", sql.BigInt, interactionId)
    .query<{ EnquiryId: number; CurrentValue: string | null }>(`
      SELECT [fkEnquiryId] AS [EnquiryId], [${field}] AS [CurrentValue]
      FROM [mkt].[PRB_EnquiryInteraction] WITH (UPDLOCK, HOLDLOCK)
      WHERE [pkInteractionId] = @InteractionId
    `);
  const row = result.recordset[0];
  if (!row) throw new ApiError(404, "The interaction no longer exists.");
  await transaction
    .request()
    .input("InteractionId", sql.BigInt, interactionId)
    .input("Value", sql.NVarChar(24), value)
    .input("UserId", sql.BigInt, actorId)
    .input("Now", sql.DateTime2(3), new Date())
    .query(`
      UPDATE [mkt].[PRB_EnquiryInteraction]
      SET [${field}] = @Value, [fkUserID] = @UserId, [ModifiedDate] = @Now
      WHERE [pkInteractionId] = @InteractionId
    `);
  await insertPrbAudit(transaction, {
    userId: actorId,
    tableName: "mkt.PRB_EnquiryInteraction",
    recordId: String(interactionId),
    action: "UPDATE",
    entityType: "interactions",
    recordLabel: `Interaction ${interactionId}`,
    summary: `Updated ${field} on interaction ${interactionId}`,
    oldValue: JSON.stringify({ [field]: row.CurrentValue }),
    newValue: JSON.stringify({ [field]: value }),
  });
  return Number(row.EnquiryId);
}

async function saveQuote(
  transaction: Transaction,
  actorId: number,
  input: QuoteInput,
  companyId: number,
): Promise<number> {
  const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
  const internalRemarksSchema = await transaction.request().query<{ installed: number }>(`
    SELECT CASE WHEN COL_LENGTH(N'mkt.PRB_QuoteMain', N'InternalRemarks') IS NULL THEN 0 ELSE 1 END AS installed
  `);
  if (internalRemarksSchema.recordset[0]?.installed !== 1) {
    throw new ApiError(409, "Internal quotation remarks are not enabled yet. Ask your PRISM database administrator to run migration 014_prb_quote_internal_remarks.sql.");
  }
  const carryForwardSchema = await transaction.request().query<{ deferredInstalled: number; creditInstalled: number }>(`
    SELECT
      CASE WHEN COL_LENGTH(N'mkt.PRB_QuoteMain', N'DiscountDeferredFlg') IS NULL THEN 0 ELSE 1 END AS deferredInstalled,
      CASE WHEN COL_LENGTH(N'mkt.PRB_QuoteMain', N'CreditAppliedAmt') IS NULL THEN 0 ELSE 1 END AS creditInstalled
  `);
  if (carryForwardSchema.recordset[0]?.deferredInstalled !== 1 || carryForwardSchema.recordset[0]?.creditInstalled !== 1) {
    throw new ApiError(409, "Quote carry-forward is not enabled yet. Ask your PRISM database administrator to review and run migration 010_prb_quote_carryforward_credit.sql.");
  }
  const gstSchema = await transaction.request().query<{ installed: number }>(`
    SELECT CASE WHEN COL_LENGTH(N'mkt.PRB_QuoteMain', N'GstTreatment') IS NOT NULL
      AND COL_LENGTH(N'mkt.PRB_QuoteMain', N'GstRate') IS NOT NULL THEN 1 ELSE 0 END AS installed
  `);
  if (gstSchema.recordset[0]?.installed !== 1) {
    throw new ApiError(409, "Quotation GST is not enabled. Ask your database administrator to review and run migration 011.");
  }
  if (input.DiscountDeferredFlg !== "Y" && input.DiscountDeferredFlg !== "N") {
    throw new ApiError(400, "Choose whether this quote discount applies now or to the next project.");
  }
  if (input.DiscountDeferredFlg === "Y" && input.DiscountAdjustFlg !== "Y") {
    throw new ApiError(400, "A deferred quote discount must be marked to adjust in the next project.");
  }
  const lineDiscountTotal = money(input.Lines.reduce((sum, line) => {
    const amount = Number(line.Amount);
    const discount = Number(line.LineDiscountAmt);
    if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(discount) || discount < 0 || discount > amount) {
      throw new ApiError(400, "Each service discount must be between ₹0 and that service amount.");
    }
    return sum + discount;
  }, 0));
  const calculatedSubTotal = money(input.Lines.reduce((sum, line) => sum + Number(line.Amount), 0));
  const globalDiscount = Number(input.DiscountAmt);
  if (!Number.isFinite(globalDiscount) || globalDiscount < 0 || globalDiscount > calculatedSubTotal - lineDiscountTotal) {
    throw new ApiError(400, "The quote discount cannot exceed the remaining amount after service discounts.");
  }
  const appliedQuoteDiscount = input.DiscountDeferredFlg === "Y" ? 0 : globalDiscount;
  const lineDiscountSchema = await transaction.request().query<{ installed: number }>(`
    SELECT CASE WHEN COL_LENGTH(N'mkt.PRB_QuoteDet', N'LineDiscountAmt') IS NULL THEN 0 ELSE 1 END AS installed
  `);
  const lineDiscountColumnInstalled = lineDiscountSchema.recordset[0]?.installed === 1;
  if (!lineDiscountColumnInstalled && lineDiscountTotal > 0) {
    throw new ApiError(409, "Per-service discounts are not enabled yet. Ask your PRISM database administrator to run migration 009_prb_quote_line_discounts.sql.");
  }
  for (const line of input.Lines) {
    await addLookup(transaction, actorId, "AccServiceType", line.AccServiceType);
  }
  const enquiry = await transaction
    .request()
    .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
    .query<{ EnquiryId: number; EnqNo: string; CustId: number }>(`
      SELECT [pkEnquiryId] AS [EnquiryId], [EnqNo], [fkCustId] AS [CustId]
      FROM [mkt].[PRB_Enquiry] WITH (UPDLOCK, HOLDLOCK)
      WHERE [pkEnquiryId] = @EnquiryId
    `);
  if (!enquiry.recordset[0]) throw new ApiError(404, "The enquiry no longer exists.");
  const enquiryNo = String(enquiry.recordset[0].EnqNo);
  let gstTreatment: "INTRA" | "INTER" | "NONE";
  let gstRate = 18;
  if (input.QuoteId > 0) {
    const storedTax = await transaction.request().input("QuoteId", sql.BigInt, input.QuoteId)
      .query<{ GstTreatment: string; GstRate: number }>(
        "SELECT GstTreatment, GstRate FROM mkt.PRB_QuoteMain WHERE pkQuoteId = @QuoteId",
      );
    const record = storedTax.recordset[0];
    if (!record || !["INTRA", "INTER", "NONE"].includes(record.GstTreatment)) {
      throw new ApiError(409, "The saved quote's GST treatment is unavailable.");
    }
    gstTreatment = record.GstTreatment as typeof gstTreatment;
    gstRate = Number(record.GstRate);
  } else {
    const company = await transaction.request().input("companyId", sql.BigInt, companyId).query<{ CompGstNo: string | null }>(
      "SELECT CompGstNo FROM dbo.mCompany WHERE pkCompId=@companyId",
    );
    if (company.recordset.length !== 1) {
      throw new ApiError(409, "The selected company's GST details could not be found.");
    }
    const companyGst = String(company.recordset[0].CompGstNo ?? "").trim().toUpperCase();
    const clientId = Number(enquiry.recordset[0].CustId);
    let client = await transaction.request().input("CustId", sql.BigInt, clientId)
      .query<{ GstNum: string | null }>("SELECT GstNum FROM dbo.mCustomer WHERE pkCustID = @CustId");
    if (!client.recordset.length) {
      client = await transaction.request().input("CustId", sql.BigInt, clientId)
        .query<{ GstNum: string | null }>("SELECT GstNum FROM mkt.PRB_WebClient WHERE WebClientId = @CustId");
    }
    if (client.recordset.length !== 1) throw new ApiError(409, "The client's GST details could not be found.");
    const clientGst = String(client.recordset[0].GstNum ?? "").trim().toUpperCase();
    if ((companyGst && !/^\d{2}/.test(companyGst)) || (companyGst && clientGst && !/^\d{2}/.test(clientGst))) {
      throw new ApiError(400, "Company and client GST numbers must start with a valid two-digit state code.");
    }
    gstTreatment = !companyGst ? "NONE" : clientGst && clientGst.slice(0, 2) !== companyGst.slice(0, 2) ? "INTER" : "INTRA";
    gstRate = gstTreatment === "NONE" ? 0 : 18;
  }
  const companiesReady = await companyIsolationInstalled();
  const availableCreditResult = await transaction.request()
    .input("CustId", sql.BigInt, Number(enquiry.recordset[0].CustId))
    .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
    .input("CompanyId", sql.BigInt, companyId)
    .query<{ Available: number | string | null }>(`
      SELECT COALESCE(SUM(CASE WHEN pm.DiscountToAdjust > pm.DiscountAdjusted
        THEN pm.DiscountToAdjust - pm.DiscountAdjusted ELSE 0 END), 0) AS Available
      FROM mkt.PRB_ProjectMkt AS pm
      INNER JOIN dbo.mProject AS legacy ON legacy.pkProjId = pm.fkProjId
      WHERE legacy.fkCustId = @CustId
        AND (pm.fkEnquiryId IS NULL OR pm.fkEnquiryId <> @EnquiryId)
        ${companiesReady ? "AND EXISTS (SELECT 1 FROM mkt.PRB_CompanyRecord AS owned WHERE owned.fkCompanyId=@CompanyId AND owned.EntityType=N'project' AND owned.EntityId=pm.fkProjId)" : ""}
    `);
  const availableCredit = money(Number(availableCreditResult.recordset[0]?.Available ?? 0));
  const creditApplied = Number(input.CreditAppliedAmt);
  const maxCredit = Math.max(0, calculatedSubTotal - lineDiscountTotal - appliedQuoteDiscount);
  if (!Number.isFinite(creditApplied) || creditApplied < 0 || creditApplied > availableCredit || creditApplied > maxCredit) {
    throw new ApiError(409, "The client credit changed or exceeds this quote amount. Refresh the quote and try again.");
  }
  const taxableAmount = money(Math.max(0, calculatedSubTotal - lineDiscountTotal - appliedQuoteDiscount - creditApplied));
  const taxAmount = gstTreatment === "INTRA"
    ? 2 * money(taxableAmount * gstRate / 200)
    : gstTreatment === "INTER" ? money(taxableAmount * gstRate / 100) : 0;
  const calculatedTotal = money(taxableAmount + taxAmount);
  if ((input.GstTreatment !== undefined && input.GstTreatment !== gstTreatment)
      || (input.GstRate !== undefined && Number(input.GstRate) !== gstRate)
      || Math.abs(Number(input.TotalAmt) - calculatedTotal) > 0.009) {
    throw new ApiError(409, "Quote GST details changed. Refresh the quote and try again.");
  }

  const existingResult =
    input.QuoteId > 0
      ? await transaction
          .request()
          .input("QuoteId", sql.BigInt, input.QuoteId)
          .query<SqlRow>(`
            SELECT [pkQuoteId] AS [QuoteId], [fkEnquiryId], [QuoteNo], [VersionNo],
                   [QuoteDate], [ValidTill], [QuoteStatus], [ApprovalStatus],
                    [ScopeOfWork], [InternalRemarks], [Terms], [DiscountAmt], [DiscountAdjustFlg],
                   [DiscountDeferredFlg], [CreditAppliedAmt],
                   [SubTotal], [TotalAmt]
            FROM [mkt].[PRB_QuoteMain] WITH (UPDLOCK, HOLDLOCK)
            WHERE [pkQuoteId] = @QuoteId
          `)
      : { recordset: [] as SqlRow[] };
  let existing = existingResult.recordset[0];
  if (input.QuoteId > 0 && !existing) {
    throw new ApiError(404, "The requested quote no longer exists.");
  }

  if (!existing && input.VersionNo > 1 && input.QuoteNo.trim()) {
    const latest = await transaction
      .request()
      .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
      .input("QuoteNo", sql.NVarChar(40), input.QuoteNo.trim())
      .query<SqlRow>(`
        SELECT TOP (1) [pkQuoteId] AS [QuoteId], [fkEnquiryId], [QuoteNo], [VersionNo],
               [QuoteDate], [ValidTill], [QuoteStatus], [ApprovalStatus],
                [ScopeOfWork], [InternalRemarks], [Terms], [DiscountAmt], [DiscountAdjustFlg],
               [DiscountDeferredFlg], [CreditAppliedAmt],
               [SubTotal], [TotalAmt]
        FROM [mkt].[PRB_QuoteMain] WITH (UPDLOCK, HOLDLOCK)
        WHERE [fkEnquiryId] = @EnquiryId AND [QuoteNo] = @QuoteNo
        ORDER BY [VersionNo] DESC
      `);
    existing = latest.recordset[0];
  }
  if (!existing && input.VersionNo > 1) {
    throw new ApiError(404, "The quote being revised no longer exists.");
  }

  if (existing && Number(existing["fkEnquiryId"]) !== input.fkEnquiryId) {
    throw new ApiError(400, "The quote does not belong to this enquiry.");
  }

  let existingLines: SqlRow[] = [];
  if (existing) {
    const lineDiscountSelect = lineDiscountColumnInstalled
      ? "[LineDiscountAmt]"
      : "CAST(0 AS decimal(18,2)) AS [LineDiscountAmt]";
    const existingLinesResult = await transaction
      .request()
      .input("QuoteId", sql.BigInt, Number(existing["QuoteId"]))
      .query<SqlRow>(`
        SELECT [AccServiceType], [EstHrs], [EstMin], [Rate], [Amount],
               [AmountManualFlg], ${lineDiscountSelect}
        FROM [mkt].[PRB_QuoteDet]
        WHERE [fkQuoteId] = @QuoteId ORDER BY [cpkSrno]
      `);
    existingLines = existingLinesResult.recordset;
    const sameLines =
      existingLines.length === input.Lines.length &&
      existingLines.every((line, index) => {
        const candidate = input.Lines[index];
        return (
          candidate !== undefined &&
          String(line["AccServiceType"]) === candidate.AccServiceType &&
          Number(line["EstHrs"]) === candidate.EstHrs &&
          Number(line["EstMin"]) === candidate.EstMin &&
          Number(line["Rate"]) === candidate.Rate &&
          Number(line["Amount"]) === candidate.Amount &&
          String(line["AmountManualFlg"]) === candidate.AmountManualFlg &&
          Number(line["LineDiscountAmt"]) === candidate.LineDiscountAmt
        );
      });
    const sameContent =
      sameLines &&
      new Date(String(existing["QuoteDate"])).toISOString().slice(0, 10) ===
        input.QuoteDate.toISOString().slice(0, 10) &&
      String(existing["ScopeOfWork"]) === input.ScopeOfWork &&
       String(existing["InternalRemarks"]) === input.InternalRemarks &&
      String(existing["Terms"]) === input.Terms &&
      Number(existing["DiscountAmt"]) === input.DiscountAmt &&
      String(existing["DiscountAdjustFlg"]) === input.DiscountAdjustFlg &&
      String(existing["DiscountDeferredFlg"]) === input.DiscountDeferredFlg &&
      Number(existing["CreditAppliedAmt"]) === creditApplied &&
      Number(existing["SubTotal"]) === calculatedSubTotal &&
      Number(existing["TotalAmt"]) === calculatedTotal &&
      new Date(String(existing["ValidTill"])).toISOString().slice(0, 10) ===
        input.ValidTill.toISOString().slice(0, 10);

    if (sameContent && input.QuoteId > 0) {
      const quoteId = Number(existing["QuoteId"]);
      await transaction
        .request()
        .input("QuoteId", sql.BigInt, quoteId)
        .input("QuoteStatus", sql.NVarChar(24), input.QuoteStatus)
        .input("ApprovalStatus", sql.NVarChar(24), input.ApprovalStatus)
        .input("UserId", sql.BigInt, actorId)
        .input("Now", sql.DateTime2(3), new Date())
        .query(`
          UPDATE [mkt].[PRB_QuoteMain]
          SET [QuoteStatus] = @QuoteStatus, [ApprovalStatus] = @ApprovalStatus,
              [fkUserID] = @UserId, [ModifiedDate] = @Now
          WHERE [pkQuoteId] = @QuoteId
        `);
      await insertPrbAudit(transaction, {
        userId: actorId,
        tableName: "mkt.PRB_QuoteMain",
        recordId: String(quoteId),
        action: "UPDATE",
        entityType: "quotes",
        recordLabel: `${existing["QuoteNo"]} v${existing["VersionNo"]}`,
        summary: `Updated quote ${existing["QuoteNo"]} v${existing["VersionNo"]} status`,
        oldValue: JSON.stringify({
          QuoteStatus: existing["QuoteStatus"],
          ApprovalStatus: existing["ApprovalStatus"],
        }),
        newValue: JSON.stringify({
          QuoteStatus: input.QuoteStatus,
          ApprovalStatus: input.ApprovalStatus,
        }),
      });
      return quoteId;
    }
  }

  let quoteNo: string;
  if (existing) {
    quoteNo = String(existing["QuoteNo"]);
  } else {
    const prefix = `QT/${enquiryNo.replace(/^ENQ\//, "")}/`;
    const sequenceResult = await transaction
      .request()
      .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
      .input("Prefix", sql.NVarChar(40), prefix)
      .query<{ QuoteNo: string }>(`
        SELECT [QuoteNo]
        FROM [mkt].[PRB_QuoteMain]
        WHERE [fkEnquiryId] = @EnquiryId
          AND LEFT([QuoteNo], LEN(@Prefix)) = @Prefix
      `);
    const nextSequence = sequenceResult.recordset.reduce((max, row) => {
      const suffix = row.QuoteNo.slice(prefix.length);
      const parsed = /^\d+$/.test(suffix) ? Number(suffix) : 0;
      return Number.isSafeInteger(parsed) ? Math.max(max, parsed) : max;
    }, 0) + 1;
    quoteNo = `${prefix}${String(nextSequence).padStart(4, "0")}`;
  }
  const versionResult = await transaction
    .request()
    .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
    .input("QuoteNo", sql.NVarChar(40), quoteNo)
    .query<{ NextVersion: number }>(`
      SELECT COALESCE(MAX([VersionNo]), 0) + 1 AS [NextVersion]
      FROM [mkt].[PRB_QuoteMain] WITH (UPDLOCK, HOLDLOCK)
      WHERE [fkEnquiryId] = @EnquiryId AND [QuoteNo] = @QuoteNo
    `);
  const versionNo = Number(versionResult.recordset[0]?.NextVersion ?? 1);
  const quoteId = await nextPrbId(transaction, "Quote");
  const now = new Date();

  await transaction
    .request()
    .input("QuoteId", sql.BigInt, quoteId)
    .input("EnquiryId", sql.BigInt, input.fkEnquiryId)
    .input("QuoteNo", sql.NVarChar(40), quoteNo)
    .input("VersionNo", sql.Int, versionNo)
    .input("QuoteDate", sql.DateTime2(3), input.QuoteDate)
    .input("ValidTill", sql.Date, input.ValidTill)
    .input("QuoteStatus", sql.NVarChar(24), input.QuoteStatus)
    .input("ApprovalStatus", sql.NVarChar(24), input.ApprovalStatus)
    .input("ScopeOfWork", sql.NVarChar(sql.MAX), input.ScopeOfWork)
    .input("InternalRemarks", sql.NVarChar(sql.MAX), input.InternalRemarks)
    .input("Terms", sql.NVarChar(sql.MAX), input.Terms)
    .input("DiscountAmt", sql.Decimal(18, 2), input.DiscountAmt)
    .input("DiscountAdjustFlg", sql.VarChar(2), input.DiscountAdjustFlg)
    .input("DiscountDeferredFlg", sql.VarChar(2), input.DiscountDeferredFlg)
    .input("CreditAppliedAmt", sql.Decimal(18, 2), creditApplied)
    .input("SubTotal", sql.Decimal(18, 2), calculatedSubTotal)
    .input("TotalAmt", sql.Decimal(18, 2), calculatedTotal)
    .input("GstTreatment", sql.VarChar(16), gstTreatment)
    .input("GstRate", sql.Decimal(5, 2), gstRate)
    .input("UserId", sql.BigInt, actorId)
    .input("Now", sql.DateTime2(3), now)
    .query(`
      INSERT INTO [mkt].[PRB_QuoteMain]
        ([pkQuoteId], [fkEnquiryId], [QuoteNo], [VersionNo], [QuoteDate], [ValidTill],
         [QuoteStatus], [ApprovalStatus], [ScopeOfWork], [InternalRemarks], [Terms], [DiscountAmt],
         [DiscountAdjustFlg], [DiscountDeferredFlg], [CreditAppliedAmt], [SubTotal], [TotalAmt], [GstTreatment], [GstRate], [fkUserIDO], [fkUserID],
         [CreateDate], [ModifiedDate])
      VALUES
        (@QuoteId, @EnquiryId, @QuoteNo, @VersionNo, @QuoteDate, @ValidTill,
         @QuoteStatus, @ApprovalStatus, @ScopeOfWork, @InternalRemarks, @Terms, @DiscountAmt,
         @DiscountAdjustFlg, @DiscountDeferredFlg, @CreditAppliedAmt, @SubTotal, @TotalAmt, @GstTreatment, @GstRate, @UserId, @UserId, @Now, @Now)
    `);
  for (const [index, line] of input.Lines.entries()) {
    const lineInsert = transaction
      .request()
      .input("QuoteId", sql.BigInt, quoteId)
      .input("Sequence", sql.Int, index + 1)
      .input("ServiceType", sql.NVarChar(80), line.AccServiceType)
      .input("EstHrs", sql.Int, line.EstHrs)
      .input("EstMin", sql.Int, line.EstMin)
      .input("Rate", sql.Decimal(18, 2), line.Rate)
      .input("Amount", sql.Decimal(18, 2), line.Amount)
      .input("AmountManualFlg", sql.VarChar(2), line.AmountManualFlg)
      .input("UserId", sql.BigInt, actorId)
      .input("Now", sql.DateTime2(3), now);
    if (lineDiscountColumnInstalled) {
      lineInsert.input("LineDiscountAmt", sql.Decimal(18, 2), line.LineDiscountAmt);
    }
    const discountColumn = lineDiscountColumnInstalled ? ", [LineDiscountAmt]" : "";
    const discountValue = lineDiscountColumnInstalled ? ", @LineDiscountAmt" : "";
    await lineInsert.query(`
        INSERT INTO [mkt].[PRB_QuoteDet]
          ([fkQuoteId], [cpkSrno], [AccServiceType], [EstHrs], [EstMin], [Rate],
           [Amount], [AmountManualFlg]${discountColumn}, [fkUserIDO], [fkUserID],
           [CreateDate], [ModifiedDate])
        VALUES
          (@QuoteId, @Sequence, @ServiceType, @EstHrs, @EstMin, @Rate,
           @Amount, @AmountManualFlg${discountValue}, @UserId, @UserId, @Now, @Now)
      `);
  }
  if (existing) {
    await transaction
      .request()
      .input("QuoteId", sql.BigInt, Number(existing["QuoteId"]))
      .input("UserId", sql.BigInt, actorId)
      .input("Now", sql.DateTime2(3), now)
      .query(`
        UPDATE [mkt].[PRB_QuoteMain]
        SET [QuoteStatus] = N'Revised', [fkUserID] = @UserId, [ModifiedDate] = @Now
        WHERE [pkQuoteId] = @QuoteId
      `);
    await insertPrbAudit(transaction, {
      userId: actorId,
      tableName: "mkt.PRB_QuoteMain",
      recordId: String(existing["QuoteId"]),
      action: "UPDATE",
      entityType: "quotes",
      recordLabel: `${existing["QuoteNo"]} v${existing["VersionNo"]}`,
      summary: `Marked quote ${existing["QuoteNo"]} v${existing["VersionNo"]} as revised`,
      oldValue: JSON.stringify({ QuoteStatus: existing["QuoteStatus"] }),
      newValue: JSON.stringify({ QuoteStatus: "Revised" }),
    });
  }
  await insertPrbAudit(transaction, {
    userId: actorId,
    tableName: "mkt.PRB_QuoteMain + mkt.PRB_QuoteDet",
    recordId: String(quoteId),
    action: "INSERT",
    entityType: "quotes",
    recordLabel: `${quoteNo} v${versionNo}`,
    newValue: JSON.stringify({
      fkEnquiryId: input.fkEnquiryId,
      QuoteNo: quoteNo,
      VersionNo: versionNo,
      QuoteDate: input.QuoteDate,
      ValidTill: input.ValidTill,
      QuoteStatus: input.QuoteStatus,
      ApprovalStatus: input.ApprovalStatus,
      ScopeOfWork: input.ScopeOfWork,
      InternalRemarks: input.InternalRemarks,
      Terms: input.Terms,
      DiscountAmt: input.DiscountAmt,
      DiscountAdjustFlg: input.DiscountAdjustFlg,
      DiscountDeferredFlg: input.DiscountDeferredFlg,
      CreditAppliedAmt: creditApplied,
      SubTotal: calculatedSubTotal,
      TotalAmt: calculatedTotal,
      Lines: input.Lines,
    }),
  });
  return quoteId;
}

async function addLookup(
  transaction: Transaction,
  actorId: number,
  lookupType: "ContType" | "ProjType" | "RoleCode" | "AccServiceType",
  value: string,
): Promise<number> {
  const name = value.trim();
  if (!name) throw new ApiError(400, "Enter a lookup value.");
  const companiesReady = await companyIsolationInstalled();
  if (companiesReady) {
    await transaction.request().input("actorId", sql.BigInt, actorId)
      .input("Purpose", sql.NVarChar(80), lookupType).input("Code", sql.NVarChar(80), name)
      .query(`
        INSERT INTO mkt.PRB_CompanyLookup (fkCompanyId, Purpose, Code)
        SELECT membership.fkCompanyId, @Purpose, @Code
        FROM mkt.PRB_CompanyMembership AS membership
        WHERE membership.fkWebUserId=@actorId AND NOT EXISTS (
          SELECT 1 FROM mkt.PRB_CompanyLookup AS existing WITH (UPDLOCK, HOLDLOCK)
          WHERE existing.fkCompanyId=membership.fkCompanyId AND existing.Purpose=@Purpose AND existing.Code=@Code
        )
      `);
  }
  const result = await transaction
    .request()
    .input("Purpose", sql.NVarChar(80), lookupType)
    .input("Code", sql.NVarChar(80), name)
    .query<{ Exists: number }>(`
      SELECT CASE WHEN EXISTS (
        SELECT 1 FROM [mkt].[PRB_Lookup] WITH (UPDLOCK, HOLDLOCK)
        WHERE [ClientCode] = N'DEFAULT' AND [Purpose] = @Purpose AND [Code] = @Code
      ) THEN 1 ELSE 0 END AS [Exists]
    `);
  if (result.recordset[0]?.Exists === 1) return 0;
  const now = new Date();
  await transaction
    .request()
    .input("Purpose", sql.NVarChar(80), lookupType)
    .input("Code", sql.NVarChar(80), name)
    .input("Name", sql.NVarChar(120), name)
    .input("UserId", sql.BigInt, actorId)
    .input("Now", sql.DateTime2(3), now)
    .query(`
      INSERT INTO [mkt].[PRB_Lookup]
        ([ClientCode], [Purpose], [Code], [Name], [SortOrder], [Active],
         [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
      VALUES
        (N'DEFAULT', @Purpose, @Code, @Name, 999, 'Y', @UserId, @UserId, @Now, @Now)
    `);
  await insertPrbAudit(transaction, {
    userId: actorId,
    tableName: "mkt.PRB_Lookup",
    recordId: `${lookupType}:${name}`,
    action: "INSERT",
    entityType: "lookups",
    recordLabel: name,
    summary: `Added ${lookupType} lookup value ${name}`,
    newValue: JSON.stringify({ Purpose: lookupType, Code: name }),
  });
  return 0;
}

async function runTransaction<T>(
  callback: (transaction: Transaction) => Promise<T>,
): Promise<T> {
  const pool = requirePrismPool();
  await assertPrbSchema(pool);
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const result = await callback(transaction);
    await transaction.commit();
    return result;
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    throw error;
  }
}

async function assertNotArchived(
  transaction: Transaction,
  entityType: string,
  entityId: number,
): Promise<void> {
  if (!entityId) return;
  const installed = await transaction.request().query<{ ready: number }>(`
    SELECT CASE WHEN OBJECT_ID(N'mkt.PRB_Archive', N'U') IS NULL THEN 0 ELSE 1 END AS ready
  `);
  if (installed.recordset[0]?.ready !== 1) return;
  const result = await transaction.request()
    .input("type", sql.NVarChar(24), entityType)
    .input("id", sql.BigInt, entityId)
    .query<{ archived: number }>(`
      SELECT CASE WHEN EXISTS (
        SELECT 1 FROM mkt.PRB_Archive
        WHERE EntityType=@type AND EntityId=@id AND ParentId=0
      ) THEN 1 ELSE 0 END AS archived
    `);
  if (result.recordset[0]?.archived === 1) {
    throw new ApiError(409, "Restore this record from Archive before editing it.");
  }
}

async function assertInteractionNotArchived(
  transaction: Transaction,
  interactionId: number,
): Promise<void> {
  const result = await transaction.request()
    .input("id", sql.BigInt, interactionId)
    .query<{ EnquiryId: number; QuoteId: number | null }>(`
      SELECT fkEnquiryId AS EnquiryId, fkQuoteId AS QuoteId
      FROM mkt.PRB_EnquiryInteraction WITH (UPDLOCK, HOLDLOCK)
      WHERE pkInteractionId=@id
    `);
  const interaction = result.recordset[0];
  if (!interaction) return;
  await assertNotArchived(transaction, "enquiry", interaction.EnquiryId);
  if (interaction.QuoteId !== null) await assertNotArchived(transaction, "quote", interaction.QuoteId);
}

export async function assertCompanyCommand(
  transaction: Transaction,
  user: AuthUser,
  command: PrismCommandInput,
): Promise<void> {
      const companyId = user.CompanyId!;
      const record = (type: Parameters<typeof assertCompanyRecord>[2], id: number | null | undefined) =>
        assertCompanyRecord(transaction, companyId, type, id);
      const member = (id: number | null | undefined) => assertCompanyMember(transaction, companyId, id);
      switch (command.action) {
        case "saveClient":
          if (command.client.CustId !== 0 && command.client.CustId !== -1) {
            await record("client", command.client.CustId);
          }
          for (const contact of command.client.contacts) {
            const isWeb = clientRecordStore(user.UserId, command.client.CustId) === "independent-web";
            const isNew = isWeb ? contact.ContId === 0 || contact.ContId === -1 || contact.ContId <= WEB_CONTACT_TEMP_ID_CUTOFF : contact.ContId <= 0;
            if (!isNew) await record("contact", contact.ContId);
          }
          break;
        case "saveProject":
          if (command.project.ProjId > 0) await record("project", command.project.ProjId);
          await record("client", command.project.fkCustId);
          await record("contact", command.project.fkContId);
          await record("enquiry", command.project.fkEnquiryId);
          await record("quote", command.project.conversionQuoteId);
          for (const role of command.project.Roles) await record("contact", role.fkContId);
          await member(command.project.fkInChargeUserId);
          await member(command.project.fkProjectInChargeUserId);
          break;
        case "saveEnquiry":
          if (command.enquiry.EnquiryId > 0) await record("enquiry", command.enquiry.EnquiryId);
          await record("client", command.enquiry.fkCustId);
          await record("contact", command.enquiry.fkContId);
          await record("project", command.enquiry.fkProjId);
          await member(command.enquiry.fkOwnerUserId);
          break;
        case "appendInteraction":
          await record("enquiry", command.interaction.fkEnquiryId);
          await record("quote", command.interaction.fkQuoteId);
          await record("interaction", command.interaction.fkCorrectsId);
          break;
        case "saveQuote":
          if (command.quote.QuoteId > 0) await record("quote", command.quote.QuoteId);
          await record("enquiry", command.quote.fkEnquiryId);
          break;
        case "updateQuoteStatus": await record("quote", command.QuoteId); break;
        case "updateDeliveryStatus":
        case "updateNegotiationApproval": await record("interaction", command.InteractionId); break;
        case "archiveRecord":
          await record(command.EntityType, command.EntityId);
          if (command.ParentId) await record("client", command.ParentId);
          break;
        case "addLookup": break;
      }
}

export async function executePrismCommand(
  user: AuthUser,
  command: PrismCommandInput,
): Promise<number> {
  const companyIsolation = await companyIsolationInstalled();
  return runTransaction(async (transaction) => {
    const companyId = user.CompanyId!;
    if (companyIsolation) await assertCompanyCommand(transaction, user, command);
    const affectedId = await (async () => {
    switch (command.action) {
      case "saveClient":
        if (command.client.CustId !== 0) await assertNotArchived(transaction, "client", command.client.CustId);
        return saveClient(
          transaction,
          user.UserId,
          command.client,
          user.AdminFlg === "Y",
        );
      case "saveProject":
        if (command.project.ProjId > 0) await assertNotArchived(transaction, "project", command.project.ProjId);
        return saveProject(transaction, user, command.project);
      case "saveEnquiry":
        if (command.enquiry.EnquiryId > 0) await assertNotArchived(transaction, "enquiry", command.enquiry.EnquiryId);
        return saveEnquiry(
          transaction,
          user.UserId,
          command.enquiry,
          user.AdminFlg === "Y",
          user.CompanyId!,
        );
      case "appendInteraction":
        await assertNotArchived(transaction, "enquiry", command.interaction.fkEnquiryId);
        if (command.interaction.fkQuoteId !== null) await assertNotArchived(transaction, "quote", command.interaction.fkQuoteId);
        return appendInteraction(transaction, user.UserId, command.interaction);
      case "saveQuote":
        if (command.quote.QuoteId > 0) await assertNotArchived(transaction, "quote", command.quote.QuoteId);
        await assertNotArchived(transaction, "enquiry", command.quote.fkEnquiryId);
        return saveQuote(transaction, user.UserId, command.quote, user.CompanyId!);
      case "updateQuoteStatus": {
        await assertNotArchived(transaction, "quote", command.QuoteId);
        const result = await transaction
          .request()
          .input("QuoteId", sql.BigInt, command.QuoteId)
        .query<{ QuoteStatus: string; ApprovalStatus: string; EnquiryId: number; QuoteNo: string; VersionNo: number }>(`
            SELECT [QuoteStatus], [ApprovalStatus], [fkEnquiryId] AS [EnquiryId],
                   [QuoteNo], [VersionNo]
            FROM [mkt].[PRB_QuoteMain] WITH (UPDLOCK, HOLDLOCK)
            WHERE [pkQuoteId] = @QuoteId
          `);
        const current = result.recordset[0];
        if (!current) throw new ApiError(404, "The quote no longer exists.");
        await assertNotArchived(transaction, "enquiry", current.EnquiryId);
        await transaction
          .request()
          .input("QuoteId", sql.BigInt, command.QuoteId)
          .input("QuoteStatus", sql.NVarChar(24), command.QuoteStatus)
          .input("ApprovalStatus", sql.NVarChar(24), command.ApprovalStatus)
          .input("UserId", sql.BigInt, user.UserId)
          .input("Now", sql.DateTime2(3), new Date())
          .query(`
            UPDATE [mkt].[PRB_QuoteMain]
            SET [QuoteStatus] = @QuoteStatus, [ApprovalStatus] = @ApprovalStatus,
                [fkUserID] = @UserId, [ModifiedDate] = @Now
            WHERE [pkQuoteId] = @QuoteId
          `);
        await insertPrbAudit(transaction, {
          userId: user.UserId,
          tableName: "mkt.PRB_QuoteMain",
          recordId: String(command.QuoteId),
          action: "UPDATE",
          entityType: "quotes",
          recordLabel: `${current.QuoteNo} v${current.VersionNo}`,
          summary: `Updated quote ${current.QuoteNo} v${current.VersionNo} status`,
          oldValue: JSON.stringify({
            QuoteStatus: current.QuoteStatus,
            ApprovalStatus: current.ApprovalStatus,
          }),
          newValue: JSON.stringify({
            QuoteStatus: command.QuoteStatus,
            ApprovalStatus: command.ApprovalStatus,
          }),
        });
        return command.QuoteId;
      }
      case "updateDeliveryStatus":
        await assertInteractionNotArchived(transaction, command.InteractionId);
        return updateInteractionStatus(
          transaction,
          user.UserId,
          command.InteractionId,
          "DeliveryStatus",
          command.DeliveryStatus,
        );
      case "updateNegotiationApproval":
        await assertInteractionNotArchived(transaction, command.InteractionId);
        return updateInteractionStatus(
          transaction,
          user.UserId,
          command.InteractionId,
          "NegApprovalStatus",
          command.ApprovalStatus,
        );
      case "addLookup":
        return addLookup(
          transaction,
          user.UserId,
          command.LookupType,
          command.Value,
        );
      case "archiveRecord":
        return applyArchiveOperation(
          transaction,
          user.UserId,
          user.AdminFlg === "Y",
          command as ArchiveCommand,
        );
    }
    })();
    if (companyIsolation) {
      if (command.action === "archiveRecord" && command.Operation === "purge") {
        await transaction.request().input("companyId", sql.BigInt, companyId)
          .input("type", sql.NVarChar(24), command.EntityType).input("id", sql.BigInt, command.EntityId)
          .query("DELETE FROM mkt.PRB_CompanyRecord WHERE fkCompanyId=@companyId AND EntityType=@type AND EntityId=@id");
      }
      if (command.action === "saveClient" && command.client.CustId === 0)
        await registerCompanyRecord(transaction, companyId, "client", affectedId);
      if (command.action === "saveProject" && command.project.ProjId <= 0)
        await registerCompanyRecord(transaction, companyId, "project", affectedId);
      if (command.action === "saveEnquiry" && command.enquiry.EnquiryId <= 0)
        await registerCompanyRecord(transaction, companyId, "enquiry", affectedId);
      if (command.action === "saveQuote" && command.quote.QuoteId <= 0)
        await registerCompanyRecord(transaction, companyId, "quote", affectedId);
      await registerCompanyChildren(transaction, companyId);
    }
    return affectedId;
  });
}
