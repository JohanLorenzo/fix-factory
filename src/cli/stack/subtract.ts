import { applyDiffToTree, commitTree, git, readCommit } from "./git.ts";

export interface SubtractResult {
  sha: string | null; // the commit without those changes (itself when none goes); null: nothing left
  dropped: { file: string; lines: string[] }[]; // the removals taken out, as another commit makes them
}

interface Hunk {
  header: string;
  minus: string[];
  plus: string[];
}

// A commit's hunks per file, without context (-U0): each a run of removed lines and the lines added there.
async function hunks(cwd: string, sha: string): Promise<Map<string, { head: string; hunks: Hunk[] }>> {
  const out = await git(cwd, ["show", "--no-color", "--no-ext-diff", "--format=", "-U0", sha]);
  const files = new Map<string, { head: string; hunks: Hunk[] }>();
  let file: { head: string; hunks: Hunk[] } | undefined;
  let path = "";
  for (const line of out.split("\n")) {
    if (line.startsWith("diff --git ")) {
      path = line.replace(/^diff --git a\/(.*) b\/.*$/, "$1");
      file = { head: `${line}\n`, hunks: [] };
      files.set(path, file);
    } else if (file && line.startsWith("@@")) {
      file.hunks.push({ header: line, minus: [], plus: [] });
    } else if (file && file.hunks.length === 0) {
      file.head += `${line}\n`;
    } else if (file && line.startsWith("-")) {
      file.hunks.at(-1)!.minus.push(line.slice(1));
    } else if (file && line.startsWith("+")) {
      file.hunks.at(-1)!.plus.push(line.slice(1));
    }
  }
  return files;
}

const contains = (run: string[], part: string[]) => {
  for (let i = 0; i + part.length <= run.length; i++) if (part.every((l, j) => run[i + j] === l)) return true;
  return false;
};

// The commit without the removals another commit makes too: a hunk that only removes lines, all of which one of the
// others' hunks of the same file removes as well (the same skip-if, removed by its fix). The rest stays as it was,
// on the same parent, with the same message.
export async function subtract(cwd: string, sha: string, others: string[]): Promise<SubtractResult> {
  const commit = await readCommit(cwd, sha);
  const mine = await hunks(cwd, sha);
  const theirs = await Promise.all(others.map((o) => hunks(cwd, o)));
  const dropped: SubtractResult["dropped"] = [];
  let kept = "";
  for (const [path, f] of mine) {
    const runs = theirs.flatMap((t) => t.get(path)?.hunks.map((h) => h.minus) ?? []);
    const keep = f.hunks.filter((h) => {
      const theirsToo = h.plus.length === 0 && h.minus.length > 0 && runs.some((r) => contains(r, h.minus));
      if (theirsToo) dropped.push({ file: path, lines: h.minus });
      return !theirsToo;
    });
    if (keep.length) kept += f.head + keep.map((h) => [h.header, ...h.minus.map((l) => `-${l}`), ...h.plus.map((l) => `+${l}`)].join("\n") + "\n").join("");
  }
  if (!dropped.length) return { sha, dropped };
  if (!kept) return { sha: null, dropped };
  const parent = commit.parents[0];
  const tree = await applyDiffToTree(cwd, (await git(cwd, ["rev-parse", `${parent}^{tree}`])).trim(), kept, ["--unidiff-zero"]);
  return { sha: await commitTree(cwd, tree, parent, commit.message, commit.author), dropped };
}
