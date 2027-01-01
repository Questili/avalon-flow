import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { IsoDateTime, AvalonTrimmedText, TrimmedNonEmptyString } from "./baseSchemas.ts";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
} from "./avalonChat.ts";
import { AvalonMailGapCatchUp } from "./avalonMailGap.ts";

const id = TrimmedNonEmptyString.check(Schema.isMaxLength(160));
const sender = TrimmedNonEmptyString.check(Schema.isMaxLength(320));
const phrase = Schema.String.check(Schema.isMinLength(2), Schema.isMaxLength(60));
const cap = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }));
const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const time = Schema.Int;
const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonMailRuleOfferedClass = Schema.Literals([
  "reply_to_us",
  "names_money",
  "client",
  "automated_notice",
  "automated_file",
  "automated",
  "copied",
  "unknown_person",
  "other",
]).annotate({
  message:
    "Choose a supported kind of mail. Mail isn't matched by previous bill senders; filter by sender address or domain instead.",
});

export const AvalonMailRuleClass = Schema.Literals([
  "reply_to_us",
  "names_money",
  "client",
  "known_biller",
  "automated_notice",
  "automated_file",
  "automated",
  "copied",
  "unknown_person",
  "other",
]);

export const AvalonMailRuleMatch = Schema.Struct({
  from: Schema.Array(
    Schema.Union([
      Schema.Struct({ address: sender, domain: Schema.optional(Schema.Never) }),
      Schema.Struct({ domain: sender, address: Schema.optional(Schema.Never) }),
    ]),
  ).check(Schema.isMaxLength(50)),
  subjectHas: Schema.Array(phrase).check(Schema.isMaxLength(5)),
  withFile: Schema.NullOr(Schema.Literal(true)),
  classes: Schema.NullOr(Schema.Array(AvalonMailRuleClass).check(Schema.isMinLength(1))),
});
export type AvalonMailRuleMatch = typeof AvalonMailRuleMatch.Type;
export const AvalonMailRuleOfferedMatch = Schema.Struct({
  from: AvalonMailRuleMatch.fields.from,
  subjectHas: AvalonMailRuleMatch.fields.subjectHas,
  withFile: AvalonMailRuleMatch.fields.withFile,
  classes: Schema.NullOr(Schema.Array(AvalonMailRuleOfferedClass).check(Schema.isMinLength(1))),
});
/** Classes kept decodable so stored rules still load, even though mail is never classified as them. */
export const avalonMailRuleHasRetiredClass = (match: AvalonMailRuleMatch | null): boolean =>
  match?.classes?.includes("known_biller") === true;
/** Whether a rule names any filter at all; one with none fits every mail to its mailbox. */
export const avalonMailRuleHasFilter = (match: AvalonMailRuleMatch): boolean =>
  match.from.length > 0 ||
  match.subjectHas.length > 0 ||
  match.withFile === true ||
  match.classes !== null;
/** A stored rule whose only conditions are retired: without them it would fit every mail. */
export const avalonMailRuleRetiredOnly = (match: AvalonMailRuleMatch | null): boolean =>
  match !== null &&
  avalonMailRuleHasRetiredClass(match) &&
  match.classes?.every((one) => one === "known_biller") === true &&
  !avalonMailRuleHasFilter({ ...match, classes: null });
type AvalonMailRuleSender = AvalonMailRuleMatch["from"][number];

/** A kind of mail in words, as a rule's line and page say it. */
export const AVALON_MAIL_RULE_CLASS_NAMES: Readonly<
  Record<typeof AvalonMailRuleClass.Type, string>
> = {
  reply_to_us: "replies to mail we sent",
  names_money: "mail that names one of our invoices or quotes",
  client: "mail from a known contact",
  known_biller: "mail from a sender whose bill was filed before",
  automated_notice: "automated notices",
  automated_file: "automated mail with a file",
  automated: "newsletters and other automated mail",
  copied: "mail this mailbox was copied on",
  unknown_person: "mail from someone Avalon Flow doesn't know yet",
  other: "mail no other kind fits",
};

/** "a", "a or b", "a, b or c". */
const orList = (items: ReadonlyArray<string>) =>
  items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// RFC 3492 Punycode for one label, so a look-alike domain shows what it really is.
const BASE = 36;
const T_MIN = 1;
const T_MAX = 26;
const SKEW = 38;
const DAMP = 700;
const punyDigit = (d: number) => String.fromCharCode(d < 26 ? 97 + d : 22 + d);
const adapt = (delta: number, points: number, first: boolean) => {
  let next = first ? Math.floor(delta / DAMP) : delta >> 1;
  next += Math.floor(next / points);
  let k = 0;
  while (next > ((BASE - T_MIN) * T_MAX) >> 1) {
    next = Math.floor(next / (BASE - T_MIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - T_MIN + 1) * next) / (next + SKEW));
};
const punyLabel = (label: string) => {
  const points = Array.from(label, (char) => char.codePointAt(0) ?? 0);
  if (points.every((point) => point < 0x80)) return label;
  let out = points
    .filter((point) => point < 0x80)
    .map((point) => String.fromCodePoint(point))
    .join("");
  const basic = out.length;
  if (basic > 0) out += "-";
  let n = 0x80;
  let delta = 0;
  let bias = 72;
  let handled = basic;
  while (handled < points.length) {
    const m = Math.min(...points.filter((point) => point >= n));
    delta += (m - n) * (handled + 1);
    n = m;
    for (const point of points) {
      if (point < n) delta += 1;
      if (point !== n) continue;
      let q = delta;
      for (let k = BASE; ; k += BASE) {
        const t = k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias;
        if (q < t) break;
        out += punyDigit(t + ((q - t) % (BASE - t)));
        q = Math.floor((q - t) / (BASE - t));
      }
      out += punyDigit(q);
      bias = adapt(delta, handled + 1, handled === basic);
      delta = 0;
      handled += 1;
    }
    delta += 1;
    n += 1;
  }
  return `xn--${out}`;
};

/** A domain as the mail system compares it: lower case, each label in punycode. */
export function avalonMailRuleAscii(domain: string): string {
  return domain.trim().normalize("NFC").toLowerCase().split(".").map(punyLabel).join(".");
}

/**
 * One sender filter in words; one whose ASCII spelling differs shows it beside it. `ascii` is the
 * spelling the host sent, when it sent one; otherwise this device works it out.
 */
export function avalonMailRuleSenderWords(sender: AvalonMailRuleSender, ascii?: string): string {
  if (sender.address !== undefined) {
    const at = sender.address.lastIndexOf("@");
    const domain = at === -1 ? "" : sender.address.slice(at + 1);
    if (ascii !== undefined)
      return ascii === sender.address.toLowerCase()
        ? sender.address
        : `${sender.address} (${ascii})`;
    const own = avalonMailRuleAscii(domain);
    return own === domain.toLowerCase() ? sender.address : `${sender.address} (${own})`;
  }
  const spelt = ascii ?? avalonMailRuleAscii(sender.domain);
  return spelt === sender.domain.toLowerCase() ? sender.domain : `${sender.domain} (${spelt})`;
}

const quoted = (phrases: ReadonlyArray<string>) => orList(phrases.map((phrase) => `“${phrase}”`));

/** What a rule matches, in one plain line: "From junipercold.example, with a file". */
export function avalonMailRuleMatchLine(
  match: AvalonMailRuleMatch | null,
  /** The host's ASCII spelling of each From filter, in the same order (a proposal card's). */
  fromAscii?: ReadonlyArray<string>,
): string {
  if (match === null) return "Changed outside Avalon Flow";
  const senders = match.from.map((sender, index) =>
    avalonMailRuleSenderWords(sender, fromAscii?.[index]),
  );
  const parts = [
    ...(senders.length === 0 ? [] : [`From ${orList(senders)}`]),
    ...(match.subjectHas.length === 0 ? [] : [`subject has ${quoted(match.subjectHas)}`]),
    ...(match.withFile === true ? ["with a file"] : []),
    ...(match.classes === null
      ? []
      : [`only ${orList(match.classes.map((one) => AVALON_MAIL_RULE_CLASS_NAMES[one]))}`]),
  ];
  return parts.length === 0 ? "Any mail to this mailbox" : capitalize(parts.join(", "));
}

const mailbox = { orgId: AvalonOrgId, connectionId: id };
const draft = { ...mailbox, match: AvalonMailRuleMatch, monthlyCap: Schema.optional(cap) };
const destination = { agentId: AvalonAgentId, chatId: AvalonChatId, tapId: id };

export const AvalonMailRuleCreateInput = Schema.Struct({
  ...draft,
  ...destination,
  what: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)),
});
export type AvalonMailRuleCreateInput = typeof AvalonMailRuleCreateInput.Type;

export const AVALON_MAIL_RULE_CARD_TYPE = "mail_rule";
export const AVALON_MAIL_RULE_CARD_ACTIONS = ["turn_on", "not_now"] as const;
export const AvalonMailRuleCardState = Schema.Struct({
  mailbox: Schema.Struct({ connectionId: id, label: Schema.String }),
  lead: Schema.Struct({ agentId: AvalonAgentId, name: Schema.String }),
  match: AvalonMailRuleMatch,
  /** ASCII spellings of the From filters, in the same order, for showing internationalized domains. */
  fromAscii: Schema.Array(Schema.String),
  what: AvalonMailRuleCreateInput.fields.what,
  monthlyCap: cap,
  /** False when proposed while the host switched limits off; absent when on, or from before. */
  limitsOn: Schema.optionalKey(Schema.Boolean),
  contentSha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  expiresAt: Schema.Int,
  decision: Schema.Union([
    Schema.Struct({ status: Schema.Literal("proposed") }),
    Schema.Struct({
      status: Schema.Literal("on"),
      ruleId: id,
      removedAt: Schema.optionalKey(IsoDateTime),
      /** Who tapped Turn on, by name at the time; absent on cards answered before it was kept. */
      by: Schema.optionalKey(
        Schema.Struct({
          personId: AvalonPersonId,
          name: AvalonTrimmedText.check(Schema.isMaxLength(200)),
        }),
      ),
    }),
    Schema.Struct({ status: Schema.Literal("dismissed") }),
    // A later proposal for the same filters took its place before either was tapped.
    Schema.Struct({ status: Schema.Literal("replaced") }),
  ]),
});
export type AvalonMailRuleCardState = typeof AvalonMailRuleCardState.Type;

export const AvalonMailRuleRef = Schema.Struct({ orgId: AvalonOrgId, ruleId: id });
export type AvalonMailRuleRef = typeof AvalonMailRuleRef.Type;

export const AvalonMailRuleResumeInput = Schema.Struct({
  ...AvalonMailRuleRef.fields,
  ...destination,
});
export type AvalonMailRuleResumeInput = typeof AvalonMailRuleResumeInput.Type;

export const AvalonMailRuleSetLimitInput = Schema.Struct({
  ...AvalonMailRuleRef.fields,
  monthlyCap: cap,
});
export type AvalonMailRuleSetLimitInput = typeof AvalonMailRuleSetLimitInput.Type;

/** Settings' Edit: new filters and instruction for the same rule, mailbox, lead, chat and limit. */
export const AvalonMailRuleUpdateInput = Schema.Struct({
  ...AvalonMailRuleRef.fields,
  match: AvalonMailRuleMatch,
  what: AvalonMailRuleCreateInput.fields.what,
});
export type AvalonMailRuleUpdateInput = typeof AvalonMailRuleUpdateInput.Type;

export const AvalonMailRulesListInput = Schema.Struct({
  orgId: AvalonOrgId,
  connectionId: Schema.optional(id),
  removed: Schema.optional(Schema.Literal(true)),
});
export type AvalonMailRulesListInput = typeof AvalonMailRulesListInput.Type;

export const AvalonMailRulePreviewInput = Schema.Union([AvalonMailRuleRef, Schema.Struct(draft)]);
export type AvalonMailRulePreviewInput = typeof AvalonMailRulePreviewInput.Type;

export const AvalonMailRule = Schema.Struct({
  ...mailbox,
  ruleId: id,
  /** Null when the stored words or filters no longer hash to what was tapped; such a rule never runs. */
  match: Schema.NullOr(AvalonMailRuleMatch),
  wordingChanged: Schema.Boolean,
  what: AvalonMailRuleCreateInput.fields.what,
  agentId: AvalonAgentId,
  chatId: AvalonChatId,
  saidBy: AvalonPersonId,
  setterName: Schema.String,
  /**
   * Its setter is still on the team but can no longer read its mailbox, so it runs nothing (each
   * match is held `setter_demoted`) until they can again, or someone at owner level resumes it.
   */
  setterDemoted: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Its setter is on the team and reads its mailbox: whoever resumes it, it stays theirs, and only
   * they can move it to another lead. Absent from an older host.
   */
  setterReads: Schema.optionalKey(Schema.Literal(true)),
  /** As `setterDemoted`, for the person who last changed its words (`setter_demoted` too). */
  editorDemoted: Schema.optionalKey(Schema.Literal(true)),
  /** Its mailbox's address while connected, for a reader who can't list connections. */
  mailboxLabel: Schema.optionalKey(Schema.String),
  /** Its mailbox is missing, removed, paused or not active, so this rule can't run or read mail. */
  mailboxUnavailable: Schema.optionalKey(Schema.Literal(true)),
  /** Its lead as the host names it, for a reader who can't list leads (a teammate's own rule). */
  lead: Schema.optionalKey(
    Schema.Struct({ name: Schema.String, retired: Schema.optionalKey(Schema.Literal(true)) }),
  ),
  state: Schema.Literals(["proposed", "on", "paused", "removed"]),
  pausedWhy: Schema.NullOr(Schema.Literals(["person", "left", "mailbox", "agent"])),
  monthlyCap: cap,
  month: Schema.String,
  fired: count,
  atLimit: Schema.Boolean,
  lastWakeAt: Schema.NullOr(time),
  lastRanAt: Schema.optional(IsoDateTime),
  createdAt: time,
  updatedAt: time,
});
export type AvalonMailRule = typeof AvalonMailRule.Type;

const mail = {
  arrivalId: id,
  fromAddress: Schema.NullOr(Schema.String),
  receivedAt: Schema.NullOr(time),
};
export const AvalonMailRuleHoldReason = Schema.Literals([
  "paused",
  "removed",
  "setter_left",
  "mailbox_unavailable",
  "destination_unavailable",
  "setter_demoted",
  "wording_changed",
  "monthly_limit",
  "sender_unverified",
]);
export type AvalonMailRuleHoldReason = typeof AvalonMailRuleHoldReason.Type;
/**
 * What the host records. Released phones decode only `AvalonMailRuleHoldReason`, so a
 * `condition_retired` hold goes out as `wording_changed` with `conditionRetired: true`.
 */
export const AvalonMailRuleStoredHold = Schema.Literals([
  ...AvalonMailRuleHoldReason.literals,
  "condition_retired",
]);
export type AvalonMailRuleStoredHold = typeof AvalonMailRuleStoredHold.Type;

const historyRow = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("mail"),
    ...mail,
    noticedAt: time,
    state: Schema.Literals(["woke", "batched", "held_cap", "held_unverified", "held_paused"]),
    outcome: Schema.NullOr(Schema.Literals(["draft", "task", "filed", "nothing"])),
    manual: Schema.optional(Schema.Literal(true)),
    holdReason: Schema.optional(Schema.NullOr(AvalonMailRuleHoldReason)),
    conditionRetired: Schema.optional(Schema.Literal(true)),
    /** Held at the limit, then the rule was changed so it no longer matches: it won't run. */
    ruleChanged: Schema.optional(Schema.Literal(true)),
    /** In a run too long to name every mail: its agent was told how many more, not this one. */
    countedOnly: Schema.optional(Schema.Literal(true)),
    runOutcome: Schema.optional(
      Schema.NullOr(Schema.Literals(["posted_message", "raised_card", "nothing", "held"])),
    ),
    eventId: Schema.NullOr(id),
    wakeupId: Schema.NullOr(id),
    settledAt: Schema.NullOr(time),
    refs: Schema.NullOr(Schema.Json),
  }),
  Schema.Struct({
    kind: Schema.Literal("gap"),
    arrivalId: id,
    from: time,
    to: time,
    mailbox: Schema.optional(Schema.String),
    catchUp: Schema.optional(AvalonMailGapCatchUp),
  }),
]);
export const AvalonMailRuleHistory = Schema.Struct({ entries: Schema.Array(historyRow) });
export type AvalonMailRuleHistory = typeof AvalonMailRuleHistory.Type;

export const AvalonMailRulePreview = Schema.Struct({
  matches: Schema.Array(
    Schema.Struct({
      ...mail,
      subject: Schema.NullOr(Schema.String),
      state: Schema.Literals(["match", "held_cap", "held_unverified"]),
    }),
  ),
  subjectCheckLimit: Schema.NullOr(Schema.Literal(200)),
  partial: Schema.Boolean,
});
export type AvalonMailRulePreview = typeof AvalonMailRulePreview.Type;

export const AvalonMailRuleRunNow = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("queued"),
    arrivalId: id,
    eventId: id,
    message: Schema.optional(Schema.String),
  }),
  Schema.Struct({ status: Schema.Literal("no_match"), message: Schema.String }),
  Schema.Struct({ status: Schema.Literal("not_yet"), arrivalId: id, message: Schema.String }),
]);
export type AvalonMailRuleRunNow = typeof AvalonMailRuleRunNow.Type;

export const AvalonMailRulesList = Schema.Struct({
  rules: Schema.Array(AvalonMailRule),
  /** False when the host switches limits off: no rule is held at its monthly limit. Absent from an older host. */
  limitsOn: Schema.optional(Schema.Boolean),
});
export type AvalonMailRulesList = typeof AvalonMailRulesList.Type;

export const AvalonMailRuleRpcs = [
  Rpc.make("avalon.mailRules.create", {
    payload: AvalonMailRuleCreateInput,
    success: AvalonMailRule,
    error,
  }),
  Rpc.make("avalon.mailRules.pause", {
    payload: AvalonMailRuleRef,
    success: AvalonMailRule,
    error,
  }),
  Rpc.make("avalon.mailRules.setLimit", {
    payload: AvalonMailRuleSetLimitInput,
    success: AvalonMailRule,
    error,
  }),
  Rpc.make("avalon.mailRules.update", {
    payload: AvalonMailRuleUpdateInput,
    success: AvalonMailRule,
    error,
  }),
  Rpc.make("avalon.mailRules.resume", {
    payload: AvalonMailRuleResumeInput,
    success: AvalonMailRule,
    error,
  }),
  Rpc.make("avalon.mailRules.remove", {
    payload: AvalonMailRuleRef,
    success: AvalonMailRule,
    error,
  }),
  Rpc.make("avalon.mailRules.list", {
    payload: AvalonMailRulesListInput,
    success: AvalonMailRulesList,
    error,
  }),
  Rpc.make("avalon.mailRules.history", {
    payload: AvalonMailRuleRef,
    success: AvalonMailRuleHistory,
    error,
  }),
  Rpc.make("avalon.mailRules.preview", {
    payload: AvalonMailRulePreviewInput,
    success: AvalonMailRulePreview,
    error,
  }),
  Rpc.make("avalon.mailRules.runNow", {
    payload: AvalonMailRuleRef,
    success: AvalonMailRuleRunNow,
    error,
  }),
] as const;

export const AVALON_MAIL_RULE_RPC_SCOPES = {
  "avalon.mailRules.create": AuthAvalonChatScope,
  "avalon.mailRules.pause": AuthAvalonChatScope,
  "avalon.mailRules.setLimit": AuthAvalonChatScope,
  "avalon.mailRules.update": AuthAvalonChatScope,
  "avalon.mailRules.resume": AuthAvalonChatScope,
  "avalon.mailRules.remove": AuthAvalonChatScope,
  "avalon.mailRules.list": AuthAvalonChatScope,
  "avalon.mailRules.history": AuthAvalonChatScope,
  "avalon.mailRules.preview": AuthAvalonChatScope,
  "avalon.mailRules.runNow": AuthAvalonChatScope,
} as const satisfies Record<
  (typeof AvalonMailRuleRpcs)[number]["_tag"],
  typeof AuthAvalonChatScope
>;
