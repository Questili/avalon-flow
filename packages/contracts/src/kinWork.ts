import * as Effect from "effect/Effect";
import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import {
  EnvironmentId,
  IsoDateTime,
  NonNegativeInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { KinMonth } from "./kinChart.ts";
import { kinEntityId, KIN_PAGE_CAP, KinPageInputFields, KinWorkPageFields } from "./kinSchemas.ts";
import {
  KinRecordName,
  KinAgentId,
  KinAttachment,
  KinChat,
  KinChatError,
  KinChatId,
  KinChatTaskRef,
  KinChoiceOption,
  KinMessageId,
  KinOrgId,
  KinPersonId,
  KinSendTry,
  KinText,
  KinTrimmedText,
  KinWidgetId,
} from "./kinChat.ts";
import {
  KinDay,
  KinFieldValue,
  KinFileRef,
  KinListId,
  KinMoney,
  KinMoneyTotals,
  KinSignedMoney,
  KinBankKnown,
  KinPayment,
  KinRepeatRule,
} from "./kinMoney.ts";

/**
 * Work: everything someone owes someone, as entries in lists. Built in: Work, and the light CRM's
 * clients (and vendors), their contacts and projects. Owner-only reads and writes; amounts later.
 */
export const KinRecordId = kinEntityId("KinRecordId");
export type KinRecordId = typeof KinRecordId.Type;
/** The short handle leads cite and people see small, such as `W-142`. Server-issued per list. */
export const KinRecordKey = Schema.String.check(
  Schema.isPattern(/^[A-Z][A-Z0-9]{0,7}-[1-9]\d{0,8}$/),
);
export type KinRecordKey = typeof KinRecordKey.Type;

/** Five fixed classes; a list may rename their labels later, never add one. */
const KIN_RECORD_STATES = ["open", "doing", "waiting", "done", "dropped"] as const;
export const KinRecordState = Schema.Literals(KIN_RECORD_STATES);
export type KinRecordState = typeof KinRecordState.Type;
/** What every screen calls a state its list never renamed; the stored and tool value stays the id. */
export const KIN_RECORD_STATE_WORDS: Readonly<Record<KinRecordState, string>> = {
  open: "Open",
  doing: "In progress",
  waiting: "Waiting",
  done: "Done",
  dropped: "Dropped",
};
/** A task not started isn't "Open": Tasks' Open view also holds the ones in progress or waiting. */
export const KIN_TASK_STATE_WORDS: Readonly<Record<KinRecordState, string>> = {
  ...KIN_RECORD_STATE_WORDS,
  open: "Not started",
};
/** The Work list's kinds: one field, so a request that turns out to be a bug keeps its key. */
/** A `meeting` has its start as `dateAt` and the people in it as `attendees`. */
export const KinRecordCategory = Schema.Literals(["task", "issue", "obligation", "meeting"]);
export type KinRecordCategory = typeof KinRecordCategory.Type;
/** Who has to do it: `theirs` when the other party owes it and the owner is whoever chases. */
export const KinRecordSide = Schema.Literals(["ours", "theirs"]);
export type KinRecordSide = typeof KinRecordSide.Type;

/** An owner, assigner or the one waited on: a person or a lead, always someone on our side. */
export const KinWorkPrincipal = Schema.Union([
  Schema.TaggedStruct("person", { personId: KinPersonId }),
  Schema.TaggedStruct("agent", { agentId: KinAgentId }),
]);
export type KinWorkPrincipal = typeof KinWorkPrincipal.Type;
/** Who made a change: a principal, or Kin itself from a worker or GitHub event. */
export const KinWorkActor = Schema.Union([
  ...KinWorkPrincipal.members,
  Schema.TaggedStruct("system", {}),
]);
export type KinWorkActor = typeof KinWorkActor.Type;

const KinPullRequestRef = Schema.Struct({ url: Schema.String, number: NonNegativeInt });

/** The built-in lists. Only `work` entries are tasks; milestones belong to projects. */
export const KinWorkListName = Schema.Literals([
  "work",
  "clients",
  "contacts",
  "projects",
  "milestones",
  "goals",
]);
export type KinWorkListName = typeof KinWorkListName.Type;
/** A built-in list newer than `KinWorkListName`: an older client reads its entries as Work. */
export const KinRecordListName = Schema.Literals(["deals"]);
export type KinRecordListName = typeof KinRecordListName.Type;
/** A client or a vendor: one list, by kind. A prospect goes out as a client with `prospect`. */
export const KinPartyKind = Schema.Literals(["client", "vendor"]);
export type KinPartyKind = typeof KinPartyKind.Type;
/** Another entry, as it is now, to open it by key. */
export const KinRecordRef = Schema.Struct({
  recordId: KinRecordId,
  /** A doc's key, or the id of a Space's record. */
  key: KinRecordName,
  title: KinTrimmedText,
});
export type KinRecordRef = typeof KinRecordRef.Type;
/** A client or vendor an entry or project is for. `kind` is absent from hosts before it was sent. */
export const KinPartyRef = Schema.Struct({
  ...KinRecordRef.fields,
  kind: Schema.optional(KinPartyKind),
});
export type KinPartyRef = typeof KinPartyRef.Type;
/** `owner/name` on GitHub. */
export const KinRepoName = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/),
);
export type KinRepoName = typeof KinRepoName.Type;

/**
 * What the reader may do to an entry, decided by the checks its writes run. A screen offers
 * exactly these; absent from older hosts.
 */
export const KinRecordCan = Schema.Struct({
  /** States it may move to from where it is now; empty when its state isn't theirs to change. */
  states: Schema.Array(KinRecordState),
  /** Title, notes, due and who it waits on. */
  edit: Schema.Boolean,
  /** Its client, and its project. */
  party: Schema.Boolean,
  project: Schema.Boolean,
  /** Take it out of its project: only when the task stays theirs to change outside it. */
  clearProject: Schema.Boolean,
  /** Give it to someone else; take it back to themselves. */
  give: Schema.Boolean,
  takeBack: Schema.Boolean,
  /** Mark it private; take the mark off. */
  mark: Schema.Boolean,
  unmark: Schema.Boolean,
  /** Share it with the whole team or take that back. */
  share: Schema.Boolean,
  /** Keep or decline an agent's suggestion. */
  confirm: Schema.Boolean,
  /** Set how a task repeats, or turn it off; absent from older hosts. */
  repeat: Schema.optional(Schema.Boolean),
  undoPromise: Schema.optional(Schema.Literal(true)),
  /** Add or remove its web links; absent from older hosts. */
  links: Schema.optional(Schema.Boolean),
});
export type KinRecordCan = typeof KinRecordCan.Type;

/**
 * Where a promise (an obligation) was made, as its reader may follow it: a meeting or mail logged
 * on its client, a chat message, or words someone typed. `chatId` and `messageId` only where the
 * reader may open that chat; `at` is when the meeting, mail or message happened.
 */
export const KinPromiseFrom = Schema.Struct({
  kind: Schema.Literals(["meeting", "mail", "chat", "note"]),
  at: Schema.optional(IsoDateTime),
  /** A typed note's own words. */
  note: Schema.optional(KinTrimmedText),
  chatId: Schema.optional(KinChatId),
  messageId: Schema.optional(KinMessageId),
});
export type KinPromiseFrom = typeof KinPromiseFrom.Type;

/** A step's words: one checklist line under a task. */
export const KIN_WORK_STEP_MAX = 200;
/** How many steps a task holds. */
export const KIN_WORK_STEPS_MAX = 30;
export const KinWorkStepTitle = KinTrimmedText.check(Schema.isMaxLength(KIN_WORK_STEP_MAX));
/** A checklist line under a task, in order: never a task of its own, with no holder or date. */
export const KinWorkStep = Schema.Struct({ title: KinWorkStepTitle, done: Schema.Boolean });
export type KinWorkStep = typeof KinWorkStep.Type;
export const KinWorkSteps = Schema.Array(KinWorkStep).check(Schema.isMaxLength(KIN_WORK_STEPS_MAX));
/** How many of a task's steps are ticked, of how many: "2 of 4". */
export const KinWorkStepCount = Schema.Struct({ done: NonNegativeInt, of: NonNegativeInt });
export type KinWorkStepCount = typeof KinWorkStepCount.Type;

/** How many people and agents may be on a task besides its holder. */
export const KIN_WORK_ALSO_ON_MAX = 10;

/** Who is in (or would be in) a task's discussion chat. */
export const KinTaskDiscussionMember = Schema.Struct({
  principal: KinWorkPrincipal,
  name: KinTrimmedText,
});
export type KinTaskDiscussionMember = typeof KinTaskDiscussionMember.Type;

export const KIN_TASK_DISCUSSION_PREVIEW_MAX = 140;
export const KIN_TASK_DISCUSSION_DETAIL_PREVIEW_MAX = 240;

/** Summary of a task's linked discussion chat, shown on task detail and task list rows. */
export const KinTaskDiscussion = Schema.Struct({
  /** Null when nobody has opened Discuss yet. */
  chatId: Schema.NullOr(KinChatId),
  /** Unread messages for the viewer in the linked task chat; 0 when no chat exists yet. */
  unread: NonNegativeInt,
  /** Latest non-deleted message in the task chat (short one-line preview), if one exists. */
  lastMessage: Schema.NullOr(
    Schema.Struct({
      body: KinText,
      author: KinWorkActor,
      authorName: KinTrimmedText,
      at: IsoDateTime,
      attachmentCount: NonNegativeInt,
      attachmentName: Schema.optional(KinTrimmedText),
      codingAgent: Schema.optional(Schema.String),
    }),
  ),
  /** Active chat members (or task people before open). Sent on task detail, omitted on list rows. */
  members: Schema.optional(Schema.Array(KinTaskDiscussionMember)),
});
export type KinTaskDiscussion = typeof KinTaskDiscussion.Type;

/** One slim list row, about 150 bytes: what a list, the profile and the prompt show. */
export const KinRecord = Schema.Struct({
  recordId: KinRecordId,
  orgId: KinOrgId,
  key: KinRecordKey,
  title: KinTrimmedText,
  state: KinRecordState,
  mistaken: Schema.optional(Schema.Literal(true)),
  /** Set only while `waiting`. */
  waitingOn: Schema.NullOr(KinWorkPrincipal),
  owner: KinWorkPrincipal,
  category: Schema.NullOr(KinRecordCategory),
  side: KinRecordSide,
  /** When it is due. `dueAllDay` means a calendar day in the owner's time zone; `dueAt` is its end. */
  dueAt: Schema.NullOr(IsoDateTime),
  dueAllDay: Schema.Boolean,
  /** Computed, never stored: due has passed and it is neither done nor dropped. */
  late: Schema.Boolean,
  /** False while a lead only inferred it. */
  confirmed: Schema.Boolean,
  sensitive: Schema.Boolean,
  /** A worker linked to it is running now. */
  working: Schema.Boolean,
  /** The latest pull request linked to it. */
  pullRequest: Schema.NullOr(KinPullRequestRef),
  rev: NonNegativeInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: Schema.NullOr(IsoDateTime),
  // Optional below: absent when unset, and from hosts older than the clients slice.
  /** The client or vendor it is for, which makes it part of that client's record. */
  party: Schema.optional(KinPartyRef),
  project: Schema.optional(KinRecordRef),
  repo: Schema.optional(KinRepoName),
  /** True when its project or client is labelled sensitive, whatever its own label says. */
  sensitiveInherited: Schema.optional(Schema.Literal(true)),
  /** The owner shared it with the team. */
  shared: Schema.optional(Schema.Literal(true)),
  // Defined lists, such as expenses (slice 5); absent on Work and the light CRM.
  /** The defined list it is in. */
  list: Schema.optional(KinListId),
  /** Its category among the list's own, such as an expense's `travel`. */
  listCategory: Schema.optional(KinTrimmedText),
  /** Below zero only on an expense: a refund or credit. */
  amount: Schema.optional(KinSignedMoney),
  /** When it happened, was issued or starts; `dateAllDay` as for `dueAt`. */
  dateAt: Schema.optional(IsoDateTime),
  dateAllDay: Schema.optional(Schema.Boolean),
  repeat: Schema.optional(KinRepeatRule),
  /** An invoice's amount less the payments received against it. */
  balance: Schema.optional(KinMoney),
  /** Of what settled an invoice, the money paid in; absent from older servers. */
  received: Schema.optional(KinMoney),
  /** Tax the client deducted at source: it settles the invoice but is not money received. */
  tdsDeducted: Schema.optional(KinMoney),
  /** In a defined list's own rows, its fields by key, as its definition types them. */
  fields: Schema.optional(Schema.Record(Schema.String, KinFieldValue)),
  /** What the reader may do to it now. */
  can: Schema.optional(KinRecordCan),
  /** Who gave it to its holder, when that is someone else; absent from older hosts. */
  givenBy: Schema.optional(KinWorkPrincipal),
  /** Who handed it back to its holder, and when, until it is given again or closed. */
  handedBack: Schema.optional(Schema.Struct({ by: KinWorkPrincipal, at: IsoDateTime })),
  /** Who marked it private ("Only me"), while it is; absent when unknown or not marked. */
  markedBy: Schema.optional(KinPersonId),
  /** Its true list when that is newer than older clients know, such as a deal. */
  listName: Schema.optional(KinRecordListName),
  /** A promise's source on detail, client and deal pages. */
  from: Schema.optional(KinPromiseFrom),
  /** A task's steps, ticked of all; absent with none, and from older hosts. */
  steps: Schema.optional(KinWorkStepCount),
  /** Someone marked the task urgent: first within its day; absent otherwise. */
  urgent: Schema.optional(Schema.Literal(true)),
  /** A task's people and agents besides its holder; absent with none, and from older hosts. */
  alsoOn: Schema.optional(Schema.Array(KinWorkPrincipal)),
  /** Linked task discussion summary: on task detail always, and on list rows when a chat exists. */
  discussion: Schema.optional(KinTaskDiscussion),
});
export type KinRecord = typeof KinRecord.Type;

/**
 * A `KinRecord` as `acceptCompactRows` sends it: no `orgId` (the input's), nulls and `false`
 * flags left out, `confirmed` left out when true, and `can` left out when it is the answer's.
 */
export const KinRecordCompact = Schema.Struct({
  ...KinRecord.fields,
  orgId: Schema.optional(KinOrgId),
  waitingOn: Schema.optional(KinWorkPrincipal),
  category: Schema.optional(KinRecordCategory),
  dueAt: Schema.optional(IsoDateTime),
  dueAllDay: Schema.optional(Schema.Literal(true)),
  late: Schema.optional(Schema.Literal(true)),
  confirmed: Schema.optional(Schema.Literal(false)),
  sensitive: Schema.optional(Schema.Literal(true)),
  working: Schema.optional(Schema.Literal(true)),
  pullRequest: Schema.optional(KinPullRequestRef),
  closedAt: Schema.optional(IsoDateTime),
});
export type KinRecordCompact = typeof KinRecordCompact.Type;

export const KinRecordLinkKind = Schema.Literals([
  "message",
  "worker",
  "pull_request",
  "record",
  "memory",
  "url",
]);
export type KinRecordLinkKind = typeof KinRecordLinkKind.Type;
/** `source`: where it came from. `attempt`: a worker doing it. `evidence`: proof it happened. */
export const KinRecordRelation = Schema.Literals([
  "source",
  "attempt",
  "evidence",
  "relates",
  "blocks",
  "parent",
]);
export type KinRecordRelation = typeof KinRecordRelation.Type;
export const KinRecordLink = Schema.Struct({
  kind: KinRecordLinkKind,
  relation: KinRecordRelation,
  /** A message, worker, record or memory item id, or a URL. */
  target: Schema.String,
  /** Message links name their chat so a client can open it. */
  chatId: Schema.NullOr(KinChatId),
  /**
   * Set on a message link into a chat this reader may not open; `chatId` and `label` are then
   * null. `agent` is the name of the agent that chat was with, when it had one.
   */
  closedChat: Schema.optional(Schema.Struct({ agent: Schema.NullOr(KinText) })),
  // Server-written: a PR number, a worker title. Plain text, never markup.
  label: Schema.NullOr(KinText),
  createdAt: IsoDateTime,
  /** A `record` link's other end as it is now, to open it by key; absent once it is gone. */
  record: Schema.optional(KinRecordRef),
  /** That record's issued number (INV/26-27/004), once it has one. */
  number: Schema.optional(TrimmedNonEmptyString),
  /** That record is a deleted doc: the link stays, and says so. Absent from older hosts. */
  deleted: Schema.optional(Schema.Literal(true)),
  /**
   * A `worker` link's run, as its task card shows it: the thread (in `remoteEnvironmentId` when
   * that is set, else on this host) and the draft pull request Kin opened from it.
   */
  worker: Schema.optional(
    Schema.Struct({
      threadId: Schema.NullOr(ThreadId),
      remoteEnvironmentId: Schema.NullOr(EnvironmentId),
      running: Schema.Boolean,
      pullRequest: Schema.NullOr(KinPullRequestRef),
    }),
  ),
});
export type KinRecordLink = typeof KinRecordLink.Type;

export const KinRecordChangeVia = Schema.Literals(["lead", "owner", "worker", "github", "import"]);
export type KinRecordChangeVia = typeof KinRecordChangeVia.Type;
/** One line of an entry's history. Values are shown as text: a state, a key, an ISO time. */
export const KinRecordChange = Schema.Struct({
  seq: NonNegativeInt,
  at: IsoDateTime,
  by: KinWorkActor,
  via: KinRecordChangeVia,
  kind: Schema.Literals(["created", "updated", "linked"]),
  fields: Schema.Array(
    Schema.Struct({
      field: TrimmedNonEmptyString,
      from: Schema.NullOr(Schema.String),
      to: Schema.NullOr(Schema.String),
    }),
  ),
  /** An agent's change: the person it acted for, so it reads "Arjun, via Chief of staff". */
  askedBy: Schema.optional(KinPersonId),
  /** A person's change through one of their coding-agent keys: that key's name. */
  codingAgent: Schema.optional(Schema.String),
});
export type KinRecordChange = typeof KinRecordChange.Type;
/** `codingAgent` as read by a teammate who isn't the key's person: the key's own name is not theirs. */
export const KIN_CODING_AGENT_UNNAMED = "a coding agent";
/** The field a change carries when Kin took a question's default: no list field's key has a colon. */
export const KIN_TAKEN_DEFAULT_FIELD = "kin:default";
/**
 * The field a change carries when the person a question waited on dismissed it without choosing,
 * which stopped the task waiting on them: the question's id in `to`.
 */
export const KIN_DISMISSED_FIELD = "kin:dismissed";
/**
 * The field a change carries when the person a task waited on said on Kin's card that what it
 * waited on is done, which put it back to open: the card's id in `to`.
 */
export const KIN_WAITED_DONE_FIELD = "kin:waited";
/** The field a deal's hand-over carries for each next step that went with it: the step's key in `to`. */
export const KIN_DEAL_STEP_FIELD = "kin:step";
/**
 * A note on an entry from anyone who sees it, a person or an agent. It never changes the entry.
 * A removed one keeps its place with no words or files.
 */
export const KinRecordComment = Schema.Struct({
  commentId: TrimmedNonEmptyString,
  /** Its place among the entry's comments, from 1: the cursor for older ones. */
  seq: NonNegativeInt,
  at: IsoDateTime,
  by: KinWorkPrincipal,
  /** An agent's comment: the person whose turn it wrote it in. */
  askedBy: Schema.optional(KinPersonId),
  /** A person's comment through one of their coding-agent keys: that key's name. */
  codingAgent: Schema.optional(Schema.String),
  body: KinText,
  files: Schema.Array(KinAttachment),
  removed: Schema.optional(Schema.Struct({ at: IsoDateTime, by: KinWorkPrincipal })),
  /** This viewer may remove it: its author, or the owner level. */
  canRemove: Schema.optional(Schema.Boolean),
  /** Set when this comment was saved in a turn that had read outside text; rendered for the viewer. */
  afterReading: Schema.optional(Schema.String),
});
export type KinRecordComment = typeof KinRecordComment.Type;

/**
 * A card in a chat waiting on someone that is about this entry: a mail to Confirm (`send`) or an
 * agent's open question. Only on the sheet of someone who reads that chat.
 */
export const KinRecordWaiting = Schema.Struct({
  kind: Schema.Literals(["send", "question"]),
  chatId: KinChatId,
  messageId: KinMessageId,
  widgetId: KinWidgetId,
  /** One line: a mail's recipients and subject, or the question. */
  preview: KinText,
  files: Schema.Array(Schema.Struct({ name: Schema.String, mimeType: Schema.String })),
  at: IsoDateTime,
});
export type KinRecordWaiting = typeof KinRecordWaiting.Type;

/**
 * A project's one note for every task: a comment on the project, shown at the top of each of its
 * tasks to whoever sees the project. Never copied into a task.
 */
export const KinProjectNote = Schema.Struct({
  body: KinText,
  at: IsoDateTime,
  by: KinWorkPrincipal,
  codingAgent: Schema.optional(Schema.String),
  project: KinRecordRef,
  /** Set when this note was saved in a turn that had read outside text; rendered for the viewer. */
  afterReading: Schema.optional(Schema.String),
});
export type KinProjectNote = typeof KinProjectNote.Type;

export const KIN_RECORD_LINKED_FROM_CAP = 50;
/** The other way round from `links`, on a record's and a doc's sheet. */
export const KinLinkedFromFields = {
  /**
   * Entries and docs that link to this one and the reader may see, newest first, at most
   * `KIN_RECORD_LINKED_FROM_CAP`: `record` links whose `target` and `record` are the one linking
   * here. Absent when none link here, and from older hosts.
   */
  linkedFrom: Schema.optional(Schema.Array(KinRecordLink)),
  /** How many more past the cap, of those the reader may see. */
  linkedFromMore: Schema.optional(NonNegativeInt),
};

/** The first change an agent made to an entry after its turn read text from outside. */
export const KinRecordAfterReading = Schema.Struct({
  /** It made the entry; otherwise it changed one already there. */
  made: Schema.Boolean,
  /** What a person reads for what the turn had read, such as a mail's sender and subject. */
  source: Schema.String,
});
export type KinRecordAfterReading = typeof KinRecordAfterReading.Type;

/** An entry with everything the entry sheet shows. */
export const KinRecordDetail = Schema.Struct({
  creditOffer: Schema.optionalKey(
    Schema.Struct({ receipt: KinRecordKey, amount: KinMoney, receivedOn: KinDay }),
  ),
  credited: Schema.optionalKey(KinMoney),
  ...KinRecord.fields,
  lookedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  notes: KinText,
  /** A task's milestone; absent with none, and from older hosts. */
  milestone: Schema.optional(KinRecordRef),
  /** Open choices in the same project. On a milestone these are unlinked tasks. */
  milestoneChoices: Schema.optional(
    Schema.Array(
      Schema.Struct({
        key: KinRecordKey,
        title: KinTrimmedText,
        rev: NonNegativeInt,
        suggested: Schema.Boolean,
      }),
    ),
  ),
  automaticMilestone: Schema.optional(Schema.Literal(true)),
  milestoneProgress: Schema.optional(
    Schema.Struct({ done: NonNegativeInt, total: NonNegativeInt }),
  ),
  /** A milestone's tasks, open first, at most 100; absent on anything else. */
  tasks: Schema.optional(Schema.Array(KinRecord)),
  /** The chat and message it came from, when it came from one. */
  source: Schema.Struct({
    chatId: Schema.NullOr(KinChatId),
    messageId: Schema.NullOr(KinMessageId),
  }),
  /** The human who gave it to its current owner. The only authority a lead's work on it has. */
  assignedBy: Schema.NullOr(KinWorkPrincipal),
  assignedAt: Schema.NullOr(IsoDateTime),
  /** The agent that gave it to its current holder, when one did; absent from older hosts. */
  assignedByAgent: Schema.optional(KinAgentId),
  /** The one line on why its holder was picked. */
  reason: Schema.optional(KinText),
  createdBy: KinWorkActor,
  links: Schema.Array(KinRecordLink),
  ...KinLinkedFromFields,
  /** Newest first, at most `KIN_RECORD_CHANGES_CAP`. */
  changes: Schema.Array(KinRecordChange),
  /** This entry's latest change number, links included: compare with a `changed` event's. */
  seq: Schema.optional(NonNegativeInt),
  /** The files its file fields keep, such as a receipt. */
  files: Schema.optional(Schema.Array(KinFileRef)),
  /** An invoice's payments, newest first, voided ones included. */
  payments: Schema.optional(Schema.Array(KinPayment)),
  /** Mail that carried its file, sent on the owner's Confirm, newest first. */
  sent: Schema.optional(
    Schema.Array(
      Schema.Struct({
        to: Schema.Array(Schema.String),
        subject: Schema.String,
        at: IsoDateTime,
        /** The mail thread it went in: a reminder replies there. */
        threadId: Schema.NullOr(Schema.String),
      }),
    ),
  ),
  /** The person it was made for or by; absent on entries made before hosts stored it. */
  askedBy: Schema.optional(KinPersonId),
  /** The newest `KIN_RECORD_COMMENTS_PAGE` comments, oldest first; absent from older hosts. */
  comments: Schema.optional(Schema.Array(KinRecordComment)),
  /** There are comments before the first of `comments`. */
  olderComments: Schema.optional(Schema.Boolean),
  /** How many comments stand before the first of `comments`; absent with none, and from older hosts. */
  olderCommentCount: Schema.optional(NonNegativeInt),
  /** How many changes stand before the last of `changes`; absent with none, and from older hosts. */
  olderChanges: Schema.optional(NonNegativeInt),
  /** The newest card waiting on someone about it, for a viewer who reads its chat. */
  waiting: Schema.optional(KinRecordWaiting),
  /** Its project's note for every task, for a viewer who sees the project; absent with none. */
  projectNote: Schema.optional(KinProjectNote),
  /**
   * The day its holder is back, on their calendar, while the line telling them it is theirs
   * waits for that; absent otherwise, and from older hosts.
   */
  toldWhenBack: Schema.optional(KinDay),
  /** An invoice's: how far Kin sees the bank, for whether it was paid; absent from older hosts. */
  bankKnown: Schema.optional(KinBankKnown),
  /**
   * A task's steps in order, `[]` with none; absent on anything else and from older hosts. Who may
   * change the task (`can.edit`) ticks, adds and removes them and marks it urgent.
   */
  checklist: Schema.optional(KinWorkSteps),
  /** Made or changed by an agent after its turn read outside text; absent otherwise. */
  afterReading: Schema.optional(KinRecordAfterReading),
});
export type KinRecordDetail = typeof KinRecordDetail.Type;
export const KIN_RECORD_CHANGES_CAP = 50;
export const KIN_RECORDS_PAGE_CAP = KIN_PAGE_CAP;

/** How a defined list's totals split: none, its categories, or its entries' dates. */
export const KinListGroupBy = Schema.Literals(["none", "category", "month", "financialYear"]);
export type KinListGroupBy = typeof KinListGroupBy.Type;
const KinListSums = {
  /** Full amounts, whichever way the money went. */
  total: KinMoneyTotals,
  /** The bank transactions list's money in, money out, and in less out. */
  moneyIn: Schema.optional(KinMoneyTotals),
  moneyOut: Schema.optional(KinMoneyTotals),
  net: Schema.optional(KinMoneyTotals),
  /** In a list whose entries are paid over time: what the open ones still have unpaid. */
  owed: Schema.optional(KinMoneyTotals),
  /** With `paidFrom` or `paidTo`: the payments made in those days, not the entries' amounts. */
  received: Schema.optional(KinMoneyTotals),
  /** Quotes: those sent and waiting for an answer, and those accepted. Drafts aren't totalled. */
  sent: Schema.optional(KinMoneyTotals),
  accepted: Schema.optional(KinMoneyTotals),
};
/** `group` is a category, `2026-11` or `FY2026-27`; null is entries with none. */
export const KinListTotals = Schema.Struct({
  ...KinListSums,
  groups: Schema.Array(
    Schema.Struct({
      group: Schema.NullOr(Schema.String),
      count: NonNegativeInt,
      ...KinListSums,
    }),
  ),
});
export type KinListTotals = typeof KinListTotals.Type;

export const KinWorkListInput = Schema.Struct({
  orgId: KinOrgId,
  /** Default `work`; a defined list such as `expenses` lists its entries. */
  list: Schema.optional(KinListId),
  /** A lead's profile and the per-owner rows of the Work screen. */
  owner: Schema.optional(KinWorkPrincipal),
  states: Schema.optional(Schema.Array(KinRecordState)),
  mistakenOnly: Schema.optional(Schema.Literal(true)),
  /** Neither done nor dropped. Ignored when `states` is set. */
  open: Schema.optional(Schema.Boolean),
  /** `true`: only late entries. `false`: none that are late. Late is as of the first page. */
  late: Schema.optional(Schema.Boolean),
  /** Due at or before this time. */
  dueBy: Schema.optional(IsoDateTime),
  /** Due at or after this time. */
  dueAfter: Schema.optional(IsoDateTime),
  category: Schema.optional(KinRecordCategory),
  side: Schema.optional(KinRecordSide),
  /** A client's or vendor's key: its entries. `null`: entries with no client. */
  party: Schema.optional(Schema.NullOr(KinRecordKey)),
  /** A project's key: its entries, such as its issues with `category: "issue"`. */
  project: Schema.optional(KinRecordKey),
  repo: Schema.optional(KinRepoName),
  /** Case-insensitive match on title and notes. */
  text: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  // Defined lists only.
  /** One of the list's own categories. `null`: entries with none. */
  listCategory: Schema.optional(Schema.NullOr(KinTrimmedText.check(Schema.isMaxLength(60)))),
  /**
   * Its own date, or the day it was added when it has none, on or after this day and on or
   * before `dateTo`, in the owner's time zone.
   */
  dateFrom: Schema.optional(KinDay),
  dateTo: Schema.optional(KinDay),
  /** A payment was received against it on or after this day, and on or before `paidTo`. */
  paidFrom: Schema.optional(KinDay),
  paidTo: Schema.optional(KinDay),
  /**
   * A Paid expense whose money left the company's accounts on or after this day, and on or before
   * `spentTo`, in the owner's time zone: exactly what Money's "spent" counts. A partner's counts
   * on the day it was paid back, never while owed. Ignored by older servers.
   */
  spentFrom: Schema.optional(KinDay),
  spentTo: Schema.optional(KinDay),
  /**
   * `true`: only entries a figure counts, so a list opened from one matches it. `false`: only
   * suggestions nobody kept or dropped yet. Ignored by older servers.
   */
  kept: Schema.optional(Schema.Boolean),
  /** Also answer `totals` for everything the filter matches, split this way. First page only. */
  totalsBy: Schema.optional(KinListGroupBy),
  /** From the previous page's `nextCursor`. */
  ...KinPageInputFields,
  /** Answer `rows` and `can` in place of `records`; `kinWorkListRecords` restores them. */
  acceptCompactRows: Schema.optional(Schema.Boolean),
  /**
   * Open tasks only, ordered by whose move each is for the reader (`kinWorkMove`): Needs you,
   * Waiting on others, the rest; inside each, `kinWorkMoveOrder`. Answers `moves` and `counts`.
   */
  byMove: Schema.optional(Schema.Literal(true)),
  /**
   * Also answer `stateCounts`: how many entries each state and late hold under the rest of the
   * filter, for a count on each tab. First page only. Ignored by older servers.
   */
  stateCounts: Schema.optional(Schema.Literal(true)),
  /**
   * Also answer `parties`: per client, how many entries, what is owed and what is overdue, under
   * the filter. A defined list's first page, for the owner level only. Ignored by older servers.
   */
  partyTotals: Schema.optional(Schema.Literal(true)),
  /** Bank transactions: also answer `matched` for this page's rows. Ignored by older servers. */
  matches: Schema.optional(Schema.Literal(true)),
  /**
   * A defined list newest first by its own day, whatever each entry's state, as a list read by
   * day is. Not with `dueBy`. Ignored by older servers.
   */
  newestFirst: Schema.optional(Schema.Literal(true)),
  /**
   * Invoices: also answer `days` for this page's rows: when each issued one falls due, its client's
   * terms counted, and the day each paid one was paid. Ignored by older servers.
   */
  invoiceDays: Schema.optional(Schema.Literal(true)),
});
export type KinWorkListInput = typeof KinWorkListInput.Type;

/** How many entries each tab of a list holds: every state, and late, with the rest of the filter. */
export const KinListStateCounts = Schema.Struct({
  all: NonNegativeInt,
  states: Schema.Array(Schema.Struct({ state: KinRecordState, count: NonNegativeInt })),
  late: NonNegativeInt,
  /** Expenses only: Paid ones whose money left this month, as Money's spent counts them. */
  thisMonth: Schema.optional(NonNegativeInt),
  /** The month `thisMonth` counts, `2026-11`, in the company's time zone. */
  month: Schema.optional(KinMonth),
});
export type KinListStateCounts = typeof KinListStateCounts.Type;

/** One client's entries under a list's filter; `party` null is entries with no client. */
export const KinListPartyTotals = Schema.Struct({
  party: Schema.NullOr(Schema.Struct({ key: KinRecordKey, title: KinTrimmedText })),
  count: NonNegativeInt,
  /** What its open entries still have unpaid, per currency. */
  owed: KinMoneyTotals,
  /** Of that, what is past due, as Money's Overdue counts it. */
  overdue: KinMoneyTotals,
});
export type KinListPartyTotals = typeof KinListPartyTotals.Type;

/** What a bank row was explained by: the entries it links, or a statement confirmed it as. */
export const KinBankRowMatch = Schema.Struct({
  key: KinRecordKey,
  to: Schema.Array(Schema.Struct({ key: KinRecordKey, title: KinTrimmedText })),
});
export type KinBankRowMatch = typeof KinBankRowMatch.Type;

/** An invoice row's days as Money counts them: when it falls due by its terms, when it was paid. */
export const KinInvoiceRowDays = Schema.Struct({
  key: KinRecordKey,
  /** An issued invoice's due, its client's terms counted where it has no date of its own. */
  dueAt: Schema.optional(IsoDateTime),
  /** A paid invoice's last payment day, in the owner's time zone; a credit note is none. */
  paidOn: Schema.optional(KinDay),
  /** A closed invoice a credit note settled with no payment: credited, never paid. */
  credited: Schema.optional(Schema.Literal(true)),
});
export type KinInvoiceRowDays = typeof KinInvoiceRowDays.Type;

export const KinWorkMoveGroup = Schema.Literals(["needsYou", "waiting", "rest"]);
export type KinWorkMoveGroup = typeof KinWorkMoveGroup.Type;

/** Where a Needs you row is drawn instead, outside the count (`kinWorkMoveUnder`). */
export const KinWorkMoveUnder = Schema.Literals(["noDate", "comingUp"]);
export type KinWorkMoveUnder = typeof KinWorkMoveUnder.Type;

/** A card waiting on the reader about a task, with what its buttons post (`kin.widgets.act`). */
export const KinWorkMoveCard = Schema.Struct({
  ...KinRecordWaiting.fields,
  revision: NonNegativeInt,
  options: Schema.Array(KinChoiceOption),
  /** A mail card's `send.mayHaveGone`: its Confirm needs the card itself, where it is ticked. */
  mayHaveGone: Schema.optional(KinSendTry),
});
export type KinWorkMoveCard = typeof KinWorkMoveCard.Type;

/** Where a row of a `byMove` page sits for the reader, and the one step it carries. */
export const KinWorkRowMove = Schema.Struct({
  key: KinRecordKey,
  group: KinWorkMoveGroup,
  card: Schema.optional(KinWorkMoveCard),
  /** A late task someone else holds for the reader: the holder's latest note. */
  said: Schema.optional(KinText),
  /** When the reader last nudged its holder, if that was today. */
  nudgedAt: Schema.optional(IsoDateTime),
  /** A task handed back to the reader: its holder's words on why, when they left any. */
  handedBackNote: Schema.optional(KinText),
  handedBackByCodingAgent: Schema.optional(Schema.Boolean),
  /** A task the reader holds: who last asked them today where it stands. */
  askedBy: Schema.optional(KinPersonId),
  askedByCodingAgent: Schema.optional(Schema.Boolean),
  /** A Needs you task nothing asks of yet: undated, or dated past the coming week. */
  under: Schema.optional(KinWorkMoveUnder),
});
export type KinWorkRowMove = typeof KinWorkRowMove.Type;

/** Every match of a `byMove` read, not just the page; `doneRecently` is done in the last 14 days. */
export const KinWorkMoveCounts = Schema.Struct({
  /** From a host that answers `under`, without the rows it puts there. */
  needsYou: NonNegativeInt,
  waiting: NonNegativeInt,
  rest: NonNegativeInt,
  doneRecently: NonNegativeInt,
  noDate: Schema.optional(NonNegativeInt),
  comingUp: Schema.optional(NonNegativeInt),
});
export type KinWorkMoveCounts = typeof KinWorkMoveCounts.Type;
/** Ordered open first, then soonest due, then key. `seq` is the change number the page is as of. */
export const KinWorkListResult = Schema.Struct({
  records: Schema.Array(KinRecord),
  ...KinWorkPageFields,
  /** Asked for with `totalsBy`: exact sums per currency of every match, not of this page. */
  totals: Schema.optional(KinListTotals),
  /** With `acceptCompactRows`, `records` is empty and the page is here. */
  rows: Schema.optional(Schema.Array(KinRecordCompact)),
  /** What the reader may do to every row in `rows` that carries no `can` of its own. */
  can: Schema.optional(KinRecordCan),
  /** Asked for with `byMove`: one per row of this page. */
  moves: Schema.optional(Schema.Array(KinWorkRowMove)),
  counts: Schema.optional(KinWorkMoveCounts),
  /** Asked for with `stateCounts`. */
  stateCounts: Schema.optional(KinListStateCounts),
  /** Asked for with `partyTotals`: most entries first, at most 50 clients, and entries with none. */
  parties: Schema.optional(Schema.Array(KinListPartyTotals)),
  /** With `parties`: how many more clients the filter holds than `parties` lists; never "none". */
  partiesOmitted: Schema.optional(NonNegativeInt),
  /** Asked for with `matches`: one per explained bank row of this page that links an entry. */
  matched: Schema.optional(Schema.Array(KinBankRowMatch)),
  /** Asked for with `invoiceDays`: one per row of this page with a day to give. */
  days: Schema.optional(Schema.Array(KinInvoiceRowDays)),
});
export type KinWorkListResult = typeof KinWorkListResult.Type;

export const KinWorkLookedInput = Schema.Struct({
  orgId: KinOrgId,
  recordId: KinRecordId,
  upTo: IsoDateTime,
});
export type KinWorkLookedInput = typeof KinWorkLookedInput.Type;

/** What a client or vendor and we owe each other, open entries only. */
const KinPartyCounts = {
  weOwe: NonNegativeInt,
  theyOwe: NonNegativeInt,
  /** What we owe that is past due. */
  late: NonNegativeInt,
  /** What they owe that is past due. */
  overdue: NonNegativeInt,
};
/**
 * Derived by rule on every read, never stored or typed: `late` once the target date passed,
 * `at_risk` while an entry is late or has waited more than a week, an invoice for it is overdue,
 * or its client has gone past their check-in days since their last logged contact, else `on_track`.
 */
export const KinProjectHealth = Schema.Literals(["on_track", "at_risk", "late"]);
export type KinProjectHealth = typeof KinProjectHealth.Type;
const KinProjectCounts = {
  open: NonNegativeInt,
  late: NonNegativeInt,
  /** `null` once the project is done or dropped. */
  health: Schema.NullOr(KinProjectHealth),
};

/** Older clients only understand task groups and the solo picker. */
export const KinWorkDiscussInput = Schema.Struct({
  /** Non-Work register discussion, distinct from task or invoice routing. */
  registerId: Schema.optional(KinListId),
  /** Open a separate Finance group, never a task chat or the direct Finance chat. */
  invoice: Schema.optional(Schema.Literal(true)),
  orgId: KinOrgId,
  key: KinRecordName,
  /** Opt into direct chats for pairs. A pick is nested so old hosts never treat it as an invite. */
  direct: Schema.optional(Schema.Struct({ personId: Schema.optional(KinPersonId) })),
  /** Older clients opening a task group with someone already able to see the task. */
  withPersonId: Schema.optional(KinPersonId),
});
export type KinWorkDiscussInput = typeof KinWorkDiscussInput.Type;

export const KinWorkDiscussResult = Schema.Union([
  Schema.TaggedStruct("direct", {
    chatId: KinChatId,
    task: KinChatTaskRef,
  }),
  Schema.TaggedStruct("chat", {
    chat: KinChat,
    created: Schema.Boolean,
  }),
  Schema.TaggedStruct("solo", {
    agentChatId: Schema.NullOr(KinChatId),
    agentId: Schema.NullOr(KinAgentId),
    task: KinChatTaskRef,
  }),
]);
export type KinWorkDiscussResult = typeof KinWorkDiscussResult.Type;

// The light CRM. A client page and a project page each come whole from one call: no joins or
// arithmetic on the client. Everything is computed on read from entries and their change logs.

/** India's 15-character GST number. */
export const KIN_GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const KinGstin = Schema.String.check(Schema.isPattern(KIN_GSTIN_PATTERN));
/** GST state codes, as the first two digits of a GSTIN, and their states. */
export const KIN_GST_STATES: Readonly<Record<string, string>> = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman and Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
};

/** Fields sensitive whatever the entry's own label: contact details and commercial terms. */
export const KIN_SENSITIVE_FIELDS = {
  clients: ["terms"],
  contacts: ["email", "phone", "emails", "phones"],
  projects: ["value", "billableHours", "hourlyRate", "hourlyCap", "agreedTotal"],
} as const;
const SensitiveFields = Schema.Array(TrimmedNonEmptyString);
const Name = KinTrimmedText.check(Schema.isMaxLength(200));
/** How many emails, and how many phones, one contact takes. */
export const KIN_CONTACT_DETAILS_MAX = 8;
export const KIN_CONTACT_EMAIL_ERROR = "Enter an email like name@example.com.";
export const kinEmailOk = (email: string) => /^[^\s<>@,;"]+@[^\s<>@,;"]+$/.test(email);
/** Every one, main first; read `email` or `phone` from an older host that sends none. */
const ContactDetailsRead = Schema.Array(KinTrimmedText).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed([])),
);
/** Where a client or prospect came from, in the company's own words. */
const Source = KinTrimmedText.check(Schema.isMaxLength(120));
/** A client's own words for it, the company's to choose. */
export const KinPartyTag = KinTrimmedText.check(Schema.isMaxLength(60));
/** How many tags one client, prospect or contact carries. */
export const KIN_TAGS_MAX = 20;
const Tags = Schema.Array(KinPartyTag).check(Schema.isMaxLength(KIN_TAGS_MAX));
/** A `source` naming a campaign: `campaign:<its project's key>`. */
export const KIN_CAMPAIGN_SOURCE = "campaign:";

/** One row of the clients directory and the Work screen's clients section. */
export const KinPartyRow = Schema.Struct({
  recordId: KinRecordId,
  key: KinRecordKey,
  name: KinTrimmedText,
  /** Internal display only; the legal name stays on documents. */
  nickname: Schema.optional(Name),
  /** Another visible, active client has the same name. */
  namesake: Schema.optional(Schema.Literal(true)),
  kind: KinPartyKind,
  /** Who looks after them on our side. */
  owner: KinWorkPrincipal,
  /** False once closed; its history and the entries pointing at it stay. */
  active: Schema.Boolean,
  sensitive: Schema.Boolean,
  ...KinPartyCounts,
  /** Latest personal exchange, not a document or payment; absent from hosts before contact logs. */
  lastContactAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  /** A company we haven't sold to yet; `kind` stays `client`, so an older app shows a client. */
  prospect: Schema.optional(Schema.Literal(true)),
  /** Where it came from; a campaign's name when it came from one. */
  source: Schema.optional(Source),
  /** The campaign it came from, when the reader sees that campaign. */
  campaign: Schema.optional(KinRecordRef),
  tags: Schema.optional(Tags),
  /** The contact whose name the list's search found, when the client's own name didn't have it. */
  contact: Schema.optional(KinTrimmedText),
  /** Issued invoices' balances the reader sees, by currency; absent when they owe nothing. */
  owed: Schema.optional(KinMoneyTotals),
  /** Present only when a single visible invoice makes up the entire balance. */
  onlyOwedInvoice: Schema.optional(KinRecordKey),
  /** The part of `owed` past due, as Money's summary counts overdue. Absent when none is. */
  owedOverdue: Schema.optional(KinMoneyTotals),
  /** Days the longest-overdue of those invoices is past due. Absent when none is. */
  oldestOverdueDays: Schema.optional(NonNegativeInt),
  /** The soonest open entry we owe them. */
  next: Schema.NullOr(
    Schema.Struct({
      key: KinRecordKey,
      title: KinTrimmedText,
      dueAt: Schema.NullOr(IsoDateTime),
      dueAllDay: Schema.Boolean,
      late: Schema.Boolean,
    }),
  ),
  rev: NonNegativeInt,
});
export type KinPartyRow = typeof KinPartyRow.Type;
export const KinPartyDetail = Schema.Struct({
  ...KinPartyRow.fields,
  notes: KinText,
  /** Commercial terms in a line or a paragraph. Always sensitive. */
  terms: Schema.NullOr(KinText),
  /** The billing address an invoice shows. */
  address: Schema.NullOr(KinText),
  /** Its GSTIN, when it has one; its invoices are taxed by its state. */
  gstin: Schema.NullOr(KinText),
  accountsForTax: Schema.optional(Schema.Boolean),
  /** Where it is supplied: an Indian state, or a country outside India for an export. */
  placeOfSupply: Schema.NullOr(KinText),
  /** Which fields here are sensitive whatever `sensitive` says. */
  sensitiveFields: SensitiveFields,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: Schema.NullOr(IsoDateTime),
  /** This client's own latest change number. */
  seq: NonNegativeInt,
});
export type KinPartyDetail = typeof KinPartyDetail.Type;

export const KinContact = Schema.Struct({
  recordId: KinRecordId,
  key: KinRecordKey,
  party: KinRecordRef,
  name: KinTrimmedText,
  role: Schema.NullOr(KinTrimmedText),
  email: Schema.NullOr(KinTrimmedText),
  phone: Schema.NullOr(KinTrimmedText),
  emails: ContactDetailsRead,
  phones: ContactDetailsRead,
  /** Absent from older hosts and when it has none. */
  tags: Schema.optional(Tags),
  /** Gets the client's invoices and receipts; at most one per client. Absent when not, and from older hosts. */
  billing: Schema.optional(Schema.Literal(true)),
  notes: KinText,
  active: Schema.Boolean,
  /** The contact's own label, or its client's. */
  sensitive: Schema.Boolean,
  sensitiveFields: SensitiveFields,
  rev: NonNegativeInt,
  updatedAt: IsoDateTime,
});
export type KinContact = typeof KinContact.Type;

/** Projects are open while under way, then done or dropped. */
export const KinProjectState = Schema.Literals(["open", "done", "dropped"]);
export type KinProjectState = typeof KinProjectState.Type;
export const KinProjectRow = Schema.Struct({
  recordId: KinRecordId,
  key: KinRecordKey,
  name: KinTrimmedText,
  party: Schema.NullOr(KinPartyRef),
  /** Who leads it: a person or a lead. */
  owner: KinWorkPrincipal,
  state: KinProjectState,
  /** The target date. With `targetAllDay`, a day in the owner's time zone and `targetAt` its end. */
  targetAt: Schema.NullOr(IsoDateTime),
  targetAllDay: Schema.Boolean,
  ...KinProjectCounts,
  /** A visible source of an at-risk project, absent on older hosts. */
  risk: Schema.optional(
    Schema.Struct({
      kind: Schema.Literals(["late", "waiting", "invoice", "contact"]),
      key: KinRecordKey,
      lastContactAt: Schema.optional(Schema.NullOr(IsoDateTime)),
    }),
  ),
  sensitive: Schema.Boolean,
  /** True when its client is labelled sensitive. */
  sensitiveInherited: Schema.Boolean,
  /** A campaign: it brings in prospects and has an audience. An older app shows a project. */
  campaign: Schema.optional(Schema.Literal(true)),
  rev: NonNegativeInt,
});
export type KinProjectRow = typeof KinProjectRow.Type;
export const KIN_PROJECT_BILLING = ["fixed", "hourly", "retainer"] as const;
export const KinProjectBilling = Schema.Literals(KIN_PROJECT_BILLING);
export type KinProjectBilling = typeof KinProjectBilling.Type;
export const KinBillableHours = Schema.String.check(Schema.isPattern(/^\d{1,9}(?:\.\d{1,3})?$/u));
const HourlyTerms = {
  billableHours: Schema.optional(Schema.NullOr(KinBillableHours)),
  hourlyRate: Schema.optional(Schema.NullOr(KinMoney)),
  hourlyCap: Schema.optional(Schema.NullOr(KinMoney)),
  /** A project-to-date total, before deducting invoices. Never inferred from legacy value. */
  agreedTotal: Schema.optional(Schema.NullOr(KinMoney)),
};
export const KinProjectDetail = Schema.Struct({
  ...KinProjectRow.fields,
  notes: KinText,
  repos: Schema.Array(KinRepoName),
  // Absent from hosts before the project spine.
  billing: Schema.optional(Schema.NullOr(KinProjectBilling)),
  ...HourlyTerms,
  value: Schema.optional(Schema.NullOr(KinMoney)),
  startsOn: Schema.optional(Schema.NullOr(KinDay)),
  /** A retainer's next renewal day. */
  renewsOn: Schema.optional(Schema.NullOr(KinDay)),
  /** Days of notice before `renewsOn` to end or change the contract; absent from older hosts. */
  noticeDays: Schema.optional(Schema.NullOr(NonNegativeInt)),
  /** The people and agents on it besides its lead (`owner`). Membership only; it grants nothing. */
  members: Schema.optional(Schema.Array(KinWorkPrincipal)),
  /** A campaign's audience, the contacts carrying this tag; kept on one turned back to a project. */
  audience: Schema.optional(Schema.NullOr(KinPartyTag)),
  /** Why `health` is what it is. */
  healthBecause: Schema.Struct({
    targetPassed: Schema.Boolean,
    late: NonNegativeInt,
    waitingOverAWeek: NonNegativeInt,
    // Linked to this project only, never guessed from its client. Absent from older hosts.
    overdueInvoices: Schema.optional(NonNegativeInt),
    /** Its client past their check-in days: since the last contact, or null when none is recorded. */
    noContact: Schema.optional(
      Schema.Struct({ lastContactAt: Schema.NullOr(IsoDateTime), days: NonNegativeInt }),
    ),
  }),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: Schema.NullOr(IsoDateTime),
  seq: NonNegativeInt,
});
export type KinProjectDetail = typeof KinProjectDetail.Type;

/** One line of a client's or project's history: a change to it or to something pointing at it. */
export const KinWorkHistoryItem = Schema.Struct({
  ...KinRecordChange.fields,
  /** The entry the change happened to, as it is now. */
  record: Schema.Struct({
    ...KinRecordRef.fields,
    list: KinWorkListName,
    listName: Schema.optional(KinRecordListName),
  }),
});
export type KinWorkHistoryItem = typeof KinWorkHistoryItem.Type;

/** Who a blocked entry waits on: a person or lead, or the client when nobody on our side is named. */
export const KinBlockedOn = Schema.Union([
  ...KinWorkPrincipal.members,
  Schema.TaggedStruct("party", KinRecordRef.fields),
]);
export type KinBlockedOn = typeof KinBlockedOn.Type;
/** What someone logged by hand or a lead was told of. */
export const KinTouchKind = Schema.Literals(["call", "meeting", "email", "message", "other"]);
export type KinTouchKind = typeof KinTouchKind.Type;
/**
 * A personal exchange (logged, or a meeting that has passed) or a financial activity.
 * Issued invoices, quotes and received payments never reset the check-in clock.
 */
export const KinClientTouch = Schema.Struct({
  /** A logged one's id; Kin's own are `record:<key>` or `payment:<id>` and can't be removed. */
  id: TrimmedNonEmptyString,
  at: IsoDateTime,
  kind: Schema.Literals([...KinTouchKind.literals, "invoice", "quote", "payment"]),
  note: KinText,
  /** Who on our side, by name, when known. */
  who: Schema.NullOr(KinTrimmedText),
  logged: Schema.Boolean,
  /** Whether the current viewer may remove this logged touch; absent on older hosts. */
  removable: Schema.optional(Schema.Boolean),
  /** The entry it comes from, for Kin's own. */
  record: Schema.NullOr(KinRecordRef),
  /** That entry's issued number (INV/26-27/004), once it has one. */
  number: Schema.optional(TrimmedNonEmptyString),
});
export type KinClientTouch = typeof KinClientTouch.Type;
/** A milestone with its tasks' progress. `atRisk`: due within a week with late or later work. */
export const KinMilestone = Schema.Struct({
  ...KinRecordRef.fields,
  state: KinRecordState,
  dueAt: Schema.NullOr(IsoDateTime),
  dueAllDay: Schema.Boolean,
  total: NonNegativeInt,
  done: NonNegativeInt,
  late: Schema.Boolean,
  atRisk: Schema.Boolean,
  rev: NonNegativeInt,
});
export type KinMilestone = typeof KinMilestone.Type;
/** A task made from a doc section that has changed since the task was written from it. */
export const KinSpecChange = Schema.Struct({
  record: KinRecordRef,
  doc: KinRecordRef,
  section: Schema.String,
  /** The section is no longer in the doc. */
  gone: Schema.Boolean,
});
export type KinSpecChange = typeof KinSpecChange.Type;
/** One person or agent on the project, with what they hold in it. */
export const KinProjectPerson = Schema.Struct({
  who: KinWorkPrincipal,
  lead: Schema.Boolean,
  member: Schema.Boolean,
  open: NonNegativeInt,
  late: NonNegativeInt,
});
export type KinProjectPerson = typeof KinProjectPerson.Type;
/** Money against the project, per currency: never summed across currencies. */
export const KinProjectMoney = Schema.Struct({
  /** Accepted quotes only on hosts that separate those awaiting acceptance. */
  quoted: Schema.Array(KinMoney),
  awaitingAcceptance: Schema.optional(Schema.Array(KinMoney)),
  invoiced: Schema.Array(KinMoney),
  received: Schema.Array(KinMoney),
  unpaid: Schema.Array(KinMoney),
});
export type KinProjectMoney = typeof KinProjectMoney.Type;

/** Deals counted with their values, one per currency, never summed across currencies. */
const KinDealsCounted = Schema.Struct({ count: NonNegativeInt, values: Schema.Array(KinMoney) });
/**
 * A campaign's results, counted by the host from what the reader sees in Clients: open prospects
 * and clients whose `source` is the campaign, their open and won deals, and its audience.
 */
export const KinCampaignResults = Schema.Struct({
  prospects: NonNegativeInt,
  clients: NonNegativeInt,
  open: KinDealsCounted,
  won: KinDealsCounted,
  /** Open contacts carrying the audience tag. */
  audience: NonNegativeInt,
});
export type KinCampaignResults = typeof KinCampaignResults.Type;

export const KinProjectPage = Schema.Struct({
  project: KinProjectDetail,
  counts: Schema.Struct({
    open: NonNegativeInt,
    doing: NonNegativeInt,
    waiting: NonNegativeInt,
    done: NonNegativeInt,
    dropped: NonNegativeInt,
    late: NonNegativeInt,
  }),
  /** Waiting entries, longest waiting first. */
  blocked: Schema.Array(
    Schema.Struct({ record: KinRecord, on: Schema.NullOr(KinBlockedOn), since: IsoDateTime }),
  ),
  /** The soonest-due open entry that is not late yet. */
  nextDue: Schema.NullOr(KinRecord),
  /** Pull requests linked to its open entries; an entry closes when its pull request merges. */
  pullRequests: Schema.Array(
    Schema.Struct({ url: Schema.String, number: NonNegativeInt, record: KinRecordRef }),
  ),
  /** The last seven days of its history, newest first. */
  changedThisWeek: Schema.Struct({
    items: Schema.Array(KinWorkHistoryItem),
    total: NonNegativeInt,
  }),
  lookedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  sinceLooked: Schema.optional(
    Schema.Struct({
      total: NonNegativeInt,
      items: Schema.Array(KinWorkHistoryItem).check(Schema.isMaxLength(3)),
    }),
  ),
  // Absent from hosts before the project spine.
  /** By due date, undated last. */
  milestones: Schema.optional(Schema.Array(KinMilestone)),
  /** Its lead, members, then anyone else holding its open tasks. */
  people: Schema.optional(Schema.Array(KinProjectPerson)),
  /** Meetings from a day ago onwards, soonest first; a passed one stays until it is closed. */
  meetings: Schema.optional(Schema.Array(KinRecord)),
  specChanged: Schema.optional(Schema.Array(KinSpecChange)),
  money: Schema.optional(KinProjectMoney),
  hourlyEstimate: Schema.optional(
    Schema.Union([
      Schema.Struct({
        problem: Schema.Literals(["hours", "rate", "hoursAndRate", "currency", "overflow"]),
      }),
      Schema.Struct({ total: KinMoney, invoiced: KinMoney, remaining: KinMoney }),
    ]),
  ),
  /** What this reader may change on it; absent from older hosts. */
  can: Schema.optional(
    Schema.Struct({
      people: Schema.Boolean,
      edit: Schema.optional(Schema.Boolean),
      /** Set or clear its note for every task; absent from older hosts. */
      note: Schema.optional(Schema.Boolean),
    }),
  ),
  /** Its note for every task; absent with none, and from older hosts. */
  note: Schema.optional(KinProjectNote),
  /** A campaign's results, for a reader with Clients. */
  results: Schema.optional(KinCampaignResults),
  seq: NonNegativeInt,
  asOf: IsoDateTime,
});
export type KinProjectPage = typeof KinProjectPage.Type;
export const KIN_WORK_WS_METHODS = {
  looked: "kin.work.looked",
  discuss: "kin.work.discuss",
} as const;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);
// Tasks reach a teammate's session too, and the server shows them only their view of them
// (`teamView.ts`); clients, projects, confirming and sharing are the owner's.
export const KinWorkRpcs = [
  Rpc.make(KIN_WORK_WS_METHODS.looked, {
    payload: KinWorkLookedInput,
    success: Schema.Struct({}),
    error,
  }),
  Rpc.make(KIN_WORK_WS_METHODS.discuss, {
    payload: KinWorkDiscussInput,
    success: KinWorkDiscussResult,
    error,
  }),
] as const;

export const KIN_WORK_RPC_SCOPES = {
  [KIN_WORK_WS_METHODS.looked]: AuthKinChatScope,
  [KIN_WORK_WS_METHODS.discuss]: AuthKinChatScope,
} as const;
