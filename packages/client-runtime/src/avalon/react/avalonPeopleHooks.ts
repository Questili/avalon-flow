import { useAtomValue } from "@effect/atom-react";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonPeopleListInvitesResult,
  AvalonPeopleListResult,
  AvalonPeopleProfilesResult,
} from "@t3tools/contracts/avalonPeople";
import type { AvalonOwnerTimeZone } from "@t3tools/contracts/avalonTriggers";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useState } from "react";

import type { AvalonRouteHost } from "../avalonHost.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonInvitedPeople } from "../avalonTeam.ts";
import { avalonWorkNames } from "../avalonWork.ts";
import {
  type createAvalonPagedList,
  avalonPagedListInitial,
  type AvalonPagedListState,
} from "../avalonWorkList.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

/** The app's own host read people's hooks go through. */
export interface AvalonPeopleUses {
  readonly useAvalonHostAt: (environmentId: EnvironmentId) => AvalonRouteHost;
}

const noPeopleAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonPeopleListResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noZoneAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonOwnerTimeZone, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noProfilesAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonPeopleProfilesResult, unknown>> =
  Atom.make(AsyncResult.initial());
const noInvitesAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonPeopleListInvitesResult, unknown>> =
  Atom.make(AsyncResult.initial());

export const avalonSchedule = (run: () => void, ms: number) =>
  scheduleAvalonBounded({ delayMs: ms, maxRuns: 1 }, () => {
    run();
  });

const noTeamProfilesAtom = Atom.make(null);

/** The people a company has, its time zone, and a list read a page at a time, on one app's client. */
export function makeAvalonPeopleHooks<R, ER>(app: AvalonHookApp<R, ER>, uses: AvalonPeopleUses) {
  const { avalonClient } = app;
  const { useAvalonHostAt } = uses;

  function useAvalonProfileResult(environmentId: EnvironmentId | null, orgId: AvalonOrgId | null) {
    return useAtomValue(
      environmentId === null || orgId === null
        ? noTeamProfilesAtom
        : avalonClient.profiles({ environmentId, input: { orgId } }),
    );
  }

  /**
   * Teammates re-invited who haven't opened the new link, for pickers to show as invited. Only a
   * session that hands out access can read invites; others get none.
   */
  function useAvalonReinvited({ environmentId, orgId }: AvalonScreenTarget, enabled = true) {
    const allowed =
      useAtomValue(avalonClient.inviteCreate.permissionAtom(environmentId)) && enabled;
    const result = useAtomValue(
      allowed ? avalonClient.invites({ environmentId, input: { orgId } }) : noInvitesAtom,
    );
    return avalonInvitedPeople(Option.getOrNull(AsyncResult.value(result))?.invites ?? null);
  }

  /** The company's time zone, where a picked day is a calendar day; `read` once the host answered. */
  function useAvalonWorkZone({ environmentId, orgId }: AvalonScreenTarget, enabled = true) {
    const result = useAtomValue(
      enabled ? avalonClient.workZone({ environmentId, input: { orgId } }) : noZoneAtom,
    );
    return {
      zone: Option.getOrNull(AsyncResult.value(result))?.timeZone ?? null,
      read: !AsyncResult.isInitial(result),
    };
  }

  /** Who Work can name and be given to. `enabled` is off for a viewer the host would refuse. */
  function useAvalonWorkDirectory({ environmentId, orgId }: AvalonScreenTarget, enabled: boolean) {
    const host = useAvalonHostAt(environmentId);
    const orgs = host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null;
    const result = useAtomValue(
      enabled ? avalonClient.people({ environmentId, input: { orgId } }) : noPeopleAtom,
    );
    const listed = Option.getOrNull(AsyncResult.value(result));
    const people = listed?.people ?? null;
    const invited = useAvalonReinvited({ environmentId, orgId }, enabled);
    const { zone } = useAvalonWorkZone({ environmentId, orgId }, enabled);
    const profiles = useAtomValue(
      enabled ? avalonClient.profiles({ environmentId, input: { orgId } }) : noProfilesAtom,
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
      names: avalonWorkNames({
        orgs,
        orgId,
        people,
        apart: listed?.apart ?? null,
        zone,
        readerZone,
      }),
    };
  }

  /** A paged list on screen: started when it shows, told each change number while current. */
  function useAvalonPagedList<Row>(
    make: (
      onChange: (state: AvalonPagedListState<Row>) => void,
    ) => ReturnType<typeof createAvalonPagedList<Row>>,
    /** The host's latest change number; null while behind. */
    seq: number | null,
    /** False until the viewer may read this list: nothing is asked of the host before then. */
    active = true,
  ) {
    const [state, setState] = useState(() => avalonPagedListInitial<Row>());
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
    useAvalonProfileResult,
    useAvalonReinvited,
    useAvalonWorkZone,
    useAvalonWorkDirectory,
    useAvalonPagedList,
  };
}

export type AvalonPeopleHooks = ReturnType<typeof makeAvalonPeopleHooks>;
export type AvalonWorkDirectory = ReturnType<AvalonPeopleHooks["useAvalonWorkDirectory"]>;
