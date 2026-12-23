import type {
  AvalonEngineListInput,
  AvalonEngineUnseenInput,
  AvalonOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Atom } from "effect/reactivity";
import * as Stream from "effect/Stream";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { createEnvironmentSubscriptionAtomFamily } from "../../state/runtime.ts";
import { createAvalonQueryAtomFamily, createAvalonRpcCommand } from "../avalonAccess.ts";
import { avalonGuardedRead } from "../avalonClient.ts";
import { createAvalonRefreshTriggers } from "../avalonRefresh.ts";
import { retryWhileAvalonUnavailable } from "../avalonStreams.ts";
import { subscribeAvalonDynamic } from "../avalonSubscription.ts";

const FRESH_MS = 5_000;

interface AvalonEngineDraftAsk {
  readonly orgId: AvalonOrgId;
  readonly draftId: string;
  readonly viewer: string;
}
interface AvalonEngineDraftPageAsk extends AvalonEngineDraftAsk {
  readonly rev: number;
  readonly screen?: string;
  readonly record?: string;
}

/** The engine's reads and its one write, for both apps. */
export function makeAvalonEngineClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const readDraft = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:draft:read",
      tag: "avalon.engine.draft",
    }),
  );
  const readDraftPage = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:draftPage:read",
      tag: "avalon.engine.draftPage",
    }),
  );

  const readUnseen = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:unseen:read",
      tag: "avalon.engine.unseen",
    }),
  );

  return {
    engineList: createAvalonRpcCommand<R, ER, "avalon.engine.list", AvalonEngineListInput>(
      runtime,
      {
        label: "avalon:engine:list",
        tag: "avalon.engine.list",
      },
    ),
    engineDraft: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:draft",
      execute: ({ viewer: _viewer, ...input }: AvalonEngineDraftAsk) => readDraft(input),
      staleTimeMs: FRESH_MS,
      // Its card says which connected apps are missing.
      refreshTrigger: createAvalonRefreshTriggers(runtime)("connections"),
    }),
    /** `rev` reads the page again when the draft it draws is another one. */
    engineDraftPage: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:draftPage",
      execute: ({ viewer: _viewer, rev: _rev, ...input }: AvalonEngineDraftPageAsk) =>
        readDraftPage(input),
      staleTimeMs: FRESH_MS,
    }),
    /**
     * A check while someone watches it; the host carries on without them. A new `ask` starts one
     * again, unless one is running, which is then the one heard.
     */
    engineCheck: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: "avalon:engine:check",
      sensitiveInput: true,
      idleTtlMs: 0,
      subscribe: ({ orgId, draftId }: AvalonEngineDraftAsk & { readonly ask: number }) =>
        retryWhileAvalonUnavailable(
          subscribeAvalonDynamic("avalon.engine.check", () => Effect.succeed({ orgId, draftId })),
        ).pipe(Stream.takeUntil((step) => step._tag === "finished")),
    }),
    enginePublish: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:publish",
      tag: "avalon.engine.publish",
    }),
    engineUnseen: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:unseen",
      execute: ({
        viewer: _viewer,
        ...input
      }: AvalonEngineUnseenInput & { readonly viewer: AvalonEngineDraftAsk["viewer"] }) =>
        readUnseen(input),
      staleTimeMs: FRESH_MS,
    }),
    /** Never sent twice by itself: `makeAvalonEngineTap` keeps one `requestId` for a retry. */
    engineAct: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:act",
      tag: "avalon.engine.act",
    }),
  };
}
