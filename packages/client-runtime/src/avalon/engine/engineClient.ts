import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineListInput,
  AvalonEngineUnseenInput,
} from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineQuickAddInput } from "@t3tools/contracts/avalonEngineSearch";
import * as Effect from "effect/Effect";
import type * as Atom from "effect/reactivity/Atom";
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
/** The engine's reads and writes, for both apps. */
export function makeAvalonEngineClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const readDraft = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:draft:read",
      tag: "avalon.engine.draft",
    }),
  );
  const readUnseen = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:unseen:read",
      tag: "avalon.engine.unseen",
    }),
  );
  const readForm = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:form:read",
      tag: "avalon.engine.quickAdd",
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
    engineUnseen: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:unseen",
      execute: ({
        viewer: _viewer,
        ...input
      }: AvalonEngineUnseenInput & { readonly viewer: AvalonEngineDraftAsk["viewer"] }) =>
        readUnseen(input),
      staleTimeMs: FRESH_MS,
    }),
    /** One kind's form as it opens on a record. */
    engineFormOn: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:form",
      execute: ({
        viewer: _viewer,
        ...input
      }: AvalonEngineQuickAddInput & { readonly viewer: AvalonEngineDraftAsk["viewer"] }) =>
        readForm(input),
      staleTimeMs: FRESH_MS,
    }),
    engineDraftDiscard: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:draft:discard",
      tag: "avalon.engine.draftDiscard",
    }),
    /** Never sent twice by itself: `makeAvalonEngineTap` keeps one `requestId` for a retry. */
    engineAct: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:act",
      tag: "avalon.engine.act",
    }),
  };
}
