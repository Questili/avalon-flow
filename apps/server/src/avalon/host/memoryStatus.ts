import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { type MemoryWriteFailure, type MemoryWriteOperation } from "../memory/writeFailure.ts";
import * as Status from "./statusRows.ts";

const hostAction = "Ask whoever looks after the computer to check its memory setup.";
const repositoryAction = "Ask whoever manages the memory repository to check its access and rules.";
const actions: Partial<Record<MemoryWriteFailure, string>> = {
  checkout: hostAction,
  setup: hostAction,
  storage: hostAction,
  "missing-history": hostAction,
  "unexpected-online-copy": hostAction,
  review: repositoryAction,
  "direct-push-refused": repositoryAction,
  "off-github": repositoryAction,
  "online-conflict": "Ask whoever manages the memory repository to reconcile its two copies.",
  "review-needed": "Review the changes in the memory repository.",
  "purged-history": "Tell the agent again if the pending update mattered.",
};

export const memoryAction = (failure: MemoryWriteFailure) => actions[failure] ?? null;

export const recordMemoryWrite = Effect.fn("AvalonHostStatus.recordMemoryWrite")(function* (
  orgId: AvalonOrgId,
  operation: MemoryWriteOperation,
  failure: MemoryWriteFailure | undefined,
) {
  const area = operation === "online-copy" ? "memory_online" : "memory_writes";
  yield* Status.record(
    orgId,
    area,
    failure === undefined
      ? Status.healthyStatus(area)
      : {
          state: "failing",
          sentence:
            operation === "online-copy"
              ? "Memory is saved on this server, but the online copy is behind."
              : "Avalon Flow couldn't finish saving a memory update.",
          action: memoryAction(failure),
        },
    { source: operation, episode: failure ?? "" },
  );
});

export const recordNightlyMemory = Effect.fn("AvalonHostStatus.recordNightlyMemory")(function* (
  orgId: AvalonOrgId,
  failure: MemoryWriteFailure | "nightly-streak" | undefined,
) {
  yield* Status.record(
    orgId,
    "memory_nightly",
    failure === undefined
      ? Status.healthyStatus("memory_nightly")
      : {
          state: "failing",
          sentence:
            failure === "nightly-streak"
              ? "Avalon Flow's nightly memory update has failed three nights in a row."
              : failure === "dream-remote"
                ? "The nightly memory update couldn't reach the online copy."
                : "Avalon Flow couldn't save its nightly memory update.",
          action: failure === "nightly-streak" ? null : memoryAction(failure),
        },
    { episode: failure ?? "" },
  );
});
