import { useAtomValue } from "@effect/atom-react";
import type {
  AvalonDay,
  AvalonGoalSaveInput,
  AvalonGoalsResult,
  AvalonOpenRead,
  AvalonPulseHandleAction,
  AvalonPulseHandled,
  AvalonPulseScreenRead,
  AvalonRecordKey,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import { squashAtomCommandFailure } from "../../state/runtime.ts";
import { avalonAccessMeAtom, avalonOwnerLevelAtom } from "../avalonAccess.ts";
import { avalonFailureText } from "../avalonAnswers.ts";
import {
  avalonAttentionProblem,
  avalonAttentionShown,
  type AvalonAttentionScope,
  AVALON_GOALS,
} from "../avalonAttention.ts";
import {
  avalonInboxScreenWithOpen,
  avalonOpenAttention,
  avalonOpenShown,
  avalonOpenTasksCount,
} from "../avalonOpenList.ts";
import type { AvalonInboxScreenState } from "../avalonScreenState.ts";
import { avalonAskAboutAgent, type AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonNeedsYouCount, avalonTasksDealFactsOf } from "../avalonTasksList.ts";
import { avalonWorkReadState } from "../avalonWorkForms.ts";
import { avalonWorkEpoch } from "../avalonWorkStream.ts";
import {
  type AvalonHookApp,
  type AvalonUseMoneyLive,
  type AvalonUseOpenChat,
  useRereadOnChange,
} from "./avalonHookApp.ts";

/** The app's own hooks these read through, so each app keeps its navigation and access rules. */
export interface AvalonAttentionUses {
  readonly useAvalonOpenChat: AvalonUseOpenChat;
  readonly useAvalonMoneyLive: AvalonUseMoneyLive;
  readonly avalonWorkLiveAtom: (target: AvalonScreenTarget) => Atom.Atom<
    AsyncResult.AsyncResult<
      {
        readonly seq: number;
        readonly rows?: { readonly epoch: number } | null | undefined;
      },
      unknown
    >
  >;
}

const noAttentionAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonPulseScreenRead, unknown>> =
  Atom.make(AsyncResult.initial());
const noLiveAtom: Atom.Atom<
  AsyncResult.AsyncResult<
    { readonly seq: number; readonly rows?: { readonly epoch: number } | null | undefined },
    unknown
  >
> = Atom.make(AsyncResult.initial());
const noStreamedAtom: Atom.Atom<boolean | null> = Atom.make(false);
const noAnsweredAtom: Atom.Atom<ReadonlyArray<string>> = Atom.make<ReadonlyArray<string>>([]);
const noGoalsAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonGoalsResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noOpenAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonOpenRead, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noCountsAtom: Atom.Atom<
  AsyncResult.AsyncResult<{ readonly needsYou: number } | null, unknown>
> = Atom.make(AsyncResult.initial());

/** Needs you, its taps, Ask about and the company's goals, on one app's client. */
export function makeAvalonAttentionHooks<R, ER>(
  app: AvalonHookApp<R, ER>,
  uses: AvalonAttentionUses,
) {
  const { avalonClient, avalonReads, registry, runtime, useAtomCommand } = app;
  const attentionAtom = avalonReads.attention;
  const streamedAtom = avalonReads.attentionStreamed;

  /**
   * What needs attention, live; null until read. A host that streams it sends what moved. On an
   * older one it is read again when the pulse topic moves, which covers all an owner-level viewer
   * is shown; a member's view also turns on what is shared with them, so theirs follows Work's.
   */
  function useAvalonAttention(
    target: AvalonScreenTarget,
    enabled = true,
    paged = false,
    scope?: AvalonAttentionScope,
  ) {
    return useAvalonAttentionRead(target, enabled, paged, scope).value;
  }

  /** `useAvalonAttention` with where its read stands and a Try again that reads it again. */
  function useAvalonAttentionRead(
    target: AvalonScreenTarget,
    enabled = true,
    paged = false,
    scope?: AvalonAttentionScope,
  ) {
    const streamed = useAtomValue(streamedAtom(target));
    const atom =
      enabled && streamed !== null
        ? attentionAtom(target, streamed, paged, scope)
        : noAttentionAtom;
    const state = avalonWorkReadState(useAtomValue(atom));
    const ownerLevel = useAtomValue(avalonOwnerLevelAtom(runtime, target.environmentId));
    const reads =
      useAtomValue(avalonClient.workRead.permissionAtom(target.environmentId)) &&
      enabled &&
      !ownerLevel &&
      streamed === false;
    const live = useAtomValue(reads ? uses.avalonWorkLiveAtom(target) : noLiveAtom);
    const heldLive = Option.getOrNull(AsyncResult.value(live));
    const change =
      heldLive === null
        ? null
        : {
            seq: heldLive.seq,
            epoch: avalonWorkEpoch(heldLive.rows === undefined ? null : { rows: heldLive.rows }),
          };
    useRereadOnChange(change, () => registry.refresh(atom));
    const answered = useAtomValue(avalonReads.answered(target));
    // A section's own or Tasks' facts are the open list's, where the host streams it.
    const open = useAvalonOpen(enabled && !paged ? target : null);
    // Until the host says whether it streams this there is no read yet: ask it again.
    const retry = () =>
      streamed === null ? registry.refresh(streamedAtom(target)) : registry.refresh(atom);
    if (state._tag !== "ready") return { value: null, state, retry };
    const shown = avalonAttentionShown(state.value, new Set(answered));
    return { value: open == null ? shown : avalonOpenAttention(shown, open), state, retry };
  }

  /**
   * What is open for the viewer, the one list every Needs you, Waiting on you and badge reads: one
   * subscription per person and org, shared. Facts answered here leave at once. Undefined from a
   * host that doesn't stream it, whose screens read as before; null until first read.
   */
  function useAvalonOpen(target: AvalonScreenTarget | null): AvalonOpenRead | null | undefined {
    return useAvalonOpenRead(target).value;
  }

  /** `useAvalonOpen` with where its read stands and a Try again that reads it again. */
  function useAvalonOpenRead(target: AvalonScreenTarget | null) {
    const environmentId = target?.environmentId ?? null;
    const input = { orgId: target?.orgId ?? ("" as AvalonScreenTarget["orgId"]) };
    const servesAtom =
      environmentId === null ? noStreamedAtom : avalonClient.openStreamed({ environmentId, input });
    const streamed = useAtomValue(servesAtom);
    const liveAtom =
      environmentId !== null && streamed === true
        ? avalonClient.openLive({ environmentId, input })
        : noOpenAtom;
    const live = useAtomValue(liveAtom);
    const answered = useAtomValue(target === null ? noAnsweredAtom : avalonReads.answered(target));
    const retry = () =>
      streamed === null ? registry.refresh(servesAtom) : registry.refresh(liveAtom);
    if (target === null || streamed === false)
      return { value: undefined, state: { _tag: "ready" } as const, retry };
    const read = Option.getOrNull(AsyncResult.value(live));
    return {
      value: read === null ? null : avalonOpenShown(read, new Set(answered)),
      state: avalonWorkReadState(live),
      retry,
    };
  }

  /** A screen's inbox with Waiting on you as the open list has it (`avalonInboxWithOpen`). */
  function useAvalonInboxShown(
    state: AvalonInboxScreenState,
    target: AvalonScreenTarget | null,
  ): AvalonInboxScreenState {
    return avalonInboxScreenWithOpen(state, target?.orgId ?? null, useAvalonOpen(target));
  }

  /**
   * The Tasks badge: the same number as Tasks' Needs you heading (`avalonNeedsYouCount`): the open
   * list's count of Tasks' tasks and its deal facts. An older host's comes from Needs attention,
   * which carries Tasks' count as it moves, or Tasks' counts read again as Work's tasks change.
   * Null until first known.
   */
  function useAvalonTasksNeedsYou(target: AvalonScreenTarget): number | null {
    const { environmentId, orgId } = target;
    const ownerLevel = useAtomValue(avalonOwnerLevelAtom(runtime, environmentId));
    const me = useAtomValue(avalonAccessMeAtom(runtime, environmentId));
    const viewer = { ownerLevel, me: me?.personId ?? null };
    const open = useAvalonOpen(target);
    const fromOpen = open == null ? null : avalonOpenTasksCount(open, viewer);
    const pulse = useAvalonAttention(
      target,
      open === undefined || (open !== null && fromOpen === null),
    );
    const streamed = useAtomValue(streamedAtom(target));
    const carried = streamed === true ? (pulse?.tasksNeedsYou ?? null) : null;
    const older =
      open !== null &&
      fromOpen === null &&
      (streamed === false || (pulse !== null && carried === null));
    const read = useAtomValue(
      older ? avalonClient.workMoveCounts({ environmentId, input: { orgId } }) : noCountsAtom,
    );
    const counts =
      carried !== null ? { needsYou: carried } : Option.getOrNull(AsyncResult.value(read));
    const dealFacts = avalonTasksDealFactsOf(pulse, viewer);
    const known = fromOpen ?? avalonNeedsYouCount({ counts, dealFacts: dealFacts.length });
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
  function useAvalonAttentionHandle(target: AvalonScreenTarget, scope?: AvalonAttentionScope) {
    const handle = useAtomCommand(avalonClient.attentionHandle, { reportFailure: false });
    const aside = useAtomCommand(avalonClient.attentionAside, { reportFailure: false });
    const [busy, setBusy] = useState<string | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    return {
      busy,
      problem,
      /** Sets `record` aside until `until`, else until lifted; `factKey` leaves the list at once. */
      aside: async (
        record: AvalonRecordKey,
        action: "set" | "lift" | "resume_team",
        until?: AvalonDay,
        factKey?: string,
      ) => {
        setBusy(factKey ?? record);
        setProblem(null);
        if (factKey !== undefined) avalonReads.markAnswered(target, factKey, true, record);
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
        avalonReads.afterAttentionHandle(target, scope);
        const problem = avalonAttentionProblem(
          AsyncResult.isSuccess(outcome) ? null : squashAtomCommandFailure(outcome),
        );
        // Only hide while saving: a later lift on another device or expiry must win.
        avalonReads.liftAnswered(target, record);
        setProblem(problem);
      },
      send: async (
        factKey: string,
        action: AvalonPulseHandleAction,
        until?: AvalonDay,
        undoHandled?: AvalonPulseHandled,
      ) => {
        setBusy(factKey);
        setProblem(null);
        const mark = (on: boolean) => avalonReads.markAnswered(target, factKey, on);
        // Answered, it leaves at once; an Undo lets the live read show it open again.
        mark(action !== "undo");
        const outcome = await handle({
          environmentId: target.environmentId,
          input: {
            orgId: target.orgId,
            factKey,
            action,
            ...(undoHandled === undefined ? {} : { undoHandled }),
            ...(until === undefined ? {} : { until }),
          },
        });
        setBusy(null);
        avalonReads.afterAttentionHandle(target, scope);
        const problem = avalonAttentionProblem(
          AsyncResult.isSuccess(outcome) ? null : squashAtomCommandFailure(outcome),
        );
        if (action !== "undo") mark(false);
        setProblem(problem);
      },
    };
  }

  /** Opens the chat with the agent a row names, else the front door, holding what it is about. */
  function useAvalonAskAbout({ environmentId, orgId }: AvalonScreenTarget) {
    const openChat = uses.useAvalonOpenChat();
    const canRestore = useAtomValue(avalonClient.leadRestore.permissionAtom(environmentId));
    const result = useAtomValue(avalonReads.askLeads({ environmentId, orgId }, canRestore));
    const leads = Option.getOrNull(AsyncResult.value(result))?.leads ?? [];
    return (agentId: string | null) => {
      const agent = avalonAskAboutAgent(leads, agentId);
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
  function useAvalonGoals(
    target: AvalonScreenTarget,
    options: { readonly enabled: boolean; readonly money?: boolean },
  ) {
    const streamed = uses.useAvalonMoneyLive(target, "goals");
    const live = options.money === true ? streamed : null;
    const atom = avalonClient.goals({
      environmentId: target.environmentId,
      input: { orgId: target.orgId },
    });
    const read = avalonReads.chosen(live, atom, options.enabled);
    const state = avalonWorkReadState(useAtomValue(read.atom ?? noGoalsAtom));
    const save = useAtomCommand(avalonClient.goalSave, { reportFailure: false });
    const canSave = useAtomValue(avalonClient.goalSave.permissionAtom(target.environmentId));
    return {
      state,
      canSave,
      save: async (input: Omit<AvalonGoalSaveInput, "orgId">) => {
        const outcome = await save({
          environmentId: target.environmentId,
          input: { ...input, orgId: target.orgId },
        });
        if (live === null) registry.refresh(atom);
        return AsyncResult.isSuccess(outcome)
          ? null
          : avalonFailureText(squashAtomCommandFailure(outcome), AVALON_GOALS.saveFailed);
      },
    };
  }

  return {
    useAvalonAttention,
    useAvalonAttentionRead,
    useAvalonOpenRead,
    useAvalonOpen,
    useAvalonInboxShown,
    useAvalonTasksNeedsYou,
    useAvalonAttentionHandle,
    useAvalonAskAbout,
    useAvalonGoals,
  };
}
