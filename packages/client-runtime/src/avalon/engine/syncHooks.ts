import { useAtomValue } from "@effect/atom-react";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineAppLink,
  AvalonEngineSources,
  AvalonEngineSyncPlan,
  AvalonEngineSyncs,
  AvalonEngineSyncTryInput,
  AvalonEngineSyncTurnInput,
} from "@t3tools/contracts/avalonEngineSync";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { useEffect, useEffectEvent } from "react";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { createAvalonQueryAtomFamily, createAvalonRpcCommand } from "../avalonAccess.ts";
import { avalonGuardedRead } from "../avalonClient.ts";
import { avalonNowMs } from "../avalonNow.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonWorkReadState } from "../avalonWorkForms.ts";
import {
  makeAvalonLiveHooks,
  useAvalonReread,
  type AvalonHookApp,
} from "../react/avalonHookApp.ts";
import { makeAvalonSending } from "../react/avalonSending.ts";
import type { AvalonEngineHears } from "./live.ts";

type Read<A> = Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;
interface Ask {
  readonly orgId: AvalonOrgId;
  readonly space: string;
  readonly viewer: string;
}
const FRESH_MS = 2_000;
/** While an app is being read, and how soon after its time the answer is looked for. */
const READING_MS = 3_000;
const SOON_MS = 20_000;
const LATEST_MS = 60 * 60_000;

function makeClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  { engineDefinitions }: AvalonEngineHears,
) {
  const readSources = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:sources:read",
      tag: "avalon.engine.sources",
    }),
  );
  const readSyncs = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:syncs:read",
      tag: "avalon.engine.sync.list",
    }),
  );
  const refreshTrigger = (target: {
    readonly environmentId: AvalonScreenTarget["environmentId"];
    readonly input: Pick<Ask, "orgId" | "viewer">;
  }) => engineDefinitions(target.environmentId, target.input.viewer, target.input.orgId);
  return {
    sources: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:sources",
      execute: ({ orgId, space, record }: Ask & { readonly record?: string }) =>
        readSources({ orgId, space, ...(record === undefined ? {} : { record }) }),
      staleTimeMs: FRESH_MS,
      refreshTrigger,
    }),
    syncs: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:syncs",
      execute: ({ orgId, space }: Ask) => readSyncs({ orgId, space }),
      staleTimeMs: FRESH_MS,
      refreshTrigger,
    }),
    tryOut: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:sync:try",
      tag: "avalon.engine.sync.try",
    }),
    save: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:sync:save",
      tag: "avalon.engine.sync.save",
    }),
    turn: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:sync:turn",
      tag: "avalon.engine.sync.turn",
    }),
    readNow: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:sync:read",
      tag: "avalon.engine.sync.read",
    }),
    link: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:sync:link",
      tag: "avalon.engine.sync.link",
    }),
  };
}

interface Due {
  readonly nextAt?: number | undefined;
  readonly reading?: true | undefined;
}
/** Looks again when an app has been read: nothing is sent for a read that changed no record. */
function useLooksAgain(due: ReadonlyArray<Due>, active: boolean, reread: () => void) {
  const isReading = due.some((one) => one.reading === true);
  const nextAt = Math.min(...due.map((one) => one.nextAt ?? Number.POSITIVE_INFINITY));
  const look = useEffectEvent(reread);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: the host announces changed records, not that a read found none
  useEffect(() => {
    if (!active || (!isReading && !Number.isFinite(nextAt))) return;
    const wait = isReading
      ? READING_MS
      : Math.min(LATEST_MS, Math.max(SOON_MS, nextAt - avalonNowMs() + SOON_MS));
    return scheduleAvalonBounded({ delayMs: Math.round(wait), maxRuns: 1_000 }, () => {
      look();
      return true;
    });
  }, [active, isReading, nextAt]);
}

/** A Space kept up to date by a connected app: what everyone is told of it, and what an owner sets. */
export function makeAvalonEngineSyncHooks<R, ER>(
  app: AvalonHookApp<R, ER>,
  hears: AvalonEngineHears,
) {
  const client = makeClient(app.runtime, hears);
  const { useAvalonLiveScope } = makeAvalonLiveHooks(app);
  const useSending = makeAvalonSending(app);

  /** Where this Space's records come from, and the way to that app. Nothing while it isn't known. */
  function useAvalonSources(target: AvalonScreenTarget, space: string, record?: string) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting, active } = useAvalonLiveScope(target);
    const atom: Read<AvalonEngineSources> =
      viewer === null
        ? waiting
        : client.sources({
            environmentId,
            input: { orgId, space, viewer, ...(record === undefined ? {} : { record }) },
          });
    const read = avalonWorkReadState(useAtomValue(atom));
    const reread = useAvalonReread(atom);
    const { run, ...sending } = useSending(environmentId);
    const sources = read._tag === "ready" ? read.value : null;
    useLooksAgain(sources?.lines ?? [], active, () => void reread());
    return {
      sources,
      ...sending,
      readNow: async (syncId: string) => {
        await run(() =>
          runAvalonCommand(app.registry, client.readNow, {
            environmentId,
            input: { orgId, syncId },
          }),
        );
        await reread();
      },
    };
  }

  /** What an owner sets up: which app fills which records, and the link to it. */
  function useAvalonSyncs(target: AvalonScreenTarget, space: string) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting, active } = useAvalonLiveScope(target);
    const atom: Read<AvalonEngineSyncs> =
      viewer === null ? waiting : client.syncs({ environmentId, input: { orgId, space, viewer } });
    const syncs = avalonWorkReadState(useAtomValue(atom));
    const refresh = useAvalonReread(atom);
    const page: Read<AvalonEngineSources> =
      viewer === null
        ? waiting
        : client.sources({ environmentId, input: { orgId, space, viewer } });
    const refreshPage = useAvalonReread(page);
    const { run, ...sending } = useSending(environmentId);
    const may = useAtomValue(client.turn.permissionAtom(environmentId));
    useLooksAgain(syncs._tag === "ready" ? syncs.value.syncs : [], active, () => void refresh());
    /** Sends one change, and has the newest on show, here and on the page, before it is said to be done. */
    const send = async <A>(work: Parameters<typeof run<A>>[0]) => {
      const done = await run(work);
      await Promise.all([refresh(), refreshPage()]);
      return done;
    };
    return {
      syncs,
      refresh,
      may,
      ...sending,
      tryOut: (ask: Omit<AvalonEngineSyncTryInput, "orgId" | "space">) =>
        run(() =>
          runAvalonCommand(app.registry, client.tryOut, {
            environmentId,
            input: { orgId, space, ...ask },
          }),
        ),
      /** `away` is how many records here the owner was told are put away. */
      save: (plan: AvalonEngineSyncPlan, away: number, syncId?: string) =>
        send(() =>
          runAvalonCommand(app.registry, client.save, {
            environmentId,
            input: { orgId, plan, away, ...(syncId === undefined ? {} : { syncId }) },
          }),
        ),
      turn: (change: Omit<AvalonEngineSyncTurnInput, "orgId">) =>
        send(() =>
          runAvalonCommand(app.registry, client.turn, {
            environmentId,
            input: { orgId, ...change },
          }),
        ),
      readNow: (syncId: string) =>
        send(() =>
          runAvalonCommand(app.registry, client.readNow, {
            environmentId,
            input: { orgId, syncId },
          }),
        ),
      link: (link: AvalonEngineAppLink | null) =>
        send(() =>
          runAvalonCommand(app.registry, client.link, {
            environmentId,
            input: { orgId, space, link },
          }),
        ),
    };
  }
  return { useAvalonSources, useAvalonSyncs };
}
export type AvalonSyncActs = Omit<
  ReturnType<ReturnType<typeof makeAvalonEngineSyncHooks>["useAvalonSyncs"]>,
  "syncs" | "refresh"
>;
