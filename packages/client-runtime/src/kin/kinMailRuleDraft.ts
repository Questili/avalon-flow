import {
  KinMailRuleOfferedClass,
  kinMailRuleHasFilter,
  kinMailRuleRetiredOnly,
  type KinAgentId,
  type KinChatId,
  type KinMailRule,
  type KinMailRuleCreateInput,
  type KinMailRuleMatch,
  type KinMailRuleUpdateInput,
  type KinOrgId,
} from "@t3tools/contracts";
import { mSource, msg, type M } from "gt-i18n";

import type { AtomCommandResult } from "../state/runtime.ts";
import { kinListSend } from "./kinLists.ts";

/**
 * Settings' New rule form: the same filters, lead and instruction a lead's card proposes; the
 * host gives it its default monthly limit. The host checks everything again (shared domain
 * endings, mixed scripts, the lead's chat) and its sentence is shown when it refuses.
 */

/** A company mailbox New rule can put a rule on. */
export interface KinMailRuleMailbox {
  readonly connectionId: string;
  readonly name: string;
}

/**
 * Whether New rule is offered: on a mailbox's own page, or with a company mailbox that is on to
 * choose. The button and the empty list's sentence both ask this, so they agree.
 */
export const kinMailRuleNewOffered = (where: {
  readonly connectionId?: string | undefined;
  readonly mailboxes?: ReadonlyArray<KinMailRuleMailbox> | undefined;
}): boolean => where.connectionId !== undefined || (where.mailboxes ?? []).length > 0;

/** Whether a rule's Edit is offered: as New rule, but its own mailbox must be one to choose. */
export const kinMailRuleEditOffered = (
  rule: { readonly connectionId: string },
  where: Parameters<typeof kinMailRuleNewOffered>[0],
): boolean =>
  where.connectionId !== undefined ||
  (where.mailboxes ?? []).some((one) => one.connectionId === rule.connectionId);

export type KinMailRuleKind = typeof KinMailRuleOfferedClass.Type;
export const KIN_MAIL_RULE_KINDS: ReadonlyArray<KinMailRuleKind> = KinMailRuleOfferedClass.literals;
const OFFERED_KINDS: ReadonlySet<string> = new Set(KIN_MAIL_RULE_KINDS);
const isOfferedKind = (kind: string): kind is KinMailRuleKind => OFFERED_KINDS.has(kind);

/** The host's own limits (`KinMailRuleMatch`, `KinMailRuleCreateInput`). */
const MAX_SENDERS = 50;
const MAX_SENDER = 320;
const MAX_PHRASES = 5;
const MAX_WHAT = 2000;

export const KIN_MAIL_RULE_DRAFT = {
  newRule: msg("New rule"),
  request: msg("Draft a mail rule"),
  requestHelp: msg(
    "The agent receives the mailbox name and your request in your direct chat. Your existing draft stays put. A proposal sends no mail and stays off until an owner confirms it.",
  ),
  requestText: msg("Your request"),
  requestExample: msg(
    "Ask for a rule, for example: Propose a rule to flag invoices from suppliers.",
  ),
  sendRequest: msg("Send request"),
  sent: (name: string) => msg`Request sent. Check your chat with ${{ name }} for the proposal.`,
  connect: msg(
    "Connect or resume a company mailbox in Settings › Connections to draft a mail rule. Personal mailboxes can’t use rules.",
  ),
  cannotSend: msg("This device can’t send a request to an agent."),
  cancel: msg("Cancel"),
  /** An empty Rules list, to someone who has New rule beside it. */
  empty: msg("No rules yet. Make one with New rule, or ask an agent in chat."),
  /** An empty list of every mailbox's rules when no company mailbox is on, so New rule is hidden. */
  emptyNoMailbox: msg(
    "No rules yet. A rule needs a company mailbox that's on; then ask an agent in chat for one.",
  ),
  title: msg("New mail rule"),
  description: msg(
    "When mail that fits these filters arrives, the agent does what you write here. Its runs post in your chat with that agent.",
  ),
  submit: msg("Turn on"),
  failed: msg("Couldn't turn this rule on."),
  edit: msg({ context: "verb, opens a mail rule's form" })`Edit`,
  editTitle: msg("Edit mail rule"),
  editDescription: msg(
    "It keeps its mailbox, agent, chat and history. The new filters and instruction apply to the next mail that fits.",
  ),
  editRow: msg("Change its filters or instruction. Its runs so far stay."),
  editSubmit: msg("Save"),
  editFailed: msg("Couldn't save this rule."),
  mailbox: msg("Mailbox"),
  mailboxChoose: msg("Choose a mailbox"),
  lead: msg("Agent"),
  leadChoose: msg("Choose an agent"),
  leadHelp: msg("Its runs post in your chat with this agent."),
  noLeads: msg("There's no active agent to run it. Add or restore one first."),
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
  /** Edit of a stored rule whose condition the host no longer runs. */
  retired: msg(
    "This rule's condition, mail from a sender whose bill was filed before, isn't supported anymore. Choose a sender, subject phrase, file or kind of mail to replace it.",
  ),
  what: msg("What the agent does"),
  whatHelp: msg("Say what to do with each mail that fits, as you would ask in chat."),
  kindNames: {
    reply_to_us: msg("Replies to mail we sent"),
    names_money: msg("Mail that names one of our invoices or quotes"),
    client: msg("Mail from a known contact"),
    automated_notice: msg("Automated notices"),
    automated_file: msg("Automated mail with a file"),
    automated: msg("Newsletters and other automated mail"),
    copied: msg("Mail this mailbox was copied on"),
    unknown_person: msg("Mail from someone Avalon Flow doesn't know yet"),
    other: msg("Mail no other kind fits"),
  } satisfies Record<KinMailRuleKind, string>,
  problems: {
    mailbox: msg("Choose a mailbox."),
    lead: msg("Choose an agent."),
    tooManySenders: msg("Name up to 50 senders."),
    sender: (sender: string) => msg`${{ sender }} isn't an email address or a domain.`,
    tooManyPhrases: msg("Name up to five subject phrases."),
    phrase: msg("Each subject phrase needs 2 to 60 characters."),
    whatEmpty: msg("Say what the agent should do."),
    whatLong: msg("Keep the instruction under 2,000 characters."),
    retired: msg("Choose a filter to replace the condition that isn't supported anymore."),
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
  /** Edit of a rule whose only condition isn't supported anymore: it needs another filter. */
  readonly retired?: true;
}

export type KinMailRuleDraftField =
  | "connectionId"
  | "agentId"
  | "from"
  | "subjectHas"
  | "kinds"
  | "what";

export const kinMailRuleEmptyDraft = (connectionId: string | null = null): KinMailRuleDraft => ({
  connectionId,
  agentId: null,
  from: "",
  subjectHas: "",
  withFile: false,
  kinds: [],
  what: "",
});

/** The form filled in from a rule, as Edit opens it. */
export const kinMailRuleDraftOf = (rule: KinMailRule): KinMailRuleDraft => ({
  connectionId: rule.connectionId,
  agentId: rule.agentId,
  from: (rule.match?.from ?? []).map((one) => one.address ?? one.domain).join(", "),
  subjectHas: (rule.match?.subjectHas ?? []).join("\n"),
  withFile: rule.match?.withFile === true,
  kinds: (rule.match?.classes ?? []).filter(isOfferedKind),
  what: rule.what,
  ...(kinMailRuleRetiredOnly(rule.match) ? { retired: true as const } : {}),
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
  resolve: M = mSource,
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

  if (draft.connectionId === null) problems.connectionId = resolve(copy.mailbox);
  if (draft.agentId === null) problems.agentId = resolve(copy.lead);

  const classes = KIN_MAIL_RULE_KINDS.filter((kind) => draft.kinds.includes(kind));
  const match = {
    from,
    subjectHas,
    withFile: draft.withFile ? (true as const) : null,
    classes: classes.length === 0 ? null : classes,
  };
  if (draft.retired === true && !kinMailRuleHasFilter(match))
    problems.kinds = resolve(copy.retired);

  if (Object.keys(problems).length > 0 || draft.connectionId === null)
    return { ok: false, problems };
  return {
    ok: true,
    input: {
      orgId,
      connectionId: draft.connectionId,
      agentId: draft.agentId as KinAgentId,
      match,
      what,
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
  const failed = (input.resolve ?? mSource)(KIN_MAIL_RULE_DRAFT.failed);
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

/** Save an edited rule: same id, mailbox, lead and chat; the host checks it as it checks a new one. */
export async function kinMailRuleUpdateSend(input: {
  readonly ruleId: string;
  readonly rule: KinMailRuleDraftInput;
  readonly online: () => boolean;
  readonly update: (
    update: KinMailRuleUpdateInput,
  ) => Promise<AtomCommandResult<KinMailRule, unknown>>;
  readonly resolve?: M;
}): Promise<
  | { readonly ok: true; readonly rule: KinMailRule }
  | { readonly ok: false; readonly problem: string }
> {
  const failed = (input.resolve ?? mSource)(KIN_MAIL_RULE_DRAFT.editFailed);
  const { orgId, match, what } = input.rule;
  const saved = await kinListSend({
    online: input.online,
    send: () => input.update({ orgId, ruleId: input.ruleId, match, what }),
  });
  return saved.ok
    ? { ok: true, rule: saved.value }
    : { ok: false, problem: saved.problem || failed };
}
