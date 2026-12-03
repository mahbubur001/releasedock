// Run with `npm run test` (Node's built-in test runner; Node strips the types).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkSvnUsername, EMAIL_USERNAME, USERNAME_CHARACTERS } from "./svnUsername.ts";

test("accepts WordPress.org usernames as typed", () => {
  assert.deepEqual(checkSvnUsername("habibjh"), { value: "habibjh", note: undefined });
  assert.deepEqual(checkSvnUsername("Habib_JH-2.0"), { value: "Habib_JH-2.0", note: undefined });
  assert.deepEqual(checkSvnUsername(""), { value: "" });
});

test("trims spaces at the ends only when final", () => {
  assert.equal(checkSvnUsername("  habibjh  ").value, "  habibjh  ");
  assert.equal(checkSvnUsername("  habibjh  ", true).value, "habibjh");
  assert.equal(checkSvnUsername("  habibjh  ").error, undefined);
});

test("rejects an email address as soon as @ is typed", () => {
  assert.equal(checkSvnUsername("habibjh.me@gmail.com").error, EMAIL_USERNAME);
  assert.equal(checkSvnUsername("habib@").error, EMAIL_USERNAME);
});

test("rejects characters WordPress.org usernames never have", () => {
  assert.equal(checkSvnUsername("habib/jh").error, USERNAME_CHARACTERS);
  assert.equal(checkSvnUsername("habibé").error, USERNAME_CHARACTERS);
});

test("takes the username from a pasted profile link", () => {
  for (const link of ["https://profiles.wordpress.org/habibjh/", "profiles.wordpress.org/habibjh", " http://Profiles.WordPress.org/habibjh/#content "]) {
    assert.deepEqual(checkSvnUsername(link), { value: "habibjh", note: "Taken from your profile link." }, link);
  }
});
