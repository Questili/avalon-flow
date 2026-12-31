import { useAtomValue } from "@effect/atom-react";
import type { AvalonBillSendersResult } from "@t3tools/contracts/avalonBillSenders";
import type { AvalonMessageRef } from "@t3tools/contracts/avalonChat";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import type { AvalonCompanyFile, AvalonCompanyUndone } from "@t3tools/contracts/avalonCompanyFile";
import type { AvalonCompanyProfile } from "@t3tools/contracts/avalonFinance";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type { M } from "gt-i18n";
import { useState } from "react";

import { avalonAccessMeAtom } from "../avalonAccess.ts";
import type { AvalonBillSenderAction } from "../avalonBillSenders.ts";
import { AVALON_WAITS_FOR_OWNER, avalonWaitsForOwner } from "../avalonWaitsForOwner.ts";
import type { AvalonClosedDays } from "../avalonDays.ts";
import { avalonListSend, type AvalonListOutcome } from "../avalonLists.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import {
  avalonSaveMerged,
  avalonWorkReadState,
  type AvalonCompanyChecked,
  type AvalonMergedSave,
} from "../avalonWorkForms.ts";
import { avalonWorkAgent, type AvalonWorkPlace } from "../avalonWorkHome.ts";
import type { AvalonHookApp, AvalonUseOpenChat } from "./avalonHookApp.ts";

const noCompanyAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonCompanyProfile, unknown>> = Atom.make(
  AsyncResult.initial(),
);

const noCompanyFileAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonCompanyFile, unknown>> = Atom.make(
  AsyncResult.initial(),
);

const noBillSendersAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonBillSendersResult, unknown>> =
  Atom.make(AsyncResult.initial());

export interface AvalonPreviewFile {
  readonly name: string;
  readonly mimeType: string;
  readonly base64: string;
}

export interface AvalonCountryFirst {
  /** Null for someone who can't choose it: they read who can. */
  readonly choose: ((country: string) => Promise<void>) | null;
  readonly busy: boolean;
  readonly problem: string | null;
}

/** The company's details, currency, bill senders and document templates, on one app's client. */
export function makeAvalonCompanyHooks<R, ER>(
  app: AvalonHookApp<R, ER>,
  uses: { readonly useAvalonOpenChat: AvalonUseOpenChat },
) {
  const {
    avalonClient,
    avalonReads,
    registry,
    runtime,
    useAtomCommand,
    avalonHostConnected,
    newId,
  } = app;
  const { useAvalonOpenChat } = uses;

  /** Opens the chat with the agent a place hands over to, with a message ready to send. */
  function useAvalonAskAgent(
    { environmentId, orgId }: AvalonScreenTarget,
    place: AvalonWorkPlace | null = "money",
  ) {
    const openChat = useAvalonOpenChat();
    const canRestore = useAtomValue(avalonClient.leadRestore.permissionAtom(environmentId));
    const result = useAtomValue(avalonReads.askLeads({ environmentId, orgId }, canRestore));
    const agent = avalonWorkAgent(Option.getOrNull(AsyncResult.value(result))?.leads ?? [], place);
    if (agent === null) return null;
    return {
      name: agent.name,
      ask: (message: string | AvalonMessageRef) =>
        openChat(environmentId, orgId, agent.ownerChatId, message),
    };
  }

  /** The company's legal and bank details. `enabled` is off where the host would refuse. */
  function useAvalonCompanyProfile(target: AvalonScreenTarget, enabled: boolean) {
    const atom = avalonClient.companyProfile({
      environmentId: target.environmentId,
      input: { orgId: target.orgId },
    });
    const state = avalonWorkReadState(useAtomValue(enabled ? atom : noCompanyAtom));
    return { state, refresh: () => registry.refresh(atom) };
  }

  /** The company as text, holding what this person may see. */
  function useAvalonCompanyFile(target: AvalonScreenTarget, enabled: boolean) {
    const atom = avalonClient.companyFile({
      environmentId: target.environmentId,
      input: { orgId: target.orgId },
    });
    const state = avalonWorkReadState(useAtomValue(enabled ? atom : noCompanyFileAtom));
    return { state, refresh: () => registry.refresh(atom) };
  }

  /** One page of what changed in the company's setup: the newest, or those before an entry. */
  function useAvalonCompanyHistory(target: AvalonScreenTarget, before: number | null) {
    const atom = avalonClient.companyHistory({
      environmentId: target.environmentId,
      input: { orgId: target.orgId, ...(before === null ? {} : { before }) },
    });
    return {
      state: avalonWorkReadState(useAtomValue(atom)),
      refresh: () => registry.refresh(atom),
    };
  }

  /** Puts an entry back, then reads the details and the list again. */
  function useAvalonCompanyUndo({ environmentId, orgId }: AvalonScreenTarget) {
    const send = useAtomCommand(avalonClient.companyUndo, { reportFailure: false });
    const [busy, setBusy] = useState<number | null>(null);
    return {
      busy,
      undo: async (number: number): Promise<AvalonListOutcome<AvalonCompanyUndone> | null> => {
        if (busy !== null) return null;
        setBusy(number);
        const outcome = await avalonListSend({
          online: () => avalonHostConnected(environmentId),
          send: () => send({ environmentId, input: { orgId, number } }),
        });
        setBusy(null);
        const target = { environmentId, input: { orgId } };
        registry.refresh(avalonClient.companyHistory(target));
        registry.refresh(avalonClient.companyProfile(target));
        registry.refresh(avalonClient.workZone(target));
        return outcome;
      },
    };
  }

  /** Saves a company form together with what others saved since it opened (`avalonSaveMerged`). */
  function useAvalonCompanySave({ environmentId, orgId }: AvalonScreenTarget) {
    const set = useAtomCommand(avalonClient.companyProfileSet, { reportFailure: false });
    const read = useAtomCommand(avalonClient.companyRead, { reportFailure: false });
    return <D extends object, C extends AvalonCompanyChecked>(
      form: Omit<AvalonMergedSave<D, C>, "send" | "read">,
    ) =>
      avalonSaveMerged({
        ...form,
        send: (input) =>
          avalonListSend({
            online: () => avalonHostConnected(environmentId),
            send: () => set({ environmentId, input }),
          }),
        read: async () =>
          Option.getOrNull(AsyncResult.value(await read({ environmentId, input: { orgId } }))),
      });
  }

  /** Billing senders for the company. `enabled` is off where the host would refuse. */
  function useAvalonBillSenders({ environmentId, orgId }: AvalonScreenTarget, enabled: boolean) {
    const atom = avalonClient.billSenders({ environmentId, input: { orgId } });
    const state = avalonWorkReadState(useAtomValue(enabled ? atom : noBillSendersAtom));
    const commands = {
      approve: useAtomCommand(avalonClient.billSendersApprove, { reportFailure: false }),
      decline: useAtomCommand(avalonClient.billSendersDecline, { reportFailure: false }),
      remove: useAtomCommand(avalonClient.billSendersRemove, { reportFailure: false }),
      add: useAtomCommand(avalonClient.billSendersAdd, { reportFailure: false }),
    };
    const change = (action: AvalonBillSenderAction | "add", address: string) => {
      const command = commands[action === "addBack" ? "add" : action];
      return avalonListSend({
        online: () => avalonHostConnected(environmentId),
        send: () => command({ environmentId, input: { orgId, address } }),
      });
    };
    return { state, change, refresh: () => registry.refresh(atom) };
  }

  /** The company's home currency, which a form starts amounts in: every member reads it, rates or not. */
  function useAvalonHomeCurrency(target: AvalonScreenTarget) {
    const home = useAtomValue(avalonAccessMeAtom(runtime, target.environmentId))?.homeCurrency;
    return home === AVALON_NO_CURRENCY ? undefined : home;
  }

  /** Whether the company was made new and its country is not chosen: no money is recorded until it is. */
  function useAvalonCountryNeeded(target: Pick<AvalonScreenTarget, "environmentId">) {
    return useAtomValue(avalonAccessMeAtom(runtime, target.environmentId))?.countryNeeded === true;
  }

  /**
   * The one question an amount waits on in a new company, or null once its country is chosen.
   * Saving it moves the company's currency too, so the amount is then read in that.
   */
  function useAvalonCountryFirst(target: AvalonScreenTarget, m: M): AvalonCountryFirst | null {
    const { environmentId, orgId } = target;
    const needed = useAvalonCountryNeeded(target);
    const mayChoose = useAtomValue(avalonClient.companyProfileSet.permissionAtom(environmentId));
    const { state, refresh } = useAvalonCompanyProfile(target, needed && mayChoose);
    const set = useAtomCommand(avalonClient.companyProfileSet, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    if (!needed) return null;
    return {
      choose:
        !mayChoose || state._tag === "refused"
          ? null
          : async (country) => {
              if (busy) return;
              setBusy(true);
              setProblem(null);
              const outcome = await avalonListSend({
                online: () => avalonHostConnected(environmentId),
                send: () =>
                  set({
                    environmentId,
                    input: { orgId, country, rev: state._tag === "ready" ? state.value.rev : 0 },
                  }),
              });
              setBusy(false);
              if (outcome.ok) {
                if (avalonWaitsForOwner(outcome.value)) setProblem(m(AVALON_WAITS_FOR_OWNER));
                return;
              }
              refresh();
              setProblem(outcome.problem);
            },
      busy,
      problem,
    };
  }

  /** The company's country, which decides the tax fields its forms ask for. */
  function useAvalonCompanyCountry(target: AvalonScreenTarget) {
    return useAtomValue(avalonAccessMeAtom(runtime, target.environmentId))?.country;
  }

  /** When the company is closed, which says what day its next week starts on. */
  function useAvalonClosedDays(target: AvalonScreenTarget): AvalonClosedDays {
    const me = useAtomValue(avalonAccessMeAtom(runtime, target.environmentId));
    return { daysOff: me?.daysOff, holidays: me?.holidays };
  }

  const noRecipesAtom: ReturnType<typeof avalonClient.recipes> = Atom.make(AsyncResult.initial());

  /** The company's document templates; `enabled` is off where the host would refuse. */
  function useAvalonRecipes(target: AvalonScreenTarget, enabled: boolean) {
    const atom = avalonClient.recipes({
      environmentId: target.environmentId,
      input: { orgId: target.orgId },
    });
    const state = avalonWorkReadState(useAtomValue(enabled ? atom : noRecipesAtom));
    return { state, refresh: () => registry.refresh(atom) };
  }

  /** Makes a template's document without filing it, to look at. */
  function useAvalonTemplatePreview({ environmentId, orgId }: AvalonScreenTarget) {
    const render = useAtomCommand(avalonClient.docRender, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    return {
      busy,
      problem,
      preview: async (recipe: string): Promise<ReadonlyArray<AvalonPreviewFile> | null> => {
        setBusy(true);
        setProblem(null);
        const outcome = await avalonListSend({
          online: () => avalonHostConnected(environmentId),
          send: () =>
            render({
              environmentId,
              input: { orgId, recipe, preview: true, clientRequestId: newId() },
            }),
        });
        setBusy(false);
        if (!outcome.ok) {
          setProblem(outcome.problem);
          return null;
        }
        return outcome.value.preview ?? null;
      },
    };
  }

  return {
    useAvalonAskAgent,
    useAvalonCompanyProfile,
    useAvalonCompanyFile,
    useAvalonCompanyHistory,
    useAvalonCompanyUndo,
    useAvalonCompanySave,
    useAvalonBillSenders,
    useAvalonHomeCurrency,
    useAvalonCountryNeeded,
    useAvalonCountryFirst,
    useAvalonCompanyCountry,
    useAvalonClosedDays,
    useAvalonRecipes,
    useAvalonTemplatePreview,
  };
}
