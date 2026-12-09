import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";

import {
  applyPluginSourceMetadata,
  assertSafeAssetPath,
  assertSafeMarkdownPath,
  fetchPluginSourceMetadata,
  maxPluginGalleryBytes,
  maxPluginMarkdownBytes,
  validatePluginSource,
} from "../lib/source-metadata.mjs";
import { sha256 } from "../lib/registry.mjs";

const sourceCommit = "b".repeat(40);
const payload = {
  repository: "lapismd/lapis-plugins",
  packageName: "@lapis-notes/search",
  pluginId: "lapis-search",
  version: "0.1.0",
  sourceCommit,
};

test("source schema accepts the presentation identity icon", async () => {
  await assert.doesNotReject(
    validatePluginSource({
      schemaVersion: 1,
      categories: ["presentation", "markdown"],
      highlights: ["Turn Markdown into presentations."],
      appearance: { icon: "presentation", accent: "#42AFFA" },
      gallery: registryGallery(),
      content: { overview: "README.md", changelog: "CHANGELOG.md" },
    }),
  );
});

test("source schema accepts the workflow identity icon", async () => {
  await assert.doesNotReject(
    validatePluginSource({
      schemaVersion: 1,
      categories: ["automation"],
      highlights: ["Run vault commands from triggers."],
      appearance: { icon: "workflow", accent: "#0B63D6" },
      gallery: registryGallery(),
      content: { overview: "README.md", changelog: "CHANGELOG.md" },
    }),
  );
});

test("the source schema, media schema and site icon map list the same icons", async () => {
  const read = async (file) => await readFile(file, "utf8");
  const source = JSON.parse(await read("schemas/plugin-source.schema.json"));
  const media = JSON.parse(await read("schemas/plugin-media.schema.json"));
  const fromSource = source.$defs.iconName.enum;
  const fromMedia = media.$defs.appearance.properties.icon.enum;
  const map = (await read("src/components/PluginIdentity.astro")).match(
    /const icons = \{([\s\S]*?)\n\};/,
  )[1];
  const fromSite = [...map.matchAll(/^\s+"?([a-z0-9-]+)"?:/gm)].map(
    (match) => match[1],
  );
  assert.deepEqual([...fromMedia].sort(), [...fromSource].sort());
  assert.deepEqual([...fromSite].sort(), [...fromSource].sort());
});

test("V2 preserves themed logos, manifest author URL and exact structured notes", async (t) => {
  const fixture = await fixtureDir();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const requests = [];
  const metadata = await fetchPluginSourceMetadata({
    payload,
    outputDir: fixture.contentDir,
    assetOutputDir: fixture.assetDir,
    fetchImpl: await sourceFetch({
      source: {
        schemaVersion: 2,
        content: undefined,
        appearance: {
          icon: "search",
          accent: "#F59E0B",
          logo: {
            alt: "Search logo",
            images: {
              light: { path: "registry-assets/logo-light.png" },
              dark: { path: "registry-assets/logo-dark.png" },
            },
          },
        },
      },
      manifest: { authorUrl: "https://author.example/profile" },
      changelog: "## 0.1.0\n\n- Faster search.\n\n## 0.0.9\nOld notes.\n",
      onFetch: (url) => requests.push(url),
    }),
  });
  assert.deepEqual(Object.keys(metadata.appearance.logo.images).sort(), [
    "dark",
    "light",
  ]);
  assert.equal(metadata.appearance.logo.images.full, undefined);
  assert.equal(metadata.authorUrl, "https://author.example/profile");
  assert.equal(metadata.changelog.title, "Search 0.1.0");
  assert.equal(metadata.changelog.description, "- Faster search.");
  assert.deepEqual(metadata.content, {});
  assert.equal(
    requests.some((url) => url.endsWith("README.md")),
    false,
  );
  for (const image of Object.values(metadata.appearance.logo.images))
    assert.equal(
      sha256(
        await readFile(
          new URL(`lapis-search/${image.sha256}.png`, fixture.assetDir),
        ),
      ),
      image.sha256,
    );
});

test("V2 backfills exact published changelogs when source is a newer unreleased version", async () => {
  const { version: _releaseVersion, ...metadataPayload } = payload;
  const metadata = await fetchPluginSourceMetadata({
    payload: metadataPayload,
    releaseVersions: ["0.0.9", "0.0.8", "0.0.7"],
    fetchImpl: await sourceFetch({
      source: {
        schemaVersion: 2,
        content: undefined,
        releases: {
          "0.0.8": {
            changelog: { title: "Authored historical title", tags: ["fix"] },
          },
        },
      },
      changelog:
        "## 0.1.0\n\n- Unreleased feature.\n\n## 0.0.9\n\n- Published search fix.\n",
    }),
  });
  const versions = {
    "0.0.9": { version: "0.0.9", bundle: { sha256: "a".repeat(64) } },
    "0.0.8": { version: "0.0.8", bundle: { sha256: "b".repeat(64) } },
    "0.0.7": {
      version: "0.0.7",
      bundle: { sha256: "c".repeat(64) },
      changelog: {
        title: "Retained verified notes",
        description: "Previously published.",
      },
    },
  };
  const updated = applyPluginSourceMetadata(
    {
      id: metadataPayload.pluginId,
      latestVersion: "0.0.9",
      owner: { name: "Lapis", verified: true },
      source: { repository: metadataPayload.repository },
      versions,
    },
    metadata,
  );
  assert.deepEqual(updated.versions["0.0.9"].changelog, {
    title: "Search 0.0.9",
    description: "- Published search fix.",
  });
  assert.deepEqual(updated.versions["0.0.8"].changelog, {
    title: "Authored historical title",
    tags: ["fix"],
  });
  assert.deepEqual(updated.versions["0.0.7"], versions["0.0.7"]);
  assert.equal(updated.latestVersion, "0.0.9");
  assert.deepEqual(Object.keys(updated.versions), Object.keys(versions));
  for (const version of Object.keys(versions)) {
    assert.deepEqual(
      updated.versions[version].bundle,
      versions[version].bundle,
    );
  }
  assert.doesNotMatch(JSON.stringify(updated.versions), /Unreleased feature/);
});

test("source metadata is validated, derived, hashed, and mirrored deterministically", async () => {
  const fixture = await fixtureDir();
  const fetchImpl = await sourceFetch();
  const first = await fetchPluginSourceMetadata({
    payload,
    fetchImpl,
    outputDir: fixture.contentDir,
    assetOutputDir: fixture.assetDir,
  });
  const second = await fetchPluginSourceMetadata({
    payload,
    fetchImpl,
    outputDir: fixture.contentDir,
    assetOutputDir: fixture.assetDir,
  });
  assert.deepEqual(first, second);
  assert.equal(first.license, "MIT");
  assert.equal(first.links.documentation, "https://lapis.md/plugins/search");
  assert.equal(first.content.overview.mediaType, "text/markdown");
  assert.deepEqual(first.appearance, {
    icon: "search",
    accent: "#F59E0B",
  });
  assert.deepEqual(Object.keys(first.gallery[0]).sort(), [
    "alt",
    "id",
    "images",
  ]);
  assert.equal(first.gallery[0].images.preview.width, 1200);
  assert.equal(first.gallery[0].images.preview.height, 800);
  assert.equal(first.gallery[0].images.preview.mediaType, "image/webp");
  assert.equal(first.gallery[0].images.full.width, 2400);
  assert.equal(first.gallery[0].images.full.height, 1600);
  assert.equal(first.gallery[0].images.full.mediaType, "image/webp");
  assert.equal(
    await readFile(
      new URL(
        `lapis-search/${first.gallery[0].images.preview.sha256}.webp`,
        fixture.assetDir,
      ),
    ).then((bytes) => bytes.byteLength),
    first.gallery[0].images.preview.size,
  );
  assert.equal(
    first.gallery[0].images.full.sha256,
    sha256(await webp(2400, 1600)),
  );
  assert.equal(first.content.overview.size, Buffer.byteLength("# Search\n"));
  assert.equal(
    await readFile(
      new URL("lapis-search/overview.md", fixture.contentDir),
      "utf8",
    ),
    "# Search\n",
  );
  await rm(fixture.root, { recursive: true, force: true });
});

test("standalone repositories resolve source metadata from their root", async () => {
  const fixture = await fixtureDir();
  const urls = [];
  const standalonePayload = {
    ...payload,
    repository: "lapismd/lapis-plugin-tasks",
    packageName: "@lapis-notes/lapis-plugin-tasks",
    pluginId: "lapis-tasks",
  };
  await fetchPluginSourceMetadata({
    payload: standalonePayload,
    outputDir: fixture.contentDir,
    assetOutputDir: fixture.assetDir,
    fetchImpl: await sourceFetch({
      payload: standalonePayload,
      onFetch: (url) => urls.push(url),
    }),
  });
  assert.ok(
    urls.includes(
      `https://raw.githubusercontent.com/lapismd/lapis-plugin-tasks/${sourceCommit}/registry.json`,
    ),
  );
  await rm(fixture.root, { recursive: true, force: true });
});

test("source metadata rejects unsafe paths, insecure links, ownership mismatches, and oversized Markdown", async () => {
  assert.throws(() => assertSafeMarkdownPath("../README.md"), /Unsafe/);
  assert.throws(() => assertSafeAssetPath("../logo.svg"), /Unsafe/);
  await assert.rejects(
    fetchPluginSourceMetadata({
      payload,
      fetchImpl: await sourceFetch({
        source: { documentationUrl: "http://example.test/docs" },
      }),
    }),
    /documentationUrl|documentation URL must use HTTPS/,
  );
  await assert.rejects(
    fetchPluginSourceMetadata({
      payload,
      fetchImpl: await sourceFetch({
        packageJson: { name: "@lapis-notes/other" },
      }),
    }),
    /package\.json name does not match/,
  );
  await assert.rejects(
    fetchPluginSourceMetadata({
      payload,
      fetchImpl: await sourceFetch({
        readme: Buffer.alloc(maxPluginMarkdownBytes + 1, "a"),
      }),
    }),
    /exceeds 262144 bytes/,
  );
});

test("source metadata rejects unsafe logos and incorrect gallery variants", async () => {
  const unsafeSvg = Buffer.from(
    '<svg viewBox="0 0 128 128"><script>alert(1)</script></svg>',
  );
  await assert.rejects(
    fetchPluginSourceMetadata({
      payload,
      fetchImpl: await sourceFetch({
        source: {
          appearance: {
            icon: "search",
            accent: "#F59E0B",
            logo: { path: "registry-assets/logo.svg", alt: "Search logo" },
          },
        },
        logo: unsafeSvg,
      }),
    }),
    /unsafe content/,
  );

  await assert.rejects(
    fetchPluginSourceMetadata({
      payload,
      fetchImpl: await sourceFetch({
        preview: await webp(640, 480),
      }),
    }),
    /preview gallery image must be 1200x800/,
  );

  await assert.rejects(
    fetchPluginSourceMetadata({
      payload,
      fetchImpl: await sourceFetch({
        full: await webp(1200, 800),
      }),
    }),
    /full gallery image must be 2400x1600/,
  );

  await assert.rejects(
    fetchPluginSourceMetadata({
      payload,
      fetchImpl: await sourceFetch({
        full: Buffer.alloc(maxPluginGalleryBytes + 1),
      }),
    }),
    /exceeds 5242880 bytes/,
  );
});

test("source metadata rejects legacy, unsafe, and mismatched gallery paths", async () => {
  const gallery = registryGallery();
  gallery[0].images.preview.path = "registry-assets/gallery/other.preview.webp";
  await assert.rejects(
    fetchPluginSourceMetadata({
      payload,
      fetchImpl: await sourceFetch({ source: { gallery } }),
    }),
    /overview preview image must use registry-assets\/gallery\/overview\.preview\.webp/,
  );

  await assert.rejects(
    fetchPluginSourceMetadata({
      payload,
      fetchImpl: await sourceFetch({
        source: {
          gallery: [
            {
              id: "overview",
              path: "registry-assets/gallery/overview.preview.webp",
              surface: "desktop",
              alt: "Legacy gallery image",
            },
          ],
        },
      }),
    }),
    /Invalid registry\.json/,
  );

  const legacyDescriptionGallery = registryGallery();
  legacyDescriptionGallery[0].card.description =
    "Legacy single-colour description.";
  await assert.rejects(
    fetchPluginSourceMetadata({
      payload,
      fetchImpl: await sourceFetch({
        source: { gallery: legacyDescriptionGallery },
      }),
    }),
    /Invalid registry\.json/,
  );

  const legacyLayoutGallery = registryGallery();
  legacyLayoutGallery[0].card.layout = "copy-right";
  await assert.rejects(
    fetchPluginSourceMetadata({
      payload,
      fetchImpl: await sourceFetch({
        source: { gallery: legacyLayoutGallery },
      }),
    }),
    /Invalid registry\.json/,
  );

  const oversizedDescriptionGallery = registryGallery();
  oversizedDescriptionGallery[0].card.description = [
    { text: "a".repeat(100), tone: "neutral" },
    { text: "b".repeat(81), tone: "cyan" },
  ];
  await assert.rejects(
    fetchPluginSourceMetadata({
      payload,
      fetchImpl: await sourceFetch({
        source: { gallery: oversizedDescriptionGallery },
      }),
    }),
    /card description exceeds 180 characters/,
  );

  const unsafeCropGallery = registryGallery();
  unsafeCropGallery[0].capture.focus = {
    x: 0.8,
    y: 0,
    width: 0.3,
    height: 1,
  };
  await assert.rejects(
    fetchPluginSourceMetadata({
      payload,
      fetchImpl: await sourceFetch({
        source: { gallery: unsafeCropGallery },
      }),
    }),
    /custom focus must stay inside/,
  );
});

async function sourceFetch(options = {}) {
  const activePayload = options.payload ?? payload;
  const packageRoot =
    activePayload.repository === "lapismd/lapis-plugins"
      ? "packages/search/"
      : "";
  const base = `https://raw.githubusercontent.com/${activePayload.repository}/${sourceCommit}/${packageRoot}`;
  const source = {
    schemaVersion: 1,
    categories: ["search", "navigation"],
    highlights: ["Search vault content quickly."],
    documentationUrl: "https://lapis.md/plugins/search",
    appearance: { icon: "search", accent: "#F59E0B" },
    gallery: registryGallery(),
    content: { overview: "README.md", changelog: "CHANGELOG.md" },
    ...options.source,
  };
  const packageJson = {
    name: activePayload.packageName,
    version: "0.1.0",
    license: "MIT",
    homepage: "https://lapis.md/plugins/search",
    repository: `https://github.com/${activePayload.repository}.git`,
    bugs: { url: `https://github.com/${activePayload.repository}/issues` },
    ...options.packageJson,
  };
  const manifest = {
    id: activePayload.pluginId,
    name: "Search",
    version: "0.1.0",
    minAppVersion: "0.1.0",
    description: "Search the active vault.",
    author: "Lapis Notes",
    isDesktopOnly: false,
    ...options.manifest,
  };
  const files = new Map([
    [`${base}registry.json`, jsonBytes(source)],
    [`${base}package.json`, jsonBytes(packageJson)],
    [`${base}manifest.json`, jsonBytes(manifest)],
    [`${base}README.md`, options.readme ?? Buffer.from("# Search\n")],
    [`${base}CHANGELOG.md`, Buffer.from(options.changelog ?? "# Changelog\n")],
    [
      `${base}registry-assets/gallery/overview.preview.webp`,
      options.preview ?? (await webp(1200, 800)),
    ],
    [
      `${base}registry-assets/gallery/overview.full.webp`,
      options.full ?? (await webp(2400, 1600)),
    ],
  ]);
  if (source.appearance?.logo) {
    const assets = source.appearance.logo.images
      ? Object.values(source.appearance.logo.images)
      : [source.appearance.logo];
    for (const asset of assets)
      files.set(`${base}${asset.path}`, options.logo ?? (await png(128, 128)));
  }
  return async (url) => {
    options.onFetch?.(String(url));
    const bytes = files.get(String(url));
    if (!bytes) return { ok: false, status: 404, headers: new Headers() };
    return {
      ok: true,
      status: 200,
      headers: { get: () => String(bytes.byteLength) },
      arrayBuffer: async () =>
        bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ),
    };
  };
}

function jsonBytes(value) {
  return Buffer.from(`${JSON.stringify(value)}\n`);
}

async function fixtureDir() {
  const root = await mkdtemp(path.join(tmpdir(), "lapis-source-metadata-"));
  const contentDir = new URL("generated/v1/content/", `file://${root}/`);
  const assetDir = new URL("generated/v1/assets/", `file://${root}/`);
  await mkdir(contentDir, { recursive: true });
  await mkdir(assetDir, { recursive: true });
  return { root, contentDir, assetDir };
}

function png(width, height) {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 139, g: 92, b: 246, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

function webp(width, height) {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 139, g: 92, b: 246, alpha: 1 },
    },
  })
    .webp({ lossless: true })
    .toBuffer();
}

function registryGallery() {
  return [
    {
      id: "overview",
      alt: "Search results in Lapis Notes",
      images: {
        preview: {
          path: "registry-assets/gallery/overview.preview.webp",
        },
        full: { path: "registry-assets/gallery/overview.full.webp" },
      },
      capture: {
        storyId: "plugins-search-registry-screenshots--search-sidebar",
        focus: "right-sidebar",
      },
      card: {
        headline: [
          { text: "Search every note", tone: "neutral" },
          { text: "from one place", tone: "violet" },
        ],
        description: [
          { text: "Filter indexed results", tone: "violet" },
          { text: "without leaving the workspace.", tone: "neutral" },
        ],
      },
    },
  ];
}
