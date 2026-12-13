import { loadEnvFile } from "node:process";
import { resolve } from "node:path";

for (const envPath of [
  resolve(process.cwd(), ".env"),
  resolve(process.cwd(), "../../.env"),
]) {
  try {
    loadEnvFile(envPath);
    break;
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      continue;
    }
    throw error;
  }
}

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

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const server = app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
});

void startPrismSql();

let shuttingDown = false;
const shutdown = (signal: NodeJS.Signals): void => {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  logger.info({ signal }, "Shutting down API server");
  void stopPrismSql().finally(() => {
    server.close((err) => {
      if (err) {
        logger.error({ err }, "Error closing API server");
        process.exitCode = 1;
      }
    });
  });
};

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
