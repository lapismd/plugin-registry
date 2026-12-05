#!/usr/bin/env node
import { appendFile } from "node:fs/promises";
import { execFileSync, spawnSync } from "node:child_process";
import {
  checkPublication,
  readProductionCommit,
} from "./lib/production-deployment.mjs";

const { deploy, reason } = await checkPublication({
  event: process.env.GITHUB_EVENT_NAME,
  before: process.env.PUSH_BEFORE,
  changedPaths: (commit) =>
    execFileSync(
      "git",
      ["diff", "--no-renames", "--name-only", "-z", commit, "HEAD", "--"],
      { encoding: "utf8" },
    )
      .split("\0")
      .filter(Boolean),
  isAncestor: (commit) =>
    spawnSync("git", ["merge-base", "--is-ancestor", commit, "HEAD"]).status ===
    0,
  getProductionCommit: () =>
    readProductionCommit({
      accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
      apiToken: process.env.CLOUDFLARE_API_TOKEN,
    }),
});
const message = `${deploy ? "Deploying" : "Skipping deployment"}: ${reason}.`;
console.log(message);
if (process.env.GITHUB_OUTPUT)
  await appendFile(process.env.GITHUB_OUTPUT, `deploy=${deploy}\n`);
if (process.env.GITHUB_STEP_SUMMARY)
  await appendFile(process.env.GITHUB_STEP_SUMMARY, message + "\n");
