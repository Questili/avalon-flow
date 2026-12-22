import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type {
  KinEngineCommand,
  KinEngineDraftPulse,
  KinEngineDraftRole,
  KinEngineDraftStudio,
  KinEngineListBlock,
  KinEngineListInput,
  KinEnginePageView,
  KinEnginePublishCard,
  KinEngineRow,
  KinEngineStarter,
  KinOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useMemo, useState } from "react";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { createEnvironmentSubscriptionAtomFamily } from "../../state/runtime.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "../kinAccess.ts";
import { kinGuardedRead } from "../kinClient.ts";
import { kinListSend } from "../kinLists.ts";
import { runKinCommand } from "../kinRunCommand.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import { retryWhileKinUnavailable } from "../kinStreams.ts";
import { subscribeKinDynamic } from "../kinSubscription.ts";
import { kinWorkReadState } from "../kinWorkForms.ts";
import { makeKinLiveHooks, type KinHookApp } from "../react/kinHookApp.ts";
import { kinSchedule } from "../react/kinWorkHooks.ts";
import { makeKinEngineTaps } from "./act.ts";
import type { KinEngineListPlace } from "./hooks.ts";
import {
  kinHoldList,
  kinListMore,
  kinListNarrowed,
  kinListQuery,
  KIN_LIST_QUERY,
  type KinListQuery,
} from "./lists.ts";

const FRESH_MS = 3_000;
const TYPING_MS = 250;
const NONE: ReadonlySet<string> = new Set();

type Read<A> = Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;
const waitingAtom: Read<never> = Atom.make(AsyncResult.initial<never, unknown>());

interface OrgAsk {
  readonly orgId: KinOrgId;
  readonly viewer: string;
}
interface StarterPageAsk extends OrgAsk {
  readonly space: string;
  readonly screen?: string | undefined;
  readonly record?: string | undefined;
  readonly role?: string | undefined;
}
interface DraftStudioAsk extends OrgAsk {
  readonly draftId: string;
  readonly rev: number;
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
  readonly block: KinEngineListBlock;
}
interface ListFailure {
  readonly key: string;
  readonly problem: string;
  readonly retry: boolean;
}
interface HeldRows {
  readonly key: string;
  readonly saves: number;
  readonly rows: ReadonlyArray<KinEngineRow>;
}

/** Client RPC bindings for building and trying Spaces (starters, sandbox, watch). */
export function makeKinEngineBuildClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const readStarters = kinGuardedRead(
    createKinRpcCommand(runtime, {
      label: "kin:engine:build:starters:read",
      tag: "kin.engine.build.starters",
    }),
  );
  const readStarterPage = kinGuardedRead(
    createKinRpcCommand(runtime, {
      label: "kin:engine:build:starterPage:read",
      tag: "kin.engine.build.starterPage",
    }),
  );
  const readStudio = kinGuardedRead(
    createKinRpcCommand(runtime, {
      label: "kin:engine:build:studio:read",
      tag: "kin.engine.build.studio",
    }),
  );
  const readTryPage = kinGuardedRead(
    createKinRpcCommand(runtime, {
      label: "kin:engine:build:tryPage:read",
      tag: "kin.engine.build.tryPage",
    }),
  );

  return {
    starters: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:build:starters",
      execute: ({ orgId }: OrgAsk) => readStarters({ orgId }),
      staleTimeMs: 30_000,
    }),
    starterPage: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:build:starterPage",
      execute: ({ viewer: _viewer, ...input }: StarterPageAsk) => readStarterPage(input),
      staleTimeMs: 30_000,
    }),
    starterUse: createKinRpcCommand(runtime, {
      label: "kin:engine:build:starterUse",
      tag: "kin.engine.build.starterUse",
    }),
    studio: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:build:studio",
      execute: ({ viewer: _viewer, rev: _rev, ...input }: DraftStudioAsk) => readStudio(input),
      staleTimeMs: FRESH_MS,
    }),
    tryPage: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:build:tryPage",
      execute: ({ viewer: _viewer, rev: _rev, version: _version, ...input }: DraftTryPageAsk) =>
        readTryPage(input),
      staleTimeMs: FRESH_MS,
    }),
    tryList: createKinRpcCommand<
      R,
      ER,
      "kin.engine.build.tryList",
      KinEngineListInput & { readonly draftId: string; readonly role?: string | undefined }
    >(runtime, {
      label: "kin:engine:build:tryList",
      tag: "kin.engine.build.tryList",
    }),
    tryAct: createKinRpcCommand(runtime, {
      label: "kin:engine:build:tryAct",
      tag: "kin.engine.build.tryAct",
    }),
    tryReset: createKinRpcCommand(runtime, {
      label: "kin:engine:build:tryReset",
      tag: "kin.engine.build.tryReset",
    }),
    publish: createKinRpcCommand(runtime, {
      label: "kin:engine:build:publish",
      tag: "kin.engine.publish",
    }),
    watch: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: "kin:engine:build:watch",
      sensitiveInput: true,
      idleTtlMs: 0,
      subscribe: ({ orgId, draftId }: DraftWatchAsk) =>
        retryWhileKinUnavailable(
          subscribeKinDynamic("kin.engine.build.watch", () => Effect.succeed({ orgId, draftId })),
        ),
    }),
  };
}

/** Hooks for making a Space (ready-made starters, draft sandbox, live watch). */
export function makeKinEngineBuildHooks<R, ER>(app: KinHookApp<R, ER>) {
  const client = makeKinEngineBuildClient(app.runtime);
  const { useKinLiveScope } = makeKinLiveHooks(app);

  function useKinEngineStarters(target: KinScreenTarget, enabled = true) {
    const { environmentId, orgId } = target;
    const scope = useKinLiveScope(target);
    const atom: Read<{ readonly starters: ReadonlyArray<KinEngineStarter> }> = !enabled
      ? (waitingAtom as Read<{ readonly starters: ReadonlyArray<KinEngineStarter> }>)
      : scope.viewer === null
        ? scope.atom
        : client.starters({ environmentId, input: { orgId, viewer: scope.viewer } });
    const result = useAtomValue(atom);
    return { ...kinWorkReadState(result), refresh: useAtomRefresh(atom) };
  }

  function useKinEngineStarterPage(
    target: KinScreenTarget,
    ask: {
      readonly space: string | null;
      readonly screen?: string | undefined;
      readonly record?: string | undefined;
      readonly role?: string | undefined;
    },
  ) {
    const { environmentId, orgId } = target;
    const scope = useKinLiveScope(target);
    const atom: Read<{
      readonly page: KinEnginePageView;
      readonly roles: ReadonlyArray<KinEngineDraftRole>;
    }> =
      ask.space === null || scope.viewer === null
        ? (waitingAtom as Read<{
            readonly page: KinEnginePageView;
            readonly roles: ReadonlyArray<KinEngineDraftRole>;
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
            },
          });
    const result = useAtomValue(atom);
    return { ...kinWorkReadState(result), refresh: useAtomRefresh(atom) };
  }

  function useKinEngineStarterUse(target: KinScreenTarget) {
    const { environmentId, orgId } = target;
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const may = useAtomValue(client.starterUse.permissionAtom(environmentId));
    const createDraft = async (space: string) => {
      setBusy(true);
      setProblem(null);
      const result = await kinListSend({
        online: () => app.kinHostConnected(environmentId),
        send: () =>
          runKinCommand(app.registry, client.starterUse, {
            environmentId,
            input: { orgId, space },
          }),
      });
      setBusy(false);
      if (!result.ok) {
        setProblem(result.problem);
        return null;
      }
      return result.value;
    };
    return { may, busy, problem, clear: () => setProblem(null), createDraft };
  }

  function useKinEngineDraftStudio(
    target: KinScreenTarget,
    ask: { readonly draftId: string; readonly rev: number | null },
  ) {
    const { environmentId, orgId } = target;
    const scope = useKinLiveScope(target);
    const atom: Read<KinEngineDraftStudio> =
      scope.viewer === null || ask.rev === null
        ? (waitingAtom as Read<KinEngineDraftStudio>)
        : client.studio({
            environmentId,
            input: { orgId, viewer: scope.viewer, draftId: ask.draftId, rev: ask.rev },
          });
    const result = useAtomValue(atom);
    return { ...kinWorkReadState(result), refresh: useAtomRefresh(atom) };
  }

  function useKinEngineDraftTryPage(
    target: KinScreenTarget,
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
    const scope = useKinLiveScope(target);
    const atom: Read<KinEnginePageView> =
      !ask.enabled || scope.viewer === null || ask.rev === null
        ? (waitingAtom as Read<KinEnginePageView>)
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
    return { ...kinWorkReadState(result), refresh: useAtomRefresh(atom) };
  }

  function useKinEngineDraftTryList(
    target: KinScreenTarget,
    place: KinEngineListPlace,
    base: KinEngineListBlock,
    meta: {
      readonly draftId: string;
      readonly rev: number;
      readonly role?: string | undefined;
      readonly version: number;
    },
    start: KinListQuery = KIN_LIST_QUERY,
    saves = 0,
  ) {
    const { environmentId, orgId } = target;
    const { space, screen, record } = place;
    const [asked, setAsked] = useState<KinListQuery>(start);
    const [pages, setPages] = useState(1);
    const [attempt, setAttempt] = useState(0);
    const [answer, setAnswer] = useState<ListAnswer | null>(null);
    const [failure, setFailure] = useState<ListFailure | null>(null);
    const [held, setHeld] = useState<HeldRows | null>(null);
    const query = kinListQuery(asked);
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
      const wanted = JSON.parse(queryKey) as KinListQuery;
      const read = async () => {
        let block = plain ? base : null;
        for (let page = plain ? 1 : 0; page < pages; page += 1) {
          if (block !== null && block.next === undefined) break;
          const cursor = block?.next;
          const result = await kinListSend({
            online: () => app.kinHostConnected(environmentId),
            send: () =>
              runKinCommand(app.registry, client.tryList, {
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
          block = block === null ? result.value : kinListMore(block, result.value);
        }
        if (block === null) return;
        setFailure(null);
        setAnswer({ key, pages, block });
      };
      const cancel = kinSchedule(() => void read(), wanted.search === undefined ? 0 : TYPING_MS);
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
        ? kinHoldList(held.rows, newest)
        : { block, fresh: 0, gone: NONE, moved: false };
    return {
      ...settled,
      query: asked,
      setQuery: (next: KinListQuery) => {
        setAsked(next);
        setPages(1);
        setHeld(null);
        setFailure(null);
      },
      narrowed: kinListNarrowed(query),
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

  function useKinEngineDraftTryOptions(
    target: KinScreenTarget,
    ask: {
      readonly draftId: string;
      readonly space: string;
      readonly kind: string;
      readonly role?: string | undefined;
      readonly version: number;
    },
  ) {
    const { environmentId, orgId } = target;
    const [text, setText] = useState("");
    const [attempt, setAttempt] = useState(0);
    const [found, setFound] = useState<{
      readonly options: ReadonlyArray<{ readonly id: string; readonly name: string }> | null;
      readonly more: boolean;
    } | null>(null);
    const search = text.trim();
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- queries draft sandbox link choices as the person types
    useEffect(() => {
      let current = true;
      const read = async () => {
        const result = await kinListSend({
          online: () => app.kinHostConnected(environmentId),
          send: () =>
            runKinCommand(app.registry, client.tryList, {
              environmentId,
              input: {
                orgId,
                draftId: ask.draftId,
                ...(ask.role === undefined ? {} : { role: ask.role }),
                space: ask.space,
                screen: "home",
                block: `pick.${ask.kind}`,
                ...(search === "" ? {} : { search }),
              },
            }),
        });
        if (!current) return;
        setFound(
          result.ok
            ? {
                options: result.value.rows.map((row) => ({ id: row.id, name: row.title })),
                more: result.value.next !== undefined,
              }
            : { options: null, more: false },
        );
      };
      const cancel = kinSchedule(() => void read(), search === "" ? 0 : TYPING_MS);
      return () => {
        current = false;
        cancel();
      };
    }, [
      environmentId,
      orgId,
      ask.draftId,
      ask.space,
      ask.kind,
      ask.role,
      ask.version,
      search,
      attempt,
    ]);
    return {
      text,
      setText,
      options: found === null ? undefined : found.options,
      more: found?.more ?? false,
      retry: () => {
        setFound(null);
        setAttempt((n) => n + 1);
      },
    };
  }

  function useKinEngineDraftTryAct(
    target: KinScreenTarget,
    draftId: string,
    role: string | undefined,
  ) {
    const { environmentId, orgId } = target;
    const may = useAtomValue(client.tryAct.permissionAtom(environmentId));
    const [busy, setBusy] = useState(false);
    const tapFor = useMemo(
      () =>
        makeKinEngineTaps({
          newId: app.newId,
          online: () => app.kinHostConnected(environmentId),
          send: (ask) =>
            runKinCommand(app.registry, client.tryAct, {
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
    const act = async (commands: ReadonlyArray<KinEngineCommand>) => {
      setBusy(true);
      try {
        return await tapFor(commands).run();
      } finally {
        setBusy(false);
      }
    };
    return { may, busy, act };
  }

  function useKinEngineDraftTryReset(target: KinScreenTarget, draftId: string) {
    const { environmentId, orgId } = target;
    const [busy, setBusy] = useState(false);
    const reset = async () => {
      setBusy(true);
      const result = await kinListSend({
        online: () => app.kinHostConnected(environmentId),
        send: () =>
          runKinCommand(app.registry, client.tryReset, {
            environmentId,
            input: { orgId, draftId },
          }),
      });
      setBusy(false);
      return result.ok;
    };
    return { busy, reset };
  }

  function useKinEngineDraftWatch(target: KinScreenTarget, draftId: string, enabled = true) {
    const { environmentId, orgId } = target;
    const scope = useKinLiveScope(target);
    const atom: Read<KinEngineDraftPulse> =
      !enabled || scope.viewer === null
        ? (waitingAtom as Read<KinEngineDraftPulse>)
        : client.watch({ environmentId, input: { orgId, draftId, viewer: scope.viewer } });
    return Option.getOrNull(AsyncResult.value(useAtomValue(atom)));
  }

  function useKinEnginePublish(target: KinScreenTarget) {
    const { environmentId, orgId } = target;
    const may = useAtomValue(client.publish.permissionAtom(environmentId));
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const publish = async (
      card: KinEnginePublishCard,
      answer: string | undefined,
      why?: string | undefined,
    ) => {
      setBusy(true);
      setProblem(null);
      const trimmedWhy = why?.trim();
      const result = await kinListSend({
        online: () => app.kinHostConnected(environmentId),
        send: () =>
          runKinCommand(app.registry, client.publish, {
            environmentId,
            input: {
              orgId,
              draftId: card.draftId,
              checkId: card.checkId,
              ...(answer === undefined ? {} : { answer }),
              ...(trimmedWhy ? { why: trimmedWhy } : {}),
            },
          }),
      });
      setBusy(false);
      if (!result.ok) setProblem(result.problem);
      return { ok: result.ok, problem: result.ok ? null : result.problem };
    };
    return { may, busy, problem, clear: () => setProblem(null), publish };
  }

  return {
    useKinEngineStarters,
    useKinEngineStarterPage,
    useKinEngineStarterUse,
    useKinEngineDraftStudio,
    useKinEngineDraftTryPage,
    useKinEngineDraftTryList,
    useKinEngineDraftTryOptions,
    useKinEngineDraftTryReset,
    useKinEngineDraftTryAct,
    useKinEngineDraftWatch,
    useKinEnginePublish,
  };
}
