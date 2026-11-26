import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compiledTree, makeBuildSlots, runsMachBuild } from "./build-slots.ts";
import { mozconfig } from "../cli/worktree.ts";

const script = join(import.meta.dirname, "build-slots.ts");

test("runsMachBuild: a mach build anywhere in the command line, not other mach commands", () => {
  assert.ok(runsMachBuild("./mach build"));
  assert.ok(runsMachBuild("cd /wt && ./mach build binaries 2>&1 | tail"));
  assert.ok(runsMachBuild("MOZCONFIG=x ../mach -v build"));
  assert.ok(!runsMachBuild("./mach test dom/base/test"));
  assert.ok(!runsMachBuild("./mach buildsymbols"));
  assert.ok(!runsMachBuild("echo mach build"));
});

test("compiledTree: by the tree's mozconfig, as worktree.ts writes it", () => {
  const dir = mkdtempSync(join(tmpdir(), "slots-"));
  try {
    assert.ok(!compiledTree(dir), "no mozconfig: not a tree the factory made");
    for (const [build, compiled] of [["artifact", false], ["debug", false], ["opt", true], ["full", true]] as const) {
      writeFileSync(join(dir, "mozconfig"), mozconfig(build));
      assert.equal(compiledTree(dir), compiled, build);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the hook hands a native build to the wrapper, and leaves anything else as it is", () => {
  const dir = mkdtempSync(join(tmpdir(), "slots-"));
  try {
    writeFileSync(join(dir, "mozconfig"), mozconfig("full"));
    const hook = (command: string) => spawnSync(process.execPath, [script, "hook", "/state", "3"], { input: JSON.stringify({ cwd: dir, tool_input: { command, description: "d" } }), encoding: "utf8" }).stdout;
    const out = JSON.parse(hook("./mach build"));
    assert.equal(out.hookSpecificOutput.hookEventName, "PreToolUse");
    assert.equal(out.hookSpecificOutput.updatedInput.description, "d");
    assert.match(out.hookSpecificOutput.updatedInput.command, /build-slots\.ts' 'run' '\/state' '3' '\.\/mach build'$/);
    assert.equal(hook("./mach test x"), "");
    writeFileSync(join(dir, "mozconfig"), mozconfig("artifact"));
    assert.equal(hook("./mach build"), "", "an artifact build needs no slot");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the wrapper runs the command in a free slot, waits while every slot is held, and passes its exit code on", async () => {
  const state = mkdtempSync(join(tmpdir(), "slots-"));
  try {
    makeBuildSlots(state, 1);
    const out = join(state, "out");
    assert.equal(spawnSync(process.execPath, [script, "run", state, "1", `echo ran > '${out}'; exit 3`]).status, 3);
    assert.equal(readFileSync(out, "utf8"), "ran\n");
    // Another agent's build holds the only slot for a moment.
    const holder = spawn("flock", [join(state, "build-slots", "0"), "sleep", "2"]);
    await new Promise((r) => setTimeout(r, 300));
    const start = Date.now();
    const r = spawnSync(process.execPath, [script, "run", state, "1", "true"], { encoding: "utf8" });
    assert.equal(r.status, 0);
    assert.match(r.stderr, /Waiting for one of the 1 native build slots/);
    assert.ok(Date.now() - start >= 1500, "it waited for the slot");
    holder.kill();
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
});
