# Anonymous plugin download analytics

The registry counts requests that pass through its optional archive delivery endpoint.
Plugin bundles remain immutable assets owned by their release repository. The
signed `bundle.url` is the verified artifact origin and direct fallback;
`bundle.downloadUrl` is an optional signed reference to the registry delivery endpoint,
preserved by both V1 and V2 catalogs. Production detail-page downloads use this
reference with `action=download` and `platform=web`; the browser adds a normalized
OS value. Local Astro source previews use the artifact origin because they do
not run the Cloudflare Pages Function.

This design leaves the registry portable. A mirror can publish all signed
metadata, pages, documentation, and `stats/` as ordinary static files. It can
omit the delivery Function entirely. App clients retain the signed origin URL
as their direct fallback; a mirror serving website downloads must either provide
the delivery Function or render links to the artifact origin.

The Pages Function streams the generated release target with public CORS headers.
It never forwards browser credentials or caller-supplied URLs upstream. Invalid,
pending and revoked releases remain unavailable; upstream failure produces a
CORS-readable gateway error. Clients verify the original signed archive digest,
size and embedded signatures after delivery. Updated API clients prefer the
signed endpoint and retry the same signed origin only for transport failure;
cancellation, revocation and integrity failures never cause that retry.

## Metric and privacy

`stats/` retains the legacy **approximate redirect requests** metric name for
compatibility. It counts eligible archive requests, including streamed delivery, not unique people, devices,
or confirmed installations. Counts can include retries, automation, and direct
website downloads. Older clients and downloads made directly from the artifact
origin are not counted.

One Analytics Engine point is written before each eligible `GET` archive request. It
uses `pluginId@version` as the index and exactly five normalized blobs:

1. Plugin ID
2. Version
3. Action: `install`, `update`, `download`, or `unknown`
4. Platform: `web`, `desktop`, or `unknown`
5. OS: `macos`, `windows`, `linux`, `ios`, `android`, or `unknown`

The endpoint does not record an IP address, raw user agent, referrer, user ID,
machine ID, installation ID, or vault ID. Analytics is best-effort: a missing
binding or failed write cannot block archive delivery. `HEAD` and `OPTIONS` do not
write events.

The website wording is deliberately explicit: `Tracked downloads since
<cutover date>. Approximate redirect requests.` The count is hidden when the
summary is missing, malformed, more than five UTC days behind, or unavailable.

Homepage rows show the plugin description. The Popular list uses download statistics
for ranking. Directory rows show the trailing 30-day count. On plugin detail pages,
a cloud-download icon and compact lifetime count appear beside the author. The
count links to a Downloads card. Its Last 30 days and Lifetime rows use the same
compact count format. A note gives the tracking start date and explains that the
counts are approximate redirect requests. Download counts stay hidden when the summary is unavailable.

## Static records

`stats/daily/YYYY-MM-DD.json` is the durable event aggregate. Each file contains
metadata and sorted rows shaped as:

```json
{
  "pluginId": "lapis-graph",
  "version": "0.1.1",
  "action": "install",
  "platform": "desktop",
  "os": "macos",
  "count": 12
}
```

The query uses `SUM(_sample_interval)` so counts remain sampling-aware. Empty
days are written as valid snapshots with no rows. A daily file is never
overwritten. `stats/summary.json` is derived exclusively from all daily files
and contains lifetime, trailing 7-day, and trailing 30-day totals plus plugin,
version, action, platform, and OS breakdowns.

No historic origin downloads are backfilled. The first eligible day is the
configured production cutover date. A day becomes eligible two complete UTC
days later, allowing late Analytics Engine points to settle.

## Required Cloudflare and GitHub configuration

The committed Pages configuration binds `PLUGIN_DOWNLOADS` to
`lapis_plugin_downloads_v1`. `_routes.json` sends only `/download/*` through the
Function. `_headers` supplies static CORS for `/v1/*`, `/v2/*`, and `/stats/*`; all other
registry traffic remains ordinary Pages static traffic.

The scheduled workflow requires:

- Secret `CLOUDFLARE_ANALYTICS_API_TOKEN`, scoped only to Account Analytics
  Read, for Analytics Engine SQL queries.
- Existing secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` for the
  separate Pages deployment lookup and deployment.
- Existing GitHub App secrets `LAPIS_REGISTRY_APP_CLIENT_ID` and
  `LAPIS_REGISTRY_APP_PRIVATE_KEY`, with contents write access limited to this
  repository.
- Repository variable `DOWNLOAD_STATS_CUTOVER_DATE` in `YYYY-MM-DD` form.
- Repository variable `DOWNLOAD_STATS_AUTOMATION_APPROVED=true` only after the
  production smoke test and cutover approval.

The **Publish download statistics** workflow runs daily at 04:17 UTC and supports
manual dispatch. Run it with `preflight_only=true` to verify the same production
SQL query and credentials before enabling writes. Missing settings fail with
their names in the run summary. Set the approval variable explicitly to
`false` to pause publication.

The registry App needs repository contents and pull request write permissions.
Each run reuses pending snapshots, queries missing eligible dates and validates
the result. It opens or updates the ready-for-review
`automation/download-stats` PR and requests auto-merge after required checks.
An unchanged result creates no new commit. Branch protections remain enabled.

**Publish registry** is the sole Pages publisher. A stats-only push deploys
only if the current canonical production revision is an ancestor and every
changed path from that revision is under `stats/`. If the check cannot
verify that boundary, the files stay on main for the next approved release.
Keep independent Pages Git-integration deployments disabled.

## Recovery and audit

The workflow stages every missing response before it changes `stats/`. A query,
parse, validation, or aggregation failure occurs before the Git commit, so the
run commits nothing. The next successful run retries all missing days.

Analytics Engine currently provides the short-term recovery window configured
for the account; operations should treat three months as the maximum backfill
window and investigate a missing day well before then. Aggregation refuses to
publish a missing day at or beyond the retention boundary. At initial recovery,
choose the earliest fully retained UTC day with verified production coverage. The immutable files are
the long-term record and can be audited or used to reproduce the summary:

```sh
DOWNLOAD_STATS_CUTOVER_DATE=YYYY-MM-DD pnpm stats:validate
DOWNLOAD_STATS_CUTOVER_DATE=YYYY-MM-DD pnpm stats:summary
```

If a published daily file is wrong, do not overwrite or delete it as routine
recovery. Pause automation, preserve the file and source query evidence, and
agree an explicit correction format before resuming. If only the summary is
wrong, regenerate it from the daily files.

## Rollout gate

Keep `DOWNLOAD_STATS_AUTOMATION_APPROVED` unset while deploying the delivery
endpoint for the first time. Run the protected `Sign registry metadata`
workflow with `REGISTRY_SIGN_APPROVED`, review and merge its generated-only pull
request, and confirm each release contains both the origin and tracking
reference. The manual production workflow refuses uncommitted generated changes
and deploys the reviewed signatures without handling the private signing key.
After verifying
exact streamed bytes, browser CORS, web and desktop fallback, static routing, and an anonymous
Analytics Engine point, record the UTC cutover date and enable the scheduled
workflow. The first immutable daily file should appear only after the two-day
delay.
