import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { handleWatchLines, patchIdsFor } from "./handlers.ts";
import { jsonLines } from "./runner.ts";
import { ID, Scenario } from "./testkit.ts";

const lines = [
  { type: "lando", landoJobId: 3, status: "landed" },
  { type: "pushed", rev: "abc", pushId: 1, url: "u" },
  { type: "job-failed", taskId: "T1", retryId: 0, jobId: 1, jobName: "test-linux/opt-xpcshell-2", platform: "linux", result: "testfailed", tier: 1 },
  { type: "progress", done: 3, total: 10, failures: 1 },
  { type: "progress", done: 3, total: 10, failures: 1 },
  { type: "finished", result: "failures", summary: "1 failed job", rev: "abc", done: 10, total: 10, failures: 1, notRun: [] },
];

describe("try.ts watch lines", () => {
  it("become try-pushed, try-job-failed, try-progress and try-finished, once each", () => {
    const sc = new Scenario("burndown", { folder: "a" });
    const events = handleWatchLines(sc.state(), sc.view(), "unskip", lines);
    assert.deepEqual(
      events.map((e) => e.type),
      ["try-pushed", "try-job-failed", "try-progress", "try-finished"],
    );
    for (const e of events) sc.add(e);
    const s = sc.state();
    assert.deepEqual(s.pushes.unskip.progress, { done: 3, total: 10, failures: 1 });
    assert.equal(s.pushes.unskip.result, "failures");
    // Read again from the start after a restart: nothing new.
    assert.deepEqual(handleWatchLines(sc.state(), sc.view(), "unskip", lines), []);
    assert.equal(sc.events.filter((e) => e.type === "try-job-failed" && e.request === ID).length, 1);
  });

  it("are read as they arrive: only complete lines", () => {
    const text = `${JSON.stringify(lines[1])}\n${JSON.stringify(lines[2])}\n{"type": "prog`;
    const first = jsonLines(text);
    assert.equal(first.lines.length, 2);
    const rest = jsonLines(`${text}ress", "done": 1, "total": 2, "failures": 0}\n`, first.next);
    assert.deepEqual(rest.lines, [{ type: "progress", done: 1, total: 2, failures: 0 }]);
  });
});

describe("patchIdsFor", () => {
  it("never gives a new commit the id of another item's patch", () => {
    // i-x's third patch and i-x-3's first would both be p-x-3.
    const patches = {
      "p-x": { id: "p-x", item: "i-x", title: "Bug 1 - One" },
      "p-x-2": { id: "p-x-2", item: "i-x", title: "Bug 1 - Two" },
      "p-x-3": { id: "p-x-3", item: "i-x-3", title: "Bug 2 - Other", revision: 3 },
    };
    const s = { patches } as unknown as Parameters<typeof patchIdsFor>[0];
    const ids = patchIdsFor(s, "i-x", [{ title: "Bug 1 - New" }, { title: "Bug 1 - One" }, { title: "Bug 1 - Two" }]);
    assert.deepEqual(ids, ["p-x-4", "p-x", "p-x-2"]);
  });

  it("never gives a new commit, by its position, the id of a patch that landed", () => {
    const patches = {
      "p-x": { id: "p-x", item: "i-x", title: "Bug 1 - One", revision: 1 },
      "p-x-2": { id: "p-x-2", item: "i-x", title: "Bug 2 - Landed", revision: 2 },
    };
    const s = { patches, landedAt: { "p-x-2": "2026-11-25T00:00:00.000Z" } } as unknown as Parameters<typeof patchIdsFor>[0];
    // Its author dropped the landed commit and made another in its place.
    assert.deepEqual(patchIdsFor(s, "i-x", [{ title: "Bug 1 - One" }, { title: "Bug XXXXXXX - New" }]), ["p-x", "p-x-3"]);
  });
});
