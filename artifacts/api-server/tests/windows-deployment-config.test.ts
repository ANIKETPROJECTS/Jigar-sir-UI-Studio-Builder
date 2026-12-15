import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  readDirectSqlConfig,
  resolveSqlTransport,
} from "../src/lib/prism-sql";
import { loadRuntimeEnvironment } from "../src/lib/runtime-config";

test("production defaults to direct SQL and cannot opt into the relay", () => {
  assert.equal(
    resolveSqlTransport({
      NODE_ENV: "production",
      PRISM_RELAY_PRIVATE_KEY_B64: "legacy-dev-key",
      PRISM_RELAY_HOST: "relay.example",
      PRISM_RELAY_HOST_KEY: "ssh-ed25519 key",
      PRISM_SQL_PASSWORD: "not-a-real-password",
    }),
    "direct",
  );
  assert.throws(
    () =>
      resolveSqlTransport({
        NODE_ENV: "production",
        PRISM_SQL_TRANSPORT: "ssh-relay",
      }),
    /disabled in production/i,
  );
});

test("development retains relay compatibility while external config selects direct SQL", () => {
  assert.equal(
    resolveSqlTransport({
      NODE_ENV: "development",
      PRISM_RELAY_PRIVATE_KEY_B64: "key",
      PRISM_RELAY_HOST: "relay.example",
      PRISM_RELAY_HOST_KEY: "ssh-ed25519 key",
      PRISM_SQL_PASSWORD: "password",
    }),
    "ssh-relay",
  );
  assert.equal(
    resolveSqlTransport({
      NODE_ENV: "development",
      PRISM_CONFIG_DIR: "D:\\PRISM\\ServerConfig",
      PRISM_RELAY_PRIVATE_KEY_B64: "key",
    }),
    "direct",
  );
});

test("direct SQL requires customer credentials and validates ports and TLS booleans", () => {
  assert.throws(
    () => readDirectSqlConfig({}),
    /PRISM_SQL_HOST is required/i,
  );

  const config = readDirectSqlConfig({
    PRISM_SQL_HOST: "sql.customer.internal",
    PRISM_SQL_PORT: "1433",
    PRISM_SQL_USER: "prism_app",
    PRISM_SQL_PASSWORD: "not-a-real-password",
  });
  assert.equal(config.server, "sql.customer.internal");
  assert.equal(config.port, 1433);
  assert.equal(config.database, "Prism");
  assert.equal(config.encrypt, true);
  assert.equal(config.trustServerCertificate, false);

  assert.throws(
    () =>
      readDirectSqlConfig({
        PRISM_SQL_HOST: "sql.customer.internal",
        PRISM_SQL_PORT: "70000",
        PRISM_SQL_USER: "prism_app",
        PRISM_SQL_PASSWORD: "not-a-real-password",
      }),
    /PRISM_SQL_PORT/i,
  );
  assert.throws(
    () =>
      readDirectSqlConfig({
        PRISM_SQL_HOST: "sql.customer.internal",
        PRISM_SQL_USER: "prism_app",
        PRISM_SQL_PASSWORD: "not-a-real-password",
        PRISM_SQL_ENCRYPT: "sometimes",
      }),
    /PRISM_SQL_ENCRYPT/i,
  );
});

test("external configuration requires both files and loads values before startup", async () => {
  const directory = await mkdtemp(join(tmpdir(), "prism-config-test-"));
  const configKey = "PRISM_TEST_EXTERNAL_CONFIG_VALUE";
  const originalConfigDir = process.env["PRISM_CONFIG_DIR"];
  const originalNodeEnv = process.env["NODE_ENV"];
  const originalValue = process.env[configKey];
  const originalAppValue = process.env["PRISM_TEST_APP_VALUE"];
  try {
    await writeFile(join(directory, "database.env"), `${configKey}=from-database\n`);
    await writeFile(join(directory, "application.env"), "PRISM_TEST_APP_VALUE=loaded\n");
    delete process.env[configKey];
    process.env["PRISM_CONFIG_DIR"] = directory;
    process.env["NODE_ENV"] = "production";
    loadRuntimeEnvironment();
    assert.equal(process.env[configKey], "from-database");
    assert.equal(process.env["PRISM_TEST_APP_VALUE"], "loaded");

    assert.throws(
      () => loadRuntimeEnvironment({ PRISM_CONFIG_DIR: directory }, directory),
      /outside the API application's working directory/i,
    );

    await rm(join(directory, "application.env"));
    assert.throws(
      () => loadRuntimeEnvironment({ PRISM_CONFIG_DIR: directory }),
      /application\.env is missing/i,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
    if (originalConfigDir === undefined) delete process.env["PRISM_CONFIG_DIR"];
    else process.env["PRISM_CONFIG_DIR"] = originalConfigDir;
    if (originalNodeEnv === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = originalNodeEnv;
    if (originalValue === undefined) delete process.env[configKey];
    else process.env[configKey] = originalValue;
    if (originalAppValue === undefined) delete process.env["PRISM_TEST_APP_VALUE"];
    else process.env["PRISM_TEST_APP_VALUE"] = originalAppValue;
  }
});
