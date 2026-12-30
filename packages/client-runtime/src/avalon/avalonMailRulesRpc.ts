import type {
  AvalonMailRuleRef,
  AvalonMailRulesListInput,
} from "@t3tools/contracts/avalonMailRules";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import type * as Atom from "effect/reactivity/Atom";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createAvalonQueryAtomFamily, createAvalonRpcCommand } from "./avalonAccess.ts";
import type { avalonGuardedRead } from "./avalonClient.ts";
import { createAvalonRefreshTriggers } from "./avalonRefresh.ts";

/** What Settings calls. */
export const AVALON_MAIL_RULE_METHODS = {
  list: "avalon.mailRules.list",
  create: "avalon.mailRules.create",
  pause: "avalon.mailRules.pause",
  resume: "avalon.mailRules.resume",
  remove: "avalon.mailRules.remove",
  history: "avalon.mailRules.history",
  preview: "avalon.mailRules.preview",
  runNow: "avalon.mailRules.runNow",
  setLimit: "avalon.mailRules.setLimit",
  update: "avalon.mailRules.update",
} as const;

const byRule = ({ input }: { readonly input: AvalonMailRuleRef }) =>
  `${input.orgId}:${input.ruleId}`;

/** The guarded mail rule reads and commands for one app runtime. */
export function makeAvalonMailRules<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  guardedRead: typeof avalonGuardedRead,
) {
  const refreshOn = createAvalonRefreshTriggers(runtime);
  const mailRulesList = createAvalonRpcCommand(runtime, {
    label: "avalon:mail-rules:list",
    tag: AVALON_MAIL_RULE_METHODS.list,
  });
  const mailRuleHistoryRead = createAvalonRpcCommand(runtime, {
    label: "avalon:mail-rules:history",
    tag: AVALON_MAIL_RULE_METHODS.history,
  });
  const readList = guardedRead(mailRulesList);
  const readHistory = guardedRead(mailRuleHistoryRead);
  return {
    mailRulesList,
    /** A company's rules, or one mailbox's. A disconnected mailbox pauses its rules. */
    mailRules: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:mail-rules",
      execute: Effect.fn("AvalonClient.mailRules")(function* (input: AvalonMailRulesListInput) {
        return yield* readList(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: AvalonMailRulesListInput;
      }) => refreshOn("connections")(target),
    }),
    mailRuleHistoryRead,
    /** One rule's runs in the last 30 days, with the mailbox's blind stretches. */
    mailRuleHistory: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:mail-rule-history",
      execute: Effect.fn("AvalonClient.mailRuleHistory")(function* (input: AvalonMailRuleRef) {
        return yield* readHistory(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: AvalonMailRuleRef;
      }) => refreshOn("connections")(target),
    }),
    /** Settings' New rule; keyed by its form's tap id, so a double tap makes one rule. */
    mailRuleCreate: createAvalonRpcCommand(runtime, {
      label: "avalon:mail-rule:create",
      tag: AVALON_MAIL_RULE_METHODS.create,
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.tapId}` },
    }),
    mailRulePause: createAvalonRpcCommand(runtime, {
      label: "avalon:mail-rule:pause",
      tag: AVALON_MAIL_RULE_METHODS.pause,
      concurrency: { mode: "singleFlight", key: byRule },
    }),
    mailRuleResume: createAvalonRpcCommand(runtime, {
      label: "avalon:mail-rule:resume",
      tag: AVALON_MAIL_RULE_METHODS.resume,
      concurrency: { mode: "singleFlight", key: byRule },
    }),
    mailRuleRemove: createAvalonRpcCommand(runtime, {
      label: "avalon:mail-rule:remove",
      tag: AVALON_MAIL_RULE_METHODS.remove,
      concurrency: { mode: "singleFlight", key: byRule },
    }),
    /** Reads up to 200 headers on the host and calls no model; run on a tap, never on open. */
    mailRulePreview: createAvalonRpcCommand(runtime, {
      label: "avalon:mail-rule:preview",
      tag: AVALON_MAIL_RULE_METHODS.preview,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => ("ruleId" in input ? `${input.orgId}:${input.ruleId}` : input.orgId),
      },
    }),
    mailRuleRunNow: createAvalonRpcCommand(runtime, {
      label: "avalon:mail-rule:run-now",
      tag: AVALON_MAIL_RULE_METHODS.runNow,
      concurrency: { mode: "singleFlight", key: byRule },
    }),
    mailRuleSetLimit: createAvalonRpcCommand(runtime, {
      label: "avalon:mail-rule:set-limit",
      tag: AVALON_MAIL_RULE_METHODS.setLimit,
      concurrency: { mode: "singleFlight", key: byRule },
    }),
    /** Settings' Edit: the same rule with new filters and instruction. */
    mailRuleUpdate: createAvalonRpcCommand(runtime, {
      label: "avalon:mail-rule:update",
      tag: AVALON_MAIL_RULE_METHODS.update,
      concurrency: { mode: "singleFlight", key: byRule },
    }),
  };
}
