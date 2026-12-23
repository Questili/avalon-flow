import { STORED_ID } from "./avalonStoredIds.ts";
import * as Effect from "effect/Effect";
import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import {
  EnvironmentId,
  IsoDateTime,
  NonNegativeInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { AvalonMonth } from "./avalonChart.ts";
import {
  avalonEntityId,
  AVALON_PAGE_CAP,
  AvalonPageInputFields,
  AvalonWorkPageFields,
} from "./avalonSchemas.ts";
import {
  AvalonRecordName,
  AvalonAgentId,
  AvalonAttachment,
  AvalonChat,
  AvalonChatError,
  AvalonChatId,
  AvalonChatTaskRef,
  AvalonChoiceOption,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonSendTry,
  AvalonText,
  AvalonTrimmedText,
  AvalonWidgetId,
} from "./avalonChat.ts";
import {
  AvalonDay,
  AvalonFieldValue,
  AvalonFileRef,
  AvalonListId,
  AvalonMoney,
  AvalonMoneyTotals,
  AvalonSignedMoney,
  AvalonBankKnown,
  AvalonPayment,
  AvalonRepeatRule,
} from "./avalonMoney.ts";

/**
 * Work: everything someone owes someone, as entries in lists. Built in: Work, and the light CRM's
 * clients (and vendors), their contacts and projects. Owner-only reads and writes; amounts later.
 */
export const AvalonRecordId = avalonEntityId("AvalonRecordId");
export type AvalonRecordId = typeof AvalonRecordId.Type;
/** The short handle leads cite and people see small, such as `W-142`. Server-issued per list. */
export const AvalonRecordKey = Schema.String.check(
  Schema.isPattern(/^[A-Z][A-Z0-9]{0,7}-[1-9]\d{0,8}$/),
);
export type AvalonRecordKey = typeof AvalonRecordKey.Type;

/** Five fixed classes; a list may rename their labels later, never add one. */
const AVALON_RECORD_STATES = ["open", "doing", "waiting", "done", "dropped"] as const;
export const AvalonRecordState = Schema.Literals(AVALON_RECORD_STATES);
export type AvalonRecordState = typeof AvalonRecordState.Type;
/** What every screen calls a state its list never renamed; the stored and tool value stays the id. */
export const AVALON_RECORD_STATE_WORDS: Readonly<Record<AvalonRecordState, string>> = {
  open: "Open",
  doing: "In progress",
  waiting: "Waiting",
  done: "Done",
  dropped: "Dropped",
};
/** A task not started isn't "Open": Tasks' Open view also holds the ones in progress or waiting. */
export const AVALON_TASK_STATE_WORDS: Readonly<Record<AvalonRecordState, string>> = {
  ...AVALON_RECORD_STATE_WORDS,
  open: "Not started",
};
/** The Work list's kinds: one field, so a request that turns out to be a bug keeps its key. */
/** A `meeting` has its start as `dateAt` and the people in it as `attendees`. */
export const AvalonRecordCategory = Schema.Literals(["task", "issue", "obligation", "meeting"]);
export type AvalonRecordCategory = typeof AvalonRecordCategory.Type;
/** Who has to do it: `theirs` when the other party owes it and the owner is whoever chases. */
export const AvalonRecordSide = Schema.Literals(["ours", "theirs"]);
export type AvalonRecordSide = typeof AvalonRecordSide.Type;

/** An owner, assigner or the one waited on: a person or a lead, always someone on our side. */
export const AvalonWorkPrincipal = Schema.Union([
  Schema.TaggedStruct("person", { personId: AvalonPersonId }),
  Schema.TaggedStruct("agent", { agentId: AvalonAgentId }),
]);
export type AvalonWorkPrincipal = typeof AvalonWorkPrincipal.Type;
/** Who made a change: a principal, or Avalon itself from a worker or GitHub event. */
export const AvalonWorkActor = Schema.Union([
  ...AvalonWorkPrincipal.members,
  Schema.TaggedStruct("system", {}),
]);
export type AvalonWorkActor = typeof AvalonWorkActor.Type;

const AvalonPullRequestRef = Schema.Struct({ url: Schema.String, number: NonNegativeInt });

/** The built-in lists. Only `work` entries are tasks; milestones belong to projects. */
export const AvalonWorkListName = Schema.Literals([
  "work",
  "clients",
  "contacts",
  "projects",
  "milestones",
  "goals",
]);
export type AvalonWorkListName = typeof AvalonWorkListName.Type;
/** A built-in list newer than `AvalonWorkListName`: an older client reads its entries as Work. */
export const AvalonRecordListName = Schema.Literals(["deals"]);
export type AvalonRecordListName = typeof AvalonRecordListName.Type;
/** A client or a vendor: one list, by kind. A prospect goes out as a client with `prospect`. */
export const AvalonPartyKind = Schema.Literals(["client", "vendor"]);
export type AvalonPartyKind = typeof AvalonPartyKind.Type;
/** Another entry, as it is now, to open it by key. */
export const AvalonRecordRef = Schema.Struct({
  recordId: AvalonRecordId,
  /** A doc's key, or the id of a Space's record. */
  key: AvalonRecordName,
  title: AvalonTrimmedText,
});
export type AvalonRecordRef = typeof AvalonRecordRef.Type;
/** A client or vendor an entry or project is for. `kind` is absent from hosts before it was sent. */
export const AvalonPartyRef = Schema.Struct({
  ...AvalonRecordRef.fields,
  kind: Schema.optional(AvalonPartyKind),
});
export type AvalonPartyRef = typeof AvalonPartyRef.Type;
/** `owner/name` on GitHub. */
export const AvalonRepoName = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/),
);
export type AvalonRepoName = typeof AvalonRepoName.Type;

/**
 * What the reader may do to an entry, decided by the checks its writes run. A screen offers
 * exactly these; absent from older hosts.
 */
export const AvalonRecordCan = Schema.Struct({
  /** States it may move to from where it is now; empty when its state isn't theirs to change. */
  states: Schema.Array(AvalonRecordState),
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
export type AvalonRecordCan = typeof AvalonRecordCan.Type;

/**
 * Where a promise (an obligation) was made, as its reader may follow it: a meeting or mail logged
 * on its client, a chat message, or words someone typed. `chatId` and `messageId` only where the
 * reader may open that chat; `at` is when the meeting, mail or message happened.
 */
export const AvalonPromiseFrom = Schema.Struct({
  kind: Schema.Literals(["meeting", "mail", "chat", "note"]),
  at: Schema.optional(IsoDateTime),
  /** A typed note's own words. */
  note: Schema.optional(AvalonTrimmedText),
  chatId: Schema.optional(AvalonChatId),
  messageId: Schema.optional(AvalonMessageId),
});
export type AvalonPromiseFrom = typeof AvalonPromiseFrom.Type;

/** A step's words: one checklist line under a task. */
export const AVALON_WORK_STEP_MAX = 200;
/** How many steps a task holds. */
export const AVALON_WORK_STEPS_MAX = 30;
export const AvalonWorkStepTitle = AvalonTrimmedText.check(
  Schema.isMaxLength(AVALON_WORK_STEP_MAX),
);
/** A checklist line under a task, in order: never a task of its own, with no holder or date. */
export const AvalonWorkStep = Schema.Struct({ title: AvalonWorkStepTitle, done: Schema.Boolean });
export type AvalonWorkStep = typeof AvalonWorkStep.Type;
export const AvalonWorkSteps = Schema.Array(AvalonWorkStep).check(
  Schema.isMaxLength(AVALON_WORK_STEPS_MAX),
);
/** How many of a task's steps are ticked, of how many: "2 of 4". */
export const AvalonWorkStepCount = Schema.Struct({ done: NonNegativeInt, of: NonNegativeInt });
export type AvalonWorkStepCount = typeof AvalonWorkStepCount.Type;

/** How many people and agents may be on a task besides its holder. */
export const AVALON_WORK_ALSO_ON_MAX = 10;

/** Who is in (or would be in) a task's discussion chat. */
export const AvalonTaskDiscussionMember = Schema.Struct({
  principal: AvalonWorkPrincipal,
  name: AvalonTrimmedText,
});
export type AvalonTaskDiscussionMember = typeof AvalonTaskDiscussionMember.Type;

export const AVALON_TASK_DISCUSSION_PREVIEW_MAX = 140;
export const AVALON_TASK_DISCUSSION_DETAIL_PREVIEW_MAX = 240;

/** Summary of a task's linked discussion chat, shown on task detail and task list rows. */
export const AvalonTaskDiscussion = Schema.Struct({
  /** Null when nobody has opened Discuss yet. */
  chatId: Schema.NullOr(AvalonChatId),
  /** Unread messages for the viewer in the linked task chat; 0 when no chat exists yet. */
  unread: NonNegativeInt,
  /** Latest non-deleted message in the task chat (short one-line preview), if one exists. */
  lastMessage: Schema.NullOr(
    Schema.Struct({
      body: AvalonText,
      author: AvalonWorkActor,
      authorName: AvalonTrimmedText,
      at: IsoDateTime,
      attachmentCount: NonNegativeInt,
      attachmentName: Schema.optional(AvalonTrimmedText),
      codingAgent: Schema.optional(Schema.String),
    }),
  ),
  /** Active chat members (or task people before open). Sent on task detail, omitted on list rows. */
  members: Schema.optional(Schema.Array(AvalonTaskDiscussionMember)),
});
export type AvalonTaskDiscussion = typeof AvalonTaskDiscussion.Type;

/** One slim list row, about 150 bytes: what a list, the profile and the prompt show. */
export const AvalonRecord = Schema.Struct({
  recordId: AvalonRecordId,
  orgId: AvalonOrgId,
  key: AvalonRecordKey,
  title: AvalonTrimmedText,
  state: AvalonRecordState,
  mistaken: Schema.optional(Schema.Literal(true)),
  /** Set only while `waiting`. */
  waitingOn: Schema.NullOr(AvalonWorkPrincipal),
  owner: AvalonWorkPrincipal,
  category: Schema.NullOr(AvalonRecordCategory),
  side: AvalonRecordSide,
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
  pullRequest: Schema.NullOr(AvalonPullRequestRef),
  rev: NonNegativeInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: Schema.NullOr(IsoDateTime),
  // Optional below: absent when unset, and from hosts older than the clients slice.
  /** The client or vendor it is for, which makes it part of that client's record. */
  party: Schema.optional(AvalonPartyRef),
  project: Schema.optional(AvalonRecordRef),
  repo: Schema.optional(AvalonRepoName),
  /** True when its project or client is labelled sensitive, whatever its own label says. */
  sensitiveInherited: Schema.optional(Schema.Literal(true)),
  /** The owner shared it with the team. */
  shared: Schema.optional(Schema.Literal(true)),
  // Defined lists, such as expenses (slice 5); absent on Work and the light CRM.
  /** The defined list it is in. */
  list: Schema.optional(AvalonListId),
  /** Its category among the list's own, such as an expense's `travel`. */
  listCategory: Schema.optional(AvalonTrimmedText),
  /** Below zero only on an expense: a refund or credit. */
  amount: Schema.optional(AvalonSignedMoney),
  /** When it happened, was issued or starts; `dateAllDay` as for `dueAt`. */
  dateAt: Schema.optional(IsoDateTime),
  dateAllDay: Schema.optional(Schema.Boolean),
  repeat: Schema.optional(AvalonRepeatRule),
  /** An invoice's amount less the payments received against it. */
  balance: Schema.optional(AvalonMoney),
  /** Of what settled an invoice, the money paid in; absent from older servers. */
  received: Schema.optional(AvalonMoney),
  /** Tax the client deducted at source: it settles the invoice but is not money received. */
  tdsDeducted: Schema.optional(AvalonMoney),
  /** In a defined list's own rows, its fields by key, as its definition types them. */
  fields: Schema.optional(Schema.Record(Schema.String, AvalonFieldValue)),
  /** What the reader may do to it now. */
  can: Schema.optional(AvalonRecordCan),
  /** Who gave it to its holder, when that is someone else; absent from older hosts. */
  givenBy: Schema.optional(AvalonWorkPrincipal),
  /** Who handed it back to its holder, and when, until it is given again or closed. */
  handedBack: Schema.optional(Schema.Struct({ by: AvalonWorkPrincipal, at: IsoDateTime })),
  /** Who marked it private ("Only me"), while it is; absent when unknown or not marked. */
  markedBy: Schema.optional(AvalonPersonId),
  /** Its true list when that is newer than older clients know, such as a deal. */
  listName: Schema.optional(AvalonRecordListName),
  /** A promise's source on detail, client and deal pages. */
  from: Schema.optional(AvalonPromiseFrom),
  /** A task's steps, ticked of all; absent with none, and from older hosts. */
  steps: Schema.optional(AvalonWorkStepCount),
  /** Someone marked the task urgent: first within its day; absent otherwise. */
  urgent: Schema.optional(Schema.Literal(true)),
  /** A task's people and agents besides its holder; absent with none, and from older hosts. */
  alsoOn: Schema.optional(Schema.Array(AvalonWorkPrincipal)),
  /** Linked task discussion summary: on task detail always, and on list rows when a chat exists. */
  discussion: Schema.optional(AvalonTaskDiscussion),
});
export type AvalonRecord = typeof AvalonRecord.Type;

/**
 * An `AvalonRecord` as `acceptCompactRows` sends it: no `orgId` (the input's), nulls and `false`
 * flags left out, `confirmed` left out when true, and `can` left out when it is the answer's.
 */
export const AvalonRecordCompact = Schema.Struct({
  ...AvalonRecord.fields,
  orgId: Schema.optional(AvalonOrgId),
  waitingOn: Schema.optional(AvalonWorkPrincipal),
  category: Schema.optional(AvalonRecordCategory),
  dueAt: Schema.optional(IsoDateTime),
  dueAllDay: Schema.optional(Schema.Literal(true)),
  late: Schema.optional(Schema.Literal(true)),
  confirmed: Schema.optional(Schema.Literal(false)),
  sensitive: Schema.optional(Schema.Literal(true)),
  working: Schema.optional(Schema.Literal(true)),
  pullRequest: Schema.optional(AvalonPullRequestRef),
  closedAt: Schema.optional(IsoDateTime),
});
export type AvalonRecordCompact = typeof AvalonRecordCompact.Type;

export const AvalonRecordLinkKind = Schema.Literals([
  "message",
  "worker",
  "pull_request",
  "record",
  "memory",
  "url",
]);
export type AvalonRecordLinkKind = typeof AvalonRecordLinkKind.Type;
/** `source`: where it came from. `attempt`: a worker doing it. `evidence`: proof it happened. */
export const AvalonRecordRelation = Schema.Literals([
  "source",
  "attempt",
  "evidence",
  "relates",
  "blocks",
  "parent",
]);
export type AvalonRecordRelation = typeof AvalonRecordRelation.Type;
export const AvalonRecordLink = Schema.Struct({
  kind: AvalonRecordLinkKind,
  relation: AvalonRecordRelation,
  /** A message, worker, record or memory item id, or a URL. */
  target: Schema.String,
  /** Message links name their chat so a client can open it. */
  chatId: Schema.NullOr(AvalonChatId),
  /**
   * Set on a message link into a chat this reader may not open; `chatId` and `label` are then
   * null. `agent` is the name of the agent that chat was with, when it had one.
   */
  closedChat: Schema.optional(Schema.Struct({ agent: Schema.NullOr(AvalonText) })),
  // Server-written: a PR number, a worker title. Plain text, never markup.
  label: Schema.NullOr(AvalonText),
  createdAt: IsoDateTime,
  /** A `record` link's other end as it is now, to open it by key; absent once it is gone. */
  record: Schema.optional(AvalonRecordRef),
  /** That record's issued number (INV/26-27/004), once it has one. */
  number: Schema.optional(TrimmedNonEmptyString),
  /** That record is a deleted doc: the link stays, and says so. Absent from older hosts. */
  deleted: Schema.optional(Schema.Literal(true)),
  /**
   * A `worker` link's run, as its task card shows it: the thread (in `remoteEnvironmentId` when
   * that is set, else on this host) and the draft pull request Avalon opened from it.
   */
  worker: Schema.optional(
    Schema.Struct({
      threadId: Schema.NullOr(ThreadId),
      remoteEnvironmentId: Schema.NullOr(EnvironmentId),
      running: Schema.Boolean,
      pullRequest: Schema.NullOr(AvalonPullRequestRef),
    }),
  ),
});
export type AvalonRecordLink = typeof AvalonRecordLink.Type;

export const AvalonRecordChangeVia = Schema.Literals([
  "lead",
  "owner",
  "worker",
  "github",
  "import",
]);
export type AvalonRecordChangeVia = typeof AvalonRecordChangeVia.Type;
/** One line of an entry's history. Values are shown as text: a state, a key, an ISO time. */
export const AvalonRecordChange = Schema.Struct({
  seq: NonNegativeInt,
  at: IsoDateTime,
  by: AvalonWorkActor,
  via: AvalonRecordChangeVia,
  kind: Schema.Literals(["created", "updated", "linked"]),
  fields: Schema.Array(
    Schema.Struct({
      field: TrimmedNonEmptyString,
      from: Schema.NullOr(Schema.String),
      to: Schema.NullOr(Schema.String),
    }),
  ),
  /** An agent's change: the person it acted for, so it reads "Arjun, via Chief of staff". */
  askedBy: Schema.optional(AvalonPersonId),
  /** A person's change through one of their coding-agent keys: that key's name. */
  codingAgent: Schema.optional(Schema.String),
});
export type AvalonRecordChange = typeof AvalonRecordChange.Type;
/** `codingAgent` as read by a teammate who isn't the key's person: the key's own name is not theirs. */
export const AVALON_CODING_AGENT_UNNAMED = "a coding agent";
/** The field a change carries when Avalon took a question's default: no list field's key has a colon. */
export const AVALON_TAKEN_DEFAULT_FIELD = `${STORED_ID.prefix}default`;
/**
 * The field a change carries when the person a question waited on dismissed it without choosing,
 * which stopped the task waiting on them: the question's id in `to`.
 */
export const AVALON_DISMISSED_FIELD = `${STORED_ID.prefix}dismissed`;
/**
 * The field a change carries when the person a task waited on said on Avalon's card that what it
 * waited on is done, which put it back to open: the card's id in `to`.
 */
export const AVALON_WAITED_DONE_FIELD = `${STORED_ID.prefix}waited`;
/** The field a deal's hand-over carries for each next step that went with it: the step's key in `to`. */
export const AVALON_DEAL_STEP_FIELD = `${STORED_ID.prefix}step`;
/**
 * A note on an entry from anyone who sees it, a person or an agent. It never changes the entry.
 * A removed one keeps its place with no words or files.
 */
export const AvalonRecordComment = Schema.Struct({
  commentId: TrimmedNonEmptyString,
  /** Its place among the entry's comments, from 1: the cursor for older ones. */
  seq: NonNegativeInt,
  at: IsoDateTime,
  by: AvalonWorkPrincipal,
  /** An agent's comment: the person whose turn it wrote it in. */
  askedBy: Schema.optional(AvalonPersonId),
  /** A person's comment through one of their coding-agent keys: that key's name. */
  codingAgent: Schema.optional(Schema.String),
  body: AvalonText,
  files: Schema.Array(AvalonAttachment),
  removed: Schema.optional(Schema.Struct({ at: IsoDateTime, by: AvalonWorkPrincipal })),
  /** This viewer may remove it: its author, or the owner level. */
  canRemove: Schema.optional(Schema.Boolean),
  /** Set when this comment was saved in a turn that had read outside text; rendered for the viewer. */
  afterReading: Schema.optional(Schema.String),
});
export type AvalonRecordComment = typeof AvalonRecordComment.Type;

/**
 * A card in a chat waiting on someone that is about this entry: a mail to Confirm (`send`) or an
 * agent's open question. Only on the sheet of someone who reads that chat.
 */
export const AvalonRecordWaiting = Schema.Struct({
  kind: Schema.Literals(["send", "question"]),
  chatId: AvalonChatId,
  messageId: AvalonMessageId,
  widgetId: AvalonWidgetId,
  /** One line: a mail's recipients and subject, or the question. */
  preview: AvalonText,
  files: Schema.Array(Schema.Struct({ name: Schema.String, mimeType: Schema.String })),
  at: IsoDateTime,
});
export type AvalonRecordWaiting = typeof AvalonRecordWaiting.Type;

/**
 * A project's one note for every task: a comment on the project, shown at the top of each of its
 * tasks to whoever sees the project. Never copied into a task.
 */
export const AvalonProjectNote = Schema.Struct({
  body: AvalonText,
  at: IsoDateTime,
  by: AvalonWorkPrincipal,
  codingAgent: Schema.optional(Schema.String),
  project: AvalonRecordRef,
  /** Set when this note was saved in a turn that had read outside text; rendered for the viewer. */
  afterReading: Schema.optional(Schema.String),
});
export type AvalonProjectNote = typeof AvalonProjectNote.Type;

export const AVALON_RECORD_LINKED_FROM_CAP = 50;
/** The other way round from `links`, on a record's and a doc's sheet. */
export const AvalonLinkedFromFields = {
  /**
   * Entries and docs that link to this one and the reader may see, newest first, at most
   * `AVALON_RECORD_LINKED_FROM_CAP`: `record` links whose `target` and `record` are the one linking
   * here. Absent when none link here, and from older hosts.
   */
  linkedFrom: Schema.optional(Schema.Array(AvalonRecordLink)),
  /** How many more past the cap, of those the reader may see. */
  linkedFromMore: Schema.optional(NonNegativeInt),
};

/** The first change an agent made to an entry after its turn read text from outside. */
export const AvalonRecordAfterReading = Schema.Struct({
  /** It made the entry; otherwise it changed one already there. */
  made: Schema.Boolean,
  /** What a person reads for what the turn had read, such as a mail's sender and subject. */
  source: Schema.String,
});
export type AvalonRecordAfterReading = typeof AvalonRecordAfterReading.Type;

/** An entry with everything the entry sheet shows. */
export const AvalonRecordDetail = Schema.Struct({
  creditOffer: Schema.optionalKey(
    Schema.Struct({ receipt: AvalonRecordKey, amount: AvalonMoney, receivedOn: AvalonDay }),
  ),
  credited: Schema.optionalKey(AvalonMoney),
  ...AvalonRecord.fields,
  lookedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  notes: AvalonText,
  /** A task's milestone; absent with none, and from older hosts. */
  milestone: Schema.optional(AvalonRecordRef),
  /** Open choices in the same project. On a milestone these are unlinked tasks. */
  milestoneChoices: Schema.optional(
    Schema.Array(
      Schema.Struct({
        key: AvalonRecordKey,
        title: AvalonTrimmedText,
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
  tasks: Schema.optional(Schema.Array(AvalonRecord)),
  /** The chat and message it came from, when it came from one. */
  source: Schema.Struct({
    chatId: Schema.NullOr(AvalonChatId),
    messageId: Schema.NullOr(AvalonMessageId),
  }),
  /** The human who gave it to its current owner. The only authority a lead's work on it has. */
  assignedBy: Schema.NullOr(AvalonWorkPrincipal),
  assignedAt: Schema.NullOr(IsoDateTime),
  /** The agent that gave it to its current holder, when one did; absent from older hosts. */
  assignedByAgent: Schema.optional(AvalonAgentId),
  /** The one line on why its holder was picked. */
  reason: Schema.optional(AvalonText),
  createdBy: AvalonWorkActor,
  links: Schema.Array(AvalonRecordLink),
  ...AvalonLinkedFromFields,
  /** Newest first, at most `AVALON_RECORD_CHANGES_CAP`. */
  changes: Schema.Array(AvalonRecordChange),
  /** This entry's latest change number, links included: compare with a `changed` event's. */
  seq: Schema.optional(NonNegativeInt),
  /** The files its file fields keep, such as a receipt. */
  files: Schema.optional(Schema.Array(AvalonFileRef)),
  /** An invoice's payments, newest first, voided ones included. */
  payments: Schema.optional(Schema.Array(AvalonPayment)),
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
  askedBy: Schema.optional(AvalonPersonId),
  /** The newest `AVALON_RECORD_COMMENTS_PAGE` comments, oldest first; absent from older hosts. */
  comments: Schema.optional(Schema.Array(AvalonRecordComment)),
  /** There are comments before the first of `comments`. */
  olderComments: Schema.optional(Schema.Boolean),
  /** How many comments stand before the first of `comments`; absent with none, and from older hosts. */
  olderCommentCount: Schema.optional(NonNegativeInt),
  /** How many changes stand before the last of `changes`; absent with none, and from older hosts. */
  olderChanges: Schema.optional(NonNegativeInt),
  /** The newest card waiting on someone about it, for a viewer who reads its chat. */
  waiting: Schema.optional(AvalonRecordWaiting),
  /** Its project's note for every task, for a viewer who sees the project; absent with none. */
  projectNote: Schema.optional(AvalonProjectNote),
  /**
   * The day its holder is back, on their calendar, while the line telling them it is theirs
   * waits for that; absent otherwise, and from older hosts.
   */
  toldWhenBack: Schema.optional(AvalonDay),
  /** An invoice's: how far Avalon sees the bank, for whether it was paid; absent from older hosts. */
  bankKnown: Schema.optional(AvalonBankKnown),
  /**
   * A task's steps in order, `[]` with none; absent on anything else and from older hosts. Who may
   * change the task (`can.edit`) ticks, adds and removes them and marks it urgent.
   */
  checklist: Schema.optional(AvalonWorkSteps),
  /** Made or changed by an agent after its turn read outside text; absent otherwise. */
  afterReading: Schema.optional(AvalonRecordAfterReading),
});
export type AvalonRecordDetail = typeof AvalonRecordDetail.Type;
export const AVALON_RECORD_CHANGES_CAP = 50;
export const AVALON_RECORDS_PAGE_CAP = AVALON_PAGE_CAP;

/** How a defined list's totals split: none, its categories, or its entries' dates. */
export const AvalonListGroupBy = Schema.Literals(["none", "category", "month", "financialYear"]);
export type AvalonListGroupBy = typeof AvalonListGroupBy.Type;
const AvalonListSums = {
  /** Full amounts, whichever way the money went. */
  total: AvalonMoneyTotals,
  /** The bank transactions list's money in, money out, and in less out. */
  moneyIn: Schema.optional(AvalonMoneyTotals),
  moneyOut: Schema.optional(AvalonMoneyTotals),
  net: Schema.optional(AvalonMoneyTotals),
  /** In a list whose entries are paid over time: what the open ones still have unpaid. */
  owed: Schema.optional(AvalonMoneyTotals),
  /** With `paidFrom` or `paidTo`: the payments made in those days, not the entries' amounts. */
  received: Schema.optional(AvalonMoneyTotals),
  /** Quotes: those sent and waiting for an answer, and those accepted. Drafts aren't totalled. */
  sent: Schema.optional(AvalonMoneyTotals),
  accepted: Schema.optional(AvalonMoneyTotals),
};
/** `group` is a category, `2026-11` or `FY2026-27`; null is entries with none. */
export const AvalonListTotals = Schema.Struct({
  ...AvalonListSums,
  groups: Schema.Array(
    Schema.Struct({
      group: Schema.NullOr(Schema.String),
      count: NonNegativeInt,
      ...AvalonListSums,
    }),
  ),
});
export type AvalonListTotals = typeof AvalonListTotals.Type;

export const AvalonWorkListInput = Schema.Struct({
  orgId: AvalonOrgId,
  /** Default `work`; a defined list such as `expenses` lists its entries. */
  list: Schema.optional(AvalonListId),
  /** A lead's profile and the per-owner rows of the Work screen. */
  owner: Schema.optional(AvalonWorkPrincipal),
  states: Schema.optional(Schema.Array(AvalonRecordState)),
  mistakenOnly: Schema.optional(Schema.Literal(true)),
  /** Neither done nor dropped. Ignored when `states` is set. */
  open: Schema.optional(Schema.Boolean),
  /** `true`: only late entries. `false`: none that are late. Late is as of the first page. */
  late: Schema.optional(Schema.Boolean),
  /** Due at or before this time. */
  dueBy: Schema.optional(IsoDateTime),
  /** Due at or after this time. */
  dueAfter: Schema.optional(IsoDateTime),
  category: Schema.optional(AvalonRecordCategory),
  side: Schema.optional(AvalonRecordSide),
  /** A client's or vendor's key: its entries. `null`: entries with no client. */
  party: Schema.optional(Schema.NullOr(AvalonRecordKey)),
  /** A project's key: its entries, such as its issues with `category: "issue"`. */
  project: Schema.optional(AvalonRecordKey),
  repo: Schema.optional(AvalonRepoName),
  /** Case-insensitive match on title and notes. */
  text: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  // Defined lists only.
  /** One of the list's own categories. `null`: entries with none. */
  listCategory: Schema.optional(Schema.NullOr(AvalonTrimmedText.check(Schema.isMaxLength(60)))),
  /**
   * Its own date, or the day it was added when it has none, on or after this day and on or
   * before `dateTo`, in the owner's time zone.
   */
  dateFrom: Schema.optional(AvalonDay),
  dateTo: Schema.optional(AvalonDay),
  /** A payment was received against it on or after this day, and on or before `paidTo`. */
  paidFrom: Schema.optional(AvalonDay),
  paidTo: Schema.optional(AvalonDay),
  /**
   * A Paid expense whose money left the company's accounts on or after this day, and on or before
   * `spentTo`, in the owner's time zone: exactly what Money's "spent" counts. A partner's counts
   * on the day it was paid back, never while owed. Ignored by older servers.
   */
  spentFrom: Schema.optional(AvalonDay),
  spentTo: Schema.optional(AvalonDay),
  /**
   * `true`: only entries a figure counts, so a list opened from one matches it. `false`: only
   * suggestions nobody kept or dropped yet. Ignored by older servers.
   */
  kept: Schema.optional(Schema.Boolean),
  /** Also answer `totals` for everything the filter matches, split this way. First page only. */
  totalsBy: Schema.optional(AvalonListGroupBy),
  /** From the previous page's `nextCursor`. */
  ...AvalonPageInputFields,
  /** Answer `rows` and `can` in place of `records`; `avalonWorkListRecords` restores them. */
  acceptCompactRows: Schema.optional(Schema.Boolean),
  /**
   * Open tasks only, ordered by whose move each is for the reader (`avalonWorkMove`): Needs you,
   * Waiting on others, the rest; inside each, `avalonWorkMoveOrder`. Answers `moves` and `counts`.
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
export type AvalonWorkListInput = typeof AvalonWorkListInput.Type;

/** How many entries each tab of a list holds: every state, and late, with the rest of the filter. */
export const AvalonListStateCounts = Schema.Struct({
  all: NonNegativeInt,
  states: Schema.Array(Schema.Struct({ state: AvalonRecordState, count: NonNegativeInt })),
  late: NonNegativeInt,
  /** Expenses only: Paid ones whose money left this month, as Money's spent counts them. */
  thisMonth: Schema.optional(NonNegativeInt),
  /** The month `thisMonth` counts, `2026-11`, in the company's time zone. */
  month: Schema.optional(AvalonMonth),
});
export type AvalonListStateCounts = typeof AvalonListStateCounts.Type;

/** One client's entries under a list's filter; `party` null is entries with no client. */
export const AvalonListPartyTotals = Schema.Struct({
  party: Schema.NullOr(Schema.Struct({ key: AvalonRecordKey, title: AvalonTrimmedText })),
  count: NonNegativeInt,
  /** What its open entries still have unpaid, per currency. */
  owed: AvalonMoneyTotals,
  /** Of that, what is past due, as Money's Overdue counts it. */
  overdue: AvalonMoneyTotals,
});
export type AvalonListPartyTotals = typeof AvalonListPartyTotals.Type;

/** What a bank row was explained by: the entries it links, or a statement confirmed it as. */
export const AvalonBankRowMatch = Schema.Struct({
  key: AvalonRecordKey,
  to: Schema.Array(Schema.Struct({ key: AvalonRecordKey, title: AvalonTrimmedText })),
});
export type AvalonBankRowMatch = typeof AvalonBankRowMatch.Type;

/** An invoice row's days as Money counts them: when it falls due by its terms, when it was paid. */
export const AvalonInvoiceRowDays = Schema.Struct({
  key: AvalonRecordKey,
  /** An issued invoice's due, its client's terms counted where it has no date of its own. */
  dueAt: Schema.optional(IsoDateTime),
  /** A paid invoice's last payment day, in the owner's time zone; a credit note is none. */
  paidOn: Schema.optional(AvalonDay),
  /** A closed invoice a credit note settled with no payment: credited, never paid. */
  credited: Schema.optional(Schema.Literal(true)),
});
export type AvalonInvoiceRowDays = typeof AvalonInvoiceRowDays.Type;

export const AvalonWorkMoveGroup = Schema.Literals(["needsYou", "waiting", "rest"]);
export type AvalonWorkMoveGroup = typeof AvalonWorkMoveGroup.Type;

/** Where a Needs you row is drawn instead, outside the count (`avalonWorkMoveUnder`). */
export const AvalonWorkMoveUnder = Schema.Literals(["noDate", "comingUp"]);
export type AvalonWorkMoveUnder = typeof AvalonWorkMoveUnder.Type;

/** A card waiting on the reader about a task, with what its buttons post (`avalon.widgets.act`). */
export const AvalonWorkMoveCard = Schema.Struct({
  ...AvalonRecordWaiting.fields,
  revision: NonNegativeInt,
  options: Schema.Array(AvalonChoiceOption),
  /** A mail card's `send.mayHaveGone`: its Confirm needs the card itself, where it is ticked. */
  mayHaveGone: Schema.optional(AvalonSendTry),
});
export type AvalonWorkMoveCard = typeof AvalonWorkMoveCard.Type;

/** Where a row of a `byMove` page sits for the reader, and the one step it carries. */
export const AvalonWorkRowMove = Schema.Struct({
  key: AvalonRecordKey,
  group: AvalonWorkMoveGroup,
  card: Schema.optional(AvalonWorkMoveCard),
  /** A late task someone else holds for the reader: the holder's latest note. */
  said: Schema.optional(AvalonText),
  /** When the reader last nudged its holder, if that was today. */
  nudgedAt: Schema.optional(IsoDateTime),
  /** A task handed back to the reader: its holder's words on why, when they left any. */
  handedBackNote: Schema.optional(AvalonText),
  handedBackByCodingAgent: Schema.optional(Schema.Boolean),
  /** A task the reader holds: who last asked them today where it stands. */
  askedBy: Schema.optional(AvalonPersonId),
  askedByCodingAgent: Schema.optional(Schema.Boolean),
  /** A Needs you task nothing asks of yet: undated, or dated past the coming week. */
  under: Schema.optional(AvalonWorkMoveUnder),
});
export type AvalonWorkRowMove = typeof AvalonWorkRowMove.Type;

/** Every match of a `byMove` read, not just the page; `doneRecently` is done in the last 14 days. */
export const AvalonWorkMoveCounts = Schema.Struct({
  /** From a host that answers `under`, without the rows it puts there. */
  needsYou: NonNegativeInt,
  waiting: NonNegativeInt,
  rest: NonNegativeInt,
  doneRecently: NonNegativeInt,
  noDate: Schema.optional(NonNegativeInt),
  comingUp: Schema.optional(NonNegativeInt),
});
export type AvalonWorkMoveCounts = typeof AvalonWorkMoveCounts.Type;
/** Ordered open first, then soonest due, then key. `seq` is the change number the page is as of. */
export const AvalonWorkListResult = Schema.Struct({
  records: Schema.Array(AvalonRecord),
  ...AvalonWorkPageFields,
  /** Asked for with `totalsBy`: exact sums per currency of every match, not of this page. */
  totals: Schema.optional(AvalonListTotals),
  /** With `acceptCompactRows`, `records` is empty and the page is here. */
  rows: Schema.optional(Schema.Array(AvalonRecordCompact)),
  /** What the reader may do to every row in `rows` that carries no `can` of its own. */
  can: Schema.optional(AvalonRecordCan),
  /** Asked for with `byMove`: one per row of this page. */
  moves: Schema.optional(Schema.Array(AvalonWorkRowMove)),
  counts: Schema.optional(AvalonWorkMoveCounts),
  /** Asked for with `stateCounts`. */
  stateCounts: Schema.optional(AvalonListStateCounts),
  /** Asked for with `partyTotals`: most entries first, at most 50 clients, and entries with none. */
  parties: Schema.optional(Schema.Array(AvalonListPartyTotals)),
  /** With `parties`: how many more clients the filter holds than `parties` lists; never "none". */
  partiesOmitted: Schema.optional(NonNegativeInt),
  /** Asked for with `matches`: one per explained bank row of this page that links an entry. */
  matched: Schema.optional(Schema.Array(AvalonBankRowMatch)),
  /** Asked for with `invoiceDays`: one per row of this page with a day to give. */
  days: Schema.optional(Schema.Array(AvalonInvoiceRowDays)),
});
export type AvalonWorkListResult = typeof AvalonWorkListResult.Type;

export const AvalonWorkLookedInput = Schema.Struct({
  orgId: AvalonOrgId,
  recordId: AvalonRecordId,
  upTo: IsoDateTime,
});
export type AvalonWorkLookedInput = typeof AvalonWorkLookedInput.Type;

/** What a client or vendor and we owe each other, open entries only. */
const AvalonPartyCounts = {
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
export const AvalonProjectHealth = Schema.Literals(["on_track", "at_risk", "late"]);
export type AvalonProjectHealth = typeof AvalonProjectHealth.Type;
const AvalonProjectCounts = {
  open: NonNegativeInt,
  late: NonNegativeInt,
  /** `null` once the project is done or dropped. */
  health: Schema.NullOr(AvalonProjectHealth),
};

/** Older clients only understand task groups and the solo picker. */
export const AvalonWorkDiscussInput = Schema.Struct({
  /** Non-Work register discussion, distinct from task or invoice routing. */
  registerId: Schema.optional(AvalonListId),
  /** Open a separate Finance group, never a task chat or the direct Finance chat. */
  invoice: Schema.optional(Schema.Literal(true)),
  orgId: AvalonOrgId,
  key: AvalonRecordName,
  /** Opt into direct chats for pairs. A pick is nested so old hosts never treat it as an invite. */
  direct: Schema.optional(Schema.Struct({ personId: Schema.optional(AvalonPersonId) })),
  /** Older clients opening a task group with someone already able to see the task. */
  withPersonId: Schema.optional(AvalonPersonId),
});
export type AvalonWorkDiscussInput = typeof AvalonWorkDiscussInput.Type;

export const AvalonWorkDiscussResult = Schema.Union([
  Schema.TaggedStruct("direct", {
    chatId: AvalonChatId,
    task: AvalonChatTaskRef,
  }),
  Schema.TaggedStruct("chat", {
    chat: AvalonChat,
    created: Schema.Boolean,
  }),
  Schema.TaggedStruct("solo", {
    agentChatId: Schema.NullOr(AvalonChatId),
    agentId: Schema.NullOr(AvalonAgentId),
    task: AvalonChatTaskRef,
  }),
]);
export type AvalonWorkDiscussResult = typeof AvalonWorkDiscussResult.Type;

// The light CRM. A client page and a project page each come whole from one call: no joins or
// arithmetic on the client. Everything is computed on read from entries and their change logs.

/** India's 15-character GST number. */
export const AVALON_GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const AvalonGstin = Schema.String.check(Schema.isPattern(AVALON_GSTIN_PATTERN));
/** GST state codes, as the first two digits of a GSTIN, and their states. */
export const AVALON_GST_STATES: Readonly<Record<string, string>> = {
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
export const AVALON_SENSITIVE_FIELDS = {
  clients: ["terms"],
  contacts: ["email", "phone", "emails", "phones"],
  projects: ["value", "billableHours", "hourlyRate", "hourlyCap", "agreedTotal"],
} as const;
const SensitiveFields = Schema.Array(TrimmedNonEmptyString);
const Name = AvalonTrimmedText.check(Schema.isMaxLength(200));
/** How many emails, and how many phones, one contact takes. */
export const AVALON_CONTACT_DETAILS_MAX = 8;
export const AVALON_CONTACT_EMAIL_ERROR = "Enter an email like name@example.com.";
export const avalonEmailOk = (email: string) => /^[^\s<>@,;"]+@[^\s<>@,;"]+$/.test(email);
/** Every one, main first; read `email` or `phone` from an older host that sends none. */
const ContactDetailsRead = Schema.Array(AvalonTrimmedText).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed([])),
);
/** Where a client or prospect came from, in the company's own words. */
const Source = AvalonTrimmedText.check(Schema.isMaxLength(120));
/** A client's own words for it, the company's to choose. */
export const AvalonPartyTag = AvalonTrimmedText.check(Schema.isMaxLength(60));
/** How many tags one client, prospect or contact carries. */
export const AVALON_TAGS_MAX = 20;
const Tags = Schema.Array(AvalonPartyTag).check(Schema.isMaxLength(AVALON_TAGS_MAX));
/** A `source` naming a campaign: `campaign:<its project's key>`. */
export const AVALON_CAMPAIGN_SOURCE = "campaign:";

/** One row of the clients directory and the Work screen's clients section. */
export const AvalonPartyRow = Schema.Struct({
  recordId: AvalonRecordId,
  key: AvalonRecordKey,
  name: AvalonTrimmedText,
  /** Internal display only; the legal name stays on documents. */
  nickname: Schema.optional(Name),
  /** Another visible, active client has the same name. */
  namesake: Schema.optional(Schema.Literal(true)),
  kind: AvalonPartyKind,
  /** Who looks after them on our side. */
  owner: AvalonWorkPrincipal,
  /** False once closed; its history and the entries pointing at it stay. */
  active: Schema.Boolean,
  sensitive: Schema.Boolean,
  ...AvalonPartyCounts,
  /** Latest personal exchange, not a document or payment; absent from hosts before contact logs. */
  lastContactAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  /** A company we haven't sold to yet; `kind` stays `client`, so an older app shows a client. */
  prospect: Schema.optional(Schema.Literal(true)),
  /** Where it came from; a campaign's name when it came from one. */
  source: Schema.optional(Source),
  /** The campaign it came from, when the reader sees that campaign. */
  campaign: Schema.optional(AvalonRecordRef),
  tags: Schema.optional(Tags),
  /** The contact whose name the list's search found, when the client's own name didn't have it. */
  contact: Schema.optional(AvalonTrimmedText),
  /** Issued invoices' balances the reader sees, by currency; absent when they owe nothing. */
  owed: Schema.optional(AvalonMoneyTotals),
  /** Present only when a single visible invoice makes up the entire balance. */
  onlyOwedInvoice: Schema.optional(AvalonRecordKey),
  /** The part of `owed` past due, as Money's summary counts overdue. Absent when none is. */
  owedOverdue: Schema.optional(AvalonMoneyTotals),
  /** Days the longest-overdue of those invoices is past due. Absent when none is. */
  oldestOverdueDays: Schema.optional(NonNegativeInt),
  /** The soonest open entry we owe them. */
  next: Schema.NullOr(
    Schema.Struct({
      key: AvalonRecordKey,
      title: AvalonTrimmedText,
      dueAt: Schema.NullOr(IsoDateTime),
      dueAllDay: Schema.Boolean,
      late: Schema.Boolean,
    }),
  ),
  rev: NonNegativeInt,
});
export type AvalonPartyRow = typeof AvalonPartyRow.Type;
export const AvalonPartyDetail = Schema.Struct({
  ...AvalonPartyRow.fields,
  notes: AvalonText,
  /** Commercial terms in a line or a paragraph. Always sensitive. */
  terms: Schema.NullOr(AvalonText),
  /** The billing address an invoice shows. */
  address: Schema.NullOr(AvalonText),
  /** Its GSTIN, when it has one; its invoices are taxed by its state. */
  gstin: Schema.NullOr(AvalonText),
  accountsForTax: Schema.optional(Schema.Boolean),
  /** Where it is supplied: an Indian state, or a country outside India for an export. */
  placeOfSupply: Schema.NullOr(AvalonText),
  /** Which fields here are sensitive whatever `sensitive` says. */
  sensitiveFields: SensitiveFields,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: Schema.NullOr(IsoDateTime),
  /** This client's own latest change number. */
  seq: NonNegativeInt,
});
export type AvalonPartyDetail = typeof AvalonPartyDetail.Type;

export const AvalonContact = Schema.Struct({
  recordId: AvalonRecordId,
  key: AvalonRecordKey,
  party: AvalonRecordRef,
  name: AvalonTrimmedText,
  role: Schema.NullOr(AvalonTrimmedText),
  email: Schema.NullOr(AvalonTrimmedText),
  phone: Schema.NullOr(AvalonTrimmedText),
  emails: ContactDetailsRead,
  phones: ContactDetailsRead,
  /** Absent from older hosts and when it has none. */
  tags: Schema.optional(Tags),
  /** Gets the client's invoices and receipts; at most one per client. Absent when not, and from older hosts. */
  billing: Schema.optional(Schema.Literal(true)),
  notes: AvalonText,
  active: Schema.Boolean,
  /** The contact's own label, or its client's. */
  sensitive: Schema.Boolean,
  sensitiveFields: SensitiveFields,
  rev: NonNegativeInt,
  updatedAt: IsoDateTime,
});
export type AvalonContact = typeof AvalonContact.Type;

/** Projects are open while under way, then done or dropped. */
export const AvalonProjectState = Schema.Literals(["open", "done", "dropped"]);
export type AvalonProjectState = typeof AvalonProjectState.Type;
export const AvalonProjectRow = Schema.Struct({
  recordId: AvalonRecordId,
  key: AvalonRecordKey,
  name: AvalonTrimmedText,
  party: Schema.NullOr(AvalonPartyRef),
  /** Who leads it: a person or a lead. */
  owner: AvalonWorkPrincipal,
  state: AvalonProjectState,
  /** The target date. With `targetAllDay`, a day in the owner's time zone and `targetAt` its end. */
  targetAt: Schema.NullOr(IsoDateTime),
  targetAllDay: Schema.Boolean,
  ...AvalonProjectCounts,
  /** A visible source of an at-risk project, absent on older hosts. */
  risk: Schema.optional(
    Schema.Struct({
      kind: Schema.Literals(["late", "waiting", "invoice", "contact"]),
      key: AvalonRecordKey,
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
export type AvalonProjectRow = typeof AvalonProjectRow.Type;
export const AVALON_PROJECT_BILLING = ["fixed", "hourly", "retainer"] as const;
export const AvalonProjectBilling = Schema.Literals(AVALON_PROJECT_BILLING);
export type AvalonProjectBilling = typeof AvalonProjectBilling.Type;
export const AvalonBillableHours = Schema.String.check(
  Schema.isPattern(/^\d{1,9}(?:\.\d{1,3})?$/u),
);
const HourlyTerms = {
  billableHours: Schema.optional(Schema.NullOr(AvalonBillableHours)),
  hourlyRate: Schema.optional(Schema.NullOr(AvalonMoney)),
  hourlyCap: Schema.optional(Schema.NullOr(AvalonMoney)),
  /** A project-to-date total, before deducting invoices. Never inferred from legacy value. */
  agreedTotal: Schema.optional(Schema.NullOr(AvalonMoney)),
};
export const AvalonProjectDetail = Schema.Struct({
  ...AvalonProjectRow.fields,
  notes: AvalonText,
  repos: Schema.Array(AvalonRepoName),
  // Absent from hosts before the project spine.
  billing: Schema.optional(Schema.NullOr(AvalonProjectBilling)),
  ...HourlyTerms,
  value: Schema.optional(Schema.NullOr(AvalonMoney)),
  startsOn: Schema.optional(Schema.NullOr(AvalonDay)),
  /** A retainer's next renewal day. */
  renewsOn: Schema.optional(Schema.NullOr(AvalonDay)),
  /** Days of notice before `renewsOn` to end or change the contract; absent from older hosts. */
  noticeDays: Schema.optional(Schema.NullOr(NonNegativeInt)),
  /** The people and agents on it besides its lead (`owner`). Membership only; it grants nothing. */
  members: Schema.optional(Schema.Array(AvalonWorkPrincipal)),
  /** A campaign's audience, the contacts carrying this tag; kept on one turned back to a project. */
  audience: Schema.optional(Schema.NullOr(AvalonPartyTag)),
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
export type AvalonProjectDetail = typeof AvalonProjectDetail.Type;

/** One line of a client's or project's history: a change to it or to something pointing at it. */
export const AvalonWorkHistoryItem = Schema.Struct({
  ...AvalonRecordChange.fields,
  /** The entry the change happened to, as it is now. */
  record: Schema.Struct({
    ...AvalonRecordRef.fields,
    list: AvalonWorkListName,
    listName: Schema.optional(AvalonRecordListName),
  }),
});
export type AvalonWorkHistoryItem = typeof AvalonWorkHistoryItem.Type;

/** Who a blocked entry waits on: a person or lead, or the client when nobody on our side is named. */
export const AvalonBlockedOn = Schema.Union([
  ...AvalonWorkPrincipal.members,
  Schema.TaggedStruct("party", AvalonRecordRef.fields),
]);
export type AvalonBlockedOn = typeof AvalonBlockedOn.Type;
/** What someone logged by hand or a lead was told of. */
export const AvalonTouchKind = Schema.Literals(["call", "meeting", "email", "message", "other"]);
export type AvalonTouchKind = typeof AvalonTouchKind.Type;
/**
 * A personal exchange (logged, or a meeting that has passed) or a financial activity.
 * Issued invoices, quotes and received payments never reset the check-in clock.
 */
export const AvalonClientTouch = Schema.Struct({
  /** A logged one's id; Avalon's own are `record:<key>` or `payment:<id>` and can't be removed. */
  id: TrimmedNonEmptyString,
  at: IsoDateTime,
  kind: Schema.Literals([...AvalonTouchKind.literals, "invoice", "quote", "payment"]),
  note: AvalonText,
  /** Who on our side, by name, when known. */
  who: Schema.NullOr(AvalonTrimmedText),
  logged: Schema.Boolean,
  /** Whether the current viewer may remove this logged touch; absent on older hosts. */
  removable: Schema.optional(Schema.Boolean),
  /** The entry it comes from, for Avalon's own. */
  record: Schema.NullOr(AvalonRecordRef),
  /** That entry's issued number (INV/26-27/004), once it has one. */
  number: Schema.optional(TrimmedNonEmptyString),
});
export type AvalonClientTouch = typeof AvalonClientTouch.Type;
/** A milestone with its tasks' progress. `atRisk`: due within a week with late or later work. */
export const AvalonMilestone = Schema.Struct({
  ...AvalonRecordRef.fields,
  state: AvalonRecordState,
  dueAt: Schema.NullOr(IsoDateTime),
  dueAllDay: Schema.Boolean,
  total: NonNegativeInt,
  done: NonNegativeInt,
  late: Schema.Boolean,
  atRisk: Schema.Boolean,
  rev: NonNegativeInt,
});
export type AvalonMilestone = typeof AvalonMilestone.Type;
/** A task made from a doc section that has changed since the task was written from it. */
export const AvalonSpecChange = Schema.Struct({
  record: AvalonRecordRef,
  doc: AvalonRecordRef,
  section: Schema.String,
  /** The section is no longer in the doc. */
  gone: Schema.Boolean,
});
export type AvalonSpecChange = typeof AvalonSpecChange.Type;
/** One person or agent on the project, with what they hold in it. */
export const AvalonProjectPerson = Schema.Struct({
  who: AvalonWorkPrincipal,
  lead: Schema.Boolean,
  member: Schema.Boolean,
  open: NonNegativeInt,
  late: NonNegativeInt,
});
export type AvalonProjectPerson = typeof AvalonProjectPerson.Type;
/** Money against the project, per currency: never summed across currencies. */
export const AvalonProjectMoney = Schema.Struct({
  /** Accepted quotes only on hosts that separate those awaiting acceptance. */
  quoted: Schema.Array(AvalonMoney),
  awaitingAcceptance: Schema.optional(Schema.Array(AvalonMoney)),
  invoiced: Schema.Array(AvalonMoney),
  received: Schema.Array(AvalonMoney),
  unpaid: Schema.Array(AvalonMoney),
});
export type AvalonProjectMoney = typeof AvalonProjectMoney.Type;

/** Deals counted with their values, one per currency, never summed across currencies. */
const AvalonDealsCounted = Schema.Struct({
  count: NonNegativeInt,
  values: Schema.Array(AvalonMoney),
});
/**
 * A campaign's results, counted by the host from what the reader sees in Clients: open prospects
 * and clients whose `source` is the campaign, their open and won deals, and its audience.
 */
export const AvalonCampaignResults = Schema.Struct({
  prospects: NonNegativeInt,
  clients: NonNegativeInt,
  open: AvalonDealsCounted,
  won: AvalonDealsCounted,
  /** Open contacts carrying the audience tag. */
  audience: NonNegativeInt,
});
export type AvalonCampaignResults = typeof AvalonCampaignResults.Type;

export const AvalonProjectPage = Schema.Struct({
  project: AvalonProjectDetail,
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
    Schema.Struct({ record: AvalonRecord, on: Schema.NullOr(AvalonBlockedOn), since: IsoDateTime }),
  ),
  /** The soonest-due open entry that is not late yet. */
  nextDue: Schema.NullOr(AvalonRecord),
  /** Pull requests linked to its open entries; an entry closes when its pull request merges. */
  pullRequests: Schema.Array(
    Schema.Struct({ url: Schema.String, number: NonNegativeInt, record: AvalonRecordRef }),
  ),
  /** The last seven days of its history, newest first. */
  changedThisWeek: Schema.Struct({
    items: Schema.Array(AvalonWorkHistoryItem),
    total: NonNegativeInt,
  }),
  lookedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  sinceLooked: Schema.optional(
    Schema.Struct({
      total: NonNegativeInt,
      items: Schema.Array(AvalonWorkHistoryItem).check(Schema.isMaxLength(3)),
    }),
  ),
  // Absent from hosts before the project spine.
  /** By due date, undated last. */
  milestones: Schema.optional(Schema.Array(AvalonMilestone)),
  /** Its lead, members, then anyone else holding its open tasks. */
  people: Schema.optional(Schema.Array(AvalonProjectPerson)),
  /** Meetings from a day ago onwards, soonest first; a passed one stays until it is closed. */
  meetings: Schema.optional(Schema.Array(AvalonRecord)),
  specChanged: Schema.optional(Schema.Array(AvalonSpecChange)),
  money: Schema.optional(AvalonProjectMoney),
  hourlyEstimate: Schema.optional(
    Schema.Union([
      Schema.Struct({
        problem: Schema.Literals(["hours", "rate", "hoursAndRate", "currency", "overflow"]),
      }),
      Schema.Struct({ total: AvalonMoney, invoiced: AvalonMoney, remaining: AvalonMoney }),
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
  note: Schema.optional(AvalonProjectNote),
  /** A campaign's results, for a reader with Clients. */
  results: Schema.optional(AvalonCampaignResults),
  seq: NonNegativeInt,
  asOf: IsoDateTime,
});
export type AvalonProjectPage = typeof AvalonProjectPage.Type;
export const AVALON_WORK_WS_METHODS = {
  looked: "avalon.work.looked",
  discuss: "avalon.work.discuss",
} as const;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
// Tasks reach a teammate's session too, and the server shows them only their view of them
// (`teamView.ts`); clients, projects, confirming and sharing are the owner's.
export const AvalonWorkRpcs = [
  Rpc.make(AVALON_WORK_WS_METHODS.looked, {
    payload: AvalonWorkLookedInput,
    success: Schema.Struct({}),
    error,
  }),
  Rpc.make(AVALON_WORK_WS_METHODS.discuss, {
    payload: AvalonWorkDiscussInput,
    success: AvalonWorkDiscussResult,
    error,
  }),
] as const;

export const AVALON_WORK_RPC_SCOPES = {
  [AVALON_WORK_WS_METHODS.looked]: AuthAvalonChatScope,
  [AVALON_WORK_WS_METHODS.discuss]: AuthAvalonChatScope,
} as const;
