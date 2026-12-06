// send.js runs in a vm context with a fetch that fails as told.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { runInNewContext } from "node:vm";

const SEND = readFileSync(join(import.meta.dirname, "send.js"), "utf8");

type Answer = "offline" | { status: number; body: unknown };

function loadPage(answers: Answer[]) {
  const listeners = new Map<string, ((e: { preventDefault(): void; returnValue?: string }) => void)[]>();
  const tries: { key: string; body: string }[] = [];
  const bar = { style: { display: "", cssText: "" }, id: "", firstChild: { textContent: "" }, lastChild: { hidden: false, textContent: "", type: "", style: { cssText: "" }, addEventListener() {} } };
  const element = () => bar.lastChild;
  const win: Record<string, unknown> = {
    document: {
      visibilityState: "visible",
      body: { appendChild() {} },
      createElement: (tag: string) => (tag === "div" ? Object.assign(bar, { setAttribute() {}, appendChild() {} }) : element()),
      addEventListener() {},
    },
    addEventListener(type: string, f: (e: { preventDefault(): void }) => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), f]);
    },
    fetch(_url: string, init: { headers: Record<string, string>; body: string }) {
      tries.push({ key: init.headers["X-Send-Key"], body: init.body });
      const a = answers.shift() ?? { status: 200, body: { ok: true } };
      if (a === "offline") return Promise.reject(new TypeError("NetworkError"));
      return Promise.resolve({ ok: a.status < 300, status: a.status, json: () => Promise.resolve(a.body) });
    },
    crypto: { getRandomValues: (a: Uint8Array) => a.forEach((_, i) => (a[i] = i + tries.length)) },
    AbortController,
    URLSearchParams,
    Promise,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
  };
  win.window = win;
  runInNewContext(SEND, win);
  const ffSend = win.ffSend as ((body: unknown) => Promise<unknown>) & { pending(): number };
  return {
    ffSend,
    tries,
    bar,
    leaving() {
      let prevented = false;
      for (const f of listeners.get("beforeunload") ?? []) f({ preventDefault: () => (prevented = true) });
      return prevented;
    },
    online: () => (listeners.get("online") ?? []).forEach((f) => f({ preventDefault() {} })),
  };
}

const settle = () => new Promise((done) => setImmediate(done));

describe("send.js", () => {
  beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] }));
  afterEach(() => mock.timers.reset());

  it("tries a send again with the same key until it gets through, holding the next one, and says so", async () => {
    const page = loadPage(["offline", { status: 503, body: { error: "gateway" } }]);
    let done = 0;
    void page.ffSend({ cmd: "approve" }).then(() => done++);
    void page.ffSend({ cmd: "tell-factory", text: "b" }).then(() => done++);
    await settle();
    assert.equal(page.tries.length, 1);
    assert.equal(page.bar.style.display, "flex");
    assert.match(page.bar.firstChild.textContent, /Waiting for the network to send 2 actions to the factory: next try in 1 s/);
    assert.equal(page.leaving(), true);
    mock.timers.tick(1000);
    await settle();
    assert.equal(page.tries.length, 2);
    // The 503 waits twice as long, or until the network is back.
    page.online();
    await settle();
    await settle();
    assert.equal(done, 2);
    assert.deepEqual(
      page.tries.map((t) => [t.key, JSON.parse(t.body).cmd]),
      [
        [page.tries[0].key, "approve"],
        [page.tries[0].key, "approve"],
        [page.tries[0].key, "approve"],
        [page.tries[3].key, "tell-factory"],
      ],
    );
    assert.notEqual(page.tries[3].key, page.tries[0].key);
    assert.match(page.tries[0].key, /^[0-9a-f]{16}$/);
    assert.equal(page.bar.style.display, "none");
    assert.equal(page.leaving(), false);
  });

  it("gives the caller what the server refused, and goes on with the next", async () => {
    const page = loadPage([{ status: 400, body: { error: "unknown push nope" } }]);
    const refused = page.ffSend({ cmd: "approve-push" });
    await assert.rejects(refused, /unknown push nope/);
    assert.deepEqual(await page.ffSend({ cmd: "approve" }), { ok: true });
    assert.equal(page.ffSend.pending(), 0);
  });

  it("sends a form's fields as a form", async () => {
    const page = loadPage([]);
    await page.ffSend(new URLSearchParams({ command: "{}", text: "a b" }));
    assert.equal(page.tries[0].body, "command=%7B%7D&text=a+b");
  });
});
