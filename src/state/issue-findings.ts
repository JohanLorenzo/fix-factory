// The issues a request's authors found outside its scope (their reports' `findings`), and the text of the plan
// request they become: its agent merges those that are one problem and proposes work items.
import { join } from "node:path";
import { itemDir } from "../lib/kept.ts";
import type { Finding, ItemId, JobId, RequestId, RequestState } from "../types.ts";

export interface FindingEntry extends Finding {
  key: string; // <job>:<n>
  item: ItemId;
  job: JobId;
  sentTo?: RequestId;
  dropped?: true; // by you: nobody works on it
  filed?: number; // by you: its bug
}

// Not sent, dropped or filed yet: up to you.
export function isOpen(f: FindingEntry): boolean {
  return !f.sentTo && !f.dropped && f.filed === undefined;
}

// Why one isn't open, for a command refused on it.
export function notOpenBecause(s: RequestState, f: FindingEntry | undefined, key: string): string {
  if (!f) return `${key} is no finding of this request`;
  if (f.dropped) return "that finding was dropped";
  if (f.filed !== undefined) return `that finding is on bug ${f.filed}`;
  return `that finding already went to ${f.sentTo === s.id ? "a work item here" : f.sentTo}`;
}

export function findingsOf(s: RequestState): FindingEntry[] {
  return Object.entries(s.findings ?? {}).flatMap(([item, { job, list }]) =>
    list.map((f, n) => {
      const key = `${job}:${n}`;
      const sentTo = s.findingsSent?.[key];
      const filed = s.findingsFiled?.[key];
      return { ...f, key, item, job, ...(sentTo ? { sentTo } : {}), ...(s.findingsDropped?.includes(key) ? { dropped: true as const } : {}), ...(filed !== undefined ? { filed } : {}) };
    }),
  );
}

// Where a finding comes from, for whoever works on it: its item, its tests, its notes.
export function findingSource(s: RequestState, stateDir: string, f: FindingEntry): string {
  const i = s.items[f.item];
  const tests = i?.group.tests.length ? ` (${i.group.tests.join(", ")})` : "";
  return `Found by work item ${f.item}${tests} of request ${s.id}; its notes are in ${join(itemDir(stateDir, s.id, f.item), "notes")}.`;
}

export function findingsRequestText(s: RequestState, stateDir: string, list: FindingEntry[]): string {
  const name = s.title ?? s.id;
  const sections = list.map((f) => `## ${f.title}\n\n${findingSource(s, stateDir, f)}\n\n${f.text}`);
  return `Work items from the findings of request “${name}” (${s.id}): issues its agents found outside its scope, and didn't fix there. Merge those that are one problem, leave out what is already fixed or being fixed elsewhere (check the bugs and revisions they name), and make the rest work items.\n\n${sections.join("\n\n")}\n`;
}
