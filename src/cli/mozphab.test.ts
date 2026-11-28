import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { plainLog, runDir, runExit, sendInput, startRun } from "./mozphab.ts";

// The runs' interactive bash reads ~/.bashrc, which can do anything (yours, anyway): an empty home. This file runs in a
// process of its own.
process.env.HOME = mkdtempSync(join(tmpdir(), "mozphab-home-"));

async function until<T>(f: () => T | undefined, what: string): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const v = f();
    if (v !== undefined) return v;
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${what}`);
}

test("plainLog: a terminal's output without its colors, lines gone back over as last written", () => {
  assert.equal(plainLog("\x1b[32mok\x1b[0m\r\nwait 1\rwait 2\r\ndone\r"), "ok\nwait 2\ndone");
});

test("a run: in a terminal (colors), its question answered, then a job of its request's with its log and moz-phab's profile", async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "mozphab-"));
  try {
    const mozbuild = join(stateDir, "mozbuild");
    mkdirSync(join(mozbuild, "moz-phab", "profiles"), { recursive: true });
    const profile = join(mozbuild, "moz-phab", "profiles", "profile-20261128-100000-1.json");
    const command = `[ -t 1 ] && printf '\\033[32mtty\\033[0m\\n'; read -p 'Submit to https://phabricator.services.mozilla.com (YES/No/Always)? ' a; echo "got $a"; echo '{}' > ${profile}`;
    const id = startRun(stateDir, { request: "r-a", stack: "s", name: "moz-phab submit", command, cwd: stateDir, mozbuild }, "bash");
    assert.equal(startRun(stateDir, { request: "r-a", stack: "s", name: "moz-phab submit", command, cwd: stateDir, mozbuild }, "bash"), id, "running already: the same run");
    const dir = runDir(stateDir, id);
    const out = () => (existsSync(join(dir, "out")) ? readFileSync(join(dir, "out"), "utf8") : "");
    await until(() => (out().includes("(YES/No/Always)? ") ? true : undefined), "the question");
    assert.match(out(), /\x1b\[32mtty\x1b\[0m/);
    assert.ok(sendInput(dir, "yes"));
    assert.equal(await until(() => runExit(dir), "its end"), 0);
    const commands = await until(() => (existsSync(join(stateDir, "commands.jsonl")) ? readFileSync(join(stateDir, "commands.jsonl"), "utf8") : undefined), "its record");
    const c = JSON.parse(commands.trim());
    assert.deepEqual([c.cmd, c.request, c.job, c.stack, c.name, c.exitCode, c.profiles], ["mozphab-ran", "r-a", id, "s", "moz-phab submit", 0, 1]);
    // What its shell's startup files print comes first (/etc/bash.bashrc's sudo hint…): not the test's.
    assert.match(readFileSync(join(stateDir, "jobs", id, "out.log"), "utf8"), /(^|\n)tty\nSubmit to [^\n]*\? yes\ngot yes\n/);
    assert.equal(readFileSync(join(stateDir, "jobs", id, "mach-profile-1.json"), "utf8"), "{}\n");
    assert.ok(!sendInput(dir, "yes"), "ended");
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("a run interrupted: ctrl-c, as in a terminal", async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "mozphab-"));
  try {
    const id = startRun(stateDir, { request: "r-a", stack: "s", name: "moz-phab submit", command: "echo started; sleep 30", cwd: stateDir, mozbuild: stateDir }, "bash");
    const dir = runDir(stateDir, id);
    await until(() => (existsSync(join(dir, "out")) && readFileSync(join(dir, "out"), "utf8").includes("started") ? true : undefined), "its start");
    sendInput(dir, "interrupt");
    assert.notEqual(await until(() => runExit(dir), "its end"), 0);
    await until(() => (existsSync(join(stateDir, "commands.jsonl")) ? true : undefined), "its record");
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});
