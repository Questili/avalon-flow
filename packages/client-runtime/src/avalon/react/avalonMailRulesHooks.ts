import { useAtomValue } from "@effect/atom-react";
import type { AvalonAgentId } from "@t3tools/contracts/avalonChat";
import type { AvalonLeadsListResult } from "@t3tools/contracts/avalonLead";
import type { AvalonMailRule } from "@t3tools/contracts/avalonMailRules";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import type { M } from "gt-i18n";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";

import { avalonAccessMeAtom } from "../avalonAccess.ts";
import { avalonListSend } from "../avalonLists.ts";
import {
  avalonMailRuleCreateSend,
  avalonMailRuleDraftCheck,
  avalonMailRuleDraftOf,
  avalonMailRuleEmptyDraft,
  avalonMailRuleUpdateSend,
  type AvalonMailRuleDraft,
  type AvalonMailRuleDraftField,
  type AvalonMailRuleDraftInput,
  type AvalonMailRuleKind,
  type AvalonMailRuleMailbox,
  AVALON_MAIL_RULE_DRAFT,
} from "../avalonMailRuleDraft.ts";
import {
  avalonMailRuleLeadOf,
  avalonMailRulePermissions,
  avalonMailRuleResumeSend,
  avalonMailRuleSettle,
  type AvalonMailRuleLead,
} from "../avalonMailRules.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonFormTyped } from "../avalonWorkForms.ts";
import { makeAvalonAgentRequest } from "./avalonAgentRequest.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

const NO_LEADS: Atom.Atom<AsyncResult.AsyncResult<AvalonLeadsListResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);

export function makeAvalonMailRulesHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const { avalonClient, runtime, useAtomCommand, avalonHostConnected, newId } = app;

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
      viewer: useAtomValue(avalonAccessMeAtom(runtime, environmentId)),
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

  /** The When, Agent, Do form behind New rule and Edit; Edit keeps its rule's mailbox and lead. */
  function useMailRuleForm(
    target: AvalonScreenTarget,
    options: {
      readonly connectionId?: string | undefined;
      /** The company mailboxes to choose from when `connectionId` isn't given. */
      readonly mailboxes?: ReadonlyArray<AvalonMailRuleMailbox> | undefined;
      readonly editing?: AvalonMailRule | undefined;
      readonly resolve: M;
    },
  ) {
    const { editing, resolve } = options;
    const everyLead = useMailRuleLeads(target, true);
    const leads = everyLead.filter((lead) => lead.retired === undefined || lead.retired === false);
    const sends = useMailRuleSends(target);
    const mailboxes = options.mailboxes ?? [];
    const [tapId] = useState(newId);
    const [initial] = useState<AvalonMailRuleDraft>(() =>
      editing === undefined
        ? avalonMailRuleEmptyDraft(
            options.connectionId ?? (mailboxes.length === 1 ? mailboxes[0]!.connectionId : null),
          )
        : avalonMailRuleDraftOf(editing),
    );
    const [draft, setDraft] = useState(initial);
    const [problems, setProblems] = useState<
      Readonly<Partial<Record<AvalonMailRuleDraftField, string>>>
    >({});
    const [problem, setProblem] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [more, setMore] = useState(initial.kinds.length > 0 || initial.retired === true);
    // One active lead needs no choosing.
    const agentId = draft.agentId ?? (leads.length === 1 ? leads[0]!.agentId : null);

    const edit = <K extends keyof AvalonMailRuleDraft>(field: K, value: AvalonMailRuleDraft[K]) => {
      setDraft((current) => ({ ...current, [field]: value }));
      setProblems((current) => ({ ...current, [field]: undefined }));
    };
    /** The rule as the host answered, or null with the form saying why. */
    const submit = async (): Promise<AvalonMailRule | null> => {
      if (saving) return null;
      setProblem(null);
      const checked = avalonMailRuleDraftCheck(target.orgId, { ...draft, agentId }, resolve);
      setProblems(checked.ok ? {} : checked.problems);
      if (!checked.ok) {
        if (checked.problems.kinds !== undefined) setMore(true);
        return null;
      }
      setSaving(true);
      const outcome =
        editing === undefined
          ? await sends.create(checked.input, tapId, resolve)
          : await sends.update(editing.ruleId, checked.input, resolve);
      setSaving(false);
      if (outcome.ok) return outcome.rule;
      setProblem(outcome.problem);
      return null;
    };
    return {
      draft,
      edit,
      toggleKind: (kind: AvalonMailRuleKind, on: boolean) =>
        edit("kinds", on ? [...draft.kinds, kind] : draft.kinds.filter((one) => one !== kind)),
      /** Asked only where no one mailbox is already meant. */
      mailboxes: editing === undefined && options.connectionId === undefined ? mailboxes : null,
      leads,
      agentId,
      /** Edit's own lead, which the form names and can't change. */
      keptLead: editing === undefined ? null : avalonMailRuleLeadOf(everyLead, editing),
      more,
      setMore,
      problems,
      problem,
      saving,
      notReady:
        editing === undefined && leads.length === 0
          ? resolve(AVALON_MAIL_RULE_DRAFT.noLeads)
          : null,
      typed: avalonFormTyped(initial, draft),
      submit,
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
    useMailRuleForm,
  };
}
