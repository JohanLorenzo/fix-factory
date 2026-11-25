// Which patch each commit of an item's author runs is: p-<item>, p-<item>-2… by position, unless its import matched
// them otherwise (patchIds: by revision or title, so a dropped commit doesn't move the others).
import type { ItemId, JobId, PatchId, RequestState } from "../types.ts";

export function patchId(item: ItemId, index: number): PatchId {
  const base = `p-${item.replace(/^i-/, "")}`;
  return index === 0 ? base : `${base}-${index + 1}`;
}

// The patch of an author run's commit at that index: as its import matched them, else by position. Without a run, its
// latest import's.
export function patchAt(s: Pick<RequestState, "items">, item: ItemId, job: JobId | undefined, index: number): PatchId {
  const i = s.items[item];
  const ids = job !== undefined ? i?.patchIds?.[job] : i?.latestPatchIds;
  return ids?.[index] ?? patchId(item, index);
}

// Where a patch's commit is in an author run's commits (-1: not in them, a patch it dropped).
export function patchIndex(s: Pick<RequestState, "items">, item: ItemId, job: JobId | undefined, pid: PatchId): number {
  const i = s.items[item];
  const ids = job !== undefined ? i?.patchIds?.[job] : i?.latestPatchIds;
  if (ids) return ids.indexOf(pid);
  const base = patchId(item, 0);
  if (pid === base) return 0;
  const n = pid.startsWith(`${base}-`) ? Number(pid.slice(base.length + 1)) : NaN;
  return Number.isInteger(n) && n >= 2 ? n - 1 : -1;
}

// A patch its author's latest imported run no longer has. Not a landed one: its author goes on without it (a commit in
// its place is a new patch), and it stays in the stack until central has it.
export function droppedPatch(s: Pick<RequestState, "items" | "landedAt">, p: { id: PatchId; item?: ItemId }): boolean {
  const ids = p.item ? s.items[p.item]?.latestPatchIds : undefined;
  return ids !== undefined && !ids.includes(p.id) && !s.landedAt[p.id];
}

// Not one of its item's latest fix: dropped, or, for items imported before patchIds, beyond its latest fix's commits.
export function outOfLatestFix(s: Pick<RequestState, "items">, p: { id: PatchId; item?: ItemId }): boolean {
  const item = p.item ? s.items[p.item] : undefined;
  if (!item) return false;
  if (item.latestPatchIds) return !item.latestPatchIds.includes(p.id);
  return item.commitCount !== undefined && patchIndex(s, item.id, undefined, p.id) >= item.commitCount;
}
