// bug-watch.js in two of the factory's tabs, each in a vm context, sharing localStorage and Node's BroadcastChannel.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { runInNewContext } from "node:vm";

const SCRIPT = readFileSync(join(import.meta.dirname, "bug-watch.js"), "utf8");
const DETAIL = { request: "r-1", patch: "p-a", bug: 2096949 };
// Node's, closed after each test: an open one keeps the process running.
const open: BroadcastChannel[] = [];
class Channel extends BroadcastChannel {
  constructor(name: string) {
    super(name);
    open.push(this);
  }
}

// The notice's minute shouldn't keep the process running either.
const unrefTimeout = (f: () => void, ms: number) => setTimeout(f, ms).unref();

function tab(storage: Map<string, string>, match: boolean | object) {
  const notices: string[] = [];
  const posted: unknown[] = [];
  const window = new EventTarget() as EventTarget & Record<string, unknown>;
  const document = Object.assign(new EventTarget(), {
    visibilityState: "visible",
    activeElement: null,
    body: { appendChild() {} },
    createElement: () => {
      const el: Record<string, unknown> = { style: {}, append() {}, appendChild() {}, replaceChildren() {}, remove() {}, addEventListener() {}, matches: () => false };
      Object.defineProperty(el, "textContent", { set: (t: string) => t.startsWith("Bug ") && notices.push(t), get: () => "" });
      return el;
    },
  });
  const localStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) };
  const json = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  const fetch = (url: string, init: { body: string }) => {
    if (url === "/api/bugs/filed") return json({ settled: [], matches: typeof match === "object" ? [match] : match ? [{ key: "r-1\np-a", ...DETAIL, title: "Fix a" }] : [] });
    posted.push(JSON.parse(init.body));
    return json({ ok: true });
  };
  runInNewContext(SCRIPT, { window, document, localStorage, fetch, setTimeout: unrefTimeout, clearTimeout, BroadcastChannel: Channel, CustomEvent, JSON, Date, console });
  return { window: window as unknown as EventTarget & { ffBugWatch: { add: (d: object) => void; check: () => Promise<void> } }, notices, posted };
}

describe("a bug found among those you filed", () => {
  it("shows in the tab showing its patch, even when another tab found it, and as a notice only when none does", async () => {
    const storage = new Map<string, string>();
    const finder = tab(storage, true);
    const viewer = tab(storage, false);
    const shown: unknown[] = [];
    viewer.window.addEventListener("ff-bug-recorded", (e) => {
      shown.push((e as CustomEvent).detail);
      e.preventDefault();
    });
    finder.window.ffBugWatch.add({ request: "r-1", patch: "p-a", summary: "s", title: "Fix a" });
    await finder.window.ffBugWatch.check();
    await new Promise((done) => setTimeout(done, 700));
    assert.deepEqual(shown.map((d) => { const { request, patch, bug } = d as typeof DETAIL; return { request, patch, bug }; }), [DETAIL], "the viewer tab shows it");
    assert.deepEqual(finder.notices, [], "no notice where it was found");

    // Those tabs closed: none shows it.
    for (const c of open.splice(0)) c.close();
    const alone = tab(new Map(), true);
    alone.window.ffBugWatch.add({ request: "r-1", patch: "p-a", summary: "s", title: "Fix a" });
    await alone.window.ffBugWatch.check();
    await new Promise((done) => setTimeout(done, 700));
    assert.deepEqual(alone.notices, ["Bug 2096949 recorded for Fix a"], "no tab shows it: a notice");
  });
  it("puts a finding on the bug filed for it", async () => {
    const t = tab(new Map(), { key: "r-1\nfinding:j-1:0", request: "r-1", patch: "finding:j-1:0", title: "A leak", bug: 2096950 });
    t.window.ffBugWatch.add({ request: "r-1", patch: "finding:j-1:0", summary: "A leak", title: "A leak" });
    await t.window.ffBugWatch.check();
    assert.deepEqual(t.posted, [{ cmd: "file-finding", request: "r-1", key: "j-1:0", bug: 2096950 }]);
  });
  after(() => {
    for (const c of open.splice(0)) c.close();
  });
});
