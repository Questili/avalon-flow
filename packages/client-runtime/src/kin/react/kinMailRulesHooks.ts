import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  KinAgentId,
  KinLeadsListResult,
  KinMailRule,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import type { M } from "gt-i18n";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import { kinListSend } from "../kinLists.ts";
import {
  kinMailRuleCreateSend,
  kinMailRuleUpdateSend,
  type KinMailRuleDraftInput,
  type KinMailRuleMailbox,
  KIN_MAIL_RULE_DRAFT,
} from "../kinMailRuleDraft.ts";
import {
  kinMailRulePermissions,
  kinMailRuleResumeSend,
  kinMailRuleSettle,
  type KinMailRuleLead,
} from "../kinMailRules.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import { makeKinAgentRequest } from "./kinAgentRequest.ts";
import type { KinHookApp } from "./kinHookApp.ts";

const NO_LEADS: Atom.Atom<AsyncResult.AsyncResult<KinLeadsListResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);

export function makeKinMailRulesHooks<R, ER>(app: KinHookApp<R, ER>) {
  const { kinClient, useAtomCommand, kinHostConnected, newId } = app;

  const useKinAgentRequest = makeKinAgentRequest(app);

  function useMailRuleRequest(
    target: KinScreenTarget,
    mailboxes: ReadonlyArray<KinMailRuleMailbox>,
    leads: ReadonlyArray<KinMailRuleLead>,
    resolve: M,
  ) {
    const request = useKinAgentRequest(target);
    const active = leads.filter((lead) => lead.retired === undefined || lead.retired === false);
    const [text, setText] = useState("");
    const [connectionId, chooseMailbox] = useState<string | null>(
      mailboxes.length === 1 ? mailboxes[0]!.connectionId : null,
    );
    const [agentId, chooseAgent] = useState<string | null>(
      active.length === 1 ? active[0]!.agentId : null,
    );
    const mailbox = mailboxes.find((one) => one.connectionId === connectionId);
    const lead = active.find((one) => one.agentId === agentId);
    const notReady = !request.allowed
      ? resolve(KIN_MAIL_RULE_DRAFT.cannotSend)
      : !mailboxes.length
        ? resolve(KIN_MAIL_RULE_DRAFT.connect)
        : !active.length
          ? resolve(KIN_MAIL_RULE_DRAFT.noLeads)
          : !lead || !mailbox || !text.trim()
            ? ""
            : null;
    const submit = async () => {
      if (!mailbox || !lead || notReady !== null) return null;
      const chatId = await request.send(
        lead.agentId as KinAgentId,
        `${mailbox.name}\n${text.trim()}`,
      );
      return chatId === null ? null : resolve(KIN_MAIL_RULE_DRAFT.sent(lead.name));
    };
    return {
      busy: request.busy,
      problem: request.problem,
      text,
      setText,
      notReady,
      submit,
      choices: [
        {
          label: resolve(KIN_MAIL_RULE_DRAFT.mailbox),
          placeholder: resolve(KIN_MAIL_RULE_DRAFT.mailboxChoose),
          options: mailboxes.map((one) => ({ value: one.connectionId, label: one.name })),
          value: mailbox?.connectionId ?? null,
          choose: chooseMailbox,
        },
        {
          label: resolve(KIN_MAIL_RULE_DRAFT.lead),
          placeholder: resolve(KIN_MAIL_RULE_DRAFT.leadChoose),
          options: active.map((one) => ({ value: one.agentId, label: one.name })),
          value: lead?.agentId ?? null,
          choose: chooseAgent,
        },
      ],
    };
  }

  function useMailRulePermissions(environmentId: EnvironmentId) {
    const list = useAtomValue(kinClient.mailRulesList.permissionStateAtom(environmentId));
    const can = kinMailRulePermissions({
      list,
      create: useAtomValue(kinClient.mailRuleCreate.permissionAtom(environmentId)),
      update: useAtomValue(kinClient.mailRuleUpdate.permissionAtom(environmentId)),
      pause: useAtomValue(kinClient.mailRulePause.permissionAtom(environmentId)),
      resume: useAtomValue(kinClient.mailRuleResume.permissionAtom(environmentId)),
      remove: useAtomValue(kinClient.mailRuleRemove.permissionAtom(environmentId)),
      history: useAtomValue(kinClient.mailRuleHistoryRead.permissionAtom(environmentId)),
      preview: useAtomValue(kinClient.mailRulePreview.permissionAtom(environmentId)),
      runNow: useAtomValue(kinClient.mailRuleRunNow.permissionAtom(environmentId)),
      setLimit: useAtomValue(kinClient.mailRuleSetLimit.permissionAtom(environmentId)),
    });
    return { list, can };
  }

  /** Every lead, retired ones too, for names; only the owner level reads it, as here. */
  function useMailRuleLeads(
    target: KinScreenTarget,
    ready: boolean,
  ): ReadonlyArray<KinMailRuleLead> {
    const result = useAtomValue(ready ? kinClient.agents(target) : NO_LEADS);
    return Option.getOrNull(AsyncResult.value(result))?.leads ?? [];
  }

  function useMailRuleSends({ environmentId, orgId }: KinScreenTarget) {
    const pause = useAtomCommand(kinClient.mailRulePause, { reportFailure: false });
    const remove = useAtomCommand(kinClient.mailRuleRemove, { reportFailure: false });
    const resume = useAtomCommand(kinClient.mailRuleResume, { reportFailure: false });
    const create = useAtomCommand(kinClient.mailRuleCreate, { reportFailure: false });
    const update = useAtomCommand(kinClient.mailRuleUpdate, { reportFailure: false });
    const openChat = useAtomCommand(kinClient.chatWithAgent, { reportFailure: false });
    const online = () => kinHostConnected(environmentId);
    return {
      pause: (ruleId: string) =>
        kinListSend({ online, send: () => pause({ environmentId, input: { orgId, ruleId } }) }),
      remove: (ruleId: string) =>
        kinListSend({ online, send: () => remove({ environmentId, input: { orgId, ruleId } }) }),
      resume: (rule: KinMailRule, agentId: KinAgentId) =>
        kinMailRuleResumeSend({
          rule,
          agentId,
          newId,
          online,
          openChat: (input) => openChat({ environmentId, input }),
          resume: (input) => resume({ environmentId, input }),
        }),
      create: (rule: KinMailRuleDraftInput, tapId: string, resolve?: M) =>
        kinMailRuleCreateSend({
          rule,
          tapId,
          online,
          openChat: (input) => openChat({ environmentId, input }),
          create: (input) => create({ environmentId, input }),
          ...(resolve === undefined ? {} : { resolve }),
        }),
      update: (ruleId: string, rule: KinMailRuleDraftInput, resolve?: M) =>
        kinMailRuleUpdateSend({
          ruleId,
          rule,
          online,
          update: (input) => update({ environmentId, input }),
          ...(resolve === undefined ? {} : { resolve }),
        }),
      newId,
    };
  }

  /** One send at a time: `busy` names the one running, `problem` the last one's failure. */
  function useMailRuleSettle(reload: () => void) {
    const [busy, setBusy] = useState<string | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const settle = async (
      key: string,
      failed: string,
      send: () => Promise<{ readonly ok: true } | { readonly ok: false; readonly problem: string }>,
    ) => busy === null && kinMailRuleSettle({ key, failed, send, setBusy, setProblem, reload });
    return { busy, problem, settle };
  }

  return {
    useMailRuleRequest,
    useMailRulePermissions,
    useMailRuleLeads,
    useMailRuleSends,
    useMailRuleSettle,
  };
}
