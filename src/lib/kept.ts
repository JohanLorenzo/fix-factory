// What stays of a removed worktree: its artifacts/ (agents' evidence, reproduction notes, widening patches,
// logs and profiles up to KEEP_MAX_BYTES each) under <stateDir>/kept/<name>/, and its own commits under
// refs/fix-factory/<name>/ in the main checkout, so a patch can be looked at again after a backout.
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

export const KEEP_MAX_BYTES = 20 * 1024 * 1024;

export function keptDir(stateDir: string, name: string): string {
  return join(stateDir, "kept", name);
}

// Where to read a path of a worktree now: the worktree while it exists, else its kept copy.
export function keptPath(dirs: { stateDir: string; worktreesDir: string }, path: string): string {
  return existsSync(path) ? path : keptCopy(dirs, path);
}

// Where a path of a worktree is kept once it's removed (the path itself when outside the worktrees).
export function keptCopy(dirs: { stateDir: string; worktreesDir: string }, path: string): string {
  const rel = relative(dirs.worktreesDir, path);
  if (rel.startsWith("..")) return path;
  const [name, ...rest] = rel.split("/");
  return join(keptDir(dirs.stateDir, name), ...rest);
}

// The git directory to read a worktree's commits from: the worktree, else the main checkout (same objects).
export function gitDirFor(dirs: { firefoxRepo: string }, path: string): string {
  return existsSync(path) ? path : dirs.firefoxRepo;
}

// An item's own folder: its agents' notes (artifacts/evidence.md, reproduction.md, reproduction.diff…), copied from
// its worktree each time one of them ends, so they outlive the worktree and come back with the next one.
export const ITEM_NOTES_MAX_BYTES = 2 * 1024 * 1024;

export function itemDir(stateDir: string, request: string, item: string): string {
  return join(stateDir, "requests", request, "items", item);
}

// At most this many entries of an artifacts/ are looked at per copy: an agent's copies of a source tree there
// (864,000 files once) made each copy, run in the orchestrator's loop after every agent job, take minutes.
export const COPY_MAX_ENTRIES = 20000;

// root's artifacts/ into to/artifacts/, with their times, without files over maxBytes (listed in skipped.txt) or symlinks.
// A file already there with the same size and time is left as it is. A folder's files go before its subfolders, so
// the notes at the top are copied even when the entries past COPY_MAX_ENTRIES are not (skipped.txt says so).
export function copyArtifacts(root: string, to: string, maxBytes: number): { files: number; skipped: string[] } {
  const from = join(root, "artifacts");
  const out = { files: 0, skipped: [] as string[] };
  if (!existsSync(from)) return out;
  let entries = 0;
  const walk = (rel: string) => {
    const all = readdirSync(join(from, rel), { withFileTypes: true });
    for (const e of [...all.filter((x) => !x.isDirectory()), ...all.filter((x) => x.isDirectory())]) {
      const r = join(rel, e.name);
      if (++entries > COPY_MAX_ENTRIES) {
        out.skipped.push(`${r} and what follows it: over ${COPY_MAX_ENTRIES} entries`);
        return false;
      }
      if (e.isDirectory()) {
        if (!walk(r)) return false;
      } else if (e.isFile()) {
        const st = statSync(join(from, r));
        const dest = join(to, "artifacts", r);
        if (st.size > maxBytes) out.skipped.push(r);
        else {
          const there = statSync(dest, { throwIfNoEntry: false });
          if (there && there.size === st.size && Math.abs(there.mtimeMs - st.mtimeMs) < 1) continue; // Its time was copied to about the ms.
          mkdirSync(dirname(dest), { recursive: true });
          // Kept by an earlier removal (the worktree restored since), maybe read-only (git's packs): replaced.
          rmSync(dest, { force: true });
          copyFileSync(join(from, r), dest);
          // Its time too: which logs ran against which version of a patch is read from them.
          utimesSync(dest, st.atime, st.mtime);
          out.files++;
        }
      }
    }
    return true;
  };
  walk("");
  if (out.skipped.length) {
    mkdirSync(to, { recursive: true });
    writeFileSync(join(to, "skipped.txt"), out.skipped.join("\n") + "\n");
  }
  return out;
}
