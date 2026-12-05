import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("pending PR recovery preserves exact daily bytes and rejects conflicting or unrelated changes", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "lapis-pending-stats-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Fixture",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.com",
    GIT_COMMITTER_EMAIL: "fixture@example.com",
  };
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const run = () =>
    spawnSync(
      process.execPath,
      [
        fileURLToPath(
          new URL("../reuse-pending-download-stats.mjs", import.meta.url),
        ),
      ],
      { cwd, env, encoding: "utf8" },
    );
  const ref = "refs/remotes/origin/automation/download-stats",
    file = "stats/daily/2026-09-05.json";
  git("init", "-b", "main");
  git("commit", "--allow-empty", "-m", "base");
  assert.equal(run().status, 0);
  git("checkout", "-b", "pending");
  mkdirSync(join(cwd, "stats/daily"), { recursive: true });
  writeFileSync(join(cwd, file), '{"rows":[]}\n');
  git("add", "stats");
  git("commit", "-m", "snapshot");
  git("update-ref", ref, "HEAD");
  git("checkout", "main");
  assert.equal(run().status, 0);
  assert.equal(run().status, 0);
  assert.equal(readFileSync(join(cwd, file), "utf8"), '{"rows":[]}\n');
  writeFileSync(join(cwd, file), "different");
  assert.match(run().stderr, /changes an immutable snapshot/);
  rmSync(join(cwd, "stats"), { recursive: true });
  git("checkout", "pending");
  writeFileSync(join(cwd, "unexpected.txt"), "no");
  git("add", ".");
  git("commit", "-m", "unrelated");
  git("update-ref", ref, "HEAD");
  git("checkout", "main");
  assert.match(run().stderr, /Unexpected path/);
});
