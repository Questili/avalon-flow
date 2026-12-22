import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  AvalonAgentId,
  AvalonLeadsListResult,
  AvalonMailRule,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import type { M } from "gt-i18n";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import { avalonListSend } from "../avalonLists.ts";
import {
  avalonMailRuleCreateSend,
  avalonMailRuleUpdateSend,
  type AvalonMailRuleDraftInput,
  type AvalonMailRuleMailbox,
  AVALON_MAIL_RULE_DRAFT,
} from "../avalonMailRuleDraft.ts";
import {
  avalonMailRulePermissions,
  avalonMailRuleResumeSend,
  avalonMailRuleSettle,
  type AvalonMailRuleLead,
} from "../avalonMailRules.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { makeAvalonAgentRequest } from "./avalonAgentRequest.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

const NO_LEADS: Atom.Atom<AsyncResult.AsyncResult<AvalonLeadsListResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);

export function makeAvalonMailRulesHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const { avalonClient, useAtomCommand, avalonHostConnected, newId } = app;

  const useAvalonAgentRequest = makeAvalonAgentRequest(app);

  function useMailRuleRequest(
    target: AvalonScreenTarget,
    mailboxes: ReadonlyArray<AvalonMailRuleMailbox>,
    leads: ReadonlyArray<AvalonMailRuleLead>,
    resolve: M,
  ) {
    const request = useAvalonAgentRequest(target);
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
      ? resolve(AVALON_MAIL_RULE_DRAFT.cannotSend)
      : !mailboxes.length
        ? resolve(AVALON_MAIL_RULE_DRAFT.connect)
        : !active.length
          ? resolve(AVALON_MAIL_RULE_DRAFT.noLeads)
          : !lead || !mailbox || !text.trim()
            ? ""
            : null;
    const submit = async () => {
      if (!mailbox || !lead || notReady !== null) return null;
      const chatId = await request.send(
        lead.agentId as AvalonAgentId,
        `${mailbox.name}\n${text.trim()}`,
      );
      return chatId === null ? null : resolve(AVALON_MAIL_RULE_DRAFT.sent(lead.name));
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
          label: resolve(AVALON_MAIL_RULE_DRAFT.mailbox),
          placeholder: resolve(AVALON_MAIL_RULE_DRAFT.mailboxChoose),
          options: mailboxes.map((one) => ({ value: one.connectionId, label: one.name })),
          value: mailbox?.connectionId ?? null,
          choose: chooseMailbox,
        },
        {
          label: resolve(AVALON_MAIL_RULE_DRAFT.lead),
          placeholder: resolve(AVALON_MAIL_RULE_DRAFT.leadChoose),
          options: active.map((one) => ({ value: one.agentId, label: one.name })),
          value: lead?.agentId ?? null,
          choose: chooseAgent,
        },
      ],
    };
  }

  function useMailRulePermissions(environmentId: EnvironmentId) {
    const list = useAtomValue(avalonClient.mailRulesList.permissionStateAtom(environmentId));
    const can = avalonMailRulePermissions({
      list,
      create: useAtomValue(avalonClient.mailRuleCreate.permissionAtom(environmentId)),
      update: useAtomValue(avalonClient.mailRuleUpdate.permissionAtom(environmentId)),
      pause: useAtomValue(avalonClient.mailRulePause.permissionAtom(environmentId)),
      resume: useAtomValue(avalonClient.mailRuleResume.permissionAtom(environmentId)),
      remove: useAtomValue(avalonClient.mailRuleRemove.permissionAtom(environmentId)),
      history: useAtomValue(avalonClient.mailRuleHistoryRead.permissionAtom(environmentId)),
      preview: useAtomValue(avalonClient.mailRulePreview.permissionAtom(environmentId)),
      runNow: useAtomValue(avalonClient.mailRuleRunNow.permissionAtom(environmentId)),
      setLimit: useAtomValue(avalonClient.mailRuleSetLimit.permissionAtom(environmentId)),
    });
    return { list, can };
  }

  /** Every lead, retired ones too, for names; only the owner level reads it, as here. */
  function useMailRuleLeads(
    target: AvalonScreenTarget,
    ready: boolean,
  ): ReadonlyArray<AvalonMailRuleLead> {
    const result = useAtomValue(ready ? avalonClient.agents(target) : NO_LEADS);
    return Option.getOrNull(AsyncResult.value(result))?.leads ?? [];
  }

  function useMailRuleSends({ environmentId, orgId }: AvalonScreenTarget) {
    const pause = useAtomCommand(avalonClient.mailRulePause, { reportFailure: false });
    const remove = useAtomCommand(avalonClient.mailRuleRemove, { reportFailure: false });
    const resume = useAtomCommand(avalonClient.mailRuleResume, { reportFailure: false });
    const create = useAtomCommand(avalonClient.mailRuleCreate, { reportFailure: false });
    const update = useAtomCommand(avalonClient.mailRuleUpdate, { reportFailure: false });
    const openChat = useAtomCommand(avalonClient.chatWithAgent, { reportFailure: false });
    const online = () => avalonHostConnected(environmentId);
    return {
      pause: (ruleId: string) =>
        avalonListSend({ online, send: () => pause({ environmentId, input: { orgId, ruleId } }) }),
      remove: (ruleId: string) =>
        avalonListSend({ online, send: () => remove({ environmentId, input: { orgId, ruleId } }) }),
      resume: (rule: AvalonMailRule, agentId: AvalonAgentId) =>
        avalonMailRuleResumeSend({
          rule,
          agentId,
          newId,
          online,
          openChat: (input) => openChat({ environmentId, input }),
          resume: (input) => resume({ environmentId, input }),
        }),
      create: (rule: AvalonMailRuleDraftInput, tapId: string, resolve?: M) =>
        avalonMailRuleCreateSend({
          rule,
          tapId,
          online,
          openChat: (input) => openChat({ environmentId, input }),
          create: (input) => create({ environmentId, input }),
          ...(resolve === undefined ? {} : { resolve }),
        }),
      update: (ruleId: string, rule: AvalonMailRuleDraftInput, resolve?: M) =>
        avalonMailRuleUpdateSend({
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
    ) => busy === null && avalonMailRuleSettle({ key, failed, send, setBusy, setProblem, reload });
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
