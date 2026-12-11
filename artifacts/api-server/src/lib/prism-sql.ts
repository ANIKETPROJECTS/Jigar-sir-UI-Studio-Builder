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

function getErrorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = error.code;
    if (typeof code === "string") {
      return code;
    }
  }

  return "unknown";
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
  const privateKeyBase64 = process.env["PRISM_RELAY_PRIVATE_KEY_B64"];
  const sqlPassword = process.env["PRISM_SQL_PASSWORD"];

  if (!privateKeyBase64 || !sqlPassword) {
    logger.info(
      "Prism SQL connector is disabled until its Replit secrets are configured",
    );
    return;
  }

  const privateKey = Buffer.from(privateKeyBase64.trim(), "base64").toString(
    "utf8",
  );
  if (
    !privateKey.startsWith("-----BEGIN OPENSSH PRIVATE KEY-----") ||
    !privateKey.trimEnd().endsWith("-----END OPENSSH PRIVATE KEY-----")
  ) {
    logger.error("Prism SQL connector has an invalid encoded SSH private key");
    return;
  }

  const relayHost = process.env["PRISM_RELAY_HOST"]?.trim();
  const relayHostKey = process.env["PRISM_RELAY_HOST_KEY"]?.trim();

  if (!relayHost || !relayHostKey || !/^[a-zA-Z0-9.-]+$/.test(relayHost)) {
    logger.error("Prism SQL connector has invalid relay host configuration");
    return;
  }

  const [hostKeyType, hostKeyData] = relayHostKey.split(/\s+/);
  if (hostKeyType !== "ssh-ed25519" || !hostKeyData) {
    logger.error("Prism SQL connector has an invalid pinned SSH host key");
    return;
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
      logger.error(
        { code: getErrorCode(error) },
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
    const errorDetails =
      error instanceof Error ? error.message.slice(0, 300) : "Unknown connection error";
    const details = [sshDetails, errorDetails].filter(Boolean).join(" | ").slice(-1_500);
    logger.error(
      { stage, code: getErrorCode(error), details },
      "Prism SQL Server connection could not be established",
    );
    await stopPrismSql();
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
