import test from "node:test";
import assert from "node:assert/strict";
import { checkStatsConfig } from "../check-download-stats-config.mjs";
const config = {
  DOWNLOAD_STATS_AUTOMATION_APPROVED: "true",
  DOWNLOAD_STATS_CUTOVER_DATE: "2026-09-05",
  CLOUDFLARE_ACCOUNT_ID: "true",
  CLOUDFLARE_ANALYTICS_API_TOKEN: "true",
  LAPIS_REGISTRY_APP_CLIENT_ID: "true",
  LAPIS_REGISTRY_APP_PRIVATE_KEY: "true",
};
test("missing settings name each prerequisite and an explicit pause succeeds", () => {
  assert.throws(
    () => checkStatsConfig({}),
    /DOWNLOAD_STATS_AUTOMATION_APPROVED.*DOWNLOAD_STATS_CUTOVER_DATE.*CLOUDFLARE_ACCOUNT_ID.*CLOUDFLARE_ANALYTICS_API_TOKEN.*LAPIS_REGISTRY_APP_CLIENT_ID/,
  );
  assert.equal(
    checkStatsConfig({ DOWNLOAD_STATS_AUTOMATION_APPROVED: "false" }).mode,
    "paused",
  );
  assert.throws(
    () =>
      checkStatsConfig({
        ...config,
        DOWNLOAD_STATS_CUTOVER_DATE: "2026-02-31",
      }),
    /DOWNLOAD_STATS_CUTOVER_DATE/,
  );
  assert.equal(checkStatsConfig(config).mode, "publish");
});
test("preflight checks SQL credentials without requiring publication approval or App credentials", () => {
  const env = {
    ...config,
    PREFLIGHT_ONLY: "true",
    DOWNLOAD_STATS_AUTOMATION_APPROVED: "false",
    LAPIS_REGISTRY_APP_CLIENT_ID: "false",
  };
  assert.equal(checkStatsConfig(env).mode, "preflight");
  assert.throws(
    () => checkStatsConfig({ ...env, CLOUDFLARE_ANALYTICS_API_TOKEN: "false" }),
    /CLOUDFLARE_ANALYTICS_API_TOKEN/,
  );
});
