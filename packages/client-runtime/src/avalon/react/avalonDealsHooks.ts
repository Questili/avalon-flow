import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type {
  AvalonDealCreateInput,
  AvalonDealMove,
  AvalonDealResult,
  AvalonDealRow,
  AvalonDealStagesResult,
  AvalonDealStagesSetInput,
  AvalonDealStepInput,
  AvalonDealsInput,
  AvalonDealsResult,
  AvalonDealUpdateInput,
  AvalonRecordKey,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { avalonListSend, type AvalonListOutcome } from "../avalonLists.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonWorkReadState } from "../avalonWorkForms.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

const notYet = Atom.make(AsyncResult.initial<AvalonDealsResult>());

/** Deals, a deal's page, the stages and their writes, on one app's client. */
export function makeAvalonDealsHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const { avalonClient, registry, useAtomCommand, avalonHostConnected } = app;
  const dealsAtom = (target: AvalonScreenTarget, input: AvalonDealsInput) =>
    avalonClient.workDeals({ environmentId: target.environmentId, input });
  const dealAtom = (target: AvalonScreenTarget, key: AvalonRecordKey) =>
    avalonClient.workDeal({
      environmentId: target.environmentId,
      input: { orgId: target.orgId, key },
    });
  const stagesAtom = (target: AvalonScreenTarget) =>
    avalonClient.workDealStages({
      environmentId: target.environmentId,
      input: { orgId: target.orgId },
    });

  /**
   * Deals under the filters; the host's stream reads them again when one moves. Null input reads
   * nothing yet and stays loading.
   */
  function useAvalonDeals(target: AvalonScreenTarget, input: AvalonDealsInput | null) {
    const atom = input === null ? null : dealsAtom(target, input);
    const result = useAtomValue(atom ?? notYet);
    const refresh = useAtomRefresh(atom ?? notYet);
    return {
      state: avalonWorkReadState(result),
      waiting: result.waiting,
      refresh: atom === null ? () => {} : refresh,
    };
  }

  function useAvalonDealPage(target: AvalonScreenTarget, key: AvalonRecordKey) {
    const atom = dealAtom(target, key);
    return {
      state: avalonWorkReadState(useAtomValue(atom)),
      refresh: () => registry.refresh(atom),
    };
  }

  function useAvalonDealStages(target: AvalonScreenTarget) {
    const atom = stagesAtom(target);
    return {
      state: avalonWorkReadState(useAtomValue(atom)),
      refresh: () => registry.refresh(atom),
    };
  }

  /** A deal's writes, each answered with the deal as the host now has it. */
  function useAvalonDealSend(target: AvalonScreenTarget) {
    const { environmentId, orgId } = target;
    const move = useAtomCommand(avalonClient.workDealMove, { reportFailure: false });
    const update = useAtomCommand(avalonClient.workDealUpdate, { reportFailure: false });
    const create = useAtomCommand(avalonClient.workDealCreate, { reportFailure: false });
    const step = useAtomCommand(avalonClient.workDealStep, { reportFailure: false });
    const online = () => avalonHostConnected(environmentId);
    const after = (outcome: AvalonListOutcome<AvalonDealResult>) => {
      if (outcome.ok) registry.refresh(dealAtom(target, outcome.value.deal.key));
      return outcome;
    };
    return {
      move: async (deal: Pick<AvalonDealRow, "key" | "rev">, to: AvalonDealMove) =>
        after(
          await avalonListSend({
            online,
            send: () => move({ environmentId, input: { orgId, key: deal.key, rev: deal.rev, to } }),
          }),
        ),
      update: async (input: Omit<AvalonDealUpdateInput, "orgId">) =>
        after(
          await avalonListSend({
            online,
            send: () => update({ environmentId, input: { ...input, orgId } }),
          }),
        ),
      create: async (input: Omit<AvalonDealCreateInput, "orgId">) =>
        after(
          await avalonListSend({
            online,
            send: () => create({ environmentId, input: { ...input, orgId } }),
          }),
        ),
      step: async (key: AvalonRecordKey, input: AvalonDealStepInput, clientRequestId: string) =>
        after(
          await avalonListSend({
            online,
            send: () =>
              step({ environmentId, input: { orgId, key, step: input, clientRequestId } }),
          }),
        ),
    };
  }

  /** "A deal goes quiet after N days", answered with the stages as the host now has them. */
  function useAvalonDealQuietDaysSet(target: AvalonScreenTarget) {
    const set = useAtomCommand(avalonClient.workDealQuietDaysSet, { reportFailure: false });
    return async (days: number): Promise<AvalonListOutcome<AvalonDealStagesResult>> => {
      const outcome = await avalonListSend({
        online: () => avalonHostConnected(target.environmentId),
        send: () =>
          set({ environmentId: target.environmentId, input: { orgId: target.orgId, days } }),
      });
      if (outcome.ok) registry.refresh(stagesAtom(target));
      return outcome;
    };
  }

  function useAvalonDealStagesSet(target: AvalonScreenTarget) {
    const set = useAtomCommand(avalonClient.workDealStagesSet, { reportFailure: false });
    return async (
      input: Omit<AvalonDealStagesSetInput, "orgId">,
    ): Promise<AvalonListOutcome<AvalonDealStagesResult>> => {
      const outcome = await avalonListSend({
        online: () => avalonHostConnected(target.environmentId),
        send: () =>
          set({ environmentId: target.environmentId, input: { ...input, orgId: target.orgId } }),
      });
      if (outcome.ok) registry.refresh(stagesAtom(target));
      return outcome;
    };
  }

  return {
    useAvalonDeals,
    useAvalonDealPage,
    useAvalonDealStages,
    useAvalonDealSend,
    useAvalonDealQuietDaysSet,
    useAvalonDealStagesSet,
  };
}
