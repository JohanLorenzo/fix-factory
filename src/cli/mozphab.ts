// The moz-phab commands the page runs for you (its moz-phab buttons), each in a terminal of its own: script(1) gives
// it a pty, so moz-phab colors its output and asks its questions as in yours, in your interactive shell (your
// mozPhabCommand may be an alias of your .bashrc). The page shows its output as it comes and answers its
// "Submit to … (YES/No/Always)?" (yes, or ctrl-c).
//
// A run is detached from the server, in <stateDir>/mozphab/<id>/: a restart of the server (supervise makes one on
// every change of the code) doesn't stop a submission halfway, and the next server goes on showing it.
//   run.json  what it runs: {request, stack, item?, name, command, cwd, startedAt, mozbuild}
//   in        a FIFO: its terminal's input (the server writes "yes\r", or ctrl-c)
//   out       its terminal's output, colors and all
//   exit      its exit code, once it ended
//
//   node src/cli/mozphab.ts record <run dir>
//     Run by the run itself once it ended: makes it a job of its request's (id: the run's), its log jobs/<id>/out.log
//     and moz-phab's profile of it jobs/<id>/mach-profile-1.json, and appends the mozphab-ran command recording it.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, constants, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { appendCommand } from "../state/commands.ts";
import { jobDir, newJobId } from "../state/jobs.ts";
import { runCli, UsageError } from "../lib/cli.ts";

export interface RunInfo {
  request: string; // the request whose stack it submits
  stack: string;
  item?: string; // the item of the patch a --single run sends
  single?: string; // the commit a --single run sends
  upTo?: string; // the topmost commit a run up to a patch sends
  key?: string; // the land ⚑ a reorg answers
  name: string; // what its button says: "moz-phab submit", "moz-phab reorg"…
  command: string;
  cwd: string; // the stack's worktree, where it runs
  startedAt: number; // ms
  mozbuild: string; // where moz-phab saves its profiles ($MOZBUILD_STATE_PATH)
}

// The size of the terminal the page shows.
export const COLUMNS = 120;
export const ROWS = 30;

export function shellQuote(s: string): string {
  return `'${s.replaceAll("'", `'\\''`)}'`;
}

export function runsDir(stateDir: string): string {
  return join(stateDir, "mozphab");
}

export function runDir(stateDir: string, id: string): string {
  if (!/^j-[0-9a-z-]+$/.test(id)) throw new Error(`not a moz-phab run: ${id}`);
  return join(runsDir(stateDir), id);
}

export function runInfo(dir: string): RunInfo {
  return JSON.parse(readFileSync(join(dir, "run.json"), "utf8")) as RunInfo;
}

// Its exit code once it ended; undefined while it runs.
export function runExit(dir: string): number | undefined {
  const f = join(dir, "exit");
  return existsSync(f) ? Number(readFileSync(f, "utf8").trim()) : undefined;
}

// The run of this command still running, if any: a second click shows it again rather than running it twice.
export function startRun(stateDir: string, info: Omit<RunInfo, "startedAt">, shell = process.env.SHELL || "bash"): string {
  const all = existsSync(runsDir(stateDir)) ? readdirSync(runsDir(stateDir)) : [];
  const running = all.find((id) => runExit(join(runsDir(stateDir), id)) === undefined && runInfo(join(runsDir(stateDir), id)).command === info.command);
  if (running) return running;
  const id = newJobId();
  const dir = runDir(stateDir, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "run.json"), JSON.stringify({ ...info, startedAt: Date.now() }));
  const fifo = spawnSync("mkfifo", [join(dir, "in")]);
  if (fifo.status !== 0) throw new Error(`mkfifo: ${fifo.stderr}`);
  const inner = `stty cols ${COLUMNS} rows ${ROWS} 2>/dev/null; exec ${shellQuote(shell)} -ic ${shellQuote(info.command)}`;
  // Its input opened for reading and writing: never an end of file, whoever writes to it and goes.
  const wrapper = [
    `exec 3<>in`,
    `script -qefc ${shellQuote(inner)} /dev/null <&3 >out 2>&1`,
    `echo $? >exit.tmp && mv exit.tmp exit`,
    `exec ${shellQuote(process.execPath)} ${shellQuote(import.meta.filename)} record ${shellQuote(dir)} >record.log 2>&1`,
  ].join("\n");
  const child = spawn("bash", ["-c", wrapper], { cwd: dir, detached: true, stdio: "ignore", env: { ...process.env, TERM: "xterm-256color" } });
  child.unref();
  return id;
}

// yes: its answer to moz-phab's question. interrupt: ctrl-c, as in a terminal. False once it ended.
// An interrupt is your Cancel: moz-phab exits 0 then, the run is recorded as cancelled.
export function sendInput(dir: string, key: "yes" | "interrupt"): boolean {
  if (runExit(dir) !== undefined) return false;
  if (key === "interrupt") writeFileSync(join(dir, "cancelled"), "");
  const fd = openSync(join(dir, "in"), constants.O_WRONLY | constants.O_NONBLOCK);
  try {
    writeSync(fd, key === "yes" ? "yes\r" : "\x03");
  } finally {
    closeSync(fd);
  }
  return true;
}

// Its output as its log shows it: lines a carriage return went back over keep what was written last, without colors
// or other control sequences.
export function plainLog(output: string): string {
  return output
    .replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Za-z0-9]|\x1b./g, "")
    .replace(/\r+\n/g, "\n")
    .split("\n")
    .map((line) => line.split("\r").filter(Boolean).at(-1) ?? "")
    .join("\n");
}

// The profile moz-phab saved of a run (<mozbuild>/moz-phab/profiles/profile-<time>-<pid>.json): the latest one written while
// it ran.
export function profileOf(mozbuild: string, startedAt: number, endedAt: number): string | undefined {
  const dir = join(mozbuild, "moz-phab", "profiles");
  if (!existsSync(dir)) return undefined;
  return readdirSync(dir)
    .filter((n) => /^profile-.*\.json$/.test(n))
    .map((n) => ({ path: join(dir, n), at: statSync(join(dir, n)).mtimeMs }))
    .filter((p) => p.at >= startedAt && p.at <= endedAt + 1000)
    .sort((a, b) => a.at - b.at)
    .at(-1)?.path;
}

export function recordRun(dir: string, endedAt = Date.now()): object {
  const id = dir.split("/").at(-1)!;
  const stateDir = dirname(dirname(dir));
  const info = runInfo(dir);
  const exitCode = runExit(dir);
  if (exitCode === undefined) throw new UsageError(`${dir} is still running`);
  const job = jobDir(stateDir, id);
  mkdirSync(job, { recursive: true });
  writeFileSync(join(job, "out.log"), plainLog(existsSync(join(dir, "out")) ? readFileSync(join(dir, "out"), "utf8") : ""));
  const profile = profileOf(info.mozbuild, info.startedAt, endedAt);
  if (profile) copyFileSync(profile, join(job, "mach-profile-1.json"));
  const codeVersion = spawnSync("git", ["rev-parse", "HEAD"], { cwd: import.meta.dirname, encoding: "utf8" }).stdout.trim();
  const command = { cmd: "mozphab-ran" as const, request: info.request, job: id, stack: info.stack, ...(info.item ? { item: info.item } : {}), ...(info.single ? { single: info.single } : {}), ...(info.upTo ? { upTo: info.upTo } : {}), ...(info.key ? { key: info.key } : {}), ...(existsSync(join(dir, "cancelled")) ? { cancelled: true } : {}), name: info.name, command: info.command, cwd: info.cwd, startedAt: new Date(info.startedAt).toISOString(), exitCode, durationMs: endedAt - info.startedAt, profiles: profile ? 1 : 0, codeVersion };
  appendCommand(stateDir, command);
  return command;
}

if (import.meta.main) {
  await runCli({
    record: async ([dir]) => {
      if (!dir) throw new UsageError("record <run dir>");
      return recordRun(dir);
    },
  });
}
