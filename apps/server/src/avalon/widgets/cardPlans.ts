import {
  type AvalonChoiceOutcome,
  AvalonAgentId,
  type AvalonChatId,
  AvalonMessageId,
  type AvalonOrgId,
  AvalonPersonId,
  type AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { AvalonEngineFeedPlan } from "@t3tools/contracts/avalonEngineFeeds";
import {
  AvalonEngineTriggerAction,
  AvalonEngineTriggerWhen,
} from "@t3tools/contracts/avalonEngineTriggers";
import { AvalonHandoverThing } from "@t3tools/contracts/avalonHandovers";
import { AvalonLeadCreateInput } from "@t3tools/contracts/avalonLead";
import { AvalonMailRuleCardState } from "@t3tools/contracts/avalonMailRules";
import { AvalonDay } from "@t3tools/contracts/avalonMoney";
import { AvalonPeopleUpdateProfileInput } from "@t3tools/contracts/avalonPeople";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import { PrintLook } from "../spaceEngine/prints/look.ts";
import { ChangedLine } from "../work/companyFacts.ts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { SealedOwnPlan } from "../spaceEngine/feeds/ownPlanSealed.ts";

/** A connection's Confirm card: sealed only by the host, owner level without being money. */
const MAIL_ACTIONS = {
  "mail.read": "mail_read",
  "mail.send": "mail_send",
  "mail.cancel": "mail_cancel",
} as const;

/**
 * The actions on cards Avalon asks for itself. Only the host seals them, from the card's own record,
 * and none carries a draw, so no agent's ask can carry one.
 */
export const AVALON_CARD_ACTIONS = {
  "bills.sender": "bill_sender",
  "bills.duplicate": "bill_duplicate",
  "people.leaver": "leaver",
  "people.handover": "handover",
  "connections.reach": "service_reach",
  "relay.send": "relay_send",
  "files.filing": "filing",
  "space.which": "space_which",
  "space.open": "space_open",
  "company.change": "company_change",
} as const;

/**
 * The action catalogue's name index (`actionCatalogue.ts`): every name a button may carry, and the
 * one plan kind it runs. The catalogue holds exactly these names; nothing else can be tapped.
 */
export const ASK_ACTIONS = {
  ...AVALON_CARD_ACTIONS,
  ...MAIL_ACTIONS,
  "space.act": "space_act",
  "space.build": "space_build",
} as const;
export type ActionName = keyof typeof ASK_ACTIONS;

export const CARD_HANDOVERS = {
  bill_duplicate: "books",
  bill_sender: "books",
  leaver: "people",
  connection_note_apply: "connections",
  connection_note_keep: "connections",
  filing: "files",
} as const satisfies Partial<Record<CardPlan["kind"], AvalonHandoverThing>>;

/** Only a card whose sealed actions all require the same handover can go to its holders. */
export const cardHandover = (plans: ReadonlyArray<CardPlan>) => {
  const first = plans[0];
  if (first === undefined || !Object.hasOwn(CARD_HANDOVERS, first.kind)) return undefined;
  const byKind: Partial<Record<CardPlan["kind"], AvalonHandoverThing>> = CARD_HANDOVERS;
  const thing = byKind[first.kind];
  return plans.every((plan) => byKind[plan.kind] === thing) ? thing : undefined;
};

/** Plans that move or record company money: always asked privately of an owner-level decider. */
export const isMoneyAskPlan = (plan: CardPlan) => plan.kind === "bill_duplicate";

/** Plans that send or cancel outbound mail: always asked privately of the decider. */
export const isMailAskPlan = (plan: CardPlan) =>
  plan.kind === "mail_send" || plan.kind === "mail_cancel";

/** Whose subscriptions a card lists, read from that person's own mail: it is theirs alone. */
export const ownPlanPerson = (plans: ReadonlyArray<CardPlan>) =>
  plans.flatMap((plan) =>
    plan.kind === "space_manage" && plan.change.do === "take_subscriptions"
      ? [plan.change.plan.own]
      : [],
  )[0];

const stalePlan = Symbol("staleCardPlan");
/** An outcome that says the card's record changed since it was made. */
export const markStalePlan = (outcome: AvalonChoiceOutcome) => ({
  ...outcome,
  [stalePlan]: true,
});
export const isStalePlan = (outcome: AvalonChoiceOutcome) => stalePlan in outcome;

/**
 * Who drew a card's action: the lead, its turn, and the people it acted for then. `owner` turns
 * act for owner-level people; `team` turns for teammates, `askers` being the ones who asked.
 */
export const CardDraw = Schema.Struct({
  agentId: Schema.String,
  wakeupId: Schema.String,
  ceiling: Schema.Literals(["owner", "team"]),
  people: Schema.Array(Schema.String),
  askers: Schema.Array(Schema.String),
});
export type CardDraw = typeof CardDraw.Type;
/**
 * What a connection's Confirm card does on a tap: send, or drop, the one proposal in
 * `avalon_connection_asks` it names. Sealed by the host when it posts the card, never by an agent.
 */
const MailPlan = Schema.Struct({
  kind: Schema.Literals(["mail_send", "mail_cancel", "mail_read"]),
  connectionAskId: Schema.String,
  connectionCall: Schema.optionalKey(Schema.Literal(true)),
});
export type MailPlan = typeof MailPlan.Type;
/** A connection's Confirm or Cancel: Avalon's own, never drawn by an agent. */
export const isMailPlan = (plan: { readonly kind: string }): plan is MailPlan =>
  plan.kind === "mail_send" || plan.kind === "mail_cancel" || plan.kind === "mail_read";
const MailRulePlan = Schema.Struct({
  kind: Schema.Literal("mail_rule"),
  personId: AvalonPersonId,
  shown: Schema.Struct({
    mailbox: AvalonMailRuleCardState.fields.mailbox,
    lead: AvalonMailRuleCardState.fields.lead,
    contentSha256: AvalonMailRuleCardState.fields.contentSha256,
    monthlyCap: AvalonMailRuleCardState.fields.monthlyCap,
    expiresAt: AvalonMailRuleCardState.fields.expiresAt,
  }),
});
export type MailRulePlan = typeof MailRulePlan.Type;

const DuplicateBillPlan = Schema.Struct({
  kind: Schema.Literal("bill_duplicate"),
  hash: Schema.String,
  signature: Schema.String,
  keep: Schema.Literals(["existing", "both", "new"]),
  suggested: Schema.optionalKey(Schema.Boolean),
  /** The card said that keeping the other bill marks it paid on this day. */
  paidOn: Schema.optionalKey(Schema.String),
});
export type DuplicateBillPlan = typeof DuplicateBillPlan.Type;

const BillSenderPlan = Schema.Struct({
  kind: Schema.Literal("bill_sender"),
  address: Schema.String,
  state: Schema.Literals(["approved", "declined"]),
});
export type BillSenderPlan = typeof BillSenderPlan.Type;
/**
 * On Avalon's note that the asker took a question's answer from its person's words: Undo opens the
 * question again, Keep leaves it. Bound to that one answer by when it closed. Never drawn.
 */
const AnsweredPlan = Schema.Struct({
  kind: Schema.Literals(["undo_answer", "keep_answer"]),
  questionId: Schema.String,
  agentId: Schema.String,
  answer: Schema.NullOr(Schema.String),
  closedAt: Schema.Number,
});
export type AnsweredPlan = typeof AnsweredPlan.Type;
/**
 * Avalon's own card when someone who looked after clients left (`people/leaver.ts`): give it all to
 * one person, or leave it as it is. Bound to that removal by its instant. Never drawn by an agent.
 */
const LeaverPlan = Schema.Struct({
  kind: Schema.Literal("leaver"),
  personId: Schema.String,
  personName: Schema.String,
  removedAt: Schema.Number,
  /** Who takes it all; null is "Leave them as they are". */
  to: Schema.NullOr(Schema.Struct({ personId: Schema.String, name: Schema.String })),
});
export type LeaverPlan = typeof LeaverPlan.Type;
/**
 * Avalon's own card for handing a teammate one of the owner's things, or taking it back
 * (`people/handoverTool.ts`): the owner level's tap applies it once. Never drawn by an agent.
 */
const HandoverPlan = Schema.Struct({
  kind: Schema.Literal("handover"),
  give: Schema.Boolean,
  personId: Schema.String,
  personName: Schema.String,
  thing: AvalonHandoverThing,
  scope: Schema.optionalKey(Schema.String),
  /** The thing as the card names it, such as a shared mailbox's own name. */
  thingName: Schema.String,
});
export type HandoverPlan = typeof HandoverPlan.Type;
/** Opens a connected service to every teammate, or closes it: the owner level's tap, once. */
const ServiceReachPlan = Schema.Struct({
  kind: Schema.Literal("service_reach"),
  open: Schema.Boolean,
  connectionId: Schema.String,
  service: Schema.String,
});
export type ServiceReachPlan = typeof ServiceReachPlan.Type;

/**
 * Avalon's own card for an `avalon_relay` a turn wrote after reading outside text (`lead/relayCard.ts`):
 * the exact words go to `to` on the asking person's tap, or not at all. Never drawn by an agent.
 */
const HeldRelay = Schema.Struct({
  kind: Schema.Literal("relay_send"),
  send: Schema.Boolean,
  agentId: Schema.String,
  wakeupId: Schema.String,
  /** Who may tap it: the person the turn acted for, or the owner level when it was nobody's. */
  asker: Schema.NullOr(Schema.String),
  to: Schema.Struct({ personId: Schema.String, name: Schema.String }),
  chatId: Schema.String,
  messageId: Schema.String,
  body: Schema.String,
  relay: Schema.Struct({
    personId: Schema.optionalKey(Schema.String),
    personName: Schema.optionalKey(Schema.String),
    afterReading: Schema.optionalKey(Schema.String),
  }),
  sourceChatId: Schema.optionalKey(Schema.String),
  /** A teammate's request passed on: the recipient's answer is awaited, as a sent one's is. */
  waits: Schema.optionalKey(Schema.Literal(true)),
  /** Leave for the owner's next check-in on tap instead of posting immediately (`Handoff.ts`). */
  checkIn: Schema.optionalKey(
    Schema.Struct({
      at: Schema.Number,
      when: Schema.String,
    }),
  ),
});
const RelayPlan = Schema.Struct({
  ...HeldRelay.fields,
  /** The same turn's messages to others, on the same card: one tap sends them all. */
  also: Schema.optionalKey(
    Schema.Array(
      HeldRelay.mapFields(
        Struct.pick(["to", "chatId", "messageId", "body", "relay", "waits", "checkIn"]),
      ),
    ),
  ),
});
export type RelayPlan = typeof RelayPlan.Type;
const QuietPlan = Schema.Struct({
  kind: Schema.Literals(["quiet_keep", "quiet_stop"]),
  wakeupId: Schema.String,
  agentId: Schema.String,
  askers: Schema.Array(Schema.String),
  ask: Schema.Literals([1, 2]),
});
export type QuietPlan = typeof QuietPlan.Type;
export const isQuiet = Schema.is(QuietPlan);
/**
 * An agent's change to a character, held because its turn read outside text (`docs.ts`): Apply
 * writes `body` as the tapper's own change while the doc is still at `baseVersion`. Never drawn.
 * With `forPerson`, it is that person's own instructions for agent `recordId` instead
 * (`agentInstructions.ts`), `baseVersion` their `updatedAt` (0 for none), and only they apply it.
 */
const CharacterPlan = Schema.Struct({
  kind: Schema.Literals(["character_apply", "character_keep"]),
  recordId: Schema.String,
  key: Schema.String,
  name: Schema.String,
  baseVersion: Schema.Number,
  body: Schema.String,
  forPerson: Schema.optional(Schema.String),
});
export type CharacterPlan = typeof CharacterPlan.Type;
export const isCharacterPlan = Schema.is(CharacterPlan);
/**
 * A person's profile edit or away date, held after outside text (`peopleUpdate.ts`, `awaySet.ts`):
 * Apply writes on that person's tap, or on `asker`'s (still owner-level) tap for edits to someone
 * else's profile, while `profile_updated_at` (or their leave when `baseAway` is set) still matches.
 */
const ProfilePlan = Schema.Struct({
  kind: Schema.Literals(["profile_apply", "profile_keep"]),
  personId: AvalonPersonId,
  asker: Schema.optionalKey(AvalonPersonId),
  name: Schema.String,
  slot: Schema.Literals(["profile", "away"]),
  baseUpdatedAt: Schema.NullOr(Schema.Number),
  baseAway: Schema.optionalKey(Schema.NullOr(Schema.String)),
  baseAwayFrom: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The agent they told of their leave: its owner hears of it once Apply is tapped. */
  toldTo: Schema.optionalKey(AvalonAgentId),
  patch: Schema.Struct({
    displayName: Schema.optionalKey(AvalonPeopleUpdateProfileInput.fields.displayName),
    roleTags: Schema.optionalKey(AvalonPeopleUpdateProfileInput.fields.roleTags),
    skills: Schema.optionalKey(AvalonPeopleUpdateProfileInput.fields.skills),
    timeZone: Schema.optionalKey(AvalonPeopleUpdateProfileInput.fields.timeZone),
    workHours: Schema.optionalKey(AvalonPeopleUpdateProfileInput.fields.workHours),
    talkStyle: Schema.optionalKey(AvalonPeopleUpdateProfileInput.fields.talkStyle),
    awayUntil: Schema.optionalKey(Schema.NullOr(AvalonDay)),
    awayFrom: Schema.optionalKey(Schema.NullOr(AvalonDay)),
  }),
  summary: Schema.String,
});
export type ProfilePlan = typeof ProfilePlan.Type;
export const isProfilePlan = Schema.is(ProfilePlan);
/**
 * A connection's note change, held after outside text (`ConnectionsService.ts`): Apply writes the
 * exact note on an owner's or Connections holder's tap while `updated_at` matches `baseUpdatedAt`.
 */
const ConnectionNotePlan = Schema.Struct({
  kind: Schema.Literals(["connection_note_apply", "connection_note_keep"]),
  connectionId: Schema.String,
  label: Schema.String,
  before: Schema.NullOr(Schema.String),
  note: Schema.NullOr(Schema.String),
  baseUpdatedAt: Schema.Number,
});
export type ConnectionNotePlan = typeof ConnectionNotePlan.Type;
export const isConnectionNotePlan = Schema.is(ConnectionNotePlan);
const FilingPlan = Schema.Struct({
  kind: Schema.Literal("filing"),
  apply: Schema.Boolean,
  wakeupId: Schema.String,
  agentId: Schema.String,
  people: Schema.Array(AvalonPersonId),
  seal: Schema.String,
  changes: Schema.Array(
    Schema.Union([
      Schema.Struct({
        op: Schema.Literal("make"),
        id: Schema.String,
        parentId: Schema.String,
        name: Schema.String,
      }),
      Schema.Struct({ op: Schema.Literal("rename"), id: Schema.String, name: Schema.String }),
      Schema.Struct({ op: Schema.Literal("move"), id: Schema.String, toId: Schema.String }),
      Schema.Struct({ op: Schema.Literal("trash"), id: Schema.String }),
      Schema.Struct({ op: Schema.Literal("restore"), id: Schema.String }),
    ]),
  ),
});
export type FilingPlan = typeof FilingPlan.Type;
/**
 * A post a turn private to `personId` (it read their own mailbox) would make in `chatId`, where
 * others read: only their tap on Send posts it (`privateShare.ts`).
 */
const PrivateSharePlan = Schema.Struct({
  kind: Schema.Literals(["private_send", "private_keep"]),
  personId: Schema.String,
  agentId: Schema.String,
  agentName: Schema.String,
  toName: Schema.String,
  chatId: Schema.String,
  text: Schema.String,
  afterReading: Schema.optional(Schema.String),
  /** Held after outside text, not a mailbox: an owner-level tapper needn't be in the chat. */
  afterOutside: Schema.optionalKey(Schema.Literal(true)),
});
export type PrivateSharePlan = typeof PrivateSharePlan.Type;
export const isPrivateShare = Schema.is(PrivateSharePlan);
/**
 * A mail rule's held mail (`arrivals/ruleHeldCard.ts`): mail whose sender check failed, or mail
 * past the rule's monthly limit for `month`. Run lets it run; Keep leaves it held.
 */
const RuleHeldPlan = Schema.Struct({
  kind: Schema.Literals(["rule_held_run", "rule_held_keep"]),
  ruleId: Schema.String,
  why: Schema.Literals(["sender_failed", "monthly_limit"]),
  month: Schema.NullOr(Schema.String),
  label: Schema.String,
  /** The newest hold the card told of: Run releases mail held up to then, not after. */
  heldThrough: Schema.NullOr(Schema.Number),
});
export type RuleHeldPlan = typeof RuleHeldPlan.Type;
export const isRuleHeld = Schema.is(RuleHeldPlan);
const SpaceActRaw = Schema.Union([
  Schema.String,
  Schema.Number,
  Schema.Boolean,
  Schema.Null,
  Schema.Array(Schema.String),
  Schema.Record(Schema.String, Schema.Number),
]);
const SpaceActValues = Schema.Record(
  Schema.String,
  Schema.NullOr(
    Schema.Union([Schema.String, Schema.Number, Schema.Boolean, Schema.Array(Schema.String)]),
  ),
);
export const SpaceActCmd = Schema.Union([
  Schema.Struct({
    do: Schema.Literal("add"),
    kind: Schema.String,
    as: Schema.optionalKey(Schema.String),
    with: SpaceActValues,
    notSameAs: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
  Schema.Struct({
    do: Schema.Literal("edit"),
    id: Schema.String,
    rev: Schema.optionalKey(Schema.Number),
    with: SpaceActValues,
  }),
  Schema.Struct({
    do: Schema.Literal("move"),
    id: Schema.String,
    rev: Schema.optionalKey(Schema.Number),
    by: Schema.String,
    with: Schema.optionalKey(SpaceActValues),
  }),
  Schema.Struct({
    do: Schema.Literal("reverse"),
    id: Schema.String,
  }),
]);
export type SpaceActCmd = typeof SpaceActCmd.Type;
const SpaceActSealedSpace = Schema.Struct({
  space: Schema.String,
  name: Schema.String,
  version: Schema.Number,
});
const SpaceActSealedRecord = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  rev: Schema.Number,
  title: Schema.String,
  stage: Schema.NullOr(Schema.String),
  target: Schema.Boolean,
  cells: Schema.Record(Schema.String, SpaceActRaw),
});
/** A file from the agent's chat: the commands name it by `key`, and the tap files it. */
export const SpaceActFile = Schema.Struct({
  key: Schema.String,
  attachment: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
});
export type SpaceActFile = typeof SpaceActFile.Type;
/**
 * The amounts on a card made for one person in their own chat, each by its field, and every text
 * that says one with the same text without it (`spaceEngine/service/ownAmounts.ts`).
 */
export const OwnAmounts = Schema.Struct({
  person: Schema.String,
  amounts: Schema.Array(
    Schema.Struct({
      kind: Schema.String,
      field: Schema.String,
      /** The record it is on, once there is one. */
      id: Schema.optionalKey(Schema.String),
      /** They gave it themselves on this card, doing these. */
      set: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
  said: Schema.Array(Schema.Struct({ text: Schema.String, words: Schema.String })),
});
export type OwnAmounts = typeof OwnAmounts.Type;
/**
 * One general sealed proposal for any act or batch of acts in any Space: covers the exact commands,
 * every touched or referenced record's version and visible snapshot, and every touched Space's version.
 */
export const SpaceActPlan = Schema.Struct({
  kind: Schema.Literal("space_act"),
  commands: Schema.Array(SpaceActCmd).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  spaces: Schema.Array(SpaceActSealedSpace),
  definition: Schema.Number,
  revs: Schema.Array(SpaceActSealedRecord),
  files: Schema.optionalKey(Schema.Array(SpaceActFile)),
  /** Its tap wakes the agent, which has more to do once this is saved. */
  more: Schema.optionalKey(Schema.Literal(true)),
  button: Schema.String,
  line: Schema.String,
  /** What the card says once it is done. */
  did: Schema.optionalKey(Schema.Struct({ title: Schema.String, text: Schema.String })),
  own: Schema.optionalKey(OwnAmounts),
  agentName: Schema.String,
  draw: CardDraw,
});
export type SpaceActPlan = typeof SpaceActPlan.Type;

/**
 * An owner's yes to a change an agent asked them for: the turn the tap wakes may draft these new
 * parts of this Space and nothing else (`spaceEngine/build/askedBuild.ts`). It changes nothing live.
 */
const SpaceBuildPlan = Schema.Struct({
  kind: Schema.Literal("space_build"),
  space: Schema.String,
  places: Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
  button: Schema.String,
  line: Schema.String,
  draw: CardDraw,
});
export type SpaceBuildPlan = typeof SpaceBuildPlan.Type;

const SpaceWhichAdd = Schema.Struct({
  do: Schema.Literal("add"),
  kind: Schema.String,
  with: Schema.Record(
    Schema.String,
    Schema.Union([
      // An amount as the mail gave it: the Space refuses it on a record in another currency.
      Schema.Struct({ minor: Schema.Number, currency: Schema.String }),
      ...SpaceActRaw.members,
    ]),
  ),
});
export type SpaceWhichAdd = typeof SpaceWhichAdd.Type;
export const sealWhichAdd = Schema.decodeUnknownOption(SpaceWhichAdd);
/**
 * Avalon's own card on a mail that says everything about its new record but which one it belongs to
 * (`spaceEngine/feeds/which.ts`): add it to this one, or, with no command, to none of those shown.
 */
const SpaceWhichPlan = Schema.Struct({
  kind: Schema.Literal("space_which"),
  feedId: Schema.String,
  itemId: Schema.String,
  spaceName: Schema.String,
  title: Schema.String,
  line: Schema.String,
  command: Schema.NullOr(SpaceWhichAdd),
  /** Where the mail's words came from, kept with the record as the feed would have. */
  outside: Schema.String,
});
export type SpaceWhichPlan = typeof SpaceWhichPlan.Type;

/**
 * A teammate's ask to open a Space (`spaceEngine/build/askToOpen.ts`): an owner's tap gives these
 * roles, or leaves it closed. Never drawn by an agent.
 */
const SpaceOpenPlan = Schema.Struct({
  kind: Schema.Literal("space_open"),
  open: Schema.Boolean,
  space: Schema.String,
  spaceName: Schema.String,
  personId: Schema.String,
  personName: Schema.String,
  gives: Schema.Array(
    Schema.Struct({ space: Schema.String, version: Schema.Number, role: Schema.String }),
  ),
  /** The role an owner chooses here, where it wasn't clear which a teammate gets. */
  as: Schema.optionalKey(Schema.String),
  /** What those roles give, as the card said it, and exactly (`grantsMark`): a tap gives only that. */
  says: Schema.String,
  mark: Schema.String,
});
export type SpaceOpenPlan = typeof SpaceOpenPlan.Type;

/**
 * A change to how the company is set up that waits for a tap (`work/companyChange.ts`): saved only
 * while each value is still what the card said it was. Never drawn by an agent.
 */
const CompanyChangePlan = Schema.Struct({
  kind: Schema.Literal("company_change"),
  apply: Schema.Boolean,
  /** The teammate or agent who asked. */
  by: Schema.String,
  byName: Schema.String,
  lines: Schema.Array(ChangedLine),
  /** Its agent waits for the answer, so the tap wakes it. */
  more: Schema.optionalKey(Schema.Literal(true)),
});
export type CompanyChangePlan = typeof CompanyChangePlan.Type;

/** Rows an agent checked, to add in one tap (`spaceEngine/build/importCard.ts`). */
const ImportPlan = Schema.Struct({
  kind: Schema.Literal("space_import"),
  /** Where the rows are kept. */
  ask: Schema.String,
  /** What they came to when the card was made: a tap that comes to anything else adds nothing. */
  fingerprint: Schema.String,
  /** The imports to take back, newest first, instead of adding any. */
  undo: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Records added since that go with them. */
  also: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Its agent has more to do once they are in, so the tap wakes it. */
  more: Schema.optionalKey(Schema.Literal(true)),
  own: Schema.optionalKey(OwnAmounts),
});
export type ImportPlan = typeof ImportPlan.Type;

/**
 * What a person asked for in a turn that had read outside text (`askedCard.ts`): only their tap
 * runs `does`, as them, and the card then says `says`. Never drawn by an agent.
 */
const AskedPlan = Schema.Struct({
  kind: Schema.Literal("asked"),
  go: Schema.Boolean,
  personId: AvalonPersonId,
  subject: Schema.String,
  does: Schema.Union([
    /** A schedule saved without starting, and the one it takes the place of. */
    Schema.Struct({
      do: Schema.Literal("start"),
      itemId: Schema.String,
      replaces: Schema.optionalKey(Schema.String),
    }),
    /** A follow-up saved with its outside mark: Yes clears the mark and stops the one it replaces, No stops it. */
    Schema.Struct({
      do: Schema.Literal("remind"),
      itemId: Schema.String,
      replaces: Schema.optionalKey(Schema.String),
    }),
    Schema.Struct({
      do: Schema.Literal("schedule"),
      itemId: Schema.String,
      action: Schema.Literals(["pause", "resume", "runNow"]),
    }),
    Schema.Struct({
      do: Schema.Literal("watch_add"),
      watch: Schema.Struct({
        space: Schema.String,
        when: AvalonEngineTriggerWhen,
        action: AvalonEngineTriggerAction,
      }),
      sourceEvent: Schema.String,
    }),
    Schema.Struct({
      do: Schema.Literal("watch"),
      triggerId: Schema.String,
      action: Schema.Literals(["pause", "resume", "remove"]),
    }),
    Schema.Struct({
      do: Schema.Literal("hold"),
      recordKey: Schema.String,
      set: Schema.Boolean,
      until: Schema.NullOr(Schema.Number),
      note: Schema.NullOr(Schema.String),
    }),
    Schema.Struct({
      do: Schema.Literal("hold"),
      factKey: Schema.String,
      set: Schema.Boolean,
      until: Schema.NullOr(Schema.Number),
      note: Schema.NullOr(Schema.String),
    }),
  ]),
  says: Schema.Struct({ title: Schema.String, text: Schema.String }),
});
export type AskedPlan = typeof AskedPlan.Type;

/** How a kind's printed pages look, as its preview showed them (`spaceEngine/prints/offerLook.ts`). */
const PrintLookPlan = Schema.Struct({
  kind: Schema.Literal("print_look"),
  of: Schema.String,
  look: PrintLook,
});
export type PrintLookPlan = typeof PrintLookPlan.Type;

export const CardPlan = Schema.Union([
  RuleHeldPlan,
  AskedPlan,
  FilingPlan,
  Schema.Struct({
    kind: Schema.Literal("agent_create"),
    request: Schema.String,
    name: AvalonLeadCreateInput.fields.name,
    domain: AvalonLeadCreateInput.fields.domain,
    charter: AvalonLeadCreateInput.fields.charter,
    create: Schema.Boolean,
    // With these, the card changes that agent's model instead of creating one.
    agentId: Schema.optional(Schema.String),
    model: Schema.optional(ModelSelection),
    /** Its agent has more to do once this is made, so the tap wakes it. */
    more: Schema.optionalKey(Schema.Literal(true)),
  }),
  Schema.Struct({
    kind: Schema.Literal("space_publish"),
    draftId: Schema.String,
    checkId: Schema.String,
    /** Its agent has more to do once it is live, so the tap wakes it. */
    more: Schema.optionalKey(Schema.Literal(true)),
  }),
  ImportPlan,
  Schema.Struct({
    kind: Schema.Literal("space_manage"),
    space: Schema.String,
    version: Schema.Number,
    change: Schema.Union([
      Schema.Struct({
        do: Schema.Literals(["give_role", "take_role"]),
        role: Schema.String,
        /** Null for everyone on the team. */
        person: Schema.NullOr(Schema.String),
        /** Roles of other Spaces the same tap gives. */
        beside: Schema.optional(
          Schema.Array(
            Schema.Struct({
              space: Schema.String,
              version: Schema.Number,
              role: Schema.String,
            }),
          ),
        ),
      }),
      Schema.Struct({ do: Schema.Literal("move_into"), into: Schema.String }),
      Schema.Struct({
        do: Schema.Literals(["take_out", "pause", "resume", "archive", "bring_back"]),
      }),
      /** One sender's mail becomes records, by exactly this plan (`spaceEngine/feeds/mailCard.ts`). */
      Schema.Struct({
        do: Schema.Literal("take_mail"),
        plan: AvalonEngineFeedPlan,
        /** How that mail was read when the card was made. */
        over: Schema.NullOr(
          Schema.Struct({ feedId: Schema.String, mark: Schema.String, state: Schema.String }),
        ),
        /** Whose own mailbox it reads. */
        own: Schema.optional(Schema.String),
      }),
      /** All of one person's subscriptions, with their old payments (`spaceEngine/feeds/ownPlan.ts`). */
      Schema.Struct({ do: Schema.Literal("take_subscriptions"), plan: SealedOwnPlan }),
    ]),
  }),
  PrintLookPlan,
  SpaceActPlan,
  SpaceBuildPlan,
  SpaceWhichPlan,
  SpaceOpenPlan,
  CompanyChangePlan,
  MailRulePlan,
  BillSenderPlan,
  DuplicateBillPlan,
  AnsweredPlan,
  LeaverPlan,
  HandoverPlan,
  ServiceReachPlan,
  RelayPlan,
  QuietPlan,
  CharacterPlan,
  ProfilePlan,
  ConnectionNotePlan,
  PrivateSharePlan,
  MailPlan,
]);
export type CardPlan = typeof CardPlan.Type;
const PlanJson = Schema.fromJsonString(CardPlan);
const encodePlan = Schema.encodeEffect(PlanJson);
const decodePlan = Schema.decodeUnknownOption(PlanJson);

/** One pending decision per subject and chat. Compare the sealed plan, not its shortened preview. */
export const openHeldCards = Effect.fn("AvalonCardPlans.openHeldCards")(function* (
  orgId: AvalonOrgId,
  plan: CharacterPlan | ProfilePlan | ConnectionNotePlan | AskedPlan,
) {
  const sql = yield* SqlClient.SqlClient;
  const subject =
    "does" in plan
      ? sql`json_extract(p.plan_json, '$.kind') = 'asked'
        AND json_extract(p.plan_json, '$.personId') = ${plan.personId}
        AND json_extract(p.plan_json, '$.subject') = ${plan.subject}`
      : "connectionId" in plan
        ? sql`json_extract(p.plan_json, '$.kind') = 'connection_note_apply'
        AND json_extract(p.plan_json, '$.connectionId') = ${plan.connectionId}`
        : "slot" in plan
          ? sql`json_extract(p.plan_json, '$.kind') = 'profile_apply'
        AND json_extract(p.plan_json, '$.personId') = ${plan.personId}
        AND json_extract(p.plan_json, '$.slot') = ${plan.slot}`
          : sql`json_extract(p.plan_json, '$.kind') = 'character_apply'
        AND json_extract(p.plan_json, '$.recordId') = ${plan.recordId}
        AND json_extract(p.plan_json, '$.forPerson') IS ${plan.forPerson ?? null}`;
  return yield* sql<{ widgetId: AvalonWidgetId; chatId: AvalonChatId; same: number }>`SELECT
      w.widget_id AS "widgetId", w.chat_id AS "chatId",
      p.plan_json = ${yield* encodePlan(plan).pipe(Effect.orDie)} AS same
    FROM avalon_widgets w
    JOIN avalon_card_plans p ON p.org_id = w.org_id AND p.widget_id = w.widget_id
      AND p.chat_id = w.chat_id AND p.option_id = 'option-1'
    WHERE w.org_id = ${orgId} AND w.closed_at IS NULL AND ${subject} ORDER BY w.widget_id`;
});
export const isAnswered = (plan: CardPlan): plan is AnsweredPlan =>
  plan.kind === "undo_answer" || plan.kind === "keep_answer";

/** Seals a drawn card's plans, in the card's own transaction; a retried draw keeps the first. */
export const sealPlans = Effect.fn("AvalonCardPlans.seal")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  readonly widgetId: AvalonWidgetId;
  readonly plans: ReadonlyArray<{ readonly optionId: string; readonly plan: CardPlan }>;
  readonly now: number;
  /** The same card posted again: its plan is taken as it is now, unless it was tapped already. */
  readonly again?: true;
}) {
  const sql = yield* SqlClient.SqlClient;
  for (const one of input.plans) {
    const json = yield* encodePlan(one.plan).pipe(Effect.orDie);
    yield* sql`INSERT INTO avalon_card_plans (org_id, widget_id, option_id, chat_id, plan_json,
        created_at)
      VALUES (${input.orgId}, ${input.widgetId}, ${one.optionId}, ${input.chatId}, ${json},
        ${input.now})
      ON CONFLICT (org_id, widget_id, option_id) DO NOTHING`;
    if (input.again)
      yield* sql`UPDATE avalon_card_plans SET plan_json = ${json}
        WHERE org_id = ${input.orgId} AND widget_id = ${input.widgetId}
          AND option_id = ${one.optionId} AND chat_id = ${input.chatId}
          AND ran_message_id IS NULL`;
  }
});

/** The plan an option runs, and the message of the tap that ran it; undefined for a plain option. */
export const planFor = Effect.fn("AvalonCardPlans.planFor")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  readonly widgetId: string;
  readonly optionId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ json: string; chatId: string; ran: string | null }>`SELECT
      plan_json AS json, chat_id AS "chatId", ran_message_id AS ran FROM avalon_card_plans
    WHERE org_id = ${input.orgId} AND widget_id = ${input.widgetId}
      AND option_id = ${input.optionId}`;
  if (row === undefined) return undefined;
  // A row nobody can read, or sealed for another chat, runs nothing: the tap is refused rather
  // than taken as plain.
  const plan =
    row.chatId === input.chatId ? Option.getOrUndefined(decodePlan(row.json)) : undefined;
  return { plan, ran: row.ran === null ? null : AvalonMessageId.make(row.ran) };
});

/** Every option of a card still in its chat that runs an action, by option id. */
export const plansOf = Effect.fn("AvalonCardPlans.plansOf")(function* (
  orgId: AvalonOrgId,
  widgetId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ optionId: string; json: string }>`SELECT p.option_id AS "optionId",
      p.plan_json AS json FROM avalon_card_plans p
    JOIN avalon_widgets w ON w.org_id = p.org_id AND w.widget_id = p.widget_id
      AND w.chat_id = p.chat_id
    WHERE p.org_id = ${orgId} AND p.widget_id = ${widgetId} ORDER BY p.option_id`;
  return new Map(
    rows.flatMap((row) => {
      const plan = Option.getOrUndefined(decodePlan(row.json));
      return plan === undefined ? [] : [[row.optionId, plan] as const];
    }),
  );
});

/** Every option of a card sealed with an action, whether or not its plan can still be read. */
export const sealedOptions = Effect.fn("AvalonCardPlans.sealedOptions")(function* (
  orgId: AvalonOrgId,
  widgetId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ optionId: string }>`SELECT option_id AS "optionId"
    FROM avalon_card_plans WHERE org_id = ${orgId} AND widget_id = ${widgetId} ORDER BY option_id`;
  return new Set(rows.map((row) => row.optionId));
});

/** The tap that ran a card's plan: a later tap on the card returns its message. */
export const markRan = Effect.fn("AvalonCardPlans.markRan")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly widgetId: string;
  readonly optionId: string;
  readonly messageId: AvalonMessageId;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_card_plans SET ran_message_id = ${input.messageId}
    WHERE org_id = ${input.orgId} AND widget_id = ${input.widgetId}
      AND option_id = ${input.optionId} AND ran_message_id IS NULL`;
});
