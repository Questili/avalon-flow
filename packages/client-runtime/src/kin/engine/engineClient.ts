import type {
  KinEngineListInput,
  KinEngineQuickAddInput,
  KinEngineUnseenInput,
  KinOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Atom } from "effect/reactivity";
import * as Stream from "effect/Stream";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { createEnvironmentSubscriptionAtomFamily } from "../../state/runtime.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "../kinAccess.ts";
import { kinGuardedRead } from "../kinClient.ts";
import { createKinRefreshTriggers } from "../kinRefresh.ts";
import { retryWhileKinUnavailable } from "../kinStreams.ts";
import { subscribeKinDynamic } from "../kinSubscription.ts";

const FRESH_MS = 5_000;

interface KinEngineDraftAsk {
  readonly orgId: KinOrgId;
  readonly draftId: string;
  readonly viewer: string;
}
/** The engine's reads and writes, for both apps. */
export function makeKinEngineClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const readDraft = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:engine:draft:read", tag: "kin.engine.draft" }),
  );
  const readUnseen = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:engine:unseen:read", tag: "kin.engine.unseen" }),
  );
  const readForm = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:engine:form:read", tag: "kin.engine.quickAdd" }),
  );

  return {
    engineList: createKinRpcCommand<R, ER, "kin.engine.list", KinEngineListInput>(runtime, {
      label: "kin:engine:list",
      tag: "kin.engine.list",
    }),
    engineDraft: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:draft",
      execute: ({ viewer: _viewer, ...input }: KinEngineDraftAsk) => readDraft(input),
      staleTimeMs: FRESH_MS,
      // Its card says which connected apps are missing.
      refreshTrigger: createKinRefreshTriggers(runtime)("connections"),
    }),
    /** `rev` reads the page again when the draft it draws is another one. */
    /**
     * A check while someone watches it; the host carries on without them. A new `ask` starts one
     * again, unless one is running, which is then the one heard.
     */
    engineCheck: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: "kin:engine:check",
      sensitiveInput: true,
      idleTtlMs: 0,
      subscribe: ({ orgId, draftId }: KinEngineDraftAsk & { readonly ask: number }) =>
        retryWhileKinUnavailable(
          subscribeKinDynamic("kin.engine.check", () => Effect.succeed({ orgId, draftId })),
        ).pipe(Stream.takeUntil((step) => step._tag === "finished")),
    }),
    engineUnseen: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:unseen",
      execute: ({
        viewer: _viewer,
        ...input
      }: KinEngineUnseenInput & { readonly viewer: KinEngineDraftAsk["viewer"] }) =>
        readUnseen(input),
      staleTimeMs: FRESH_MS,
    }),
    /** One kind's form as it opens on a record. */
    engineFormOn: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:form",
      execute: ({
        viewer: _viewer,
        ...input
      }: KinEngineQuickAddInput & { readonly viewer: KinEngineDraftAsk["viewer"] }) =>
        readForm(input),
      staleTimeMs: FRESH_MS,
    }),
    engineDraftDiscard: createKinRpcCommand(runtime, {
      label: "kin:engine:draft:discard",
      tag: "kin.engine.draftDiscard",
    }),
    /** Never sent twice by itself: `makeKinEngineTap` keeps one `requestId` for a retry. */
    engineAct: createKinRpcCommand(runtime, { label: "kin:engine:act", tag: "kin.engine.act" }),
  };
}
