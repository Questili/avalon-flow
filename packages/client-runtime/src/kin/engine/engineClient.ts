import type {
  EnvironmentId,
  KinEngineListInput,
  KinEnginePageInput,
  KinEnginePageView,
  KinOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import * as Stream from "effect/Stream";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import type * as EnvironmentSupervisor from "../../connection/supervisor.ts";
import { createEnvironmentSubscriptionAtomFamily } from "../../state/runtime.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "../kinAccess.ts";
import { kinGuardedRead } from "../kinClient.ts";
import { resubscribeWhenKinReturns, retryWhileKinUnavailable } from "../kinStreams.ts";
import { subscribeKinDynamic } from "../kinSubscription.ts";

/** Changes this close together are one read. */
const GATHER = "150 millis";
const FRESH_MS = 5_000;

interface Heard {
  readonly seq: number;
  /** How often a definition changed while listening. */
  readonly definitions: number;
}

/**
 * What the host says changed, never what: `after` carries the newest heard into the next session,
 * so a reconnect misses nothing. The first answer is where things stand.
 */
const changesStream = ({ orgId }: { readonly orgId: KinOrgId }) =>
  Stream.suspend(() => {
    let heard: Heard | null = null;
    return resubscribeWhenKinReturns(
      retryWhileKinUnavailable(
        subscribeKinDynamic("kin.engine.changes", () =>
          Effect.sync(() => ({ orgId, after: heard?.seq ?? 0 })),
        ),
      ),
      Stream.empty,
      Stream.empty,
    ).pipe(
      Stream.groupedWithin(1_000, GATHER),
      Stream.map((changes) => {
        const said = [...changes];
        const defined = said.filter((one) => one.definition).length;
        heard = {
          seq: Math.max(heard?.seq ?? 0, ...said.map((one) => one.seq)),
          definitions: heard === null ? 0 : heard.definitions + defined,
        };
        return heard;
      }),
    );
  });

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

/** A signed-in viewer is part of what is asked, so nobody is shown what another was sent. */
export type KinEnginePageAsk = KinEnginePageInput & { readonly viewer: string };

/** Pages that stay current: `readPage` asks the host once, and its change stream says when to again. */
export function makeKinEnginePages<R, ER, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  readPage: (
    input: KinEnginePageInput,
  ) => Effect.Effect<
    KinEnginePageView,
    E,
    AtomRegistry.AtomRegistry | EnvironmentSupervisor.EnvironmentSupervisor
  >,
) {
  const changes = createEnvironmentSubscriptionAtomFamily(runtime, {
    label: "kin:engine:changes",
    sensitiveInput: true,
    idleTtlMs: 0,
    subscribe: ({ orgId }: { readonly orgId: KinOrgId; readonly viewer: string }) =>
      changesStream({ orgId }),
  });
  type PageTarget = { readonly environmentId: EnvironmentId; readonly input: KinEnginePageAsk };
  const keyOf = ({ environmentId, input }: PageTarget) =>
    JSON.stringify([
      environmentId,
      input.viewer,
      input.orgId,
      input.space,
      input.screen ?? null,
      input.record ?? null,
    ]);
  const heardAtom = Atom.family((key: string) => {
    const [environmentId, viewer, orgId] = JSON.parse(key) as [EnvironmentId, string, KinOrgId];
    const source = changes({ environmentId, input: { orgId, viewer } });
    return Atom.make((get) => AsyncResult.getOrElse(get(source), () => null)).pipe(
      Atom.setIdleTTL(0),
    );
  });
  const heardFor = (environmentId: EnvironmentId, viewer: string, orgId: KinOrgId) =>
    heardAtom(JSON.stringify([environmentId, viewer, orgId]));
  /** The newest change the page held has seen. */
  const seenAtom = Atom.family((_page: string) =>
    Atom.make<number | null>(null).pipe(Atom.setIdleTTL(5 * 60_000)),
  );
  /**
   * Moves when the host is ahead of the page held, or a definition changed: at most once for each
   * thing heard, so a host whose page never catches up isn't asked for ever.
   */
  const behindAtom = Atom.family((page: string) => {
    const [environmentId, viewer, orgId] = JSON.parse(page) as [EnvironmentId, string, KinOrgId];
    let moves = 0;
    let readFor = -1;
    let definitions: number | null = null;
    return Atom.make((get) => {
      const heard = get(heardFor(environmentId, viewer, orgId));
      const seen = get(seenAtom(page));
      if (heard === null) return moves;
      const redefined = definitions !== null && definitions !== heard.definitions;
      definitions = heard.definitions;
      if (redefined || (seen !== null && heard.seq > seen && heard.seq > readFor)) {
        moves += 1;
        readFor = heard.seq;
      }
      return moves;
    }).pipe(Atom.setIdleTTL(0));
  });
  const definitionsAtom = Atom.family((key: string) =>
    Atom.make((get) => get(heardAtom(key))?.definitions ?? 0).pipe(Atom.setIdleTTL(0)),
  );

  return {
    /** Moves when a definition is published, renamed or paused, which is all that changes the list. */
    definitions: (environmentId: EnvironmentId, viewer: string, orgId: KinOrgId) =>
      definitionsAtom(JSON.stringify([environmentId, viewer, orgId])),
    /** Shows the page last held at once, then a fresh one, and reads again when something changed. */
    page: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:page",
      execute: ({ viewer: _viewer, ...input }: KinEnginePageAsk) => readPage(input),
      staleTimeMs: FRESH_MS,
      refreshTrigger: (target) => behindAtom(keyOf(target)),
      onAnswer: (target, page, registry) =>
        Effect.sync(() => {
          registry.set(seenAtom(keyOf(target)), page.seq);
        }),
    }),
  };
}

/** The engine's reads and its one write, for both apps. */
export function makeKinEngineClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const readSpaces = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:engine:spaces:read", tag: "kin.engine.spaces" }),
  );
  const readPage = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:engine:page:read", tag: "kin.engine.page" }),
  );

  const readDraft = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:engine:draft:read", tag: "kin.engine.draft" }),
  );
  const readDraftPage = kinGuardedRead(
    createKinRpcCommand(runtime, {
      label: "kin:engine:draftPage:read",
      tag: "kin.engine.draftPage",
    }),
  );

  const pages = makeKinEnginePages(runtime, readPage);
  return {
    engineSpaces: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:spaces",
      execute: ({ orgId }: { readonly orgId: KinOrgId; readonly viewer: string }) =>
        readSpaces({ orgId }),
      staleTimeMs: 60_000,
      refreshTrigger: ({ environmentId, input }) =>
        pages.definitions(environmentId, input.viewer, input.orgId),
    }),
    /** Moves when a definition or someone's role changes. */
    engineDefinitions: pages.definitions,
    enginePage: pages.page,
    engineList: createKinRpcCommand<R, ER, "kin.engine.list", KinEngineListInput>(runtime, {
      label: "kin:engine:list",
      tag: "kin.engine.list",
    }),
    engineDraft: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:draft",
      execute: ({ viewer: _viewer, ...input }: KinEngineDraftAsk) => readDraft(input),
      staleTimeMs: FRESH_MS,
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
    /** Never sent twice by itself: `makeKinEngineTap` keeps one `requestId` for a retry. */
    engineAct: createKinRpcCommand(runtime, { label: "kin:engine:act", tag: "kin.engine.act" }),
  };
}
export type KinEngineClient = ReturnType<typeof makeKinEngineClient>;
