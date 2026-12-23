import type { KinEngineListInput, KinEngineUnseenInput, KinOrgId } from "@t3tools/contracts";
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
interface KinEngineDraftPageAsk extends KinEngineDraftAsk {
  readonly rev: number;
  readonly screen?: string;
  readonly record?: string;
}

/** The engine's reads and its one write, for both apps. */
export function makeKinEngineClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const readDraft = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:engine:draft:read", tag: "kin.engine.draft" }),
  );
  const readDraftPage = kinGuardedRead(
    createKinRpcCommand(runtime, {
      label: "kin:engine:draftPage:read",
      tag: "kin.engine.draftPage",
    }),
  );

  const readUnseen = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:engine:unseen:read", tag: "kin.engine.unseen" }),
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
    engineDraftPage: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:draftPage",
      execute: ({ viewer: _viewer, rev: _rev, ...input }: KinEngineDraftPageAsk) =>
        readDraftPage(input),
      staleTimeMs: FRESH_MS,
    }),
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
    enginePublish: createKinRpcCommand(runtime, {
      label: "kin:engine:publish",
      tag: "kin.engine.publish",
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
    /** Never sent twice by itself: `makeKinEngineTap` keeps one `requestId` for a retry. */
    engineAct: createKinRpcCommand(runtime, { label: "kin:engine:act", tag: "kin.engine.act" }),
  };
}
