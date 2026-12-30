import { useAtomValue } from "@effect/atom-react";
import { avalonAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonFeedViewer } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import {
  AVALON_TEAM_NO_EDITS,
  createAvalonTeamActions,
  avalonTeamShareContext,
  type AvalonTeamActions,
  type AvalonTeamEdits,
  type AvalonTeamList,
} from "@t3tools/client-runtime/avalon/avalonTeam";
import {
  executeAtomQuery,
  runAtomCommand,
  type AtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonPeopleListInvitesResult,
  AvalonPeopleListResult,
} from "@t3tools/contracts/avalonPeople";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { appAtomRegistry } from "../../../state/atom-registry";
import { avalonClient } from "./avalonClient";
import { useAvalonGate, useAvalonHostAt } from "./useAvalonHost";
import { useAvalonProfiles } from "./useAvalonProfiles";

export interface AvalonTeamTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}

// Read only by a session that may hand out access; others ask the host nothing.
const noPeopleAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonPeopleListResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noInvitesAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonPeopleListInvitesResult, unknown>> =
  Atom.make(AsyncResult.initial());

// The Team page and a teammate's sheet are separate screens showing the same pending changes.
const teamEdits = Atom.family((_key: string) =>
  Atom.make<AvalonTeamEdits>(AVALON_TEAM_NO_EDITS).pipe(
    Atom.keepAlive,
    Atom.withLabel("avalon:team-edits"),
  ),
);
const teamActions = new Map<string, AvalonTeamActions>();

const teamAtoms = ({ environmentId, orgId }: AvalonTeamTarget) => ({
  peopleAtom: avalonClient.people({ environmentId, input: { orgId } }),
  invitesAtom: avalonClient.invites({ environmentId, input: { orgId } }),
});

export async function refreshAvalonTeam(target: AvalonTeamTarget) {
  const { peopleAtom, invitesAtom } = teamAtoms(target);
  // A failed read keeps what is on screen; the page has its own retry.
  const quiet = { refresh: true, reportFailure: false } as const;
  await Promise.all([
    executeAtomQuery(appAtomRegistry, peopleAtom, quiet),
    executeAtomQuery(appAtomRegistry, invitesAtom, quiet),
  ]);
}

function actionsFor(target: AvalonTeamTarget): AvalonTeamActions {
  const { environmentId, orgId } = target;
  const key = `${environmentId}:${orgId}`;
  const held = teamActions.get(key);
  if (held !== undefined) return held;
  // A refusal is said on the screen that asked, not in a toast.
  const send = <W, A, E>(command: AtomCommand<W, A, E>, value: W) =>
    runAtomCommand(appAtomRegistry, command, value, {
      label: command.label,
      reportFailure: false,
      reportDefect: true,
    });
  const edits = teamEdits(key);
  const made = createAvalonTeamActions({
    orgId,
    createInvite: (input) => send(avalonClient.inviteCreate, { environmentId, input }),
    revokeInvite: (input) => send(avalonClient.inviteCancel, { environmentId, input }),
    removeAccess: (input) => send(avalonClient.personRemoveAccess, { environmentId, input }),
    setAccess: (input) => send(avalonClient.personSetAccess, { environmentId, input }),
    update: (change) => appAtomRegistry.set(edits, change(appAtomRegistry.get(edits))),
    refresh: () => refreshAvalonTeam(target),
  });
  teamActions.set(key, made);
  return made;
}

/** The owner's team as last read, the changes still in flight, and the actions that make them. */
export function useAvalonTeam(target: AvalonTeamTarget) {
  const { environmentId, orgId } = target;
  const gate = useAvalonGate(
    avalonClient.inviteCreate.permissionStateAtom(environmentId),
    environmentId,
  );
  const allowed = gate === null;
  const { peopleAtom, invitesAtom } = teamAtoms(target);
  const people = useAtomValue(allowed ? peopleAtom : noPeopleAtom);
  const invites = useAtomValue(allowed ? invitesAtom : noInvitesAtom);
  const edits = useAtomValue(teamEdits(`${environmentId}:${orgId}`));
  const profiles = useAvalonProfiles(environmentId, orgId).held?.profiles;
  const host = useAvalonHostAt(environmentId);
  const orgs = host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null;
  const { personId } = avalonFeedViewer(orgs, orgId);
  const viewer = useAtomValue(avalonAccessAtom(connectionAtomRuntime, environmentId));
  // What was last read stays up while it is read again.
  const heldPeople = Option.getOrNull(AsyncResult.value(people));
  const heldInvites = Option.getOrNull(AsyncResult.value(invites));
  const list: AvalonTeamList | null =
    heldPeople === null || heldInvites === null
      ? null
      : {
          people: heldPeople.people,
          joined: heldPeople.joined,
          places: heldPeople.places,
          removed: heldPeople.removed,
          invites: heldInvites.invites,
          profiles,
        };
  const { workspaceName, inviterName } = avalonTeamShareContext(orgs, orgId, list, personId);
  const link = avalonHostLink(host);
  const anyFailed = AsyncResult.isFailure(people) || AsyncResult.isFailure(invites);
  const failureCause = AsyncResult.isFailure(people)
    ? people
    : AsyncResult.isFailure(invites)
      ? invites
      : null;
  return {
    allowed,
    gate,
    link,
    list,
    failed: list === null && anyFailed,
    readFailed: anyFailed,
    stale: list !== null && (anyFailed || link === "offline"),
    failureCause,
    ownerPersonId: personId,
    workspaceName,
    inviterName,
    /** The viewer's own kind; a co-owner acts on members only. */
    viewer: viewer ?? "member",
    edits,
    actions: actionsFor(target),
    refresh: () => void refreshAvalonTeam(target),
  };
}
