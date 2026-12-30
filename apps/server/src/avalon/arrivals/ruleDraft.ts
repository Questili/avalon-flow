import {
  AvalonChatError,
  type AvalonAgentId,
  type AvalonChatId,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import {
  AvalonMailRuleMatch,
  type AvalonMailRuleCreateInput,
} from "@t3tools/contracts/avalonMailRules";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { companyRuleMailbox, directRuleLead, ruleMaker, ruleSetter } from "./ruleAccess.ts";
import { mailRuleContentHash } from "./ruleContent.ts";
import {
  hasHiddenCharacters,
  mailRuleFilter,
  mailRuleMatchProblem,
  mailRulePhrase,
} from "./ruleMatch.ts";

export const DEFAULT_MAIL_RULE_CAP = 30;
export const mailRuleMatchJson = Schema.fromJsonString(AvalonMailRuleMatch);
const encodeMatch = Schema.encodeEffect(mailRuleMatchJson);

export const mailRuleOwnerOnly = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner can manage mail rules.",
});
export const mailRuleReadersOnly = new AvalonChatError({
  reason: "not_allowed",
  message: "Only someone who can read this mailbox can set a mail rule on it.",
});
export const badMailRule = new AvalonChatError({
  reason: "invalid_state",
  message: "Check the sender filters, subject words, instruction and monthly limit.",
});
const noMailbox = new AvalonChatError({
  reason: "invalid_state",
  message: "Choose a connected company mailbox.",
});
const noLead = new AvalonChatError({
  reason: "invalid_state",
  message: "Choose an active agent and your direct chat with that agent.",
});

const matchProblem = {
  retired_class:
    "Mail isn't matched by previous bill senders, so a rule can't use that condition. Filter by sender address or domain instead.",
  public_suffix: "Use a company domain, such as junipercold.example, instead of a public suffix.",
  mixed_scripts: "Use a sender domain whose labels do not mix Latin, Cyrillic or Greek letters.",
  invalid_sender: "Use a valid sender address or domain.",
  invalid_phrase: "Use subject phrases that have 2 to 60 characters after normalization.",
  hidden_characters:
    "Use sender filters and subject phrases without invisible or control characters.",
} as const;

export const prepareMailRule = Effect.fn("AvalonMailRules.prepareDraft")(function* (
  input: Pick<AvalonMailRuleCreateInput, "match" | "what" | "monthlyCap">,
) {
  if (input.what.trim() === "") return yield* badMailRule;
  if (hasHiddenCharacters(input.what))
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "Write the instruction without invisible or control characters.",
    });
  const problem = mailRuleMatchProblem(input.match);
  if (problem !== undefined)
    return yield* new AvalonChatError({ reason: "invalid_state", message: matchProblem[problem] });
  const matchJson = yield* encodeMatch(input.match).pipe(Effect.mapError(() => badMailRule));
  return {
    matchJson,
    contentSha256: mailRuleContentHash(matchJson, input.what),
    monthlyCap: input.monthlyCap ?? DEFAULT_MAIL_RULE_CAP,
  };
});

/** The same filters however they were spelled or ordered: a proposal that changes only the rest replaces the older card. */
export const mailRuleFilterKey = (match: AvalonMailRuleMatch) => {
  const sorted = (values: ReadonlyArray<string>) => [...new Set(values)].toSorted();
  return JSON.stringify({
    from: sorted(match.from.flatMap((sender) => mailRuleFilter(sender).spelling ?? [])),
    subjectHas: sorted(match.subjectHas.map(mailRulePhrase)),
    withFile: match.withFile,
    classes: match.classes === null ? null : sorted(match.classes),
  });
};

export const checkMailRuleOwner = Effect.fn("AvalonMailRules.stillOwner")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  if (!(yield* ruleSetter(orgId, personId))?.owner) return yield* mailRuleOwnerOnly;
});

/** Anyone on the team who reads this company mailbox may set their own rule on it. */
export const checkMailRuleMaker = Effect.fn("AvalonMailRules.mayMake")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  connectionId: string,
) {
  const maker = yield* ruleMaker(orgId, personId, connectionId);
  if (maker?.reads !== true) return yield* mailRuleReadersOnly;
  return maker;
});

export const companyMailRuleMailbox = Effect.fn("AvalonMailRules.draftMailbox")(function* (
  orgId: AvalonOrgId,
  connectionId: string,
) {
  const mailbox = yield* companyRuleMailbox(orgId, connectionId);
  return mailbox ?? (yield* noMailbox);
});

export const mailRuleDirectLead = Effect.fn("AvalonMailRules.draftLead")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  agentId: AvalonAgentId,
  chatId: AvalonChatId,
) {
  const lead = yield* directRuleLead(orgId, personId, agentId, chatId);
  return lead ?? (yield* noLead);
});
