export async function readProductionCommit({
  accountId,
  apiToken,
  projectName = "lapis-plugin-registry",
  fetchImpl = fetch,
}) {
  if (!accountId || !apiToken) {
    throw new Error("Cloudflare account ID and Pages API token are required");
  }
  const endpoint = new URL(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/pages/projects/${encodeURIComponent(projectName)}`,
  );
  const response = await fetchImpl(endpoint, {
    headers: { authorization: `Bearer ${apiToken}` },
  });
  if (!response.ok) {
    throw new Error(`Cloudflare Pages API returned HTTP ${response.status}`);
  }
  const value = await response.json();
  const deployment =
    value?.success === true ? value.result?.canonical_deployment : undefined;
  const commit = deployment?.deployment_trigger?.metadata?.commit_hash;
  if (typeof commit !== "string" || !/^[0-9a-f]{7,64}$/i.test(commit)) {
    throw new Error("Cloudflare Pages API did not return a production commit");
  }
  return commit;
}

export function isStatsOnlyDeployment(files) {
  return (
    Array.isArray(files) &&
    files.length > 0 &&
    files.every(
      (filename) =>
        typeof filename === "string" &&
        filename.startsWith("stats/") &&
        !filename.includes(".."),
    )
  );
}

export async function checkPublication({
  event,
  before,
  changedPaths,
  getProductionCommit,
  isAncestor,
}) {
  if (event === "workflow_dispatch")
    return { deploy: true, reason: "approved manual publication" };
  if (event !== "push" || !/^[0-9a-f]{40}$/.test(before ?? ""))
    throw new Error("Cannot classify the main push");
  const pushed = changedPaths(before);
  if (!pushed.length)
    return { deploy: false, reason: "push has no file changes" };
  if (!isStatsOnlyDeployment(pushed))
    return { deploy: true, reason: "normal registry publication" };
  try {
    const commit = await getProductionCommit();
    if (!isAncestor(commit))
      throw new Error("production revision is outside this commit's history");
    const deploy = isStatsOnlyDeployment(changedPaths(commit));
    return {
      deploy,
      reason: deploy
        ? "only statistics changed since the live production revision"
        : "no stats-only update from the live production revision",
    };
  } catch (error) {
    return {
      deploy: false,
      reason: "production boundary could not be verified: " + error.message,
    };
  }
}
