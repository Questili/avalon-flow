import type {
  AvalonFilesActivityInput,
  AvalonFilesEvent,
  AvalonFilesGetInput,
  AvalonFilesListInput,
  AvalonFilesReadersInput,
  AvalonFilesSubscribeInput,
} from "@t3tools/contracts/avalonFiles";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Stream from "effect/Stream";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { subscribe } from "../rpc/index.ts";
import {
  createEnvironmentSubscriptionAtomFamily,
  environmentSessionGenerationAtom,
} from "../state/runtime.ts";
import { createAvalonQueryAtomFamily, createAvalonRpcCommand } from "./avalonAccess.ts";
import { avalonGuardedRead } from "./avalonClient.ts";
import { createAvalonRefreshTriggers } from "./avalonRefresh.ts";
import { resubscribeWhenAvalonReturns, retryWhileAvalonUnavailable } from "./avalonStreams.ts";

/**
 * A Files read's refresh signal: null while nothing has been heard yet. The host counts changes
 * from zero on each subscription, so each later session reads again.
 */
export function avalonFilesRefreshTrigger(
  live: Atom.Atom<AsyncResult.AsyncResult<AvalonFilesEvent, unknown>>,
  sessions: Atom.Atom<number>,
) {
  return Atom.make((get) => {
    return Option.match(AsyncResult.value(get(live)), {
      onNone: () => null,
      onSome: (event) => `${Math.max(0, get(sessions) - 1)}:${event.rev}`,
    });
  });
}

/**
 * Files' reads and changes on one app's connection. A folder's list reads again whenever the host
 * says something this viewer may see changed (`avalon.files.subscribe` carries no data).
 */
export function makeAvalonFilesClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const live = createEnvironmentSubscriptionAtomFamily(runtime, {
    label: "avalon:files:live",
    subscribe: (input: AvalonFilesSubscribeInput) =>
      resubscribeWhenAvalonReturns(
        retryWhileAvalonUnavailable(subscribe("avalon.files.subscribe", input)),
        Stream.empty,
        Stream.empty,
      ),
  });
  const revOf = (environmentId: EnvironmentId, input: AvalonFilesSubscribeInput) =>
    avalonFilesRefreshTrigger(
      live({ environmentId, input }),
      environmentSessionGenerationAtom(runtime, environmentId),
    );
  const refreshes = createAvalonRefreshTriggers(runtime);
  const listRead = createAvalonRpcCommand(runtime, {
    label: "avalon:files:list:read",
    tag: "avalon.files.list",
  });
  const readList = avalonGuardedRead(listRead);
  const getRead = createAvalonRpcCommand(runtime, {
    label: "avalon:files:get",
    tag: "avalon.files.get",
  });
  const readGet = avalonGuardedRead(getRead);
  const activityRead = createAvalonRpcCommand(runtime, {
    label: "avalon:files:activity:read",
    tag: "avalon.files.activity",
  });
  const readActivity = avalonGuardedRead(activityRead);
  const readersRead = createAvalonRpcCommand(runtime, {
    label: "avalon:files:readers:read",
    tag: "avalon.files.readers",
  });
  const readReaders = avalonGuardedRead(readersRead);
  return {
    /**
     * What this viewer may see in Files changed, as a key that moves with each change: an open
     * doc or file reads again on it. Null until the host has said.
     */
    rev: Atom.family((key: string) => {
      const [environmentId, orgId] = JSON.parse(key) as [
        EnvironmentId,
        AvalonFilesSubscribeInput["orgId"],
      ];
      return revOf(environmentId, { orgId });
    }),
    /** A folder, Trash or Recent as this viewer sees it, kept current by the host's signal. */
    list: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:files:list",
      execute: Effect.fn("AvalonFilesClient.list")(function* (input: AvalonFilesListInput) {
        return yield* readList(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: AvalonFilesListInput;
      }) => revOf(target.environmentId, { orgId: target.input.orgId }),
    }),
    /** One item, its path and where its bytes open, kept current as `list` is. */
    item: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:files:item",
      execute: Effect.fn("AvalonFilesClient.item")(function* (input: AvalonFilesGetInput) {
        return yield* readGet(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: AvalonFilesGetInput;
      }) => revOf(target.environmentId, { orgId: target.input.orgId }),
    }),
    /** One file's lines, or a folder's: a file's are its versions with who saved each. */
    activity: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:files:activity",
      execute: Effect.fn("AvalonFilesClient.activity")(function* (input: AvalonFilesActivityInput) {
        return yield* readActivity(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: AvalonFilesActivityInput;
      }) => revOf(target.environmentId, { orgId: target.input.orgId }),
    }),
    /**
     * Who can see one folder. People coming, going and changing access move it too, and who is in a
     * private Space, which no signal says: that one is asked again each minute.
     */
    readers: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:files:readers",
      execute: Effect.fn("AvalonFilesClient.readers")(function* (input: AvalonFilesReadersInput) {
        return yield* readReaders(input);
      }),
      staleTimeMs: 5_000,
      refreshIntervalMs: 60_000,
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: AvalonFilesReadersInput;
      }) => {
        const files = revOf(target.environmentId, { orgId: target.input.orgId });
        const people = refreshes("people")(target);
        const leads = refreshes("leads")(target);
        return Atom.make((get) => `${get(files)}|${get(people)}|${get(leads)}`);
      },
    }),
    get: getRead,
    search: createAvalonRpcCommand(runtime, {
      label: "avalon:files:search",
      tag: "avalon.files.search",
    }),
    makeFolder: createAvalonRpcCommand(runtime, {
      label: "avalon:files:makeFolder",
      tag: "avalon.files.makeFolder",
    }),
    upload: createAvalonRpcCommand(runtime, {
      label: "avalon:files:upload",
      tag: "avalon.files.upload",
    }),
    move: createAvalonRpcCommand(runtime, { label: "avalon:files:move", tag: "avalon.files.move" }),
    copy: createAvalonRpcCommand(runtime, { label: "avalon:files:copy", tag: "avalon.files.copy" }),
    rename: createAvalonRpcCommand(runtime, {
      label: "avalon:files:rename",
      tag: "avalon.files.rename",
    }),
    trash: createAvalonRpcCommand(runtime, {
      label: "avalon:files:trash",
      tag: "avalon.files.trash",
    }),
    restore: createAvalonRpcCommand(runtime, {
      label: "avalon:files:restore",
      tag: "avalon.files.restore",
    }),
    /** Owner level, as its `permissionAtom` says before the host checks again. */
    emptyTrash: createAvalonRpcCommand(runtime, {
      label: "avalon:files:emptyTrash",
      tag: "avalon.files.emptyTrash",
    }),
    /** A file's own "owners only"; owner level, as its `permissionAtom` says. */
    label: createAvalonRpcCommand(runtime, {
      label: "avalon:files:label",
      tag: "avalon.files.label",
    }),
    /** A folder's own "owners only"; owner level, as `label`. */
    setAudience: createAvalonRpcCommand(runtime, {
      label: "avalon:files:setAudience",
      tag: "avalon.files.setAudience",
    }),
    /** Who in a chat can't open some files: Send to chat asks before a copy reaches them. */
    reach: createAvalonRpcCommand(runtime, {
      label: "avalon:files:reach",
      tag: "avalon.files.reach",
    }),
    undo: createAvalonRpcCommand(runtime, { label: "avalon:files:undo", tag: "avalon.files.undo" }),
    bringBack: createAvalonRpcCommand(runtime, {
      label: "avalon:files:bringBack",
      tag: "avalon.files.bringBack",
    }),
  };
}

export type AvalonFilesClient = ReturnType<typeof makeAvalonFilesClient>;
