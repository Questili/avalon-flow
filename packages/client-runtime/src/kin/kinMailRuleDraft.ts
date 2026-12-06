import {
  KinMailRuleClass,
  type KinAgentId,
  type KinChatId,
  type KinMailRule,
  type KinMailRuleCreateInput,
  type KinMailRuleMatch,
  type KinOrgId,
} from "@t3tools/contracts";
import { mFallback, msg, type M } from "gt-i18n";

import type { AtomCommandResult } from "../state/runtime.ts";
import { kinListSend } from "./kinLists.ts";
import { kinMailRuleLimitDraft } from "./kinMailRules.ts";

/**
 * Settings' New rule form: the same filters, lead, instruction and monthly limit a lead's card
 * proposes. The host checks everything again (shared domain endings, mixed scripts, the lead's
 * chat) and its sentence is shown when it refuses.
 */

export type KinMailRuleKind = typeof KinMailRuleClass.Type;
export const KIN_MAIL_RULE_KINDS: ReadonlyArray<KinMailRuleKind> = KinMailRuleClass.literals;

/** The host's own limits (`KinMailRuleMatch`, `KinMailRuleCreateInput`). */
const MAX_SENDERS = 50;
const MAX_SENDER = 320;
const MAX_PHRASES = 5;
const MAX_WHAT = 2000;

export const KIN_MAIL_RULE_DRAFT = {
  newRule: msg("New rule"),
  title: msg("New mail rule"),
  description: msg(
    "When mail that fits these filters arrives, the lead does what you write here. Its runs post in your chat with that lead.",
  ),
  submit: msg("Turn on"),
  failed: msg("Couldn't turn this rule on."),
  mailbox: msg("Mailbox"),
  mailboxChoose: msg("Choose a mailbox"),
  lead: msg("Lead"),
  leadChoose: msg("Choose a lead"),
  leadHelp: msg("Its runs post in your chat with this lead."),
  noLeads: msg("There's no active lead to run it. Add or restore a lead first."),
  from: msg("From"),
  fromHelp: msg("Sender addresses or domains, separated by commas. Leave it empty for any sender."),
  fromPlaceholder: msg("billing@junipercold.example, junipercold.example"),
  subject: msg("Subject has"),
  subjectHelp: msg(
    "One phrase per line, up to five. Mail fits when its subject has any of them. Leave it empty for any subject.",
  ),
  withFile: msg("Only mail with a file"),
  kinds: msg("Kinds of mail"),
  kindsHelp: msg("Leave them all unticked for any kind of mail."),
  what: msg("What the lead does"),
  whatHelp: msg("Say what to do with each mail that fits, as you would ask in chat."),
  limit: msg("Monthly limit"),
  limitHelp: msg("It runs at most this many times a month, from 1 to 1000."),
  kindNames: {
    reply_to_us: msg("Replies to mail we sent"),
    names_money: msg("Mail that names one of our invoices or quotes"),
    client: msg("Mail from a known contact"),
    known_biller: msg("Mail from a sender whose bill was filed before"),
    automated_notice: msg("Automated notices"),
    automated_file: msg("Automated mail with a file"),
    automated: msg("Newsletters and other automated mail"),
    copied: msg("Mail this mailbox was copied on"),
    unknown_person: msg("Mail from someone Avalon Flow doesn't know yet"),
    other: msg("Mail no other kind fits"),
  } satisfies Record<KinMailRuleKind, string>,
  problems: {
    mailbox: msg("Choose a mailbox."),
    lead: msg("Choose a lead."),
    tooManySenders: msg("Name up to 50 senders."),
    sender: (sender: string) => msg`${{ sender }} isn't an email address or a domain.`,
    tooManyPhrases: msg("Name up to five subject phrases."),
    phrase: msg("Each subject phrase needs 2 to 60 characters."),
    whatEmpty: msg("Say what the lead should do."),
    whatLong: msg("Keep the instruction under 2,000 characters."),
    limit: msg("Enter a whole number from 1 to 1000."),
  },
} as const;

export interface KinMailRuleDraft {
  readonly connectionId: string | null;
  readonly agentId: string | null;
  /** Addresses and domains as typed, separated by commas, spaces or lines. */
  readonly from: string;
  /** One phrase per line. */
  readonly subjectHas: string;
  readonly withFile: boolean;
  /** None ticked means any kind. */
  readonly kinds: ReadonlyArray<KinMailRuleKind>;
  readonly what: string;
  readonly monthlyCap: string;
}

export type KinMailRuleDraftField =
  | "connectionId"
  | "agentId"
  | "from"
  | "subjectHas"
  | "what"
  | "monthlyCap";

export const kinMailRuleEmptyDraft = (connectionId: string | null = null): KinMailRuleDraft => ({
  connectionId,
  agentId: null,
  from: "",
  subjectHas: "",
  withFile: false,
  kinds: [],
  what: "",
  monthlyCap: "30",
});

/** What the form sends once its lead's chat is known. */
export type KinMailRuleDraftInput = Omit<KinMailRuleCreateInput, "chatId" | "tapId">;

const DOMAIN = /^[^\s@.]+(?:\.[^\s@.]+)+$/u;
const ADDRESS = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u;

function sender(text: string): KinMailRuleMatch["from"][number] | null {
  if (text.length > MAX_SENDER) return null;
  if (text.startsWith("@")) {
    const domain = text.slice(1);
    return DOMAIN.test(domain) ? { domain } : null;
  }
  if (ADDRESS.test(text)) return { address: text };
  return DOMAIN.test(text) ? { domain: text } : null;
}

/**
 * The form as the host takes it, or each field's problem. Only the shapes are checked here;
 * the host's own checks answer the rest.
 */
export function kinMailRuleDraftCheck(
  orgId: KinOrgId,
  draft: KinMailRuleDraft,
  resolve: M = mFallback,
):
  | { readonly ok: true; readonly input: KinMailRuleDraftInput }
  | {
      readonly ok: false;
      readonly problems: Readonly<Partial<Record<KinMailRuleDraftField, string>>>;
    } {
  const copy = KIN_MAIL_RULE_DRAFT.problems;
  const problems: Partial<Record<KinMailRuleDraftField, string>> = {};

  const from: Array<KinMailRuleMatch["from"][number]> = [];
  const seen = new Set<string>();
  for (const typed of draft.from.split(/[\s,;]+/u)) {
    if (typed === "") continue;
    const one = sender(typed);
    if (one === null) {
      problems.from = resolve(copy.sender(typed));
      break;
    }
    const key = (one.address ?? `@${one.domain}`).toLowerCase();
    if (!seen.has(key)) from.push(one);
    seen.add(key);
  }
  if (problems.from === undefined && from.length > MAX_SENDERS)
    problems.from = resolve(copy.tooManySenders);

  const subjectHas = [
    ...new Set(
      draft.subjectHas
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== ""),
    ),
  ];
  if (subjectHas.length > MAX_PHRASES) problems.subjectHas = resolve(copy.tooManyPhrases);
  else if (subjectHas.some((phrase) => phrase.length < 2 || phrase.length > 60))
    problems.subjectHas = resolve(copy.phrase);

  const what = draft.what.trim();
  if (what === "") problems.what = resolve(copy.whatEmpty);
  else if (what.length > MAX_WHAT) problems.what = resolve(copy.whatLong);

  const cap = kinMailRuleLimitDraft(draft.monthlyCap);
  if (!cap.ok) problems.monthlyCap = resolve(copy.limit);
  if (draft.connectionId === null) problems.connectionId = resolve(copy.mailbox);
  if (draft.agentId === null) problems.agentId = resolve(copy.lead);

  if (Object.keys(problems).length > 0 || !cap.ok || draft.connectionId === null)
    return { ok: false, problems };
  return {
    ok: true,
    input: {
      orgId,
      connectionId: draft.connectionId,
      agentId: draft.agentId as KinAgentId,
      match: {
        from,
        subjectHas,
        withFile: draft.withFile ? true : null,
        classes:
          draft.kinds.length === 0
            ? null
            : KIN_MAIL_RULE_KINDS.filter((kind) => draft.kinds.includes(kind)),
      },
      what,
      monthlyCap: cap.cap,
    },
  };
}

/**
 * Turn a checked form on: the viewer's own direct chat with the lead (made the first time), then
 * the rule, as a card's tap would. `tapId` stays the same for one form, so a retry after a
 * dropped answer gets the rule already made rather than a second one.
 */
export async function kinMailRuleCreateSend(input: {
  readonly rule: KinMailRuleDraftInput;
  readonly tapId: string;
  readonly online: () => boolean;
  readonly openChat: (chat: {
    readonly orgId: KinOrgId;
    readonly agentId: KinAgentId;
  }) => Promise<AtomCommandResult<{ readonly chatId: KinChatId }, unknown>>;
  readonly create: (
    create: KinMailRuleCreateInput,
  ) => Promise<AtomCommandResult<KinMailRule, unknown>>;
  readonly resolve?: M;
}): Promise<
  | { readonly ok: true; readonly rule: KinMailRule }
  | { readonly ok: false; readonly problem: string }
> {
  const failed = (input.resolve ?? mFallback)(KIN_MAIL_RULE_DRAFT.failed);
  const { rule } = input;
  const chat = await kinListSend({
    online: input.online,
    send: () => input.openChat({ orgId: rule.orgId, agentId: rule.agentId }),
  });
  if (!chat.ok) return { ok: false, problem: chat.problem || failed };
  const made = await kinListSend({
    online: input.online,
    send: () => input.create({ ...rule, chatId: chat.value.chatId, tapId: input.tapId }),
  });
  return made.ok ? { ok: true, rule: made.value } : { ok: false, problem: made.problem || failed };
}
