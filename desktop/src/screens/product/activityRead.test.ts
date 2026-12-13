import { test } from "node:test";
import assert from "node:assert/strict";
import { readOnLeave } from "./activityRead.ts";

test("leaving Activity marks the newest unread commit that was shown", () => {
  assert.equal(readOnLeave([3858693, 3858001], [3858693, 3858001, 3816091]), 3858693);
});

test("nothing to mark when nothing was unread", () => {
  assert.equal(readOnLeave([], [3858693, 3816091]), undefined);
});

test("nothing to mark when the log didn't load", () => {
  assert.equal(readOnLeave([3858693], []), undefined);
});

test("a commit that wasn't on screen stays unread", () => {
  assert.equal(readOnLeave([3870000, 3858693], [3858693, 3816091]), 3858693);
  assert.equal(readOnLeave([3870000], [3858693, 3816091]), undefined);
});
