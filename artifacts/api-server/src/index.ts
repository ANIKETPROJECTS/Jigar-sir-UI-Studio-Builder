import { loadRuntimeEnvironment } from "./lib/runtime-config";

loadRuntimeEnvironment();

const [{ default: app }, { logger }, { startPrismSql, stopPrismSql }] =
  await Promise.all([
    import("./app"),
    import("./lib/logger"),
    import("./lib/prism-sql"),
  ]);

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

if (process.env["NODE_ENV"] === "production") {
  const sessionSecret = process.env["SESSION_SECRET"];
  if (!sessionSecret || Buffer.byteLength(sessionSecret) < 32) {
    throw new Error("SESSION_SECRET must contain at least 32 bytes.");
  }
}

let shuttingDown = false;
let server: ReturnType<typeof app.listen> | null = null;

const shutdown = (signal: NodeJS.Signals): void => {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  logger.info({ signal }, "Shutting down API server");
  if (!server) {
    void stopPrismSql();
    return;
  }
  const forceClose = setTimeout(() => {
    server?.closeAllConnections();
  }, 15_000);
  forceClose.unref();
  server.close((err) => {
    clearTimeout(forceClose);
    if (err) {
      logger.error({ err }, "Error closing API server");
      process.exitCode = 1;
    }
    void stopPrismSql().catch((stopError: unknown) => {
      logger.error({ err: stopError }, "Error stopping SQL connection");
    });
  });
};

async function start(): Promise<void> {
  await startPrismSql();
  const host = process.env["PRISM_API_HOST"]?.trim() || "0.0.0.0";
  await new Promise<void>((resolve, reject) => {
    const listener = app.listen(port, host, () => {
      server = listener;
      logger.info({ port, host }, "Server listening");
      resolve();
    });
    listener.once("error", reject);
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
if (process.platform === "win32") {
  process.once("SIGBREAK", shutdown);
}

void start().catch((error: unknown) => {
  logger.error({ err: error }, "API startup failed");
  void stopPrismSql().finally(() => {
    process.exitCode = 1;
  });
});
