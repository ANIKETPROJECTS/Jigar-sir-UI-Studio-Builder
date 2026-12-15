import { spawn, type ChildProcess } from "node:child_process";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import sql, { type ConnectionPool } from "mssql";
import { logger } from "./logger";

const localTunnelPort = 11433;
const relayTunnelPort = 14330;
const relaySshPort = 22;

let sshProcess: ChildProcess | null = null;
let tempDirectory: string | null = null;
let prismPool: ConnectionPool | null = null;

export type SqlTransport = "direct" | "ssh-relay";

export function resolveSqlTransport(
  env: NodeJS.ProcessEnv = process.env,
): SqlTransport {
  const configured = env["PRISM_SQL_TRANSPORT"]?.trim().toLowerCase();
  if (configured && configured !== "direct" && configured !== "ssh-relay") {
    throw new Error("PRISM_SQL_TRANSPORT must be direct or ssh-relay.");
  }

  if (configured === "direct") {
    return "direct";
  }
  if (configured === "ssh-relay") {
    if (env["NODE_ENV"] === "production") {
      throw new Error("The SSH relay is disabled in production; use direct SQL.");
    }
    return "ssh-relay";
  }

  if (env["PRISM_CONFIG_DIR"] || env["PRISM_SQL_HOST"]) {
    return "direct";
  }

  const relayIsConfigured =
    env["PRISM_RELAY_PRIVATE_KEY_B64"] &&
    env["PRISM_RELAY_HOST"] &&
    env["PRISM_RELAY_HOST_KEY"] &&
    env["PRISM_SQL_PASSWORD"];
  if (env["NODE_ENV"] !== "production" && relayIsConfigured) {
    return "ssh-relay";
  }

  return "direct";
}

function parseBoolean(
  value: string | undefined,
  name: string,
  defaultValue: boolean,
): boolean {
  if (value === undefined || value.trim() === "") return defaultValue;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  throw new Error(`${name} must be true or false.`);
}

export function readDirectSqlConfig(
  env: NodeJS.ProcessEnv = process.env,
): {
  server: string;
  port: number;
  user: string;
  password: string;
  database: string;
  encrypt: boolean;
  trustServerCertificate: boolean;
} {
  const server = env["PRISM_SQL_HOST"]?.trim();
  const user = env["PRISM_SQL_USER"]?.trim();
  const password = env["PRISM_SQL_PASSWORD"];
  const database = env["PRISM_SQL_DATABASE"]?.trim() || "Prism";
  const rawPort = env["PRISM_SQL_PORT"]?.trim() || "1433";
  const port = Number(rawPort);

  if (!server) throw new Error("PRISM_SQL_HOST is required for direct SQL.");
  if (!user) throw new Error("PRISM_SQL_USER is required for direct SQL.");
  if (!password) throw new Error("PRISM_SQL_PASSWORD is required for direct SQL.");
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("PRISM_SQL_PORT must be an integer between 1 and 65535.");
  }

  return {
    server,
    port,
    user,
    password,
    database,
    encrypt: parseBoolean(env["PRISM_SQL_ENCRYPT"], "PRISM_SQL_ENCRYPT", true),
    trustServerCertificate: parseBoolean(
      env["PRISM_SQL_TRUST_SERVER_CERTIFICATE"],
      "PRISM_SQL_TRUST_SERVER_CERTIFICATE",
      false,
    ),
  };
}

function getErrorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = error.code;
    if (typeof code === "string") {
      return code;
    }
  }

  return "unknown";
}

function getSafeErrorDetails(error: unknown): string[] {
  const messages: string[] = [];

  function collect(value: unknown, depth: number): void {
    if (depth > 2 || typeof value !== "object" || value === null) {
      return;
    }

    const record = value as Record<string, unknown>;
    const message = typeof record.message === "string" ? record.message : null;
    const code = typeof record.code === "string" ? record.code : null;
    if (message) {
      messages.push(code ? `${code}: ${message}` : message);
    }

    collect(record.originalError, depth + 1);
    collect(record.cause, depth + 1);

    if (Array.isArray(record.precedingErrors)) {
      record.precedingErrors.slice(0, 3).forEach((entry) => {
        collect(entry, depth + 1);
      });
    }
  }

  collect(error, 0);
  return [...new Set(messages)].slice(0, 6);
}

function canConnectToLocalTunnel(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const timeout = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, 750);

    socket.once("connect", () => {
      clearTimeout(timeout);
      socket.destroy();
      resolve(true);
    });

    socket.once("error", () => {
      clearTimeout(timeout);
      resolve(false);
    });
  });
}

async function waitForLocalTunnel(
  child: ChildProcess,
  port: number,
): Promise<void> {
  const deadline = Date.now() + 15_000;

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`SSH exited with code ${child.exitCode}`);
    }

    if (await canConnectToLocalTunnel(port)) {
      return;
    }

    await delay(250);
  }

  throw new Error("SSH local forward did not become reachable");
}

export async function startPrismSql(): Promise<void> {
  const transport = resolveSqlTransport();

  if (transport === "direct") {
    await startDirectPrismSql();
    return;
  }

  if (transport === "ssh-relay" && process.env.NODE_ENV !== "production") {
    await startDevelopmentSshRelaySql();
    return;
  }

  throw new Error("SSH relay is only available in development; use direct SQL.");
}

async function startDevelopmentSshRelaySql(): Promise<void> {
  const privateKeyBase64 = process.env["PRISM_RELAY_PRIVATE_KEY_B64"];
  const sqlPassword = process.env["PRISM_SQL_PASSWORD"];

  if (!privateKeyBase64 || !sqlPassword) {
    throw new Error("SSH relay configuration is incomplete.");
  }

  const privateKey = Buffer.from(privateKeyBase64.trim(), "base64").toString(
    "utf8",
  );
  if (
    !privateKey.startsWith("-----BEGIN OPENSSH PRIVATE KEY-----") ||
    !privateKey.trimEnd().endsWith("-----END OPENSSH PRIVATE KEY-----")
  ) {
    throw new Error("Prism SQL connector has an invalid encoded SSH private key.");
  }

  const relayHost = process.env["PRISM_RELAY_HOST"]?.trim();
  const relayHostKey = process.env["PRISM_RELAY_HOST_KEY"]?.trim();

  if (!relayHost || !relayHostKey || !/^[a-zA-Z0-9.-]+$/.test(relayHost)) {
    throw new Error("Prism SQL connector has invalid relay host configuration.");
  }

  const [hostKeyType, hostKeyData] = relayHostKey.split(/\s+/);
  if (hostKeyType !== "ssh-ed25519" || !hostKeyData) {
    throw new Error("Prism SQL connector has an invalid pinned SSH host key.");
  }

  let stage = "ssh";
  let sshStderr = "";

  try {
    tempDirectory = await mkdtemp(join(tmpdir(), "prism-sql-relay-"));
    await chmod(tempDirectory, 0o700);

    const privateKeyPath = join(tempDirectory, "relay_key");
    const knownHostsPath = join(tempDirectory, "known_hosts");
    await writeFile(
      privateKeyPath,
      `${privateKey.replace(/\r\n/g, "\n").trimEnd()}\n`,
      { mode: 0o600 },
    );
    await writeFile(
      knownHostsPath,
      `${relayHost} ${hostKeyType} ${hostKeyData}\n`,
      { mode: 0o600 },
    );

    sshProcess = spawn(
      "ssh",
      [
        "-i",
        privateKeyPath,
        "-p",
        String(relaySshPort),
        "-o",
        "BatchMode=yes",
        "-o",
        "StrictHostKeyChecking=yes",
        "-o",
        `UserKnownHostsFile=${knownHostsPath}`,
        "-o",
        "GlobalKnownHostsFile=/dev/null",
        "-o",
        "IdentitiesOnly=yes",
        "-o",
        "ExitOnForwardFailure=yes",
        "-o",
        "ConnectTimeout=10",
        "-o",
        "ServerAliveInterval=30",
        "-o",
        "ServerAliveCountMax=3",
        "-N",
        "-L",
        `127.0.0.1:${localTunnelPort}:127.0.0.1:${relayTunnelPort}`,
        `prismrelay@${relayHost}`,
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );

    sshProcess.stderr?.setEncoding("utf8");
    sshProcess.stderr?.on("data", (chunk: string) => {
      sshStderr = `${sshStderr}${chunk}`.slice(-2_000);
    });
    sshProcess.once("error", (error) => {
      logger.error({ code: getErrorCode(error) }, "Prism SSH relay process failed");
    });

    await waitForLocalTunnel(sshProcess, localTunnelPort);

    stage = "sql";
    const database = process.env["PRISM_SQL_DATABASE"] ?? "Prism";
    prismPool = new sql.ConnectionPool({
      server: "127.0.0.1",
      port: localTunnelPort,
      user: process.env["PRISM_SQL_USER"] ?? "Aniket",
      password: sqlPassword,
      database,
      connectionTimeout: 15_000,
      requestTimeout: 15_000,
      options: {
        encrypt: true,
        trustServerCertificate: true,
        enableArithAbort: true,
      },
      pool: {
        min: 0,
        max: 3,
        idleTimeoutMillis: 30_000,
      },
    });

    prismPool.on("error", (error) => {
      const diagnostic =
        error instanceof Error
          ? {
              errorName: error.name,
              errorMessage: error.message.slice(0, 500),
              code: getErrorCode(error),
            }
          : { errorName: "UnknownError", code: getErrorCode(error) };
      logger.error(
        diagnostic,
        "Prism SQL connection pool reported an error",
      );
    });

    await prismPool.connect();
    const result = await prismPool
      .request()
      .query<{ databaseName: string }>("SELECT DB_NAME() AS databaseName");
    const connectedDatabase = result.recordset[0]?.databaseName;

    if (connectedDatabase !== database) {
      throw new Error("Connected database did not match the configured database");
    }

    logger.info(
      { database: connectedDatabase, transport: "SSH relay" },
      "Prism SQL Server connection verified",
    );

  } catch (error) {
    const sshDetails = sshStderr
      .trim()
      .replaceAll(relayHost, "[relay host]")
      .slice(-1_000);
    const errorDetails = getSafeErrorDetails(error).join(" | ") || "Unknown connection error";
    const details = [sshDetails, errorDetails].filter(Boolean).join(" | ").slice(-1_500);
    logger.error(
      { stage, code: getErrorCode(error), details },
      "Prism SQL Server connection could not be established",
    );
    await stopPrismSql();
    throw new Error("Could not connect to the configured SQL Server.");
  }
}

async function startDirectPrismSql(): Promise<void> {
  const config = readDirectSqlConfig();
  const database = config.database;

  try {
    prismPool = new sql.ConnectionPool({
      server: config.server,
      port: config.port,
      user: config.user,
      password: config.password,
      database,
      connectionTimeout: 15_000,
      requestTimeout: 15_000,
      options: {
        encrypt: config.encrypt,
        trustServerCertificate: config.trustServerCertificate,
        enableArithAbort: true,
      },
      pool: {
        min: 0,
        max: 3,
        idleTimeoutMillis: 30_000,
      },
    });

    prismPool.on("error", (error) => {
      logger.error(
        { errorName: error.name, code: getErrorCode(error) },
        "Prism SQL connection pool reported an error",
      );
    });

    await prismPool.connect();
    const result = await prismPool
      .request()
      .query<{ databaseName: string }>("SELECT DB_NAME() AS databaseName");
    const connectedDatabase = result.recordset[0]?.databaseName;

    if (connectedDatabase !== database) {
      throw new Error("Connected database did not match the configured database.");
    }

    logger.info(
      { database: connectedDatabase, transport: "direct SQL" },
      "Prism SQL Server connection verified",
    );
  } catch (error) {
    logger.error(
      { code: getErrorCode(error) },
      "Direct Prism SQL Server connection could not be established",
    );
    await stopPrismSql();
    throw new Error("Could not connect to the configured SQL Server.");
  }
}

export function getPrismSqlPool(): ConnectionPool | null {
  return prismPool;
}

export async function stopPrismSql(): Promise<void> {
  const pool = prismPool;
  prismPool = null;
  if (pool) {
    await pool.close().catch((error: unknown) => {
      logger.warn(
        { code: getErrorCode(error) },
        "Error closing Prism SQL connection pool",
      );
    });
  }

  const child = sshProcess;
  sshProcess = null;
  if (child && child.exitCode === null && !child.killed) {
    child.kill("SIGTERM");
  }

  const directory = tempDirectory;
  tempDirectory = null;
  if (directory) {
    await rm(directory, { recursive: true, force: true });
  }
}
