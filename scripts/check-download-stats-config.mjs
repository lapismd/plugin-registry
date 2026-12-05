import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function checkStatsConfig(env) {
  const preflight = env.PREFLIGHT_ONLY === "true";
  if (!preflight && env.DOWNLOAD_STATS_AUTOMATION_APPROVED === "false") {
    return {
      mode: "paused",
      message: "Download statistics publication is explicitly paused.",
    };
  }
  const missing = [];
  if (!preflight && env.DOWNLOAD_STATS_AUTOMATION_APPROVED !== "true")
    missing.push(
      "DOWNLOAD_STATS_AUTOMATION_APPROVED (true to publish or false to pause)",
    );
  const date = env.DOWNLOAD_STATS_CUTOVER_DATE;
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date ?? "") ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    missing.push("DOWNLOAD_STATS_CUTOVER_DATE (YYYY-MM-DD)");
  const secrets = ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_ANALYTICS_API_TOKEN"];
  if (!preflight)
    secrets.push(
      "LAPIS_REGISTRY_APP_CLIENT_ID",
      "LAPIS_REGISTRY_APP_PRIVATE_KEY",
    );
  for (const name of secrets) if (env[name] !== "true") missing.push(name);
  if (missing.length)
    throw new Error(
      "Missing or invalid download statistics configuration: " +
        missing.join(", "),
    );
  return {
    mode: preflight ? "preflight" : "publish",
    message: preflight
      ? "Checking read-only Analytics Engine access."
      : "Download statistics publication is enabled.",
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const { mode, message } = checkStatsConfig(process.env);
    appendFileSync(process.env.GITHUB_OUTPUT, `mode=${mode}\n`);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + "\n");
  } catch (error) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, error.message + "\n");
    throw error;
  }
}
