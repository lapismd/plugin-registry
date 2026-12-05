// Read only plain statistics blobs from the pending branch. Workflow code
// and the immutable daily files already on main always come from main.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
const ref = "refs/remotes/origin/automation/download-stats";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const found = spawnSync("git", ["show-ref", "--verify", "--quiet", ref]);
if (found.status === 1) process.exit(0);
if (found.status !== 0)
  throw new Error("Could not inspect the pending statistics branch");
const paths = git("diff", "--no-renames", "--name-only", "-z", `HEAD...${ref}`)
  .split("\0")
  .filter(Boolean);
for (const path of paths) {
  if (!/^stats\/(daily\/\d{4}-\d{2}-\d{2}|summary)\.json$/.test(path))
    throw new Error("Unexpected path on pending statistics branch");
  const entry = git("ls-tree", ref, "--", path);
  if (!entry.startsWith("100644 blob "))
    throw new Error("Pending statistics must contain ordinary JSON files");
  const raw = git("show", `${ref}:${path}`);
  if (path.startsWith("stats/daily/") && existsSync(path)) {
    if (raw !== readFileSync(path, "utf8"))
      throw new Error("Pending branch changes an immutable snapshot: " + path);
    continue;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, raw);
}
