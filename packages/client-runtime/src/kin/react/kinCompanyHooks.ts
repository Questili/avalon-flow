import { useAtomValue } from "@effect/atom-react";
import {
  KIN_NO_CURRENCY,
  type KinBillSendersResult,
  type KinCompanyProfile,
  type KinMessageRef,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import { kinAccessMeAtom } from "../kinAccess.ts";
import type { KinBillSenderAction } from "../kinBillSenders.ts";
import { kinListSend } from "../kinLists.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import { kinWorkReadState } from "../kinWorkForms.ts";
import { kinWorkAgent, type KinWorkPlace } from "../kinWorkHome.ts";
import type { KinHookApp, KinUseOpenChat } from "./kinHookApp.ts";

const noCompanyAtom: Atom.Atom<AsyncResult.AsyncResult<KinCompanyProfile, unknown>> = Atom.make(
  AsyncResult.initial(),
);

const noBillSendersAtom: Atom.Atom<AsyncResult.AsyncResult<KinBillSendersResult, unknown>> =
  Atom.make(AsyncResult.initial());

export interface KinPreviewFile {
  readonly name: string;
  readonly mimeType: string;
  readonly base64: string;
}

/** The company's details, currency, bill senders and document templates, on one app's client. */
export function makeKinCompanyHooks<R, ER>(
  app: KinHookApp<R, ER>,
  uses: { readonly useKinOpenChat: KinUseOpenChat },
) {
  const { kinClient, kinReads, registry, runtime, useAtomCommand, kinHostConnected, newId } = app;
  const { useKinOpenChat } = uses;

  /** Opens the chat with the agent a place hands over to, with a message ready to send. */
  function useKinAskAgent(
    { environmentId, orgId }: KinScreenTarget,
    place: KinWorkPlace | null = "money",
  ) {
    const openChat = useKinOpenChat();
    const canRestore = useAtomValue(kinClient.leadRestore.permissionAtom(environmentId));
    const result = useAtomValue(kinReads.askLeads({ environmentId, orgId }, canRestore));
    const agent = kinWorkAgent(Option.getOrNull(AsyncResult.value(result))?.leads ?? [], place);
    if (agent === null) return null;
    return {
      name: agent.name,
      ask: (message: string | KinMessageRef) =>
        openChat(environmentId, orgId, agent.ownerChatId, message),
    };
  }

  /** The company's legal and bank details. `enabled` is off where the host would refuse. */
  function useKinCompanyProfile(target: KinScreenTarget, enabled: boolean) {
    const atom = kinClient.companyProfile({
      environmentId: target.environmentId,
      input: { orgId: target.orgId },
    });
    const state = kinWorkReadState(useAtomValue(enabled ? atom : noCompanyAtom));
    return { state, refresh: () => registry.refresh(atom) };
  }

  /** Billing senders for the company. `enabled` is off where the host would refuse. */
  function useKinBillSenders({ environmentId, orgId }: KinScreenTarget, enabled: boolean) {
    const atom = kinClient.billSenders({ environmentId, input: { orgId } });
    const state = kinWorkReadState(useAtomValue(enabled ? atom : noBillSendersAtom));
    const commands = {
      approve: useAtomCommand(kinClient.billSendersApprove, { reportFailure: false }),
      decline: useAtomCommand(kinClient.billSendersDecline, { reportFailure: false }),
      remove: useAtomCommand(kinClient.billSendersRemove, { reportFailure: false }),
      add: useAtomCommand(kinClient.billSendersAdd, { reportFailure: false }),
    };
    const change = (action: KinBillSenderAction | "add", address: string) => {
      const command = commands[action === "addBack" ? "add" : action];
      return kinListSend({
        online: () => kinHostConnected(environmentId),
        send: () => command({ environmentId, input: { orgId, address } }),
      });
    };
    return { state, change, refresh: () => registry.refresh(atom) };
  }

  /** The company's home currency, which a form starts amounts in: every member reads it, rates or not. */
  function useKinHomeCurrency(target: KinScreenTarget) {
    const home = useAtomValue(kinAccessMeAtom(runtime, target.environmentId))?.homeCurrency;
    return home === KIN_NO_CURRENCY ? undefined : home;
  }

  /** Whether the company was made new and its country is not chosen: no money is recorded until it is. */
  function useKinCountryNeeded(target: Pick<KinScreenTarget, "environmentId">) {
    return useAtomValue(kinAccessMeAtom(runtime, target.environmentId))?.countryNeeded === true;
  }

  /** The company's country, which decides the tax fields its forms ask for. */
  function useKinCompanyCountry(target: KinScreenTarget) {
    return useAtomValue(kinAccessMeAtom(runtime, target.environmentId))?.country;
  }

  const noRecipesAtom: ReturnType<typeof kinClient.recipes> = Atom.make(AsyncResult.initial());

  /** The company's document templates; `enabled` is off where the host would refuse. */
  function useKinRecipes(target: KinScreenTarget, enabled: boolean) {
    const atom = kinClient.recipes({
      environmentId: target.environmentId,
      input: { orgId: target.orgId },
    });
    const state = kinWorkReadState(useAtomValue(enabled ? atom : noRecipesAtom));
    return { state, refresh: () => registry.refresh(atom) };
  }

  /** Makes a template's document without filing it, to look at. */
  function useKinTemplatePreview({ environmentId, orgId }: KinScreenTarget) {
    const render = useAtomCommand(kinClient.docRender, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    return {
      busy,
      problem,
      preview: async (recipe: string): Promise<ReadonlyArray<KinPreviewFile> | null> => {
        setBusy(true);
        setProblem(null);
        const outcome = await kinListSend({
          online: () => kinHostConnected(environmentId),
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
    useKinAskAgent,
    useKinCompanyProfile,
    useKinBillSenders,
    useKinHomeCurrency,
    useKinCountryNeeded,
    useKinCompanyCountry,
    useKinRecipes,
    useKinTemplatePreview,
  };
}
