import assert from "node:assert/strict";
import test from "node:test";

import {
  isStatsOnlyDeployment,
  checkPublication,
  readProductionCommit,
} from "../lib/production-deployment.mjs";

test("reads the currently deployed production commit from Cloudflare Pages", async () => {
  let requested;
  const commit = await readProductionCommit({
    accountId: "account",
    apiToken: "pages-token",
    fetchImpl: async (url, init) => {
      requested = { url: url.toString(), init };
      return Response.json({
        success: true,
        result: {
          canonical_deployment: {
            deployment_trigger: {
              metadata: { commit_hash: "0123456789abcdef" },
            },
          },
        },
      });
    },
  });

  assert.equal(commit, "0123456789abcdef");
  assert.equal(
    requested.url,
    "https://api.cloudflare.com/client/v4/accounts/account/pages/projects/lapis-plugin-registry",
  );
  assert.equal(requested.init.headers.authorization, "Bearer pages-token");
});

test("production commit lookup fails closed on malformed API responses", async () => {
  await assert.rejects(
    readProductionCommit({
      accountId: "account",
      apiToken: "token",
      fetchImpl: async () => Response.json({ success: true, result: [] }),
    }),
    /did not return a production commit/,
  );
});

test("automatic deployment permits only stats paths", () => {
  assert.equal(
    isStatsOnlyDeployment([
      "stats/daily/2026-02-01.json",
      "stats/summary.json",
    ]),
    true,
  );
  assert.equal(
    isStatsOnlyDeployment(["stats/summary.json", "src/pages/index.astro"]),
    false,
  );
  assert.equal(isStatsOnlyDeployment([]), false);
  assert.equal(isStatsOnlyDeployment(["stats/../wrangler.jsonc"]), false);
});

test("production publisher classifies ordinary, manual, and stats-only updates", async () => {
  const before = "a".repeat(40),
    live = "c".repeat(40);
  const input = {
    event: "push",
    before,
    changedPaths: () => ["stats/summary.json"],
    getProductionCommit: async () => live,
    isAncestor: () => true,
  };
  assert.equal((await checkPublication(input)).deploy, true);
  assert.equal(
    (
      await checkPublication({
        ...input,
        changedPaths: (ref) =>
          ref === live
            ? ["entries/a.json", "stats/summary.json"]
            : ["stats/summary.json"],
      })
    ).deploy,
    false,
  );
  assert.equal(
    (await checkPublication({ ...input, isAncestor: () => false })).deploy,
    false,
  );
  assert.equal(
    (
      await checkPublication({
        ...input,
        getProductionCommit: async () => {
          throw Error("offline");
        },
      })
    ).deploy,
    false,
  );
  assert.equal(
    (
      await checkPublication({
        ...input,
        changedPaths: () => ["entries/a.json"],
        getProductionCommit: () => assert.fail(),
      })
    ).deploy,
    true,
  );
  assert.equal(
    (
      await checkPublication({
        ...input,
        event: "workflow_dispatch",
        changedPaths: () => assert.fail(),
      })
    ).deploy,
    true,
  );
  await assert.rejects(checkPublication({ ...input, before: "" }), /classify/);
});
