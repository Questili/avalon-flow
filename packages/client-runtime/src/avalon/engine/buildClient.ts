import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type {
  AvalonEngineCommand,
  AvalonEngineDraftPulse,
  AvalonEngineDraftRole,
  AvalonEngineDraftStudio,
  AvalonEngineDraftView,
  AvalonEngineListBlock,
  AvalonEngineListInput,
  AvalonEnginePageView,
  AvalonEnginePublishCard,
  AvalonEngineRow,
  AvalonEngineStarter,
  AvalonOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useMemo, useState } from "react";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { createEnvironmentSubscriptionAtomFamily } from "../../state/runtime.ts";
import { createAvalonQueryAtomFamily, createAvalonRpcCommand } from "../avalonAccess.ts";
import { avalonGuardedRead } from "../avalonClient.ts";
import { avalonHostLacksCall } from "../avalonHost.ts";
import { avalonDeviceRegion } from "../avalonCompanyProfile.ts";
import { avalonListSend } from "../avalonLists.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { retryWhileAvalonUnavailable } from "../avalonStreams.ts";
import { subscribeAvalonDynamic } from "../avalonSubscription.ts";
import { avalonWorkReadState } from "../avalonWorkForms.ts";
import { makeAvalonLiveHooks, type AvalonHookApp } from "../react/avalonHookApp.ts";
import { avalonSchedule } from "../react/avalonPeopleHooks.ts";
import { AVALON_READY_MADE_COPY } from "./readyMade.ts";
import { useAvalonPicks } from "./pickHooks.ts";
import { makeAvalonEngineTaps } from "./act.ts";
import type { AvalonEngineListPlace } from "./hooks.ts";
import {
  avalonHoldList,
  avalonListMore,
  avalonListNarrowed,
  avalonListQuery,
  AVALON_LIST_QUERY,
  type AvalonListQuery,
} from "./lists.ts";

const FRESH_MS = 3_000;
const TYPING_MS = 250;
const NONE: ReadonlySet<string> = new Set();

type Read<A> = Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;
const waitingAtom: Read<never> = Atom.make(AsyncResult.initial<never, unknown>());

interface OrgAsk {
  readonly orgId: AvalonOrgId;
  readonly viewer: string;
}
interface StarterPageAsk extends OrgAsk {
  readonly space: string;
  readonly screen?: string | undefined;
  readonly record?: string | undefined;
  readonly role?: string | undefined;
  readonly country?: string | undefined;
}
interface DraftStudioAsk extends OrgAsk {
  readonly draftId: string;
  readonly rev: number;
  readonly savedAt?: number | undefined;
}
interface DraftTryPageAsk extends DraftStudioAsk {
  readonly role?: string | undefined;
  readonly screen?: string | undefined;
  readonly record?: string | undefined;
  readonly version: number;
}
interface DraftWatchAsk extends OrgAsk {
  readonly draftId: string;
}

interface ListAnswer {
  readonly key: string;
  readonly pages: number;
  readonly block: AvalonEngineListBlock;
}
interface ListFailure {
  readonly key: string;
  readonly problem: string;
  readonly retry: boolean;
}
interface HeldRows {
  readonly key: string;
  readonly saves: number;
  readonly rows: ReadonlyArray<AvalonEngineRow>;
}

/** Why a ready-made Space wasn't added. */
export interface AvalonStarterFailed {
  readonly space: string;
  readonly name: string;
  /** What to tell the person; null when its check failed, which is for an agent to look into. */
  readonly say: string | null;
  readonly problems: AvalonEngineDraftView["problems"];
}

/** Client RPC bindings for building and trying Spaces (starters, sandbox, watch). */
function makeAvalonEngineBuildClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const readStarters = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:build:starters:read",
      tag: "avalon.engine.build.starters",
    }),
  );
  const readStarterPage = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:build:starterPage:read",
      tag: "avalon.engine.build.starterPage",
    }),
  );
  const readStudio = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:build:studio:read",
      tag: "avalon.engine.build.studio",
    }),
  );
  const readTryPage = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:build:tryPage:read",
      tag: "avalon.engine.build.tryPage",
    }),
  );

  return {
    starters: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:build:starters",
      execute: ({ orgId }: OrgAsk) => readStarters({ orgId }),
      staleTimeMs: 30_000,
    }),
    starterPage: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:build:starterPage",
      execute: ({ viewer: _viewer, ...input }: StarterPageAsk) => readStarterPage(input),
      staleTimeMs: 30_000,
    }),
    starterAdd: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:build:starterAdd",
      tag: "avalon.engine.build.starterAdd",
    }),
    studio: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:build:studio",
      execute: ({ viewer: _viewer, rev: _rev, savedAt: _savedAt, ...input }: DraftStudioAsk) =>
        readStudio(input),
      staleTimeMs: FRESH_MS,
    }),
    tryPage: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:build:tryPage",
      execute: ({ viewer: _viewer, rev: _rev, version: _version, ...input }: DraftTryPageAsk) =>
        readTryPage(input),
      staleTimeMs: FRESH_MS,
    }),
    tryList: createAvalonRpcCommand<
      R,
      ER,
      "avalon.engine.build.tryList",
      AvalonEngineListInput & { readonly draftId: string; readonly role?: string | undefined }
    >(runtime, {
      label: "avalon:engine:build:tryList",
      tag: "avalon.engine.build.tryList",
    }),
    tryAct: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:build:tryAct",
      tag: "avalon.engine.build.tryAct",
    }),
    tryReset: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:build:tryReset",
      tag: "avalon.engine.build.tryReset",
    }),
    publish: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:build:publish",
      tag: "avalon.engine.publish",
    }),
    watch: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: "avalon:engine:build:watch",
      sensitiveInput: true,
      idleTtlMs: 0,
      subscribe: ({ orgId, draftId }: DraftWatchAsk) =>
        retryWhileAvalonUnavailable(
          subscribeAvalonDynamic("avalon.engine.build.watch", () =>
            Effect.succeed({ orgId, draftId }),
          ),
        ),
    }),
  };
}

/** Hooks for making a Space (ready-made starters, draft sandbox, live watch). */
export function makeAvalonEngineBuildHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const client = makeAvalonEngineBuildClient(app.runtime);
  const { useAvalonLiveScope } = makeAvalonLiveHooks(app);

  function useAvalonEngineStarters(target: AvalonScreenTarget, enabled = true) {
    const { environmentId, orgId } = target;
    const scope = useAvalonLiveScope(target);
    const atom: Read<{ readonly starters: ReadonlyArray<AvalonEngineStarter> }> = !enabled
      ? (waitingAtom as Read<{ readonly starters: ReadonlyArray<AvalonEngineStarter> }>)
      : scope.viewer === null
        ? scope.atom
        : client.starters({ environmentId, input: { orgId, viewer: scope.viewer } });
    const result = useAtomValue(atom);
    return { ...avalonWorkReadState(result), refresh: useAtomRefresh(atom) };
  }

  function useAvalonEngineStarterPage(
    target: AvalonScreenTarget,
    ask: {
      readonly space: string | null;
      readonly screen?: string | undefined;
      readonly record?: string | undefined;
      readonly role?: string | undefined;
    },
  ) {
    const { environmentId, orgId } = target;
    const scope = useAvalonLiveScope(target);
    const country = avalonDeviceRegion();
    const atom: Read<{
      readonly page: AvalonEnginePageView;
      readonly roles: ReadonlyArray<AvalonEngineDraftRole>;
    }> =
      ask.space === null || scope.viewer === null
        ? (waitingAtom as Read<{
            readonly page: AvalonEnginePageView;
            readonly roles: ReadonlyArray<AvalonEngineDraftRole>;
          }>)
        : client.starterPage({
            environmentId,
            input: {
              orgId,
              viewer: scope.viewer,
              space: ask.space,
              ...(ask.screen === undefined ? {} : { screen: ask.screen }),
              ...(ask.record === undefined ? {} : { record: ask.record }),
              ...(ask.role === undefined ? {} : { role: ask.role }),
              ...(country === null ? {} : { country }),
            },
          });
    const result = useAtomValue(atom);
    return { ...avalonWorkReadState(result), refresh: useAtomRefresh(atom) };
  }

  /** The one tap that puts an unchanged ready-made Space live. One at a time. */
  function useAvalonEngineStarterAdd(target: AvalonScreenTarget) {
    const { environmentId, orgId } = target;
    const [adding, setAdding] = useState<string | null>(null);
    const [failed, setFailed] = useState<AvalonStarterFailed | null>(null);
    const may = useAtomValue(client.starterAdd.permissionAtom(environmentId));
    const add = async ({ space, name }: Pick<AvalonEngineStarter, "space" | "name">) => {
      setAdding(space);
      setFailed(null);
      let isOlder = false;
      const result = await avalonListSend({
        online: () => app.avalonHostConnected(environmentId),
        send: async () => {
          const answer = await runAvalonCommand(app.registry, client.starterAdd, {
            environmentId,
            input: { orgId, space },
          });
          isOlder = answer._tag === "Failure" && avalonHostLacksCall(answer.cause);
          return answer;
        },
      });
      setAdding(null);
      if (result.ok && result.value._tag === "added") return true;
      if (isOlder) {
        setFailed({ space, name, say: AVALON_READY_MADE_COPY.hostOlder, problems: [] });
        return false;
      }
      setFailed(
        result.ok && result.value._tag === "failed"
          ? { space, name, say: null, problems: result.value.problems }
          : { space, name, say: result.ok ? null : result.problem, problems: [] },
      );
      return false;
    };
    return { may, adding, failed, add };
  }

  function useAvalonEngineDraftStudio(
    target: AvalonScreenTarget,
    ask: {
      readonly draftId: string;
      readonly rev: number | null;
      /** Tells it from one that was discarded, whose `rev` counted from 1 too. */
      readonly savedAt?: number | undefined;
    },
  ) {
    const { environmentId, orgId } = target;
    const scope = useAvalonLiveScope(target);
    const atom: Read<AvalonEngineDraftStudio> =
      scope.viewer === null || ask.rev === null
        ? (waitingAtom as Read<AvalonEngineDraftStudio>)
        : client.studio({
            environmentId,
            input: {
              orgId,
              viewer: scope.viewer,
              draftId: ask.draftId,
              rev: ask.rev,
              ...(ask.savedAt === undefined ? {} : { savedAt: ask.savedAt }),
            },
          });
    const result = useAtomValue(atom);
    return { ...avalonWorkReadState(result), refresh: useAtomRefresh(atom) };
  }

  function useAvalonEngineDraftTryPage(
    target: AvalonScreenTarget,
    ask: {
      readonly draftId: string;
      readonly rev: number | null;
      readonly enabled: boolean;
      readonly role?: string | undefined;
      readonly screen?: string | undefined;
      readonly record?: string | undefined;
      readonly version: number;
    },
  ) {
    const { environmentId, orgId } = target;
    const scope = useAvalonLiveScope(target);
    const atom: Read<AvalonEnginePageView> =
      !ask.enabled || scope.viewer === null || ask.rev === null
        ? (waitingAtom as Read<AvalonEnginePageView>)
        : client.tryPage({
            environmentId,
            input: {
              orgId,
              viewer: scope.viewer,
              draftId: ask.draftId,
              rev: ask.rev,
              version: ask.version,
              ...(ask.role === undefined ? {} : { role: ask.role }),
              ...(ask.screen === undefined ? {} : { screen: ask.screen }),
              ...(ask.record === undefined ? {} : { record: ask.record }),
            },
          });
    const result = useAtomValue(atom);
    return { ...avalonWorkReadState(result), refresh: useAtomRefresh(atom) };
  }

  function useAvalonEngineDraftTryList(
    target: AvalonScreenTarget,
    place: AvalonEngineListPlace,
    base: AvalonEngineListBlock,
    meta: {
      readonly draftId: string;
      readonly rev: number;
      readonly role?: string | undefined;
      readonly version: number;
    },
    start: AvalonListQuery = AVALON_LIST_QUERY,
    saves = 0,
  ) {
    const { environmentId, orgId } = target;
    const { space, screen, record } = place;
    const [asked, setAsked] = useState<AvalonListQuery>(start);
    const [pages, setPages] = useState(1);
    const [attempt, setAttempt] = useState(0);
    const [answer, setAnswer] = useState<ListAnswer | null>(null);
    const [failure, setFailure] = useState<ListFailure | null>(null);
    const [held, setHeld] = useState<HeldRows | null>(null);
    const query = avalonListQuery(asked);
    const queryKey = JSON.stringify(query);
    const key = JSON.stringify([
      environmentId,
      orgId,
      meta.draftId,
      meta.rev,
      meta.role ?? "",
      meta.version,
      space,
      screen,
      record,
      base.id,
      queryKey,
    ]);
    const plain = queryKey === "{}";
    const reads = !plain || pages > 1;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads sandbox list when narrowed or paged
    useEffect(() => {
      if (!reads) return;
      let current = true;
      const wanted = JSON.parse(queryKey) as AvalonListQuery;
      const read = async () => {
        let block = plain ? base : null;
        for (let page = plain ? 1 : 0; page < pages; page += 1) {
          if (block !== null && block.next === undefined) break;
          const cursor = block?.next;
          const result = await avalonListSend({
            online: () => app.avalonHostConnected(environmentId),
            send: () =>
              runAvalonCommand(app.registry, client.tryList, {
                environmentId,
                input: {
                  orgId,
                  draftId: meta.draftId,
                  ...(meta.role === undefined ? {} : { role: meta.role }),
                  space,
                  screen,
                  ...(record === undefined ? {} : { record }),
                  block: base.id,
                  ...wanted,
                  ...(cursor === undefined ? {} : { cursor }),
                },
              }),
          });
          if (!current) return;
          if (!result.ok) {
            setFailure({ key, problem: result.problem, retry: result.retry !== false });
            return;
          }
          block = block === null ? result.value : avalonListMore(block, result.value);
        }
        if (block === null) return;
        setFailure(null);
        setAnswer({ key, pages, block });
      };
      const cancel = avalonSchedule(() => void read(), wanted.search === undefined ? 0 : TYPING_MS);
      return () => {
        current = false;
        cancel();
      };
    }, [
      reads,
      plain,
      pages,
      key,
      queryKey,
      base,
      meta.draftId,
      meta.role,
      meta.version,
      attempt,
      environmentId,
      orgId,
      space,
      screen,
      record,
    ]);

    const answered = answer?.key === key ? answer : null;
    const newest = reads ? (answered?.block ?? (plain ? base : null)) : base;
    const failed = reads && failure?.key === key ? failure : null;
    const block = newest ?? answer?.block ?? base;
    const settled =
      held !== null && held.key === key && held.saves === saves && newest !== null
        ? avalonHoldList(held.rows, newest)
        : { block, fresh: 0, gone: NONE, moved: false };
    return {
      ...settled,
      query: asked,
      setQuery: (next: AvalonListQuery) => {
        setAsked(next);
        setPages(1);
        setHeld(null);
        setFailure(null);
      },
      narrowed: avalonListNarrowed(query),
      loading: reads && failed === null && (answered === null || answered.pages < pages),
      failed: failed === null ? null : { problem: failed.problem, retry: failed.retry },
      retry: () => {
        setFailure(null);
        setAttempt((n) => n + 1);
      },
      more:
        settled.block.next === undefined
          ? null
          : () => {
              setHeld(null);
              setPages((answered?.pages ?? 1) + 1);
            },
      hold: () => {
        if ((held?.key !== key || held.saves !== saves) && newest !== null)
          setHeld({ key, saves, rows: newest.rows });
      },
      showNew: () => setHeld(null),
    };
  }

  function useAvalonEngineDraftTryOptions(
    target: AvalonScreenTarget,
    ask: {
      readonly draftId: string;
      readonly space: string;
      readonly kind: string;
      readonly role?: string | undefined;
      readonly version: number;
    },
  ) {
    const { environmentId, orgId } = target;
    const { draftId, space, kind, role } = ask;
    return useAvalonPicks(
      (search) =>
        avalonListSend({
          online: () => app.avalonHostConnected(environmentId),
          send: () =>
            runAvalonCommand(app.registry, client.tryList, {
              environmentId,
              input: {
                orgId,
                draftId,
                ...(role === undefined ? {} : { role }),
                space,
                screen: "home",
                block: `pick.${kind}`,
                ...(search === "" ? {} : { search }),
              },
            }),
        }),
      JSON.stringify([environmentId, orgId, draftId, space, kind, role, ask.version]),
    );
  }

  function useAvalonEngineDraftTryAct(
    target: AvalonScreenTarget,
    draftId: string,
    role: string | undefined,
  ) {
    const { environmentId, orgId } = target;
    const may = useAtomValue(client.tryAct.permissionAtom(environmentId));
    const [busy, setBusy] = useState(false);
    const tapFor = useMemo(
      () =>
        makeAvalonEngineTaps({
          newId: app.newId,
          online: () => app.avalonHostConnected(environmentId),
          send: (ask) =>
            runAvalonCommand(app.registry, client.tryAct, {
              environmentId,
              input: {
                orgId,
                draftId,
                ...(role === undefined ? {} : { role }),
                ...ask,
              },
            }),
        }),
      [environmentId, orgId, draftId, role],
    );
    const act = async (commands: ReadonlyArray<AvalonEngineCommand>) => {
      setBusy(true);
      try {
        return await tapFor(commands).run();
      } finally {
        setBusy(false);
      }
    };
    return { may, busy, act };
  }

  function useAvalonEngineDraftTryReset(target: AvalonScreenTarget, draftId: string) {
    const { environmentId, orgId } = target;
    const [busy, setBusy] = useState(false);
    const reset = async () => {
      setBusy(true);
      const result = await avalonListSend({
        online: () => app.avalonHostConnected(environmentId),
        send: () =>
          runAvalonCommand(app.registry, client.tryReset, {
            environmentId,
            input: { orgId, draftId },
          }),
      });
      setBusy(false);
      return result.ok;
    };
    return { busy, reset };
  }

  function useAvalonEngineDraftWatch(target: AvalonScreenTarget, draftId: string, enabled = true) {
    const { environmentId, orgId } = target;
    const scope = useAvalonLiveScope(target);
    const atom: Read<AvalonEngineDraftPulse> =
      !enabled || scope.viewer === null
        ? (waitingAtom as Read<AvalonEngineDraftPulse>)
        : client.watch({ environmentId, input: { orgId, draftId, viewer: scope.viewer } });
    return avalonWorkReadState(useAtomValue(atom));
  }

  function useAvalonEnginePublish(target: AvalonScreenTarget) {
    const { environmentId, orgId } = target;
    const may = useAtomValue(client.publish.permissionAtom(environmentId));
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const publish = async (card: AvalonEnginePublishCard, why?: string | undefined) => {
      setBusy(true);
      setProblem(null);
      const trimmedWhy = why?.trim();
      const result = await avalonListSend({
        online: () => app.avalonHostConnected(environmentId),
        send: () =>
          runAvalonCommand(app.registry, client.publish, {
            environmentId,
            input: {
              orgId,
              draftId: card.draftId,
              checkId: card.checkId,
              ...(trimmedWhy ? { why: trimmedWhy } : {}),
            },
          }),
      });
      setBusy(false);
      if (!result.ok) setProblem(result.problem);
      return result.ok
        ? { ok: true, problem: null, asks: result.value.asks, version: result.value.version }
        : { ok: false, problem: result.problem, asks: undefined, version: undefined };
    };
    return { may, busy, problem, clear: () => setProblem(null), publish };
  }

  return {
    useAvalonEngineStarters,
    useAvalonEngineStarterPage,
    useAvalonEngineStarterAdd,
    useAvalonEngineDraftStudio,
    useAvalonEngineDraftTryPage,
    useAvalonEngineDraftTryList,
    useAvalonEngineDraftTryOptions,
    useAvalonEngineDraftTryReset,
    useAvalonEngineDraftTryAct,
    useAvalonEngineDraftWatch,
    useAvalonEnginePublish,
  };
}
