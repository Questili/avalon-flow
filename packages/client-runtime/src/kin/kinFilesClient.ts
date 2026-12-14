import type {
  EnvironmentId,
  KinFilesActivityInput,
  KinFilesEvent,
  KinFilesGetInput,
  KinFilesListInput,
  KinFilesSubscribeInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Stream from "effect/Stream";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { subscribe } from "../rpc/index.ts";
import {
  createEnvironmentSubscriptionAtomFamily,
  environmentSessionGenerationAtom,
} from "../state/runtime.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "./kinAccess.ts";
import { kinGuardedRead } from "./kinClient.ts";
import { resubscribeWhenKinReturns, retryWhileKinUnavailable } from "./kinStreams.ts";

/**
 * A Files read's refresh signal: null while nothing has been heard yet. The host counts changes
 * from zero on each subscription, so each later session reads again.
 */
export function kinFilesRefreshTrigger(
  live: Atom.Atom<AsyncResult.AsyncResult<KinFilesEvent, unknown>>,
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
 * says something this viewer may see changed (`kin.files.subscribe` carries no data).
 */
export function makeKinFilesClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const live = createEnvironmentSubscriptionAtomFamily(runtime, {
    label: "kin:files:live",
    subscribe: (input: KinFilesSubscribeInput) =>
      resubscribeWhenKinReturns(
        retryWhileKinUnavailable(subscribe("kin.files.subscribe", input)),
        Stream.empty,
        Stream.empty,
      ),
  });
  const revOf = (environmentId: EnvironmentId, input: KinFilesSubscribeInput) =>
    kinFilesRefreshTrigger(
      live({ environmentId, input }),
      environmentSessionGenerationAtom(runtime, environmentId),
    );
  const listRead = createKinRpcCommand(runtime, {
    label: "kin:files:list:read",
    tag: "kin.files.list",
  });
  const readList = kinGuardedRead(listRead);
  const getRead = createKinRpcCommand(runtime, { label: "kin:files:get", tag: "kin.files.get" });
  const readGet = kinGuardedRead(getRead);
  const activityRead = createKinRpcCommand(runtime, {
    label: "kin:files:activity:read",
    tag: "kin.files.activity",
  });
  const readActivity = kinGuardedRead(activityRead);
  return {
    /**
     * What this viewer may see in Files changed, as a key that moves with each change: an open
     * doc or file reads again on it. Null until the host has said.
     */
    rev: Atom.family((key: string) => {
      const [environmentId, orgId] = JSON.parse(key) as [
        EnvironmentId,
        KinFilesSubscribeInput["orgId"],
      ];
      return revOf(environmentId, { orgId });
    }),
    /** A folder, Trash or Recent as this viewer sees it, kept current by the host's signal. */
    list: createKinQueryAtomFamily(runtime, {
      label: "kin:files:list",
      execute: Effect.fn("KinFilesClient.list")(function* (input: KinFilesListInput) {
        return yield* readList(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: KinFilesListInput;
      }) => revOf(target.environmentId, { orgId: target.input.orgId }),
    }),
    /** One item, its path and where its bytes open, kept current as `list` is. */
    item: createKinQueryAtomFamily(runtime, {
      label: "kin:files:item",
      execute: Effect.fn("KinFilesClient.item")(function* (input: KinFilesGetInput) {
        return yield* readGet(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: KinFilesGetInput;
      }) => revOf(target.environmentId, { orgId: target.input.orgId }),
    }),
    /** One file's lines, or a folder's: a file's are its versions with who saved each. */
    activity: createKinQueryAtomFamily(runtime, {
      label: "kin:files:activity",
      execute: Effect.fn("KinFilesClient.activity")(function* (input: KinFilesActivityInput) {
        return yield* readActivity(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: KinFilesActivityInput;
      }) => revOf(target.environmentId, { orgId: target.input.orgId }),
    }),
    get: getRead,
    search: createKinRpcCommand(runtime, { label: "kin:files:search", tag: "kin.files.search" }),
    makeFolder: createKinRpcCommand(runtime, {
      label: "kin:files:makeFolder",
      tag: "kin.files.makeFolder",
    }),
    upload: createKinRpcCommand(runtime, { label: "kin:files:upload", tag: "kin.files.upload" }),
    move: createKinRpcCommand(runtime, { label: "kin:files:move", tag: "kin.files.move" }),
    copy: createKinRpcCommand(runtime, { label: "kin:files:copy", tag: "kin.files.copy" }),
    rename: createKinRpcCommand(runtime, { label: "kin:files:rename", tag: "kin.files.rename" }),
    trash: createKinRpcCommand(runtime, { label: "kin:files:trash", tag: "kin.files.trash" }),
    restore: createKinRpcCommand(runtime, { label: "kin:files:restore", tag: "kin.files.restore" }),
    /** Owner level, as its `permissionAtom` says before the host checks again. */
    emptyTrash: createKinRpcCommand(runtime, {
      label: "kin:files:emptyTrash",
      tag: "kin.files.emptyTrash",
    }),
    /** A file's own "owners only"; owner level, as its `permissionAtom` says. */
    label: createKinRpcCommand(runtime, { label: "kin:files:label", tag: "kin.files.label" }),
    /** A folder's own "owners only"; owner level, as `label`. */
    setAudience: createKinRpcCommand(runtime, {
      label: "kin:files:setAudience",
      tag: "kin.files.setAudience",
    }),
    /** Who in a chat can't open some files: Send to chat asks before a copy reaches them. */
    reach: createKinRpcCommand(runtime, { label: "kin:files:reach", tag: "kin.files.reach" }),
    undo: createKinRpcCommand(runtime, { label: "kin:files:undo", tag: "kin.files.undo" }),
    bringBack: createKinRpcCommand(runtime, {
      label: "kin:files:bringBack",
      tag: "kin.files.bringBack",
    }),
  };
}

export type KinFilesClient = ReturnType<typeof makeKinFilesClient>;
