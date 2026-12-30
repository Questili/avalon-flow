import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";

import { isToolItem } from "../reply/classify.ts";

/**
 * Tool calls in a row that fail or are refused, with none succeeding between, before Avalon stops the
 * run. Each call resets the silence wait, so without this a run retrying a refused call never ends
 * and holds its agent's queue.
 */
export const AVALON_MAX_CONSECUTIVE_REFUSALS = 20;

/** Counts each thread's failed tool calls since its last successful one. */
export const makeRefusalLoop = (limit = AVALON_MAX_CONSECUTIVE_REFUSALS) => {
  const failing = new Map<string, Set<string>>();
  return {
    /** True once, as `event` brings its thread to the limit. */
    observe: (event: OrchestrationV2DomainEvent) => {
      if (event.type !== "turn-item.updated" || !isToolItem(event.payload)) return false;
      const item = event.payload;
      if (item.status === "completed") {
        failing.delete(event.threadId);
        return false;
      }
      if (item.status !== "failed") return false;
      const failed = failing.get(event.threadId) ?? new Set<string>();
      if (failed.size >= limit || failed.has(item.id)) return false;
      failed.add(item.id);
      failing.set(event.threadId, failed);
      return failed.size === limit;
    },
    forget: (threadId: string) => {
      failing.delete(threadId);
    },
  };
};
