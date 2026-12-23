import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  KinOrgId,
  KinOwnerTimeZone,
  KinPeopleListInvitesResult,
  KinPeopleListResult,
  KinPeopleProfilesResult,
} from "@t3tools/contracts";
import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useState } from "react";

import type { KinRouteHost } from "../kinHost.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import { kinInvitedPeople } from "../kinTeam.ts";
import { kinWorkNames } from "../kinWork.ts";
import {
  type createKinPagedList,
  kinPagedListInitial,
  type KinPagedListState,
} from "../kinWorkList.ts";
import type { KinHookApp } from "./kinHookApp.ts";

/** The app's own host read people's hooks go through. */
export interface KinPeopleUses {
  readonly useKinHostAt: (environmentId: EnvironmentId) => KinRouteHost;
}

const noPeopleAtom: Atom.Atom<AsyncResult.AsyncResult<KinPeopleListResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noZoneAtom: Atom.Atom<AsyncResult.AsyncResult<KinOwnerTimeZone, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noProfilesAtom: Atom.Atom<AsyncResult.AsyncResult<KinPeopleProfilesResult, unknown>> =
  Atom.make(AsyncResult.initial());
const noInvitesAtom: Atom.Atom<AsyncResult.AsyncResult<KinPeopleListInvitesResult, unknown>> =
  Atom.make(AsyncResult.initial());

export const kinSchedule = (run: () => void, ms: number) =>
  scheduleKinBounded({ delayMs: ms, maxRuns: 1 }, () => {
    run();
  });

const noTeamProfilesAtom = Atom.make(null);

/** The people a company has, its time zone, and a list read a page at a time, on one app's client. */
export function makeKinPeopleHooks<R, ER>(app: KinHookApp<R, ER>, uses: KinPeopleUses) {
  const { kinClient } = app;
  const { useKinHostAt } = uses;

  function useKinProfileResult(environmentId: EnvironmentId | null, orgId: KinOrgId | null) {
    return useAtomValue(
      environmentId === null || orgId === null
        ? noTeamProfilesAtom
        : kinClient.profiles({ environmentId, input: { orgId } }),
    );
  }

  /**
   * Teammates re-invited who haven't opened the new link, for pickers to show as invited. Only a
   * session that hands out access can read invites; others get none.
   */
  function useKinReinvited({ environmentId, orgId }: KinScreenTarget, enabled = true) {
    const allowed = useAtomValue(kinClient.inviteCreate.permissionAtom(environmentId)) && enabled;
    const result = useAtomValue(
      allowed ? kinClient.invites({ environmentId, input: { orgId } }) : noInvitesAtom,
    );
    return kinInvitedPeople(Option.getOrNull(AsyncResult.value(result))?.invites ?? null);
  }

  /** The company's time zone, where a picked day is a calendar day; `read` once the host answered. */
  function useKinWorkZone({ environmentId, orgId }: KinScreenTarget, enabled = true) {
    const result = useAtomValue(
      enabled ? kinClient.workZone({ environmentId, input: { orgId } }) : noZoneAtom,
    );
    return {
      zone: Option.getOrNull(AsyncResult.value(result))?.timeZone ?? null,
      read: !AsyncResult.isInitial(result),
    };
  }

  /** Who Work can name and be given to. `enabled` is off for a viewer the host would refuse. */
  function useKinWorkDirectory({ environmentId, orgId }: KinScreenTarget, enabled: boolean) {
    const host = useKinHostAt(environmentId);
    const orgs = host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null;
    const result = useAtomValue(
      enabled ? kinClient.people({ environmentId, input: { orgId } }) : noPeopleAtom,
    );
    const listed = Option.getOrNull(AsyncResult.value(result));
    const people = listed?.people ?? null;
    const invited = useKinReinvited({ environmentId, orgId }, enabled);
    const { zone } = useKinWorkZone({ environmentId, orgId }, enabled);
    const profiles = useAtomValue(
      enabled ? kinClient.profiles({ environmentId, input: { orgId } }) : noProfilesAtom,
    );
    const me = orgs?.me.find((held) => held.orgId === orgId)?.personId;
    const readerZone =
      Option.getOrNull(AsyncResult.value(profiles))?.profiles.find(
        (profile) => profile.personId === me,
      )?.timeZone ?? null;
    return {
      orgs,
      people,
      joined: listed?.joined ?? null,
      invited,
      names: kinWorkNames({ orgs, orgId, people, apart: listed?.apart ?? null, zone, readerZone }),
    };
  }

  /** A paged list on screen: started when it shows, told each change number while current. */
  function useKinPagedList<Row>(
    make: (
      onChange: (state: KinPagedListState<Row>) => void,
    ) => ReturnType<typeof createKinPagedList<Row>>,
    /** The host's latest change number; null while behind. */
    seq: number | null,
    /** False until the viewer may read this list: nothing is asked of the host before then. */
    active = true,
  ) {
    const [state, setState] = useState(() => kinPagedListInitial<Row>());
    const [list] = useState(() => make(setState));
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the list's reads from the host when it shows, and abandons what is in flight when it leaves
    useEffect(() => {
      if (!active) return;
      list.start();
      return list.dispose;
    }, [active, list]);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the list's reader the host's latest change number, so it reads again only when the rows are behind
    useEffect(() => {
      if (seq !== null) list.changed(seq);
    }, [list, seq]);
    return { state, list };
  }

  return {
    useKinProfileResult,
    useKinReinvited,
    useKinWorkZone,
    useKinWorkDirectory,
    useKinPagedList,
  };
}

export type KinPeopleHooks = ReturnType<typeof makeKinPeopleHooks>;
export type KinWorkDirectory = ReturnType<KinPeopleHooks["useKinWorkDirectory"]>;
