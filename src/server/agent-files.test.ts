import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { itemFilePath } from "./agent-files.ts";
import type { ItemView, RequestState } from "../types.ts";

test("an author's note is read from its kept copy when its worktree was made again without it", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "agent-files-test-")));
  try {
    const dirs = { stateDir: join(root, "state"), worktreesDir: join(root, "wt") };
    const cwd = join(dirs.worktreesDir, "r-i");
    mkdirSync(join(cwd, "artifacts"), { recursive: true });
    writeFileSync(join(cwd, "artifacts/build.txt"), "");
    const kept = join(dirs.stateDir, "kept/r-i/artifacts");
    mkdirSync(kept, { recursive: true });
    writeFileSync(join(kept, "evidence.md"), "");
    const r = { id: "r", jobs: { j: { name: "investigate-and-fix", cwd } } } as unknown as RequestState;
    const i = { id: "i", jobs: ["j"] } as unknown as ItemView;
    assert.equal(itemFilePath(r, i, "artifacts/evidence.md", dirs), join(kept, "evidence.md"));
    assert.equal(itemFilePath(r, i, "artifacts/build.txt", dirs), join(cwd, "artifacts/build.txt"), "the live worktree's first");
    assert.equal(itemFilePath(r, i, "artifacts/none.md", dirs), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
