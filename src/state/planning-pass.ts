// planning.json: what the orchestrator's last planning pass saw and held back. The page reads it to tell an item
// whose next job is about to start (planning hasn't seen its latest event yet, or held its job back) from one
// nothing will start for.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ItemId, RequestId } from "../types.ts";

export type PlanningPass = {
  seenAt: string; // when its last round began: events after it, it hasn't planned from
  held: { request: RequestId; item?: ItemId; key: string; why: "agent cap" | "build cap" | "agent start gap" | "worktree busy" }[];
};

export function planningPassPath(stateDir: string): string {
  return join(stateDir, "planning.json");
}

export function readPlanningPass(stateDir: string): PlanningPass | undefined {
  const path = planningPassPath(stateDir);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as PlanningPass) : undefined;
}
