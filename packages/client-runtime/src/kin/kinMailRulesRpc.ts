import type { EnvironmentId, KinMailRuleRef, KinMailRulesListInput } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "./kinAccess.ts";
import type { kinGuardedRead } from "./kinClient.ts";
import { createKinRefreshTriggers } from "./kinRefresh.ts";

/** What Settings calls. */
export const KIN_MAIL_RULE_METHODS = {
  list: "kin.mailRules.list",
  create: "kin.mailRules.create",
  pause: "kin.mailRules.pause",
  resume: "kin.mailRules.resume",
  remove: "kin.mailRules.remove",
  history: "kin.mailRules.history",
  preview: "kin.mailRules.preview",
  runNow: "kin.mailRules.runNow",
  setLimit: "kin.mailRules.setLimit",
  update: "kin.mailRules.update",
} as const;

const byRule = ({ input }: { readonly input: KinMailRuleRef }) => `${input.orgId}:${input.ruleId}`;

/** The guarded mail rule reads and commands for one app runtime. */
export function makeKinMailRules<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  guardedRead: typeof kinGuardedRead,
) {
  const refreshOn = createKinRefreshTriggers(runtime);
  const mailRulesList = createKinRpcCommand(runtime, {
    label: "kin:mail-rules:list",
    tag: KIN_MAIL_RULE_METHODS.list,
  });
  const mailRuleHistoryRead = createKinRpcCommand(runtime, {
    label: "kin:mail-rules:history",
    tag: KIN_MAIL_RULE_METHODS.history,
  });
  const readList = guardedRead(mailRulesList);
  const readHistory = guardedRead(mailRuleHistoryRead);
  return {
    mailRulesList,
    /** A company's rules, or one mailbox's. A disconnected mailbox pauses its rules. */
    mailRules: createKinQueryAtomFamily(runtime, {
      label: "kin:mail-rules",
      execute: Effect.fn("KinClient.mailRules")(function* (input: KinMailRulesListInput) {
        return yield* readList(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: KinMailRulesListInput;
      }) => refreshOn("connections")(target),
    }),
    mailRuleHistoryRead,
    /** One rule's runs in the last 30 days, with the mailbox's blind stretches. */
    mailRuleHistory: createKinQueryAtomFamily(runtime, {
      label: "kin:mail-rule-history",
      execute: Effect.fn("KinClient.mailRuleHistory")(function* (input: KinMailRuleRef) {
        return yield* readHistory(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: KinMailRuleRef;
      }) => refreshOn("connections")(target),
    }),
    /** Settings' New rule; keyed by its form's tap id, so a double tap makes one rule. */
    mailRuleCreate: createKinRpcCommand(runtime, {
      label: "kin:mail-rule:create",
      tag: KIN_MAIL_RULE_METHODS.create,
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.tapId}` },
    }),
    mailRulePause: createKinRpcCommand(runtime, {
      label: "kin:mail-rule:pause",
      tag: KIN_MAIL_RULE_METHODS.pause,
      concurrency: { mode: "singleFlight", key: byRule },
    }),
    mailRuleResume: createKinRpcCommand(runtime, {
      label: "kin:mail-rule:resume",
      tag: KIN_MAIL_RULE_METHODS.resume,
      concurrency: { mode: "singleFlight", key: byRule },
    }),
    mailRuleRemove: createKinRpcCommand(runtime, {
      label: "kin:mail-rule:remove",
      tag: KIN_MAIL_RULE_METHODS.remove,
      concurrency: { mode: "singleFlight", key: byRule },
    }),
    /** Reads up to 200 headers on the host and calls no model; run on a tap, never on open. */
    mailRulePreview: createKinRpcCommand(runtime, {
      label: "kin:mail-rule:preview",
      tag: KIN_MAIL_RULE_METHODS.preview,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => ("ruleId" in input ? `${input.orgId}:${input.ruleId}` : input.orgId),
      },
    }),
    mailRuleRunNow: createKinRpcCommand(runtime, {
      label: "kin:mail-rule:run-now",
      tag: KIN_MAIL_RULE_METHODS.runNow,
      concurrency: { mode: "singleFlight", key: byRule },
    }),
    mailRuleSetLimit: createKinRpcCommand(runtime, {
      label: "kin:mail-rule:set-limit",
      tag: KIN_MAIL_RULE_METHODS.setLimit,
      concurrency: { mode: "singleFlight", key: byRule },
    }),
    /** Settings' Edit: the same rule with new filters and instruction. */
    mailRuleUpdate: createKinRpcCommand(runtime, {
      label: "kin:mail-rule:update",
      tag: KIN_MAIL_RULE_METHODS.update,
      concurrency: { mode: "singleFlight", key: byRule },
    }),
  };
}
