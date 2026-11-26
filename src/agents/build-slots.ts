// Native builds take most of the machine's memory: several agents compiling at once run it out. A PreToolUse hook
// of every agent the factory starts hands a Bash command that runs `mach build` in a tree with a compiled build (not an
// artifact one) to this file's wrapper, which waits for one of maxBuilds slots (lock files under build-slots/ in the
// state directory, flock'ed, so a crashed agent's slot frees itself) before running it.
//   node build-slots.ts hook <stateDir> <slots>         (the hook: the tool call as JSON on stdin)
//   node build-slots.ts run <stateDir> <slots> <command>  (the wrapper the hook puts in its place)
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shellCommands } from "./no-push.ts";

const BUSY = 75; // flock -n's exit code when the slot is taken (-E)

// Whether the command runs `mach build` (./mach build, mach build, path/to/mach build).
export function runsMachBuild(command: string): boolean {
  return shellCommands(command).some((w) => {
    // The command itself, after any VAR=value assignments.
    const i = w.findIndex((x) => !/^\w+=/.test(x));
    return i >= 0 && /(^|\/)mach$/.test(w[i]) && w.slice(i + 1).find((x) => !x.startsWith("-")) === "build";
  });
}

// A tree builds natively unless its mozconfig asks for an artifact build. No mozconfig: not a tree the factory made.
export function compiledTree(cwd: string): boolean {
  const mozconfig = join(cwd, "mozconfig");
  if (!existsSync(mozconfig)) return false;
  return !/^\s*ac_add_options\s+--enable-artifact-builds\b/m.test(readFileSync(mozconfig, "utf8"));
}

const shellQuote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

function hook(stateDir: string, slots: string): void {
  const input = JSON.parse(readFileSync(0, "utf8")) as { cwd?: string; tool_input?: { command?: string } };
  const command = input.tool_input?.command ?? "";
  if (!runsMachBuild(command) || !compiledTree(input.cwd ?? process.cwd())) return;
  const wrapped = [process.execPath, import.meta.filename, "run", stateDir, slots, command].map(shellQuote).join(" ");
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: { ...input.tool_input, command: wrapped } } }));
}

function run(stateDir: string, slots: number, command: string): number {
  // Made by the factory when it starts an agent (run.ts): an agent's sandbox may not write to the state directory.
  const dir = join(stateDir, "build-slots");
  let told = false;
  for (;;) {
    for (let i = 0; i < slots; i++) {
      const file = join(dir, String(i));
      const r = spawnSync("flock", ["-n", "-E", String(BUSY), file, "bash", "-c", command], { stdio: "inherit" });
      if (r.status !== BUSY) return r.status ?? 1;
    }
    if (!told) process.stderr.write(`Waiting for one of the ${slots} native build slots other agents' builds hold (too many builds at once run the machine out of memory)…\n`);
    told = true;
    spawnSync("sleep", ["20"]);
  }
}

// The slots' lock files, made before an agent starts.
export function makeBuildSlots(stateDir: string, slots: number): void {
  const dir = join(stateDir, "build-slots");
  mkdirSync(dir, { recursive: true });
  for (let i = 0; i < slots; i++) if (!existsSync(join(dir, String(i)))) writeFileSync(join(dir, String(i)), "");
}

if (import.meta.main) {
  const [mode, stateDir, slots, command] = process.argv.slice(2);
  if (mode === "hook") {
    // A hook that fails leaves the command as it is: a build that doesn't wait beats one that never runs.
    try {
      hook(stateDir, slots);
    } catch {}
  } else {
    process.exit(run(stateDir, Math.max(1, Number(slots)), command));
  }
}
