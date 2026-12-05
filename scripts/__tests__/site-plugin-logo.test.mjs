import assert from "node:assert/strict";
import test from "node:test";
import { displayAppearance } from "../../src/lib/registry-data.ts";

test("the dark registry uses its themed logo and retains single-image and glyph fallbacks", () => {
  const identity = { icon: "package", accent: "#123456" };
  const light = { url: "https://example.org/light.png" };
  const dark = { url: "https://example.org/dark.png" };
  const actual = (images) =>
    displayAppearance({ ...identity, logo: { alt: "Notebook", images } });
  assert.deepEqual(actual({ light, dark }).logo, { ...dark, alt: "Notebook" });
  assert.deepEqual(actual({ full: light }).logo, { ...light, alt: "Notebook" });
  assert.deepEqual(displayAppearance(identity), identity);
});
