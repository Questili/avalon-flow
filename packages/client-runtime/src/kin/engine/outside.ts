import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  formatKinWhen,
  type EnvironmentId,
  type KinEngineDoor,
  type KinEngineLinkMade,
  type KinEngineOutLink,
  type KinEngineOutside,
  type KinOrgId,
} from "@t3tools/contracts";
import type { AsyncResult, Atom } from "effect/reactivity";
import { msg, mSource, part, plural } from "gt-i18n";
import { useState } from "react";

import { createKinQueryAtomFamily, createKinRpcCommand } from "../kinAccess.ts";
import { kinGuardedRead } from "../kinClient.ts";
import { kinListSend } from "../kinLists.ts";
import { runKinCommand } from "../kinRunCommand.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import { kinWorkReadState } from "../kinWorkForms.ts";
import { makeKinLiveHooks, type KinHookApp } from "../react/kinHookApp.ts";
import type { KinEngineHears } from "./live.ts";

/** What the sheet of links for people outside says, on every client. */
export const KIN_OUTSIDE_COPY = {
  menu: msg({ context: "menu, links for people with no account" })`Links for people outside`,
  title: msg("Links for people outside"),
  unreachable: msg(
    "Nobody outside can reach this host, so a link wouldn't open for them. It needs an address on the internet first.",
  ),
  make: msg("Make link"),
  once: msg("Copy it now. It isn't shown again."),
  copy: msg("Copy link"),
  copied: msg("Copied"),
  share: msg("Share"),
  out: msg({ context: "heading, links people outside can use now" })`Out now`,
  none: msg("No links are out."),
  takeBack: msg({ context: "button, makes a link stop working" })`Take back`,
  forDays: (count: number) =>
    msg`${plural(
      { count },
      {
        one: part`Works for ${{ count }} day.`,
        other: part`Works for ${{ count }} days.`,
      },
    )}`,
  untilTaken: msg("Works until you take it back."),
  madeBy: (name: string) => msg`By ${{ name }}`,
  until: (day: string) => msg`until ${{ day }}`,
  opened: (day: string) => msg`opened ${{ day }}`,
  notOpened: msg("not opened yet"),
  sent: (count: number) =>
    msg`${plural({ count }, { one: part`${{ count }} sent`, other: part`${{ count }} sent` })}`,
} as const;

/** Which kind of link one was made from. */
export const kinDoorKey = (door: KinEngineDoor) => `${door.space}.${door.door}`;
/** How long a link of this kind works, said before it is made. */
export const kinDoorLasts = (door: KinEngineDoor, m: typeof mSource = mSource) =>
  door.days === undefined ? m(KIN_OUTSIDE_COPY.untilTaken) : m(KIN_OUTSIDE_COPY.forDays(door.days));

/** "By Zoya, until 30 Dec, opened 22 Dec, 1 sent": what tells one that is out from another. */
export const kinLinkFacts = (
  link: KinEngineOutLink,
  at: { readonly zone?: string | undefined; readonly locale: string | undefined },
  m: typeof mSource = mSource,
) => {
  const day = (when: number) => formatKinWhen(when, "date", at);
  return [
    ...(link.madeBy === "" ? [] : [m(KIN_OUTSIDE_COPY.madeBy(link.madeBy))]),
    ...(link.endsAt === undefined ? [] : [m(KIN_OUTSIDE_COPY.until(day(link.endsAt)))]),
    link.openedAt === undefined
      ? m(KIN_OUTSIDE_COPY.notOpened)
      : m(KIN_OUTSIDE_COPY.opened(day(link.openedAt))),
    ...(link.sent === 0 ? [] : [m(KIN_OUTSIDE_COPY.sent(link.sent))]),
  ].join(" · ");
};

interface KinOutsideAsk {
  readonly orgId: KinOrgId;
  readonly viewer: string;
  readonly space: string;
  readonly record?: string | undefined;
}
const FRESH_MS = 5_000;

/** Making, seeing and taking back links for people outside. Call once per app. */
export function makeKinEngineOutsideHooks<R, ER>(
  app: KinHookApp<R, ER>,
  { engineDefinitions }: KinEngineHears,
) {
  const { runtime } = app;
  const { useKinLiveScope } = makeKinLiveHooks(app);
  const read = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:engine:outside:read", tag: "kin.engine.outside" }),
  );
  const links = createKinQueryAtomFamily(runtime, {
    label: "kin:engine:outside",
    execute: ({ viewer: _, ...input }: KinOutsideAsk) => read(input),
    staleTimeMs: FRESH_MS,
    refreshTrigger: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: KinOutsideAsk;
    }) => engineDefinitions(target.environmentId, target.input.viewer, target.input.orgId),
  });
  const linkMake = createKinRpcCommand(runtime, {
    label: "kin:engine:linkMake",
    tag: "kin.engine.linkMake",
  });
  const linkTakeBack = createKinRpcCommand(runtime, {
    label: "kin:engine:linkTakeBack",
    tag: "kin.engine.linkTakeBack",
  });

  function useKinEngineOutside(
    target: KinScreenTarget,
    at: { readonly space: string; readonly record?: string | undefined },
    language: string,
  ) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useKinLiveScope(target);
    const where = { space: at.space, ...(at.record === undefined ? {} : { record: at.record }) };
    const atom: Atom.Atom<AsyncResult.AsyncResult<KinEngineOutside, unknown>> =
      viewer === null ? waiting : links({ environmentId, input: { orgId, viewer, ...where } });
    const state = kinWorkReadState(useAtomValue(atom));
    const refresh = useAtomRefresh(atom);
    const may = useAtomValue(linkMake.permissionAtom(environmentId));
    /** Kept only while the sheet is open: nothing can show it again. */
    const [made, setMade] = useState<(KinEngineLinkMade & { readonly from: string }) | null>(null);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const sending = async <A>(send: Parameters<typeof kinListSend<A>>[0]["send"]) => {
      setBusy(true);
      setProblem(null);
      const done = await kinListSend({ online: () => app.kinHostConnected(environmentId), send });
      setBusy(false);
      if (!done.ok) setProblem(done.problem);
      refresh();
      return done.ok ? done.value : null;
    };
    return {
      state,
      refresh,
      may,
      made,
      busy,
      problem,
      clear: () => setProblem(null),
      make: async (door: KinEngineDoor) => {
        const link = await sending(() =>
          runKinCommand(app.registry, linkMake, {
            environmentId,
            input: {
              orgId,
              space: door.space,
              door: door.door,
              ...(at.record === undefined ? {} : { record: at.record }),
              language,
            },
          }),
        );
        if (link !== null) setMade({ ...link, from: kinDoorKey(door) });
        return link;
      },
      takeBack: async (id: string) => {
        const done = await sending(() =>
          runKinCommand(app.registry, linkTakeBack, { environmentId, input: { orgId, id } }),
        );
        if (done !== null) setMade((had) => (had?.link.id === id ? null : had));
        return done !== null;
      },
    };
  }
  return { useKinEngineOutside };
}
