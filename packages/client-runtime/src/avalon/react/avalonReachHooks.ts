import { useAtomValue } from "@effect/atom-react";
import type { AvalonReachParty } from "@t3tools/contracts/avalonLead";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { M } from "gt-i18n";
import { useState } from "react";

import { squashAtomCommandFailure } from "../../state/runtime.ts";
import {
  AVALON_REACH_COPY,
  avalonReachAgents,
  avalonReachProblem,
  type AvalonReachInput,
} from "../avalonReach.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { AVALON_WAITS_FOR_OWNER, avalonWaitsForOwner } from "../avalonWaitsForOwner.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

interface AvalonReachPair {
  readonly a: AvalonReachParty;
  readonly b: AvalonReachParty;
  readonly names: readonly [string, string];
}

export function makeAvalonReachHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const { avalonClient, registry, useAtomCommand } = app;

  /** Owners and co-owners only, as the host's `avalon.reach.*` are; anyone else is shown nothing. */
  const useMayRestrict = (environmentId: EnvironmentId) =>
    useAtomValue(avalonClient.reachSet.permissionAtom(environmentId));

  /** The restrictions, people and agents, once all three are read; what was read stays up. */
  function useAvalonReachData({ environmentId, orgId }: AvalonScreenTarget, m: M) {
    const reachAtom = avalonClient.reach({ environmentId, input: { orgId } });
    const reach = useAtomValue(reachAtom);
    const people = useAtomValue(avalonClient.people({ environmentId, input: { orgId } }));
    const leads = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
    const heldReach = Option.getOrNull(AsyncResult.value(reach));
    const heldPeople = Option.getOrNull(AsyncResult.value(people));
    const heldLeads = Option.getOrNull(AsyncResult.value(leads));
    const failure = AsyncResult.isFailure(reach)
      ? reach
      : AsyncResult.isFailure(people)
        ? people
        : AsyncResult.isFailure(leads)
          ? leads
          : null;
    const input: AvalonReachInput | null =
      heldReach === null || heldPeople === null || heldLeads === null
        ? null
        : { reach: heldReach, people: heldPeople.people, agents: avalonReachAgents(heldLeads) };
    const set = useAtomCommand(avalonClient.reachSet, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState<{ readonly text: string; readonly failed: boolean } | null>(
      null,
    );

    const change = async (pair: AvalonReachPair, restricted: boolean) => {
      if (busy) return;
      setBusy(true);
      setNote(null);
      const result = await set({
        environmentId,
        input: { orgId, a: pair.a, b: pair.b, restricted },
      });
      setBusy(false);
      if (AsyncResult.isSuccess(result)) {
        registry.refresh(reachAtom);
        const [a, b] = pair.names;
        setNote({
          text: avalonWaitsForOwner(result.value)
            ? m(AVALON_WAITS_FOR_OWNER)
            : restricted
              ? AVALON_REACH_COPY.done(a, b)
              : AVALON_REACH_COPY.lifted(a, b),
          failed: false,
        });
        return;
      }
      setNote({
        text: avalonReachProblem(
          AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null,
        ),
        failed: true,
      });
    };

    return {
      input,
      failed: input === null && failure !== null,
      /** The read that failed, for what to say about it (`avalonFailureText`). */
      cause: failure,
      busy,
      note,
      change,
    };
  }

  return { useMayRestrict, useAvalonReachData };
}
