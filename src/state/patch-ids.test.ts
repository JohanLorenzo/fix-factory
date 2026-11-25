import assert from "node:assert/strict";
import { test } from "node:test";
import { droppedPatch, outOfLatestFix, patchAt, patchIndex } from "./patch-ids.ts";
import type { ItemView } from "../types.ts";

const items = (item: Partial<ItemView>, landedAt: Record<string, string> = {}) => ({ items: { "i-a": { id: "i-a", ...item } as ItemView }, landedAt });

test("a patch is its run's commit by the import's mapping, else by position", () => {
  const mapped = items({ patchIds: { "j-1": ["p-a", "p-a-2"], "j-2": ["p-a-2"] }, latestPatchIds: ["p-a-2"], commitCount: 1 });
  assert.equal(patchAt(mapped, "i-a", "j-2", 0), "p-a-2", "its first commit is the second patch: the first was dropped");
  assert.equal(patchIndex(mapped, "i-a", "j-1", "p-a-2"), 1);
  assert.equal(patchIndex(mapped, "i-a", "j-2", "p-a"), -1);
  assert.ok(droppedPatch(mapped, { id: "p-a", item: "i-a" }) && outOfLatestFix(mapped, { id: "p-a", item: "i-a" }));
  assert.ok(!outOfLatestFix(mapped, { id: "p-a-2", item: "i-a" }), "kept, though beyond its one commit by position");
  const landed = items({ patchIds: { "j-1": ["p-a"], "j-2": ["p-a-2"] }, latestPatchIds: ["p-a-2"] }, { "p-a": "2026-11-25T13:59:55Z" });
  assert.ok(!droppedPatch(landed, { id: "p-a", item: "i-a" }), "landed, not dropped: its author went on with a new commit in its place");
  const old = items({ commitCount: 1 });
  assert.equal(patchAt(old, "i-a", undefined, 1), "p-a-2");
  assert.ok(!droppedPatch(old, { id: "p-a-2", item: "i-a" }), "only an import's mapping drops one for the planner");
  assert.ok(outOfLatestFix(old, { id: "p-a-2", item: "i-a" }), "beyond its latest fix's commits");
});
