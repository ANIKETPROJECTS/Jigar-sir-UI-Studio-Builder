import { loadEnvFile } from "node:process";
import { isAbsolute, relative, resolve, sep } from "node:path";

const externalConfigFiles = ["database.env", "application.env"] as const;

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

/**
 * Loads the customer-owned configuration before application modules read env.
 * Existing process variables intentionally take precedence over file values.
 */
export function loadRuntimeEnvironment(
  env: NodeJS.ProcessEnv = process.env,
  workingDirectory = process.cwd(),
): void {
  const configuredDirectory = env["PRISM_CONFIG_DIR"]?.trim();

  if (configuredDirectory) {
    if (!isAbsolute(configuredDirectory)) {
      throw new Error("PRISM_CONFIG_DIR must be an absolute directory path.");
    }

    const directory = resolve(configuredDirectory);
    const pathFromWorkingDirectory = relative(
      resolve(workingDirectory),
      directory,
    );
    if (
      !pathFromWorkingDirectory ||
      (pathFromWorkingDirectory !== ".." &&
        !pathFromWorkingDirectory.startsWith(`..${sep}`) &&
        !isAbsolute(pathFromWorkingDirectory))
    ) {
      throw new Error(
        "PRISM_CONFIG_DIR must be outside the API application's working directory.",
      );
    }

    for (const filename of externalConfigFiles) {
      const filePath = resolve(directory, filename);
      try {
        loadEnvFile(filePath);
      } catch (error) {
        if (isMissingFile(error)) {
          throw new Error(
            `Required external configuration file ${filename} is missing from PRISM_CONFIG_DIR.`,
          );
        }
        throw new Error(
          `Could not read external configuration file ${filename}. Check its path and permissions.`,
        );
      }
    }
    return;
  }

  // Keep the Replit/local development workflow compatible. Production
  // installations should point PRISM_CONFIG_DIR to the external config folder.
  if (env["NODE_ENV"] === "production") {
    return;
  }

  for (const envPath of [
    resolve(workingDirectory, ".env"),
    resolve(workingDirectory, "../../.env"),
  ]) {
    try {
      loadEnvFile(envPath);
      break;
    } catch (error) {
      if (isMissingFile(error)) {
        continue;
      }
      throw new Error("Could not load the development .env file.");
    }
  }
}
