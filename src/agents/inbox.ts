// Messages you send a running agent: the factory appends them to its session's inbox (inbox/<session>.jsonl in the
// state directory); this hook, run by the agent's Claude Code after each tool call, hands it those it hasn't had
// yet and records when (inbox/<session>.delivered). One counts as delivered only once the agent made a tool call
// after it: handed over with its last one, it came as the run ended, unacted on. A message an agent never got (its
// run ended first) is sent by resuming its session.
//
// As a hook: node inbox.ts <stateDir>, the hook's JSON input on stdin.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface InboxMessage {
  id: string; // the command's id
  text: string;
  from?: "factory"; // a message the factory sends, not yours
  toAuthor?: false; // to an agent that isn't an item's author: no commit to amend, no disagreement to report
  t: string; // when you sent it
}

const dir = (stateDir: string) => join(stateDir, "inbox");
const inboxFile = (stateDir: string, session: string) => join(dir(stateDir), `${session}.jsonl`);
const deliveredFile = (stateDir: string, session: string) => join(dir(stateDir), `${session}.delivered`);

const lines = <T>(path: string): T[] =>
  existsSync(path)
    ? readFileSync(path, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as T)
    : [];

export function sendToInbox(stateDir: string, session: string, m: InboxMessage): void {
  mkdirSync(dir(stateDir), { recursive: true });
  appendFileSync(inboxFile(stateDir, session), JSON.stringify(m) + "\n");
}

// A message handed over ({id, at}), then followed by a tool call ({id, at, followed: true}).
type Handed = { id: string; at: string; followed?: true };
const records = (stateDir: string, session: string) => lines<Handed>(deliveredFile(stateDir, session));

// When each message was handed to the agent, by id: those it made a tool call after.
export function delivered(stateDir: string, session: string): Map<string, string> {
  const all = records(stateDir, session);
  const followed = new Set(all.filter((r) => r.followed).map((r) => r.id));
  return new Map(all.filter((r) => !r.followed && followed.has(r.id)).map((r) => [r.id, r.at]));
}

// The messages not handed over yet, now marked as handed over; those handed over before are followed by this call.
export function takeNew(stateDir: string, session: string, now = new Date()): InboxMessage[] {
  const all = records(stateDir, session);
  const followed = new Set(all.filter((r) => r.followed).map((r) => r.id));
  const handed = all.filter((r) => !r.followed);
  const record = (r: Handed) => appendFileSync(deliveredFile(stateDir, session), JSON.stringify(r) + "\n");
  for (const r of handed) if (!followed.has(r.id)) record({ id: r.id, at: now.toISOString(), followed: true });
  const had = new Set(handed.map((r) => r.id));
  const fresh = lines<InboxMessage>(inboxFile(stateDir, session)).filter((m) => !had.has(m.id));
  for (const m of fresh) record({ id: m.id, at: now.toISOString() });
  return fresh;
}

export function hookOutput(messages: InboxMessage[]): string | undefined {
  if (!messages.length) return undefined;
  const text = messages.map((m) => `A message from ${m.from === "factory" ? "the factory (not the user)" : "the user"}, sent while you were working:\n${m.text}`).join("\n\n");
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: `${text}\n\nFirst reply to it in a line of text (what you'll do, or your answer if it asks you something), then take it into account in what you do next${messages.some((m) => m.toAuthor === false) ? "." : "; if it changes your fix, amend your commit. If you think it is wrong, say why in your report's `disagreement` rather than doing it; if it asks you something, give your answer there too."}` } });
}

if (import.meta.main) {
  // A failing hook mustn't get in the agent's way: the message is then sent by resuming it.
  try {
    const input = JSON.parse(readFileSync(0, "utf8")) as { session_id?: string };
    const out = input.session_id ? hookOutput(takeNew(process.argv[2], input.session_id)) : undefined;
    if (out) process.stdout.write(out + "\n");
  } catch {}
}
