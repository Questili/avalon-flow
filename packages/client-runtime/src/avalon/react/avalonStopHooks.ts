import { useAtomValue } from "@effect/atom-react";
import type { AvalonLeadsListResult, AvalonOrgState } from "@t3tools/contracts/avalonLead";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type { M } from "gt-i18n";
import { useState } from "react";

import { squashAtomCommandFailure, type AtomCommandResult } from "../../state/runtime.ts";
import { avalonManagedAgents } from "../avalonAgentRetire.ts";
import { avalonListSend } from "../avalonLists.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import {
  avalonPausedAgents,
  avalonStopChatLine,
  avalonStopReason,
  avalonStillRunningLine,
  avalonStillRunningNames,
  avalonStopRow,
  type AvalonPausedAgents,
  type AvalonStopBusy,
} from "../avalonStop.ts";
import { isAvalonChatError } from "../avalonWork.ts";
import { avalonWorkReadState } from "../avalonWorkForms.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

const noState = Atom.make(AsyncResult.initial<AvalonOrgState, unknown>());
const NO_LIST: Pick<AvalonLeadsListResult, "leads"> = { leads: [] };
const noLeads = Atom.make(AsyncResult.initial<AvalonLeadsListResult, unknown>());

const avalonPauseLeftRunning = (result: AtomCommandResult<unknown, unknown>) => {
  if (!AsyncResult.isFailure(result)) return false;
  const error = squashAtomCommandFailure(result);
  return isAvalonChatError(error) && error.stillRunning !== undefined;
};

/** The company stop switch on one app's client: its Settings row and a stopped chat's line. */
export function makeAvalonStopHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const { avalonClient, registry, useAtomCommand, avalonHostConnected } = app;
  const stateAtom = (target: AvalonScreenTarget) =>
    avalonClient.orgState({ environmentId: target.environmentId, input: { orgId: target.orgId } });

  /** The row's words and its one action; the host decides, and the row reads again after. */
  function useAvalonStop(target: AvalonScreenTarget) {
    const { environmentId, orgId } = target;
    const atom = stateAtom(target);
    const read = avalonWorkReadState(useAtomValue(atom));
    const canAct = useAtomValue(avalonClient.orgPause.permissionAtom(environmentId));
    const profiles = useAtomValue(avalonClient.profiles({ environmentId, input: { orgId } }));
    const leads = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
    const pause = useAtomCommand(avalonClient.orgPause, { reportFailure: false });
    const resume = useAtomCommand(avalonClient.orgResume, { reportFailure: false });
    const [busy, setBusy] = useState<AvalonStopBusy>(null);
    const [problem, setProblem] = useState<{
      readonly text: string;
      readonly partialPause: boolean;
    } | null>(null);
    const refresh = () => registry.refresh(atom);
    const run = async (
      kind: "stop" | "resume",
      send: () => ReturnType<typeof pause> | ReturnType<typeof resume>,
    ) => {
      setBusy(kind);
      setProblem(null);
      let partialPause = false;
      const outcome = await avalonListSend({
        online: () => avalonHostConnected(environmentId),
        send: async () => {
          const result = await send();
          // Only the host's answer naming what a pause left running; a refusal still shows.
          partialPause = kind === "stop" && avalonPauseLeftRunning(result);
          return result;
        },
      });
      setBusy(null);
      if (!outcome.ok) setProblem({ text: outcome.problem, partialPause });
      refresh();
    };
    const people = Option.getOrNull(AsyncResult.value(profiles))?.profiles ?? [];
    const agents = avalonManagedAgents(Option.getOrElse(AsyncResult.value(leads), () => NO_LIST));
    const row = avalonStopRow({
      read,
      canAct,
      busy,
      problem: problem?.text ?? null,
      problemIsPartialPause: problem?.partialPause ?? false,
      nameOf: (personId) =>
        people.find((profile) => profile.personId === personId)?.displayName ?? null,
      everyAgentPaused: avalonPausedAgents(agents).every,
      nameOfAgent: (agentId) => agents.find((lead) => lead.agentId === agentId)?.name ?? null,
    });
    return {
      row,
      canAct,
      refresh,
      stop: (typed: string) =>
        run("stop", () => pause({ environmentId, input: { orgId, ...avalonStopReason(typed) } })),
      /** Pauses again for work the last pause left running; the host keeps the first reason. */
      retry: () => run("stop", () => pause({ environmentId, input: { orgId } })),
      resume: () => run("resume", () => resume({ environmentId, input: { orgId } })),
    };
  }

  /**
   * "All agents are stopped…" for a chat with an agent, or what still runs while something does;
   * null while they work, and a null target reads nothing.
   */
  function useAvalonStopLine(target: AvalonScreenTarget | null, resolve: M, locale: string) {
    const result = useAtomValue(target === null ? noState : stateAtom(target));
    const canResume = useAtomValue(
      avalonClient.orgResume.permissionAtom(target?.environmentId ?? null),
    );
    const state = Option.getOrNull(AsyncResult.value(result));
    // Agents' names matter only while paused, for what still runs.
    const leads = useAtomValue(
      target === null || state?.paused !== true
        ? noLeads
        : avalonClient.leads({
            environmentId: target.environmentId,
            input: { orgId: target.orgId },
          }),
    );
    if (target === null) return null;
    // No line until the names arrive, rather than "another agent" for a moment.
    if (
      state?.paused === true &&
      (state.stillRunning?.agents.length ?? 0) > 0 &&
      AsyncResult.isInitial(leads)
    )
      return null;
    const agents = avalonManagedAgents(Option.getOrElse(AsyncResult.value(leads), () => NO_LIST));
    // While work still runs, the chat says so instead of "All agents are stopped."
    const left =
      state?.paused === true
        ? avalonStillRunningNames(
            state.stillRunning,
            (agentId) => agents.find((lead) => lead.agentId === agentId)?.name ?? null,
          )
        : null;
    return left === null
      ? avalonStopChatLine(state, canResume)
      : avalonStillRunningLine(left, locale, resolve, true);
  }

  /** Which agents are paused, for the chat list; null until read, or with no target. */
  function useAvalonPausedAgents(target: AvalonScreenTarget | null): AvalonPausedAgents | null {
    const leads = useAtomValue(
      target === null
        ? noLeads
        : avalonClient.leads({
            environmentId: target.environmentId,
            input: { orgId: target.orgId },
          }),
    );
    const read = Option.getOrNull(AsyncResult.value(leads));
    return read === null ? null : avalonPausedAgents(avalonManagedAgents(read));
  }

  return { useAvalonStop, useAvalonStopLine, useAvalonPausedAgents };
}
