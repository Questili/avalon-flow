import { useAtomValue } from "@effect/atom-react";
import type {
  AvalonBillSendersResult,
  AvalonCompanyProfile,
  AvalonMessageRef,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import { avalonAccessMeAtom } from "../avalonAccess.ts";
import type { AvalonBillSenderAction } from "../avalonBillSenders.ts";
import { avalonListSend } from "../avalonLists.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonWorkReadState } from "../avalonWorkForms.ts";
import { avalonWorkAgent, type AvalonWorkPlace } from "../avalonWorkHome.ts";
import type { AvalonHookApp, AvalonUseOpenChat } from "./avalonHookApp.ts";

const noCompanyAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonCompanyProfile, unknown>> = Atom.make(
  AsyncResult.initial(),
);

const noBillSendersAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonBillSendersResult, unknown>> =
  Atom.make(AsyncResult.initial());

export interface AvalonPreviewFile {
  readonly name: string;
  readonly mimeType: string;
  readonly base64: string;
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
    return useAtomValue(avalonAccessMeAtom(runtime, target.environmentId))?.homeCurrency;
  }

  /** Whether the company was made new and its country is not chosen: no money is recorded until it is. */
  function useAvalonCountryNeeded(target: Pick<AvalonScreenTarget, "environmentId">) {
    return useAtomValue(avalonAccessMeAtom(runtime, target.environmentId))?.countryNeeded === true;
  }

  /** The company's country, which decides whether forms ask for India's tax fields. */
  function useAvalonCompanyCountry(target: AvalonScreenTarget) {
    return useAtomValue(avalonAccessMeAtom(runtime, target.environmentId))?.country;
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
    useAvalonBillSenders,
    useAvalonHomeCurrency,
    useAvalonCountryNeeded,
    useAvalonCompanyCountry,
    useAvalonRecipes,
    useAvalonTemplatePreview,
  };
}
