import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COPY_MAX_ENTRIES, copyArtifacts, gitDirFor, keptPath } from "./kept.ts";

test("a removed worktree's paths are read from its kept copy, its commits from the main checkout", () => {
  const root = mkdtempSync(join(tmpdir(), "kept-test-"));
  try {
    const dirs = { stateDir: "/state", worktreesDir: join(root, "wt"), firefoxRepo: "/ff" };
    assert.equal(keptPath(dirs, root), root, "still there");
    assert.equal(keptPath(dirs, join(root, "wt/a")), "/state/kept/a");
    assert.equal(keptPath(dirs, join(root, "wt/a/artifacts/x.md")), "/state/kept/a/artifacts/x.md");
    assert.equal(keptPath(dirs, "/elsewhere/a"), "/elsewhere/a");
    assert.equal(gitDirFor(dirs, root), root);
    assert.equal(gitDirFor(dirs, join(root, "wt/a")), "/ff");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("copyArtifacts copies a tree's artifacts/ with their times, leaving out the files over the limit and saying which", () => {
  const root = mkdtempSync(join(tmpdir(), "kept-test-"));
  try {
    mkdirSync(join(root, "wt/artifacts/sub"), { recursive: true });
    writeFileSync(join(root, "wt/artifacts/evidence.md"), "e");
    utimesSync(join(root, "wt/artifacts/evidence.md"), new Date("2026-11-23T22:07:00Z"), new Date("2026-11-23T22:07:00Z"));
    writeFileSync(join(root, "wt/artifacts/sub/profile.json"), "x".repeat(100));
    assert.deepEqual(copyArtifacts(join(root, "wt"), join(root, "item"), 10), { files: 1, skipped: ["sub/profile.json"] });
    assert.equal(readFileSync(join(root, "item/artifacts/evidence.md"), "utf8"), "e");
    assert.equal(statSync(join(root, "item/artifacts/evidence.md")).mtime.toISOString(), "2026-11-23T22:07:00.000Z");
    assert.equal(readFileSync(join(root, "item/skipped.txt"), "utf8"), "sub/profile.json\n");
    assert.deepEqual(copyArtifacts(join(root, "none"), join(root, "item"), 10), { files: 0, skipped: [] });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("copyArtifacts replaces what an earlier removal kept, read-only files (git's packs) included", () => {
  const root = mkdtempSync(join(tmpdir(), "kept-test-"));
  try {
    mkdirSync(join(root, "wt/artifacts/repo/.git"), { recursive: true });
    writeFileSync(join(root, "wt/artifacts/repo/.git/pack.idx"), "1");
    chmodSync(join(root, "wt/artifacts/repo/.git/pack.idx"), 0o444);
    copyArtifacts(join(root, "wt"), join(root, "item"), 10);
    chmodSync(join(root, "wt/artifacts/repo/.git/pack.idx"), 0o644);
    writeFileSync(join(root, "wt/artifacts/repo/.git/pack.idx"), "2");
    utimesSync(join(root, "wt/artifacts/repo/.git/pack.idx"), new Date("2026-11-24T00:00:00Z"), new Date("2026-11-24T00:00:00Z"));
    assert.deepEqual(copyArtifacts(join(root, "wt"), join(root, "item"), 10), { files: 1, skipped: [] });
    assert.equal(readFileSync(join(root, "item/artifacts/repo/.git/pack.idx"), "utf8"), "2");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("copyArtifacts leaves the files it copied unchanged, and looks at no more than COPY_MAX_ENTRIES entries, a folder's files first", () => {
  const root = mkdtempSync(join(tmpdir(), "kept-test-"));
  try {
    mkdirSync(join(root, "wt/artifacts/tree"), { recursive: true });
    for (let i = 0; i < COPY_MAX_ENTRIES + 5; i++) writeFileSync(join(root, "wt/artifacts/tree", `f${i}`), "");
    writeFileSync(join(root, "wt/artifacts/evidence.md"), "e");
    const first = copyArtifacts(join(root, "wt"), join(root, "item"), 10);
    assert.equal(first.files, COPY_MAX_ENTRIES - 1); // All but the folder itself.
    assert.equal(readFileSync(join(root, "item/artifacts/evidence.md"), "utf8"), "e");
    assert.match(first.skipped[0]!, /^tree\/f\d+ and what follows it: over 20000 entries$/);
    assert.equal(copyArtifacts(join(root, "wt"), join(root, "item"), 10).files, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
