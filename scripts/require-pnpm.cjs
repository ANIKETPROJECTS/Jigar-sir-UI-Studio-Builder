const userAgent = process.env.npm_config_user_agent ?? "";

if (!userAgent.startsWith("pnpm/")) {
  process.stderr.write("Use pnpm to install this workspace.\n");
  process.exitCode = 1;
}
