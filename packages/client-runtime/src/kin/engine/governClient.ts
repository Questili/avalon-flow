import type { EnvironmentId, KinEngineNote, KinOrgId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "../kinAccess.ts";
import { kinGuardedRead } from "../kinClient.ts";
import { createKinRefreshTriggers } from "../kinRefresh.ts";
import type { KinEngineHears } from "./live.ts";

/** Another owner's change is heard, so these only guard against reading twice in a row. */
const FRESH_MS = 5_000;

interface KinEngineOrgAsk {
  readonly orgId: KinOrgId;
  readonly viewer: string;
}
/** A signed-in viewer is part of what is asked, so nobody is shown what another was sent. */
export interface KinEngineSpaceAsk extends KinEngineOrgAsk {
  readonly space: string;
}
export interface KinEnginePeopleAsk extends KinEngineSpaceAsk {
  /** Other Spaces asked about together, such as those published with it. */
  readonly beside?: ReadonlyArray<string>;
}

/**
 * What an owner reads and does about a Space itself. Every read follows `engineDefinitions`, which
 * also moves when someone is given or loses a role, so two owners looking at once see the same.
 */
export function makeKinEngineGovernClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  { engineDefinitions }: KinEngineHears,
) {
  const connectionsMoved = createKinRefreshTriggers(runtime)("connections");
  const refreshTrigger = (target: {
    readonly environmentId: EnvironmentId;
    readonly input: KinEngineOrgAsk;
  }) => engineDefinitions(target.environmentId, target.input.viewer, target.input.orgId);

  const readPeople = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:engine:people:read", tag: "kin.engine.people" }),
  );
  const readPersonSpaces = kinGuardedRead(
    createKinRpcCommand(runtime, {
      label: "kin:engine:personSpaces:read",
      tag: "kin.engine.personSpaces",
    }),
  );
  const readVersions = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:engine:versions:read", tag: "kin.engine.versions" }),
  );
  const readArchived = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:engine:archived:read", tag: "kin.engine.archived" }),
  );
  const readNotes = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:engine:notes:read", tag: "kin.engine.notes" }),
  );
  const readTriggers = kinGuardedRead(
    createKinRpcCommand(runtime, {
      label: "kin:engine:automations:read",
      tag: "kin.engine.triggers",
    }),
  );
  const readFeeds = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:engine:feeds:read", tag: "kin.engine.feeds" }),
  );
  return {
    /** What a Space does by itself: what its definition brings, and what an owner added by hand. */
    engineAutomations: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:automations",
      execute: ({ orgId, space }: KinEngineSpaceAsk) => readTriggers({ orgId, space }),
      staleTimeMs: FRESH_MS,
      // One that waits for a connected app starts when the app is there.
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: KinEngineSpaceAsk;
      }) => Atom.make((get) => `${get(refreshTrigger(target))}:${get(connectionsMoved(target))}`),
    }),
    engineAutomationPause: createKinRpcCommand(runtime, {
      label: "kin:engine:automations:pause",
      tag: "kin.engine.triggerPause",
    }),
    engineAutomationRemove: createKinRpcCommand(runtime, {
      label: "kin:engine:automations:remove",
      tag: "kin.engine.triggerRemove",
    }),
    engineAutomationRuns: createKinRpcCommand(runtime, {
      label: "kin:engine:automations:runs",
      tag: "kin.engine.triggerRuns",
    }),
    enginePeople: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:people",
      execute: ({ orgId, space, beside }: KinEnginePeopleAsk) =>
        readPeople({ orgId, space, ...(beside === undefined ? {} : { beside }) }),
      staleTimeMs: FRESH_MS,
      refreshTrigger,
    }),
    enginePersonSpaces: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:personSpaces",
      execute: ({ orgId, person }: KinEngineOrgAsk & { readonly person: string }) =>
        readPersonSpaces({ orgId, person }),
      staleTimeMs: FRESH_MS,
      refreshTrigger,
    }),
    engineVersions: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:versions",
      execute: ({ orgId, space }: KinEngineSpaceAsk) => readVersions({ orgId, space }),
      staleTimeMs: FRESH_MS,
      refreshTrigger,
    }),
    /** The newest notes; older ones come through `engineOlderNotes`. */
    engineNotes: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:notes",
      execute: ({ orgId, space }: KinEngineSpaceAsk) => readNotes({ orgId, space }),
      staleTimeMs: FRESH_MS,
      refreshTrigger,
    }),
    engineArchived: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:archived",
      execute: ({ orgId }: KinEngineOrgAsk) => readArchived({ orgId }),
      staleTimeMs: FRESH_MS,
      refreshTrigger,
    }),
    engineFeeds: createKinQueryAtomFamily(runtime, {
      label: "kin:engine:feeds",
      execute: ({ orgId, space }: KinEngineSpaceAsk) => readFeeds({ orgId, space }),
      staleTimeMs: FRESH_MS,
      refreshTrigger,
    }),
    engineFeedTry: createKinRpcCommand(runtime, {
      label: "kin:engine:feedTry",
      tag: "kin.engine.feedTry",
    }),
    engineFeedSave: createKinRpcCommand(runtime, {
      label: "kin:engine:feedSave",
      tag: "kin.engine.feedSave",
    }),
    engineFeedTurn: createKinRpcCommand(runtime, {
      label: "kin:engine:feedTurn",
      tag: "kin.engine.feedTurn",
    }),
    engineFeedItems: createKinRpcCommand(runtime, {
      label: "kin:engine:feedItems",
      tag: "kin.engine.feedItems",
    }),
    engineFeedItem: createKinRpcCommand(runtime, {
      label: "kin:engine:feedItem",
      tag: "kin.engine.feedItem",
    }),
    engineOlderNotes: createKinRpcCommand(runtime, {
      label: "kin:engine:notes:older",
      tag: "kin.engine.notes",
    }),
    engineSetRoles: createKinRpcCommand(runtime, {
      label: "kin:engine:setRoles",
      tag: "kin.engine.setRoles",
    }),
    engineGoBack: createKinRpcCommand(runtime, {
      label: "kin:engine:goBack",
      tag: "kin.engine.goBack",
    }),
    enginePlace: createKinRpcCommand(runtime, {
      label: "kin:engine:place",
      tag: "kin.engine.place",
    }),
    engineArchive: createKinRpcCommand(runtime, {
      label: "kin:engine:archive",
      tag: "kin.engine.archive",
    }),
    engineBringBack: createKinRpcCommand(runtime, {
      label: "kin:engine:bringBack",
      tag: "kin.engine.bringBack",
    }),
    enginePause: createKinRpcCommand(runtime, {
      label: "kin:engine:pause",
      tag: "kin.engine.pause",
    }),
  };
}

/** Older notes under the newest ones; a note both reads hold is shown once. */
export function kinNotesJoined(
  newest: ReadonlyArray<KinEngineNote>,
  older: ReadonlyArray<KinEngineNote>,
): ReadonlyArray<KinEngineNote> {
  const seen = new Set(newest.map((note) => note.seq));
  const all = [...newest, ...older.filter((note) => !seen.has(note.seq))];
  return all.sort((a, b) => b.seq - a.seq);
}
