import { useAtomValue } from "@effect/atom-react";
import type {
  KinDay,
  KinGoalSaveInput,
  KinGoalsResult,
  KinOpenRead,
  KinPulseHandleAction,
  KinPulseScreenRead,
  KinRecordKey,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import { squashAtomCommandFailure } from "../../state/runtime.ts";
import { kinAccessMeAtom, kinOwnerLevelAtom } from "../kinAccess.ts";
import { kinFailureText } from "../kinAnswers.ts";
import {
  kinAttentionProblem,
  kinAttentionShown,
  type KinAttentionScope,
  KIN_GOALS,
} from "../kinAttention.ts";
import {
  kinInboxScreenWithOpen,
  kinOpenAttention,
  kinOpenShown,
  kinOpenTasksCount,
} from "../kinOpenList.ts";
import type { KinInboxScreenState } from "../kinScreenState.ts";
import { kinAskAboutAgent, type KinScreenTarget } from "../kinScreenReads.ts";
import { kinNeedsYouCount, kinTasksDealFactsOf } from "../kinTasksList.ts";
import { kinWorkReadState } from "../kinWorkForms.ts";
import type { KinHookApp, KinUseMoneyLive, KinUseOpenChat } from "./kinHookApp.ts";

/** The app's own hooks these read through, so each app keeps its navigation and access rules. */
export interface KinAttentionUses {
  readonly useKinOpenChat: KinUseOpenChat;
  readonly useKinMoneyLive: KinUseMoneyLive;
}

const noAttentionAtom: Atom.Atom<AsyncResult.AsyncResult<KinPulseScreenRead, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noAnsweredAtom: Atom.Atom<ReadonlyArray<string>> = Atom.make<ReadonlyArray<string>>([]);
const noGoalsAtom: Atom.Atom<AsyncResult.AsyncResult<KinGoalsResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noOpenAtom: Atom.Atom<AsyncResult.AsyncResult<KinOpenRead, unknown>> = Atom.make(
  AsyncResult.initial(),
);

/** Needs you, its taps, Ask about and the company's goals, on one app's client. */
export function makeKinAttentionHooks<R, ER>(app: KinHookApp<R, ER>, uses: KinAttentionUses) {
  const { kinClient, kinReads, registry, runtime, useAtomCommand } = app;
  const attentionAtom = kinReads.attention;

  /** What needs attention, live as the host streams what moved; null until read. */
  function useKinAttention(
    target: KinScreenTarget,
    enabled = true,
    paged = false,
    scope?: KinAttentionScope,
  ) {
    const atom = enabled ? attentionAtom(target, paged, scope) : noAttentionAtom;
    const state = kinWorkReadState(useAtomValue(atom));
    const answered = useAtomValue(kinReads.answered(target));
    // A section's own or Tasks' facts are the open list's, where the host streams it.
    const open = useKinOpen(enabled && !paged ? target : null);
    if (state._tag !== "ready") return null;
    const shown = kinAttentionShown(state.value, new Set(answered));
    return open == null ? shown : kinOpenAttention(shown, open);
  }

  /**
   * What is open for the viewer, the one list every Needs you, Waiting on you and badge reads: one
   * subscription per person and org, shared. Facts answered here leave at once. Undefined with no
   * target; null until first read.
   */
  function useKinOpen(target: KinScreenTarget | null): KinOpenRead | null | undefined {
    const environmentId = target?.environmentId ?? null;
    const input = { orgId: target?.orgId ?? ("" as KinScreenTarget["orgId"]) };
    const live = useAtomValue(
      environmentId !== null ? kinClient.openLive({ environmentId, input }) : noOpenAtom,
    );
    const answered = useAtomValue(target === null ? noAnsweredAtom : kinReads.answered(target));
    if (target === null) return undefined;
    const read = Option.getOrNull(AsyncResult.value(live));
    return read === null ? null : kinOpenShown(read, new Set(answered));
  }

  /** A screen's inbox with Waiting on you as the open list has it (`kinInboxWithOpen`). */
  function useKinInboxShown(
    state: KinInboxScreenState,
    target: KinScreenTarget | null,
  ): KinInboxScreenState {
    return kinInboxScreenWithOpen(state, target?.orgId ?? null, useKinOpen(target));
  }

  /**
   * The Tasks badge: the same number as Tasks' Needs you heading (`kinNeedsYouCount`): the open
   * list's count of Tasks' tasks and its deal facts, else the count Needs attention carries.
   * Null until first known.
   */
  function useKinTasksNeedsYou(target: KinScreenTarget): number | null {
    const { environmentId, orgId } = target;
    const ownerLevel = useAtomValue(kinOwnerLevelAtom(runtime, environmentId));
    const me = useAtomValue(kinAccessMeAtom(runtime, environmentId));
    const viewer = { ownerLevel, me: me?.personId ?? null };
    const open = useKinOpen(target);
    const fromOpen = open == null ? null : kinOpenTasksCount(open, viewer);
    const pulse = useKinAttention(target, open !== null && fromOpen === null);
    const carried = pulse?.tasksNeedsYou ?? null;
    const counts = carried === null ? null : { needsYou: carried };
    const dealFacts = kinTasksDealFactsOf(pulse, viewer);
    const known = fromOpen ?? kinNeedsYouCount({ counts, dealFacts: dealFacts.length });
    // Offline or reconnecting the count can't be read; the badge keeps the last one it showed.
    const key = `${environmentId}:${orgId}`;
    const [last, setLast] = useState({ key, count: known });
    if (known !== null && (known !== last.count || key !== last.key))
      setLast({ key, count: known });
    return known ?? (last.key === key ? last.count : null);
  }

  /**
   * "I've got it", Snooze and "Not a problem", Undo, and setting a record aside or lifting it,
   * with one line when a tap didn't save.
   */
  function useKinAttentionHandle(target: KinScreenTarget) {
    const handle = useAtomCommand(kinClient.attentionHandle, { reportFailure: false });
    const aside = useAtomCommand(kinClient.attentionAside, { reportFailure: false });
    const [busy, setBusy] = useState<string | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    return {
      busy,
      problem,
      /** Sets `record` aside until `until`, else until lifted; `factKey` leaves the list at once. */
      aside: async (
        record: KinRecordKey,
        action: "set" | "lift",
        until?: KinDay,
        factKey?: string,
      ) => {
        setBusy(factKey ?? record);
        setProblem(null);
        if (factKey !== undefined) kinReads.markAnswered(target, factKey, true, record);
        if (action === "lift") kinReads.liftAnswered(target, record);
        const outcome = await aside({
          environmentId: target.environmentId,
          input: {
            orgId: target.orgId,
            record,
            action,
            ...(until === undefined ? {} : { until }),
          },
        });
        setBusy(null);
        const problem = kinAttentionProblem(
          AsyncResult.isSuccess(outcome) ? null : squashAtomCommandFailure(outcome),
        );
        if (problem === null) return;
        if (factKey !== undefined) kinReads.markAnswered(target, factKey, false);
        setProblem(problem);
      },
      send: async (factKey: string, action: KinPulseHandleAction, until?: KinDay) => {
        setBusy(factKey);
        setProblem(null);
        const mark = (on: boolean) => kinReads.markAnswered(target, factKey, on);
        // Answered, it leaves at once; an Undo lets the live read show it open again.
        mark(action !== "undo");
        const outcome = await handle({
          environmentId: target.environmentId,
          input: {
            orgId: target.orgId,
            factKey,
            action,
            ...(until === undefined ? {} : { until }),
          },
        });
        setBusy(null);
        const problem = kinAttentionProblem(
          AsyncResult.isSuccess(outcome) ? null : squashAtomCommandFailure(outcome),
        );
        if (problem === null) return;
        if (action !== "undo") mark(false);
        setProblem(problem);
      },
    };
  }

  /** Opens the chat with the agent a row names, else the front door, holding what it is about. */
  function useKinAskAbout({ environmentId, orgId }: KinScreenTarget) {
    const openChat = uses.useKinOpenChat();
    const canRestore = useAtomValue(kinClient.leadRestore.permissionAtom(environmentId));
    const result = useAtomValue(kinReads.askLeads({ environmentId, orgId }, canRestore));
    const leads = Option.getOrNull(AsyncResult.value(result))?.leads ?? [];
    return (agentId: string | null) => {
      const agent = kinAskAboutAgent(leads, agentId);
      if (agent === null) return null;
      return {
        name: agent.name,
        ask: (message: string) => openChat(environmentId, orgId, agent.ownerChatId, message),
      };
    };
  }

  /**
   * The company's goals, read again when Work changes or needs attention moves; on Money's own
   * screen (`money`), from Money's stream where the host streams it.
   */
  function useKinGoals(
    target: KinScreenTarget,
    options: { readonly enabled: boolean; readonly money?: boolean },
  ) {
    const streamed = uses.useKinMoneyLive(target, "goals");
    const live = options.money === true ? streamed : null;
    const atom = kinClient.goals({
      environmentId: target.environmentId,
      input: { orgId: target.orgId },
    });
    const read = kinReads.chosen(live, atom, options.enabled);
    const state = kinWorkReadState(useAtomValue(read.atom ?? noGoalsAtom));
    const save = useAtomCommand(kinClient.goalSave, { reportFailure: false });
    const canSave = useAtomValue(kinClient.goalSave.permissionAtom(target.environmentId));
    return {
      state,
      canSave,
      save: async (input: Omit<KinGoalSaveInput, "orgId">) => {
        const outcome = await save({
          environmentId: target.environmentId,
          input: { ...input, orgId: target.orgId },
        });
        if (live === null) registry.refresh(atom);
        return AsyncResult.isSuccess(outcome)
          ? null
          : kinFailureText(squashAtomCommandFailure(outcome), KIN_GOALS.saveFailed);
      },
    };
  }

  return {
    useKinAttention,
    useKinOpen,
    useKinInboxShown,
    useKinTasksNeedsYou,
    useKinAttentionHandle,
    useKinAskAbout,
    useKinGoals,
  };
}
