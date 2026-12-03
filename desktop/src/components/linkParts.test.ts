import { test } from "node:test";
import assert from "node:assert/strict";
import { linkParts } from "./linkParts.ts";

test("links web addresses without trailing punctuation", () => {
  assert.deepEqual(linkParts("See https://wordpress.org/support/topic/x/. Thanks"), [
    { text: "See " },
    { text: "https://wordpress.org/support/topic/x/", href: "https://wordpress.org/support/topic/x/" },
    { text: ". Thanks" },
  ]);
  assert.deepEqual(linkParts("(https://example.com)"), [{ text: "(" }, { text: "https://example.com", href: "https://example.com" }, { text: ")" }]);
});

test("links #123 to GitHub issues only when the product has a GitHub repository", () => {
  const gh = "https://github.com/radiustheme/news-ticker.git";
  assert.deepEqual(linkParts("Fixes #42 and (#7)", gh), [
    { text: "Fixes " }, { text: "#42", href: "https://github.com/radiustheme/news-ticker/issues/42" },
    { text: " and (" }, { text: "#7", href: "https://github.com/radiustheme/news-ticker/issues/7" }, { text: ")" },
  ]);
  assert.deepEqual(linkParts("Fixes #42"), [{ text: "Fixes #42" }]);
  assert.deepEqual(linkParts("color#fff", gh), [{ text: "color#fff" }]);
});

test("plain text stays one part", () => {
  assert.deepEqual(linkParts("Release 1.0.5"), [{ text: "Release 1.0.5" }]);
  assert.deepEqual(linkParts(""), []);
});
