import { registerToolkit } from "../mcp/registerToolkit.ts";
import * as KinShell from "../shell/KinShell.ts";
import type { SectionId } from "../shell/sections.ts";
import { MATERIAL } from "../you/projection.ts";
import {
  KinChatError,
  KinChatId,
  KinChatKind,
  KinMessageId,
  KinWidgetId,
  KinDay,
  KinDocumentLine,
  KinFieldValue,
  KinMoney,
  KinNumber,
  KinNumberDecimal,
  KinSignedMoney,
  KinTouchKind,
  KinMoneySummary,
  KinMoneyTotals,
  KinRecordKey,
  KinRecordState,
  KinTrimmedText,
  KinWorkHandBackInput,
  KinWorkHandBackResult,
  KinWorkHandOverResult,
  KinWorkLinkAddInput,
  KinWorkNudgeResult,
  KinWorkTickStepInput,
  KinWorkSteps,
  KinProjectNoteInput,
  KinDocRestoreInput,
  KinGoalSaveInput,
  KinWatchActInput,
  KinWatchState,
  KinMoneyBudgets,
  KinMemoryUndoInput,
  KinMemoryItemId,
  type KinWorkPrincipal,
} from "@t3tools/contracts";
import { KIN_PRODUCT_NAME } from "@t3tools/shared/kinProduct";
import { Tool, Toolkit } from "effect/ai";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import type * as Types from "effect/Types";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { parseBearerToken } from "../../auth/EnvironmentAuth.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import { ServerConfig } from "../../config.ts";
import { ServerEnvironment } from "../../environment/ServerEnvironment.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import * as McpSessionRegistry from "../../mcp/McpSessionRegistry.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { clean } from "../connections/ResultText.ts";
import { KinServer, type Services } from "../KinServer.ts";
import { isOrgPaused } from "../lead/orgState.ts";
import { recordQualityEvent } from "../host/qualityDaily.ts";
import { toolCallAround, toolVisibility } from "../mcp/toolPolicy.ts";
import { orgOwner, toolName, toolNamesOf } from "../work/toolNames.ts";
import {
  budgets,
  findDocs,
  listClients,
  listProjects,
  moneySummary,
  openClient,
  openProject,
  readDoc,
  readsClients,
  writesClients,
  readsMemory,
  readsMoney,
  searchMemory,
} from "./reads.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import * as Acts from "./acts.ts";
import * as Chat from "./chat.ts";
import { search } from "./search.ts";
import { listPeople } from "./people.ts";
import {
  commentRemoved,
  createProject,
  createTask,
  getMine,
  handTaskBack,
  handOverTasks,
  nudgeTask,
  tickTaskStep,
  listMine,
  listSeenBy,
  setStateMine,
  updateProject,
  updateTask,
} from "./tasks.ts";
import { admit, type LiveTasksKey, type TasksKeyHolder } from "./TasksKeys.ts";

/** Who this request's key acts as, and Kin's services: provided per request by `auth` below. */
class TasksKeyCaller extends Context.Service<
  TasksKeyCaller,
  {
    readonly holder: LiveTasksKey;
    readonly services: Context.Context<Services>;
    /** The host's files, where a document is made, as Kin's own MCP gives them. */
    readonly files: Option.Option<Context.Context<FileSystem.FileSystem | ServerConfig>>;
  }
>()("t3/kin/tasksKey/mcp/TasksKeyCaller") {}

const TaskSummary = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  state: KinRecordState,
  due: Schema.NullOr(Schema.String),
  dueDay: Schema.optional(Schema.String),
  project: Schema.NullOr(Schema.String),
  holder: Schema.optional(Schema.String),
});
const TaskPage = Schema.Struct({
  tasks: Schema.Array(TaskSummary),
  more: Schema.Boolean,
  next: Schema.NullOr(Schema.String),
  material: Schema.String,
});
const TaskPaging = "A page at a time: pass next back as cursor.";
const TaskCursor = Schema.optional(
  Schema.String.check(Schema.isMaxLength(200)).annotate({
    description: "The next value of the page before, for the page after it.",
  }),
);
const ChatId = KinChatId.pipe(
  Schema.annotateEncoded({ description: "The chat id from list_chats." }),
);
const AskTurn = KinMessageId.pipe(
  Schema.annotateEncoded({ description: "The turnId that ask_agent returned." }),
);
const chatLimit = (max: number) =>
  Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: max })).annotate({
      description: "How many rows to return on this page.",
    }),
  );
const ChatCard = Schema.Struct({
  kind: Schema.String,
  state: Schema.String,
  text: Schema.String,
  options: Schema.Array(Schema.String),
  askedBy: Schema.NullOr(Schema.String),
});
const ChatFile = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Int,
});
const ChatMessage = Schema.Struct({
  message: KinMessageId,
  by: Schema.String,
  at: Schema.String,
  text: Schema.String,
  card: Schema.NullOr(ChatCard),
  files: Schema.optional(Schema.Array(ChatFile)),
});
const TaskDetail = Schema.Struct({
  ...TaskSummary.fields,
  brief: Schema.String,
  checklist: Schema.optional(KinWorkSteps),
  chat: Schema.NullOr(KinChatId),
  unread: Schema.Int,
  lastLine: Schema.NullOr(Schema.String),
  more: Schema.optional(Schema.Boolean),
  next: Schema.optional(Schema.NullOr(Schema.String)),
  material: Schema.String,
  messages: Schema.Array(
    Schema.Struct({
      by: Schema.String,
      at: Schema.String,
      text: Schema.String,
      files: Schema.optional(
        Schema.Array(Schema.Struct({ name: Schema.String, mimeType: Schema.String })),
      ),
    }),
  ),
});
const shared = { failure: KinChatError, failureMode: "return" as const };
const TaskKey = KinRecordKey.annotate({ description: "The task's key, such as W-12." });
const Ref = Schema.NullOr(Schema.Struct({ key: Schema.String, title: Schema.String }));
const Words = Schema.String.check(Schema.isMaxLength(200));
const ProjectRow = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  client: Ref,
  state: Schema.String,
  lead: Schema.String,
});
const ClientRow = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  kind: Schema.String,
  prospect: Schema.Boolean,
  active: Schema.Boolean,
});
const DocRow = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  kind: Schema.String,
  client: Ref,
  project: Ref,
  updatedAt: Schema.String,
});
/** A list's page: `next`, passed back as `cursor`, reads the next page. */
const Page = { more: Schema.Boolean, next: Schema.NullOr(Schema.String), material: Schema.String };
const ProjectSheet = Schema.Struct({
  ...ProjectRow.fields,
  target: Schema.NullOr(Schema.String),
  repos: Schema.Array(Schema.String),
  notes: Schema.String,
  pinned: Schema.NullOr(Schema.String),
  material: Schema.String,
  myOpenTasks: Schema.Array(TaskSummary),
  moreTasks: Schema.Boolean,
  nextTasks: Schema.optional(Schema.NullOr(Schema.String)),
  docs: Schema.NullOr(Schema.Array(Schema.Struct({ key: Schema.String, title: Schema.String }))),
  moreDocs: Schema.Boolean,
  nextDocs: Schema.optional(Schema.NullOr(Schema.String)),
});
const ClientSheet = Schema.Struct({
  ...ClientRow.fields,
  lookedAfterBy: Schema.String,
  notes: Schema.String,
  material: Schema.String,
  contacts: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      name: Schema.String,
      role: Schema.NullOr(Schema.String),
      email: Schema.NullOr(Schema.String),
      phone: Schema.NullOr(Schema.String),
      notes: Schema.String,
    }),
  ),
  moreContacts: Schema.Boolean,
  nextContacts: Schema.optional(Schema.NullOr(Schema.String)),
  projects: Schema.Array(
    Schema.Struct({ key: Schema.String, title: Schema.String, state: Schema.String }),
  ),
  moreProjects: Schema.Boolean,
  nextProjects: Schema.optional(Schema.NullOr(Schema.String)),
  deals: Schema.NullOr(
    Schema.Array(
      Schema.Struct({
        key: Schema.String,
        title: Schema.String,
        state: Schema.String,
        value: Schema.NullOr(KinMoney),
        expected: Schema.NullOr(Schema.String),
      }),
    ),
  ),
  moreDeals: Schema.Boolean,
  nextDeals: Schema.optional(Schema.NullOr(Schema.String)),
});
const DocPage = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  client: Ref,
  project: Ref,
  updatedAt: Schema.String,
  version: Schema.Int,
  page: Schema.Int,
  pages: Schema.Int,
  material: Schema.String,
  text: Schema.String,
});
const { owed, received, spent } = KinMoneySummary.fields;
const MoneySheet = Schema.Struct({
  privateLeftOut: Schema.Boolean,
  material: Schema.String,
  asOf: Schema.String,
  thisMonth: Schema.String,
  lastMonth: Schema.String,
  financialYear: Schema.String,
  owed: Schema.Struct({
    total: owed.fields.total,
    overdue: owed.fields.overdue,
    invoices: owed.fields.invoices,
    overdueInvoices: owed.fields.overdueInvoices,
    byClient: Schema.Array(
      Schema.Struct({
        client: Ref,
        owed: KinMoneyTotals,
        overdue: KinMoneyTotals,
        invoices: Schema.Int,
        oldestOverdueDays: Schema.NullOr(Schema.Int),
      }),
    ),
    moreClients: Schema.Int,
  }),
  received: Schema.Struct({ ...received.fields, thisFinancialYear: KinMoneyTotals }),
  spent: Schema.Struct({ ...spent.fields, thisFinancialYear: KinMoneyTotals }),
  coming: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      title: Schema.String,
      list: Schema.String,
      state: Schema.String,
      what: Schema.String,
      at: Schema.String,
      amount: Schema.NullOr(Schema.Struct({ minor: Schema.Number, currency: Schema.String })),
      late: Schema.Boolean,
    }),
  ),
  moreComing: Schema.Int,
});
const MemoryLines = Schema.Struct({
  material: Schema.String,
  lines: Schema.Array(
    Schema.Struct({
      itemId: KinMemoryItemId,
      title: Schema.String,
      text: Schema.String,
      from: Schema.String,
      day: Schema.String,
    }),
  ),
  more: Schema.Boolean,
  next: Schema.NullOr(Schema.String),
});

const unavailable = new KinChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});

const Name = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const PersonName = Name.annotate({ description: "A name as list_people gives it, or me." });
const Day = KinDay.annotate({ description: "A day, YYYY-MM-DD." });
const TaskTitle = KinTrimmedText.check(Schema.isMinLength(1), Schema.isMaxLength(280));
const Brief = Schema.String.check(Schema.isMaxLength(4_000)).annotate({
  description: "What the task is, in plain words; replaces the brief.",
});
const AlsoOn = Schema.Array(PersonName)
  .check(Schema.isMaxLength(20))
  .annotate({ description: "Everyone else on it, by name; [] takes everyone off." });
const ProjectKey = KinRecordKey.annotate({ description: "A project's key, such as P-3." });
const ClientKey = KinRecordKey.annotate({ description: "A client's key, such as C-4." });
const ProjectFields = {
  client: Schema.optional(ClientKey),
  lead: Schema.optional(PersonName.annotate({ description: "Who leads it, by name." })),
  target: Schema.optional(Day.annotate({ description: "The day it should be done, YYYY-MM-DD." })),
  notes: Schema.optional(
    Schema.String.check(Schema.isMaxLength(4_000)).annotate({ description: "Replaces its notes." }),
  ),
};

const ClientRef = Schema.NullOr(Schema.Struct({ key: Schema.String, title: Schema.String }));
const Contact = {
  name: Name,
  role: Schema.optional(Schema.String.check(Schema.isMaxLength(120))),
  email: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  phone: Schema.optional(Schema.String.check(Schema.isMaxLength(60))),
};
const Notes = Schema.String.check(Schema.isMaxLength(4_000));
const Step = Schema.Struct({
  title: TaskTitle,
  due: Schema.optional(Day),
}).annotate({ description: "The next step: a task for whoever is doing it, with its day." });
const DealRow = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  client: ClientRef,
  state: Schema.String,
  stage: Schema.NullOr(Schema.String),
  value: Schema.NullOr(KinMoney),
  expected: Schema.NullOr(Schema.String),
  holder: Schema.String,
});
const MoneyRow = {
  key: Schema.String,
  title: Schema.String,
  state: Schema.String,
  client: ClientRef,
  amount: Schema.NullOr(KinSignedMoney),
  due: Schema.NullOr(Schema.String),
};
const Fields = Schema.Record(Schema.String, Schema.NullOr(KinFieldValue));
const Entry = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  state: Schema.String,
  fields: Fields,
});
const ListId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)).annotate({
  description: "A list's id, as list_lists gives it.",
});
const EntryState = Schema.Literals(["open", "doing", "waiting", "done"]);
const Cursor = Schema.String.check(Schema.isMaxLength(200)).annotate({
  description: "The next value of the page before, for the page after it.",
});
/** Exported for the evals, which list these tools as a person's own coding agent sees them. */
export const TasksKeyToolkit = Toolkit.make(
  Tool.make("list_people", {
    ...shared,
    description:
      "List the company's people and the agents the person this key belongs to may message, by name: kind is person or agent, and role is owner, co-owner, teammate or you for a person, what it does for an agent. Wherever a tool takes a holder, lead or someone on a task, pass a name from here.",
    success: Schema.Struct({
      people: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          kind: Schema.Literals(["person", "agent"]),
          role: Schema.String,
        }),
      ),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("list_tasks", {
    ...shared,
    description: `List the tasks the person this key belongs to can see in Avalon Flow, everyone's, soonest due first: by holder (a name from list_people), project key, or state (open, doing, waiting or done; all but done when left out). Each row gives the task's key, its project key when filed on a project, and its holder when that is not the person. ${TaskPaging}`,
    parameters: Schema.Struct({
      holder: Schema.optional(PersonName.annotate({ description: "Only tasks this one holds." })),
      project: Schema.optional(ProjectKey),
      state: Schema.optional(Schema.Literals(["open", "doing", "waiting", "done"])),
      cursor: TaskCursor,
    }),
    success: TaskPage,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("create_task", {
    ...shared,
    description:
      "Make a task in Avalon Flow as the person this key belongs to, marked as from their coding agent, as they would in the app: whoever holds it is told, and an agent given it starts on it. holder is a name from list_people; left out, the task is the person's own. The same request again from this key makes nothing new and answers with the same task, by its key.",
    parameters: Schema.Struct({
      title: TaskTitle.pipe(Schema.annotateEncoded({ description: "What to do, in a few words." })),
      brief: Schema.optional(Brief),
      holder: Schema.optional(PersonName.annotate({ description: "Who it is for, by name." })),
      project: Schema.optional(ProjectKey),
      client: Schema.optional(ClientKey),
      due: Schema.optional(Day.annotate({ description: "The day it is due, YYYY-MM-DD." })),
      alsoOn: Schema.optional(AlsoOn),
    }),
    success: TaskDetail,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("update_task", {
    ...shared,
    description:
      "Change a task as the person this key belongs to may in the app, marked as from their coding agent: title, brief, due day, project, client, who else is on it, and holder to give it to someone (they are told, as in the app). What is left out stays; null clears a due day, project or client. A change their app refuses them is refused here, saying who can; they may comment instead.",
    parameters: Schema.Struct({
      key: TaskKey,
      title: Schema.optional(TaskTitle),
      brief: Schema.optional(Brief),
      holder: Schema.optional(PersonName.annotate({ description: "Give it to this one." })),
      due: Schema.optional(Schema.NullOr(Day)),
      project: Schema.optional(Schema.NullOr(ProjectKey)),
      client: Schema.optional(Schema.NullOr(ClientKey)),
      alsoOn: Schema.optional(AlsoOn),
    }),
    success: TaskDetail,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("create_project", {
    ...shared,
    description:
      "For owners and co-owners: make a project as the person, marked as from their coding agent: title, client key, lead (a name from list_people; the person when left out), target day and notes. The same request again from this key makes nothing new. Answers as open_project does, with the project's key.",
    parameters: Schema.Struct({ title: Name, ...ProjectFields }),
    success: ProjectSheet,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("update_project", {
    ...shared,
    description:
      "For owners and co-owners: change a project by its key, as the person, marked as from their coding agent: title, client, lead, target day, notes, or state (done, or open to reopen it; done is refused while open tasks point at it). What is left out stays. Answers as open_project does.",
    parameters: Schema.Struct({
      key: ProjectKey,
      title: Schema.optional(Name),
      ...ProjectFields,
      state: Schema.optional(Schema.Literals(["open", "done"])),
    }),
    success: ProjectSheet,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  // No `parameters`: an empty Struct serializes to a schema MCP clients reject.
  Tool.make("create_client", {
    ...shared,
    description:
      "Add a client, a prospect or a vendor in Avalon Flow as the person this key belongs to, marked as from their coding agent, as their Clients screen adds one, with its first contact if given. The same request again adds nothing new. Answers as open_client does, with the client's key.",
    parameters: Schema.Struct({
      name: Name,
      prospect: Schema.optional(
        Schema.Boolean.annotate({ description: "A client we haven't sold to yet." }),
      ),
      vendor: Schema.optional(
        Schema.Boolean.annotate({ description: "Someone we buy from, not a client." }),
      ),
      notes: Schema.optional(Notes),
      contact: Schema.optional(Schema.Struct(Contact)),
    }),
    success: ClientSheet,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("update_client", {
    ...shared,
    description:
      "Change a client by its key as the person may on its page, marked as from their coding agent: name, notes, prospect or client, who looks after it (a name from list_people), add a contact (newContact) or change one by its key (contact). What is left out stays. Answers as open_client does.",
    parameters: Schema.Struct({
      key: ClientKey,
      name: Schema.optional(Name),
      notes: Schema.optional(Notes),
      prospect: Schema.optional(Schema.Boolean),
      lookedAfterBy: Schema.optional(PersonName),
      newContact: Schema.optional(Schema.Struct({ ...Contact, notes: Schema.optional(Notes) })),
      contact: Schema.optional(
        Schema.Struct({
          key: KinRecordKey.annotate({ description: "The contact's key, from open_client." }),
          name: Schema.optional(Name),
          role: Schema.optional(Schema.NullOr(Contact.role.schema)),
          email: Schema.optional(Schema.NullOr(Contact.email.schema)),
          phone: Schema.optional(Schema.NullOr(Contact.phone.schema)),
          notes: Schema.optional(Notes),
        }),
      ),
    }),
    success: ClientSheet,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("log_contact", {
    ...shared,
    description:
      "Log a call, meeting, email or message with a client, as the person, marked as from their coding agent, as their client page logs one; with next, the follow-up becomes their task in the same step. The same request again logs nothing new.",
    parameters: Schema.Struct({
      client: ClientKey,
      kind: KinTouchKind,
      note: Schema.optional(Notes),
      day: Schema.optional(Day.annotate({ description: "When it happened; today if left out." })),
      next: Schema.optional(Step),
    }),
    success: Schema.Struct({ client: Schema.String, logged: Schema.Boolean }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("list_deals", {
    ...shared,
    description: `List the deals the person can see in Avalon Flow, open ones unless a state is asked: by client key, holder (a name from list_people) or state (open, won or lost). Each gives its key, client, stage, value, expected day and holder. ${TaskPaging}`,
    parameters: Schema.Struct({
      client: Schema.optional(ClientKey),
      cursor: TaskCursor,
      holder: Schema.optional(PersonName),
      state: Schema.optional(Schema.Literals(["open", "won", "lost"])),
    }),
    success: Schema.Struct({
      deals: Schema.Array(DealRow),
      ...Page,
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("create_deal", {
    ...shared,
    description:
      "Add a deal for a client or prospect as the person, marked as from their coding agent, as their Deals screen adds one: title, stage (a stage id; the first if left out), value, expected day, notes and a first next step. The same request again adds nothing new. Answers with the deal and its key.",
    parameters: Schema.Struct({
      client: ClientKey,
      title: TaskTitle,
      stage: Schema.optional(Schema.String.check(Schema.isMaxLength(60))),
      value: Schema.optional(KinMoney),
      expected: Schema.optional(Day),
      notes: Schema.optional(Notes),
      nextStep: Schema.optional(Step),
    }),
    success: Schema.Struct({ ...DealRow.fields, material: Schema.String }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("update_deal", {
    ...shared,
    description:
      "Change a deal by its key as the person may, marked as from their coding agent: title, notes, value, expected day, its stage, won or reopen, and a next step. What is left out stays; null clears value or expected day. Marking a deal lost is done in Avalon Flow.",
    parameters: Schema.Struct({
      key: KinRecordKey.annotate({ description: "The deal's key." }),
      title: Schema.optional(TaskTitle),
      notes: Schema.optional(Notes),
      value: Schema.optional(Schema.NullOr(KinMoney)),
      expected: Schema.optional(Schema.NullOr(Day)),
      stage: Schema.optional(Schema.String.check(Schema.isMaxLength(60))),
      outcome: Schema.optional(Schema.Literals(["won", "reopen"])),
      nextStep: Schema.optional(Step),
    }),
    success: Schema.Struct({ ...DealRow.fields, material: Schema.String }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("add_promise", {
    ...shared,
    description:
      "Record a promise to or from a client as the person, marked as from their coding agent, as their client page adds one: what was promised, by when, and theyOwe when the client owes it (then whoever looks after the client chases it). It is a task: close it with close_promise. The same request again adds nothing new.",
    parameters: Schema.Struct({
      client: ClientKey,
      what: TaskTitle,
      due: Schema.optional(Day),
      theyOwe: Schema.optional(Schema.Boolean),
      deal: Schema.optional(KinRecordKey.annotate({ description: "The deal it sits on." })),
      where: Schema.optional(
        Schema.String.check(Schema.isMaxLength(280)).annotate({
          description: "Where it was promised, in the person's words.",
        }),
      ),
    }),
    success: TaskDetail,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("close_promise", {
    ...shared,
    description:
      "Mark a promise kept, by its key, as the person, marked as from their coding agent; who may is as in the app.",
    parameters: Schema.Struct({ key: TaskKey }),
    success: TaskDetail,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("write_doc", {
    ...shared,
    description:
      'Write a new version of one section of a text doc, as the person may in the doc editor, marked as from their coding agent: section is its heading as the doc has it ("" for the text before the first heading), text its new words. Pass the version read_doc gave: if the doc changed since, nothing is written and you are told to read it again. Every earlier version stays in its history. New docs are made by an agent: ask_agent.',
    parameters: Schema.Struct({
      key: KinRecordKey.annotate({ description: "The doc's key, such as D-7." }),
      version: Schema.Int.annotate({ description: "The version read_doc gave." }),
      section: Schema.String.check(Schema.isMaxLength(200)),
      text: Schema.String.check(Schema.isMaxLength(100_000)),
    }),
    success: Schema.Struct({ key: Schema.String, title: Schema.String, version: Schema.Int }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("list_invoices", {
    ...shared,
    description:
      "List the invoices the person's Money screens show, newest due first, by client key or state; each with its key, client, amount and due day. A page at a time: pass next back as cursor.",
    parameters: Schema.Struct({
      client: Schema.optional(ClientKey),
      state: Schema.optional(EntryState),
      cursor: Schema.optional(Cursor),
    }),
    success: Schema.Struct({
      invoices: Schema.Array(Schema.Struct(MoneyRow)),
      more: Schema.Boolean,
      next: Schema.NullOr(Schema.String),
      material: Schema.String,
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("open_invoice", {
    ...shared,
    description:
      "Open one invoice by its key: client, amount, state, due day, notes and its lines. This tool only reads. For a pending confirmation, check list_needs_you.",
    parameters: Schema.Struct({
      key: KinRecordKey.annotate({ description: "The invoice's key." }),
    }),
    success: Schema.Struct({
      ...MoneyRow,
      notes: Schema.String,
      lines: Schema.NullOr(Schema.Array(KinDocumentLine)),
      material: Schema.String,
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("draft_invoice", {
    ...shared,
    description:
      "For owners and co-owners with Money: draft an invoice for a client from its lines, as their New invoice form does, marked as from their coding agent. It stays a draft that nobody owes until the person issues it in Avalon Flow; nothing is numbered or sent. problems says what the draft lacks. The same request again drafts nothing new.",
    parameters: Schema.Struct({
      client: ClientKey,
      title: TaskTitle,
      lines: Schema.Array(KinDocumentLine).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
      due: Schema.optional(Day),
      notes: Schema.optional(Notes),
      project: Schema.optional(ProjectKey),
    }),
    success: Schema.Struct({ key: Schema.String, problems: Schema.Array(Schema.String) }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("list_lists", {
    ...shared,
    description:
      "List the company's own lists the person can see in Avalon Flow (not tasks, clients or money, which have their own tools): each list's id, name, states, categories and fields, for list_entries, add_entry and update_entry.",
    success: Schema.Struct({
      lists: Schema.Array(
        Schema.Struct({
          list: Schema.String,
          name: Schema.String,
          states: Schema.Array(Schema.String),
          categories: Schema.Array(Schema.String),
          fields: Schema.Array(
            Schema.Struct({
              key: Schema.String,
              label: Schema.String,
              type: Schema.String,
              choices: Schema.optional(Schema.Array(Schema.String)),
            }),
          ),
        }),
      ),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("list_entries", {
    ...shared,
    description:
      "List the entries of one of the company's lists that the person can see, by state, a page at a time: each with its key, title, state and fields.",
    parameters: Schema.Struct({
      list: ListId,
      state: Schema.optional(EntryState),
      cursor: Schema.optional(Cursor),
    }),
    success: Schema.Struct({
      entries: Schema.Array(Schema.Struct({ ...MoneyRow, fields: Fields })),
      more: Schema.Boolean,
      next: Schema.NullOr(Schema.String),
      material: Schema.String,
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("add_entry", {
    ...shared,
    description:
      "Add an entry to one of the company's lists as the person, marked as from their coding agent: its title and fields by their keys from list_lists. The same request again adds nothing new.",
    parameters: Schema.Struct({
      list: ListId,
      title: TaskTitle,
      fields: Schema.optional(Fields),
    }),
    success: Entry,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("update_entry", {
    ...shared,
    description:
      "Change an entry of one of the company's lists by its key as the person may, marked as from their coding agent: title, state or fields (null clears one). What is left out stays.",
    parameters: Schema.Struct({
      key: KinRecordKey.annotate({ description: "The entry's key." }),
      title: Schema.optional(TaskTitle),
      state: Schema.optional(EntryState),
      fields: Schema.optional(Fields),
    }),
    success: Entry,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("read_numbers", {
    ...shared,
    description:
      "The numbers the company watches that the person can see: without number, each with its key, latest value and whether it is late; with a number's key, its values between from and to. A number Avalon Flow works out from its own records (computed) is listed by name only.",
    parameters: Schema.Struct({
      number: Schema.optional(KinRecordKey.annotate({ description: "A number's key." })),
      from: Schema.optional(Day),
      to: Schema.optional(Day),
    }),
    success: Schema.Struct({
      numbers: Schema.NullOr(
        Schema.Array(
          Schema.Struct({
            key: Schema.String,
            name: Schema.String,
            unit: Schema.NullOr(Schema.String),
            computed: Schema.Boolean,
            value: KinNumber.fields.value,
            asOf: Schema.NullOr(Schema.String),
            late: Schema.Boolean,
            canRecord: Schema.Boolean,
          }),
        ),
      ),
      values: Schema.NullOr(
        Schema.Array(
          Schema.Struct({ value: Schema.String, asOf: Schema.String, by: Schema.String }),
        ),
      ),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("record_number", {
    ...shared,
    description:
      "Record a watched number's value for a day as the person, where read_numbers says canRecord. The same value again records nothing new.",
    parameters: Schema.Struct({
      number: KinRecordKey.annotate({ description: "The number's key." }),
      value: KinNumberDecimal.annotate({ description: "The value, such as 42 or 3.5." }),
      day: Day,
    }),
    success: Schema.Struct({ number: Schema.String, recorded: Schema.Boolean }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("list_waiting", {
    ...shared,
    description: `What waits on the person now, as their Needs you list shows it: cards to answer, their late or due tasks, and news, each saying what it is; anything about an entry the key can't reach is left out, and what clients owe is money_summary's. Use list_needs_you for the full cards and any available answers. ${TaskPaging}`,
    parameters: Schema.Struct({ cursor: TaskCursor }),
    success: Schema.Struct({
      waiting: Schema.Array(
        Schema.Struct({
          what: Schema.Literals(["task", "card", "news"]),
          key: Schema.NullOr(Schema.String),
          text: Schema.String,
          late: Schema.Boolean,
          answer: Schema.NullOr(Schema.String),
        }),
      ),
      ...Page,
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("list_chats", {
    ...shared,
    description: `List chats the person can open in Avalon Flow: name, kind, last activity and unread count, most recent first. ${TaskPaging}`,
    parameters: Schema.Struct({ cursor: TaskCursor, limit: chatLimit(50) }),
    success: Schema.Struct({
      ...Page,
      chats: Schema.Array(
        Schema.Struct({
          chat: KinChatId,
          name: Schema.String,
          kind: KinChatKind,
          lastActivity: Schema.NullOr(Schema.String),
          unread: Schema.Int,
        }),
      ),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("read_chat", {
    ...shared,
    description: `Read one of the person's chats or a task's discussion chat (pass either chat or task), newest messages first, with who said each, attached files, and when. To answer a card, check list_needs_you. ${TaskPaging}`,
    parameters: Schema.Struct({
      chat: Schema.optional(ChatId),
      task: Schema.optional(TaskKey),
      cursor: TaskCursor,
      limit: chatLimit(20),
    }),
    success: Schema.Struct({ ...Page, messages: Schema.Array(ChatMessage) }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("get_agent_reply", {
    ...shared,
    description: `Read the reply to one ask_agent turn, or learn that it is still working or did not reply. Pass waitSeconds (0–60) to wait for the reply instead of polling. ${TaskPaging}`,
    parameters: Schema.Struct({
      turnId: AskTurn,
      cursor: TaskCursor,
      limit: chatLimit(20),
      waitSeconds: Schema.optional(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 60 })).annotate({
          description:
            "Wait up to this many seconds (0–60) for the agent to finish before answering.",
        }),
      ),
    }),
    success: Schema.Struct({
      ...Page,
      state: Schema.Literals(["replied", "still_working", "did_not_reply"]),
      reason: Schema.NullOr(Schema.String),
      messages: Schema.Array(ChatMessage),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("list_needs_you", {
    ...shared,
    description: `Read the cards waiting for this person in Needs You: their full words, choices, who asked, where and when. Cards with a card id and revision can be answered with answer_card. ${TaskPaging}`,
    parameters: Schema.Struct({ cursor: TaskCursor, limit: chatLimit(20) }),
    success: Schema.Struct({
      ...Page,
      answer: Schema.String,
      cards: Schema.Array(
        Schema.Struct({
          ...ChatCard.fields,
          card: Schema.optional(KinWidgetId),
          revision: Schema.optional(Schema.Int),
          chat: KinChatId,
          chatName: Schema.String,
          since: Schema.String,
          askedBy: Schema.String,
        }),
      ),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("answer_card", {
    ...shared,
    description:
      "Answer a card from list_needs_you on the person's behalf. Use the card and revision shown there. To confirm or choose, pass the option number (1 is the first); to dismiss, pass 'dismiss'. Never enter secrets. If the card changed, read it again before answering.",
    parameters: Schema.Struct({
      card: KinWidgetId,
      revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
      option: Schema.Union([
        Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
        Schema.Literal("dismiss"),
      ]),
    }),
    success: Schema.Struct({ answered: Schema.Boolean }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, true),
  Tool.make("send_message", {
    ...shared,
    description: `Send a message and/or files to an existing teammate/group chat (chat) or a task's discussion chat (task; lazily creates the task chat if none exists yet). Marked as from their coding agent. Files are base64-encoded and stored in the company's attachment store. No card answers. Use ask_agent for direct chats with agents.`,
    parameters: Schema.Struct({
      chat: Schema.optional(ChatId),
      task: Schema.optional(TaskKey),
      text: Schema.optional(
        KinTrimmedText.check(Schema.isMaxLength(Chat.KEY_TEAM_MESSAGE_MAX_LENGTH)).pipe(
          Schema.annotateEncoded({
            description: "Words to send, as long as they need to be.",
          }),
        ),
      ),
      files: Schema.optional(
        Schema.Array(
          Schema.Struct({
            name: KinTrimmedText.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
            mimeType: KinTrimmedText.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
            dataBase64: Schema.String.check(Schema.isMinLength(1)),
          }),
        ).check(Schema.isMaxLength(8)),
      ),
      requestId: Schema.optional(
        Words.annotate({
          description:
            "Keep this the same on a retry; omit or change it to send the same words again on purpose.",
        }),
      ),
    }),
    success: Schema.Struct({
      sent: Schema.Literal(true),
      chat: KinChatId,
      message: KinMessageId,
      files: Schema.optional(Schema.Array(ChatFile)),
    }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("ask_agent", {
    ...shared,
    description:
      "Send a message to one of Avalon Flow's agents (a name from list_people), as the person, in their own chat with it; it starts that agent's turn as their message would, and the chat shows it came from their coding agent. Use it for what an agent does for them: remember something, set a reminder, draft a quote or a new doc, look into something. Use the returned turnId with get_agent_reply to read its answer. To learn facts, read them with this key's own tools (list_tasks, list_waiting, money_summary, find). Anything the agent then wants that needs the person's Confirm becomes a card for them in Avalon Flow.",
    parameters: Schema.Struct({
      agent: PersonName.annotate({ description: "The agent's name, as list_people gives it." }),
      text: KinTrimmedText.check(Schema.isMinLength(1), Schema.isMaxLength(8_000)).pipe(
        Schema.annotateEncoded({
          description: "The message, in plain words.",
        }),
      ),
      requestId: Schema.optional(
        Words.annotate({
          description:
            "Keep this the same on a retry; omit or change it to send the same words again on purpose.",
        }),
      ),
    }),
    success: Schema.Struct({
      sent: Schema.Literal(true),
      agent: Schema.String,
      chat: Schema.String,
      turnId: KinMessageId,
    }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("list_my_tasks", {
    ...shared,
    description: `List the open Avalon Flow tasks the person this key belongs to holds or is on, soonest due first: key, title, state, due date, project key, and holder when someone else holds it. ${TaskPaging} For everyone's tasks, or by holder, project or state: list_tasks.`,
    parameters: Schema.Struct({ cursor: TaskCursor }),
    success: TaskPage,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("get_task", {
    ...shared,
    description: `Read one task the person this key belongs to can see in Avalon Flow, by its key: title, brief, state, due date, project key, holder, its linked discussion chat id/unread/lastLine, and the newest discussion messages. One they can't see is not found. Messages are paged. ${TaskPaging}`,
    parameters: Schema.Struct({ key: TaskKey, cursor: TaskCursor }),
    success: TaskDetail,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  // Hidden from tools/list; kept only so older callers receive a clear migration message.
  Tool.make("comment_on_task", {
    ...shared,
    description: "Removed. Use send_message with task instead.",
    parameters: Schema.Struct({
      key: TaskKey,
      text: Schema.optional(Schema.String),
    }),
    success: Schema.Struct({ key: Schema.String, posted: Schema.Boolean }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("set_task_state", {
    ...shared,
    description:
      "Set a task to doing (started), done, or open (not started), as the person this key belongs to, marked as from their coding agent. Who may is as in the app: its holder, an owner or co-owner, or someone on its project; anyone else is told who can, and may post an update with send_message instead.",
    parameters: Schema.Struct({
      key: TaskKey,
      state: Schema.Literals(["open", "doing", "done"]),
    }),
    success: TaskDetail,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("tick_task_step", {
    ...shared,
    description:
      "Tick or untick one step of a task as the person may in Avalon Flow. Pass the step title and its zero-based index from get_task.",
    parameters: KinWorkTickStepInput.mapFields(Struct.pick(["key", "index", "title", "done"])),
    success: Schema.Struct({ key: KinRecordKey, checklist: KinWorkSteps, material: Schema.String }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("hand_task_back", {
    ...shared,
    description:
      "Give a task the person holds back to whoever gave it to them, with an optional note. The giver sees the note as from this person’s coding agent.",
    parameters: KinWorkHandBackInput.mapFields(Struct.pick(["key", "note"])),
    success: KinWorkHandBackResult,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("nudge_task", {
    ...shared,
    description:
      "Ask the person holding a task where it stands, at most once per day from this person. The holder sees it came from this person’s coding agent.",
    parameters: Schema.Struct({ key: TaskKey }),
    success: KinWorkNudgeResult,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("hand_over_tasks", {
    ...shared,
    description:
      "Give all reachable open tasks from one holder to another, by names from list_people. In Avalon Flow, only owners and co-owners can give someone else’s tasks away.",
    parameters: Schema.Struct({ from: PersonName, to: PersonName }),
    success: KinWorkHandOverResult,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("add_link", {
    ...shared,
    description:
      "Add an HTTP or HTTPS link to an entry the person may edit in Avalon Flow, with an optional name. Invoices, quotes and other money entries refuse it.",
    parameters: KinWorkLinkAddInput.mapFields(Struct.pick(["key", "url", "name"])),
    success: Schema.Struct({ key: KinRecordKey }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("set_project_note", {
    ...shared,
    description:
      "Set the note shown at the top of a project’s tasks, as an owner or co-owner. Pass an empty body to clear it.",
    parameters: KinProjectNoteInput.mapFields(Struct.pick(["key", "body"])),
    success: Schema.Struct({
      key: KinRecordKey,
      note: Schema.NullOr(Schema.String),
      material: Schema.String,
    }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("restore_doc_version", {
    ...shared,
    description:
      "Bring back an earlier text document version as a new version. Owners and co-owners can restore; people on a project can restore versions they can read of ordinary text docs on it. Pass the current version as latest; the person says which earlier version.",
    parameters: KinDocRestoreInput.mapFields(Struct.omit(["orgId"])),
    success: Schema.Struct({ key: KinRecordKey, version: Schema.Int }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("restart_watch", {
    ...shared,
    description:
      "Start a stopped watch again. The person gives the watch ID from Avalon Flow; no tool here lists watches. Avalon Flow can look again right away.",
    parameters: KinWatchActInput.mapFields(Struct.omit(["orgId"])),
    success: Schema.Struct({ watchId: Schema.String, state: KinWatchState }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("save_goal", {
    ...shared,
    description:
      "Create or update a goal as an owner or co-owner. Pass its key and revision to update it, or leave them out to create one. The same create twice returns the first goal. A goal measured in money comes back with no key: the person updates it in Avalon Flow.",
    parameters: KinGoalSaveInput.mapFields(
      ({ orgId: _org, clientRequestId: _request, state: _state, ...fields }) => ({
        ...fields,
        state: Schema.optional(Schema.Literals(["open", "done"])),
      }),
    ),
    success: Schema.Struct({ key: Schema.NullOr(KinRecordKey), rev: Schema.NullOr(Schema.Int) }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("search", {
    ...shared,
    description: `Search Avalon Flow for visible tasks, clients, projects, docs and chat names. Use a few words or a record key. ${TaskPaging}`,
    parameters: Schema.Struct({
      text: KinTrimmedText.check(Schema.isMinLength(1), Schema.isMaxLength(200)).pipe(
        Schema.annotateEncoded({
          description: "Words or a record key to look for.",
        }),
      ),
      kind: Schema.optional(
        Schema.Literals(["work", "clients", "docs", "projects", "chats"]).annotate({
          description: "Search only this kind; work includes tasks.",
        }),
      ),
      cursor: TaskCursor,
      limit: chatLimit(40),
    }),
    success: Schema.Struct({
      ...Page,
      hits: Schema.Array(
        Schema.Struct({
          kind: Schema.String,
          key: Schema.String,
          title: Schema.String,
          snippet: Schema.String,
        }),
      ),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("find", {
    ...shared,
    description:
      "Find projects, clients or docs the person this key belongs to can see in Avalon Flow: by words in a name or title (docs: also in their text), and docs or projects by client key, docs by project key. Returns keys and titles a page at a time; pass next back as cursor for the next page. Open one with open_project, open_client or read_doc. Clients, projects, deals and docs marked private, and everything under a private client or project, stay in Avalon Flow and are not shown here.",
    parameters: Schema.Struct({
      kind: Schema.Literals(["projects", "clients", "docs"]),
      text: Schema.optional(
        Words.annotate({ description: "Words in a name or title; for docs, also in the text." }),
      ),
      client: Schema.optional(
        KinRecordKey.annotate({ description: "Projects or docs: only this client's, by key." }),
      ),
      project: Schema.optional(
        KinRecordKey.annotate({ description: "Docs: only this project's, by key." }),
      ),
      mine: Schema.optional(
        Schema.Boolean.annotate({ description: "Projects: only those the person is on." }),
      ),
      cursor: Schema.optional(
        Schema.String.check(Schema.isMaxLength(200)).annotate({
          description: "The next value of the page before, for the page after it.",
        }),
      ),
      limit: Schema.optional(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })).annotate({
          description: "Rows on a page, 50 at most (the default).",
        }),
      ),
    }),
    success: Schema.Union([
      Schema.Struct({ projects: Schema.Array(ProjectRow), ...Page }),
      Schema.Struct({ clients: Schema.Array(ClientRow), ...Page }),
      Schema.Struct({ docs: Schema.Array(DocRow), ...Page }),
    ]),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("open_project", {
    ...shared,
    description:
      "Open one project by its key, such as a task's project: client, state, lead, repositories, notes, the person's own open tasks on it and its docs. For more, use nextTasks as tasksCursor or nextDocs as docsCursor. One they can't see is not found. Clients, projects, deals and docs marked private, and everything under a private client or project, stay in Avalon Flow and are not shown here.",
    parameters: Schema.Struct({
      tasksCursor: TaskCursor,
      docsCursor: TaskCursor,
      key: KinRecordKey.annotate({ description: "The project's key, such as P-3." }),
    }),
    success: ProjectSheet,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("open_client", {
    ...shared,
    description:
      "Open one client by its key: notes, contacts, projects, and deals when the person can see deals. For more, use nextContacts as contactsCursor, nextProjects as projectsCursor, or nextDeals as dealsCursor. One they can't see is not found. Clients, projects, deals and docs marked private, and everything under a private client or project, stay in Avalon Flow and are not shown here.",
    parameters: Schema.Struct({
      contactsCursor: TaskCursor,
      projectsCursor: TaskCursor,
      dealsCursor: TaskCursor,
      key: KinRecordKey.annotate({ description: "The client's key, such as C-4." }),
    }),
    success: ClientSheet,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("read_doc", {
    ...shared,
    description:
      "Read a text doc by its key, one page at a time: the answer gives page, pages and version. For the next page pass page and that version; if the doc changed meanwhile you are told to start again. A doc that is a file has no text here. Clients, projects, deals and docs marked private, and everything under a private client or project, stay in Avalon Flow and are not shown here.",
    parameters: Schema.Struct({
      key: KinRecordKey.annotate({ description: "The doc's key, such as D-7." }),
      page: Schema.optional(
        Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
          description: "Which page, from 1 (the default).",
        }),
      ),
      version: Schema.optional(
        Schema.Int.annotate({ description: "After page 1: the version page 1 gave." }),
      ),
    }),
    success: DocPage,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("money_summary", {
    ...shared,
    description:
      "What the person's Money page shows: what clients owe and what is overdue (and the first owing clients), money in and out this month, last month and this financial year, and money coming due in the next 30 days, each by its entry's key. Listed only for people who have Money. Entries a person marked private, and entries under a private client or project, stay in Avalon Flow: they are in no figure or line here, and privateLeftOut is true when leaving them out changed this answer.",
    success: MoneySheet,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("budgets", {
    ...shared,
    description:
      "Read this month’s budgets as an owner or co-owner sees them in Avalon Flow. Figures omit privately labelled entries and budgets on private projects.",
    success: Schema.Struct({ ...KinMoneyBudgets.fields, privateLeftOut: Schema.Boolean }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("undo_memory_change", {
    ...shared,
    description:
      "Undo an agent’s change to a team-readable memory line. The person gives the line’s item ID and the change card’s widget ID from Avalon Flow. Only an owner or co-owner who owns that agent may do this. Once undone the line is theirs alone, so a repeat answers not found.",
    parameters: KinMemoryUndoInput.mapFields(Struct.omit(["orgId"])),
    success: Schema.Struct({ itemId: KinMemoryItemId }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.OpenWorld, false),
  Tool.make("search_memory", {
    ...shared,
    description: `For owners and co-owners: search what Avalon Flow remembers that the whole team may know, by words. Anything kept to one person stays in Avalon Flow and is not shown here. Each line says who it came from and the day it was recorded. ${TaskPaging}`,
    parameters: Schema.Struct({
      cursor: TaskCursor,
      text: Words.check(Schema.isMinLength(1)).annotate({ description: "Words to look for." }),
    }),
    success: MemoryLines,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
);
const REMOVED_KEY_TOOLS = new Set<string>(["comment_on_task"]);
export const TASKS_KEY_TOOLS = Object.keys(TasksKeyToolkit.tools).filter(
  (name) => !REMOVED_KEY_TOOLS.has(name),
);
const TASKS_ONLY_TOOLS = new Set<string>([
  "list_people",
  "list_tasks",
  "create_task",
  "update_task",
  "list_my_tasks",
  "get_task",
  "read_chat",
  "send_message",
  "set_task_state",
  "tick_task_step",
  "hand_task_back",
  "nudge_task",
  "hand_over_tasks",
  "add_link",
] satisfies ReadonlyArray<keyof typeof TasksKeyToolkit.tools>);

/** Standing instructions for a tasks-only coding-agent key: names only the tools it actually has. */
export const TASKS_ONLY_INSTRUCTIONS =
  "Avalon Flow (called Kin until December 2026), tasks-only key for the person this key belongs to: every tool acts as them on their Work tasks, and what it writes is marked as from their coding agent. Use list_my_tasks, list_tasks and get_task to read tasks; list_people to name teammates; create_task, update_task, set_task_state, tick_task_step, hand_task_back, nudge_task, hand_over_tasks and add_link to work on tasks; and read_chat (with task) and send_message (with task, and optional files) to read or post task discussion updates. This key cannot assign work to agents or reach clients, money, documents, team memory, company chats, cards, or agents; for those, the person needs an everything key or Avalon Flow. Never manage keys or people, change roles or handovers, delete or archive anything, or enter a connection secret.";

/** Standing instructions for an everything-reach coding-agent key: who it acts as, and what it can't. */
export const EVERYTHING_KEY_INSTRUCTIONS =
  "Avalon Flow (called Kin until December 2026), as the person this key belongs to: every tool acts as them, with what they can see and do in Avalon Flow, and what it writes is marked as from their coding agent. Name people and agents as list_people gives them; what an agent does for the person (remember, remind, draft) goes through ask_agent, then get_agent_reply reads its answer. Use list_chats and read_chat for chat or task discussion history, send_message (with chat or task, and optional files) to post to a teammate, group, or task discussion, list_needs_you for cards waiting on the person, and search for records or chat names. Only if this key was made to answer cards, use answer_card to confirm, choose or dismiss a card with an id and revision from list_needs_you. Otherwise the person taps it in Needs You in Avalon Flow. Secret cards and signed approvals always stay in the app. These have no direct tool here: sending money or mail out of the company or recording money as paid or received; people, roles, handovers, places and invitations (Settings → Team); connections, sign-ins and coding agent keys (Settings → Connections, Settings → Profile); updates, backups and the company's settings (Settings → Company details); deleting or archiving anything. Without an answerable card, say where the person can do it in Avalon Flow. Never manage keys or people, change roles or handovers, or enter a connection secret.";

/** Backward-compatible alias for the full everything-reach instructions. */
export const TASKS_KEY_INSTRUCTIONS = EVERYTHING_KEY_INSTRUCTIONS;
/** Listed, and callable, only for a person whose own screens open Money or Memory now. */
const ownerWithMoney = (holder: TasksKeyHolder) =>
  Effect.zipWith(readsMoney(holder), readsMemory(holder), (money, owner) => money && owner);
const GATED: Partial<
  Record<string, (holder: TasksKeyHolder) => Effect.Effect<boolean, KinChatError, Services>>
> = {
  money_summary: readsMoney,
  search_memory: readsMemory,
  create_project: readsMemory,
  update_project: readsMemory,
  list_invoices: readsMoney,
  open_invoice: readsMoney,
  draft_invoice: ownerWithMoney,
  create_client: writesClients,
  update_client: writesClients,
  log_contact: writesClients,
  add_promise: readsClients,
  close_promise: readsClients,
  list_deals: writesClients,
  create_deal: writesClients,
  update_deal: writesClients,
};

const OWNER_LISTED = new Set([
  "set_project_note",
  "restore_doc_version",
  "save_goal",
  "budgets",
  "undo_memory_change",
]);
const TOOL_SECTIONS: Readonly<Partial<Record<string, SectionId>>> = {
  money_summary: "money",
  budgets: "money",
  open_client: "clients",
  open_project: "clients",
  create_project: "clients",
  update_project: "clients",
  create_client: "clients",
  update_client: "clients",
  log_contact: "clients",
  add_promise: "clients",
  close_promise: "clients",
  list_deals: "deals",
  create_deal: "deals",
  update_deal: "deals",
  write_doc: "docs",
  list_invoices: "invoices",
  open_invoice: "invoices",
  draft_invoice: "invoices",
};
const shellOf = Effect.fn("KinTasksKeyTools.shell")((holder: TasksKeyHolder) =>
  KinShell.get(holder.orgId).pipe(Effect.mapError(() => unavailable)),
);
const requireSection = Effect.fn("KinTasksKeyTools.requireSection")(function* (
  holder: TasksKeyHolder,
  section: SectionId,
) {
  const shell = yield* shellOf(holder);
  if (!KinShell.sectionOn(shell, section))
    return yield* new KinChatError({
      reason: "invalid_state",
      message: `${KinShell.sectionName(shell, section)} is turned off for this company.`,
    });
});

// Capture the registered name, not arguments or response text. Count the handler's
// exit before MCP turns a declared KinChatError into a successful protocol response.
const calledTool = Context.Reference<string | undefined>("t3/kin/tasksKey/calledTool", {
  defaultValue: () => undefined,
});
const identifyTool = toolCallAround((effect, { target }) =>
  Effect.provideService(effect, calledTool, target),
);

// Read from the request, not declared: tool services are built with the server, and the holder
// exists only per request. Without `auth` in front there is none, and every call fails.
// Every answer passes here: text a reader can't see but a model reads is taken out of it.
const asHolder = Effect.fnUntraced(function* <A, R>(
  run: (holder: LiveTasksKey) => Effect.Effect<A, KinChatError, R>,
) {
  const caller = yield* Effect.serviceOption(TasksKeyCaller);
  if (Option.isNone(caller)) return yield* unavailable;
  const { holder, services } = caller.value;
  const tool = yield* calledTool;
  return cleaned(
    yield* run(holder).pipe(
      Effect.onExit((exit) => {
        if (tool === undefined) return Effect.void;
        const ok = Exit.isSuccess(exit);
        const error = ok ? undefined : Option.getOrUndefined(Cause.findErrorOption(exit.cause));
        return recordQualityEvent(holder.orgId, "coding_key_tool", ok, {
          tool,
          ok,
          ...(error === undefined ? {} : { errorReason: error.reason }),
        });
      }),
      Effect.provideContext(services),
      Effect.provideService(CodingAgentCall, holder.sessionId),
    ),
  );
});

/** `value` with every string in it cleaned (`ResultText.ts` `clean`): same shape, same types. */
const cleaned = <A>(value: A): A => cleanedValue(value) as A;
const cleanedValue = (value: unknown): unknown =>
  typeof value === "string"
    ? clean(value)
    : Array.isArray(value)
      ? value.map(cleanedValue)
      : value !== null && typeof value === "object"
        ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, cleanedValue(one)]))
        : value;

// The key's holder is the only authority here, checked by the service; T3's caller
// declarations describe threads and clients, which a person's key is neither.
/** What makes a document needs the host's files; a server without them makes none. */
const withFiles = <A, R>(
  run: Effect.Effect<A, KinChatError, R>,
): Effect.Effect<A, KinChatError, Exclude<R, FileSystem.FileSystem | ServerConfig>> =>
  Effect.flatMap(Effect.serviceOption(TasksKeyCaller), (caller) =>
    Option.isNone(caller) || Option.isNone(caller.value.files)
      ? Effect.fail(unavailable)
      : run.pipe(Effect.provide(caller.value.files.value)),
  );
/** A tool listed under a section runs only while it is on, as the screen opens only then. */
const inSection = <A, R>(
  name: string,
  holder: TasksKeyHolder,
  run: Effect.Effect<A, KinChatError, R>,
) => {
  const section = TOOL_SECTIONS[name];
  return section === undefined ? run : requireSection(holder, section).pipe(Effect.andThen(run));
};
const namesFor = Effect.fn("KinTasksKeyTools.names")(function* (holder: TasksKeyHolder) {
  const names = yield* orgOwner(holder.orgId).pipe(
    Effect.flatMap((owner) => toolNamesOf(holder.orgId, owner)),
    Effect.mapError(() => unavailable),
  );
  return (who: KinWorkPrincipal) =>
    toolName(who, names, { _tag: "person", personId: holder.personId });
});

const handlers = McpToolAccess.toLayer(TasksKeyToolkit, {
  search: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.search")((input) => asHolder((holder) => search(holder, input))),
  ),
  list_chats: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.listChats")((input) =>
      asHolder((holder) => Chat.listChats(holder, input)),
    ),
  ),
  read_chat: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.chatHistory")((input) =>
      asHolder((holder) => Chat.chatHistory(holder, input)),
    ),
  ),
  get_agent_reply: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.agentReply")((input) =>
      asHolder((holder) => Chat.agentReply(holder, input)),
    ),
  ),
  list_needs_you: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.listCards")((input) =>
      asHolder((holder) => Chat.listCards(holder, input)),
    ),
  ),
  answer_card: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.answerCard")((input) =>
      asHolder((holder) => Chat.answerCard(holder, input)),
    ),
  ),
  send_message: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.sendMessage")((input) =>
      asHolder((holder) => Chat.sendMessage(holder, input)),
    ),
  ),
  ask_agent: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.askAgent")((input) =>
      asHolder((holder) => Chat.askAgent(holder, input)),
    ),
  ),
  create_client: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.createClient")((input) =>
      asHolder((holder) =>
        inSection(
          "create_client",
          holder,
          Acts.createClient(holder, input).pipe(Effect.flatMap((key) => openClient(holder, key))),
        ),
      ),
    ),
  ),
  update_client: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.updateClient")((input) =>
      asHolder((holder) =>
        inSection(
          "update_client",
          holder,
          Acts.updateClient(holder, input).pipe(Effect.flatMap((key) => openClient(holder, key))),
        ),
      ),
    ),
  ),
  log_contact: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.logContact")((input) =>
      asHolder((holder) =>
        inSection(
          "log_contact",
          holder,
          Acts.logContact(holder, input).pipe(Effect.map((client) => ({ client, logged: true }))),
        ),
      ),
    ),
  ),
  list_deals: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.listDeals")((input) =>
      asHolder((holder) =>
        inSection(
          "list_deals",
          holder,
          namesFor(holder).pipe(Effect.flatMap((name) => Acts.listDeals(holder, input, name))),
        ),
      ),
    ),
  ),
  create_deal: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.createDeal")((input) =>
      asHolder((holder) =>
        inSection(
          "create_deal",
          holder,
          namesFor(holder).pipe(Effect.flatMap((name) => Acts.createDeal(holder, input, name))),
        ),
      ),
    ),
  ),
  update_deal: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.updateDeal")((input) =>
      asHolder((holder) =>
        inSection(
          "update_deal",
          holder,
          namesFor(holder).pipe(Effect.flatMap((name) => Acts.updateDeal(holder, input, name))),
        ),
      ),
    ),
  ),
  add_promise: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.addPromise")((input) =>
      asHolder((holder) => inSection("add_promise", holder, Acts.addPromise(holder, input))),
    ),
  ),
  close_promise: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.closePromise")((input) =>
      asHolder((holder) =>
        inSection("close_promise", holder, Acts.closePromise(holder, input.key)),
      ),
    ),
  ),
  write_doc: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.writeDoc")((input) =>
      asHolder((holder) => inSection("write_doc", holder, Acts.writeDoc(holder, input))),
    ),
  ),
  list_invoices: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.listInvoices")((input) =>
      asHolder((holder) => inSection("list_invoices", holder, Acts.listInvoices(holder, input))),
    ),
  ),
  open_invoice: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.openInvoice")((input) =>
      asHolder((holder) => inSection("open_invoice", holder, Acts.openInvoice(holder, input.key))),
    ),
  ),
  draft_invoice: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.draftInvoice")((input) =>
      asHolder((holder) =>
        inSection("draft_invoice", holder, withFiles(Acts.draftInvoice(holder, input))),
      ),
    ),
  ),
  list_lists: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.listLists")(() =>
      asHolder((holder) => inSection("list_lists", holder, Acts.listLists(holder))),
    ),
  ),
  list_entries: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.listEntries")((input) =>
      asHolder((holder) => inSection("list_entries", holder, Acts.listEntries(holder, input))),
    ),
  ),
  add_entry: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.addEntry")((input) =>
      asHolder((holder) => inSection("add_entry", holder, Acts.addEntry(holder, input))),
    ),
  ),
  update_entry: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.updateEntry")((input) =>
      asHolder((holder) => inSection("update_entry", holder, Acts.updateEntry(holder, input))),
    ),
  ),
  read_numbers: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.readNumbers")((input) =>
      asHolder((holder) => inSection("read_numbers", holder, Acts.readNumbers(holder, input))),
    ),
  ),
  record_number: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.recordNumber")((input) =>
      asHolder((holder) => inSection("record_number", holder, Acts.recordNumber(holder, input))),
    ),
  ),
  list_waiting: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.listWaiting")((input) =>
      asHolder((holder) =>
        inSection("list_waiting", holder, Acts.listWaiting(holder, input.cursor)),
      ),
    ),
  ),
  list_people: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.people")(() => asHolder(listPeople)),
  ),
  list_tasks: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.listTasks")((input) =>
      asHolder((holder) => listSeenBy(holder, input)),
    ),
  ),
  create_task: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.createTask")((input) =>
      asHolder((holder) => createTask(holder, input)),
    ),
  ),
  update_task: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.updateTask")((input) =>
      asHolder((holder) => updateTask(holder, input)),
    ),
  ),
  create_project: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.createProject")((input) =>
      asHolder((holder) =>
        requireSection(holder, "clients").pipe(
          Effect.andThen(createProject(holder, input)),
          Effect.flatMap((made) => openProject(holder, made.key)),
        ),
      ),
    ),
  ),
  update_project: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.updateProject")((input) =>
      asHolder((holder) =>
        requireSection(holder, "clients").pipe(
          Effect.andThen(updateProject(holder, input)),
          Effect.andThen(openProject(holder, input.key)),
        ),
      ),
    ),
  ),
  list_my_tasks: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.list")((input) => asHolder((holder) => listMine(holder, input))),
  ),
  get_task: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.get")((input) =>
      asHolder((holder) => getMine(holder, input.key, "task", input.cursor)),
    ),
  ),
  comment_on_task: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.commentRemoved")((input) =>
      asHolder(() => commentRemoved(input.key)),
    ),
  ),
  set_task_state: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.setState")((input) =>
      asHolder((holder) => setStateMine(holder, input)),
    ),
  ),
  tick_task_step: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.tick_task_step")((input) =>
      asHolder((holder) => tickTaskStep(holder, input)),
    ),
  ),
  hand_task_back: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.hand_task_back")((input) =>
      asHolder((holder) => handTaskBack(holder, input)),
    ),
  ),
  nudge_task: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.nudge_task")((input) =>
      asHolder((holder) => nudgeTask(holder, input.key)),
    ),
  ),
  hand_over_tasks: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.hand_over_tasks")((input) =>
      asHolder((holder) => handOverTasks(holder, input)),
    ),
  ),
  add_link: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.add_link")((input) =>
      asHolder((holder) => Acts.addLink(holder, input)),
    ),
  ),
  set_project_note: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.set_project_note")((input) =>
      asHolder((holder) => Acts.setProjectNote(holder, input)),
    ),
  ),
  restore_doc_version: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.restore_doc_version")((input) =>
      asHolder((holder) => Acts.restoreDocVersion(holder, input)),
    ),
  ),
  restart_watch: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.restart_watch")((input) =>
      asHolder((holder) => Acts.restartWatch(holder, input.watchId)),
    ),
  ),
  save_goal: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.save_goal")((input) =>
      asHolder((holder) => Acts.saveGoal(holder, input)),
    ),
  ),
  find: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.find")(function* ({ kind, ...input }) {
      if (kind === "projects" || kind === "clients")
        return yield* asHolder((holder) =>
          Effect.gen(function* () {
            if (!KinShell.sectionOn(yield* shellOf(holder), "clients")) {
              const page = { more: false, next: null, material: MATERIAL };
              return kind === "projects" ? { ...page, projects: [] } : { ...page, clients: [] };
            }
            return kind === "projects"
              ? yield* listProjects(holder, input)
              : yield* listClients(holder, input);
          }),
        );
      return yield* asHolder((holder) => findDocs(holder, input));
    }),
  ),
  open_project: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.openProject")((input) =>
      asHolder((holder) =>
        requireSection(holder, "clients").pipe(
          Effect.andThen(openProject(holder, input.key, input)),
        ),
      ),
    ),
  ),
  open_client: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.openClient")((input) =>
      asHolder((holder) =>
        requireSection(holder, "clients").pipe(
          Effect.andThen(openClient(holder, input.key, input)),
        ),
      ),
    ),
  ),
  read_doc: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.readDoc")((input) => asHolder((holder) => readDoc(holder, input))),
  ),
  money_summary: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.money")(() =>
      asHolder((holder) =>
        requireSection(holder, "money").pipe(Effect.andThen(moneySummary(holder))),
      ),
    ),
  ),
  budgets: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.budgets")(() =>
      asHolder((holder) => inSection("budgets", holder, budgets(holder))),
    ),
  ),
  undo_memory_change: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.undoMemoryChange")((input) =>
      asHolder((holder) => Acts.undoMemoryChange(holder, input)),
    ),
  ),
  search_memory: McpToolAccess.reads(
    Effect.fn("KinTasksKeyTools.memory")((input) =>
      asHolder((holder) => searchMemory(holder, input.text, input.cursor)),
    ),
  ),
});

// Untraced: it runs for every tool on each list and call.
const listed = toolVisibility(
  Effect.fnUntraced(function* (name, method) {
    const caller = yield* Effect.serviceOption(TasksKeyCaller);
    if (Option.isNone(caller)) return false;
    if (name === "answer_card" && !caller.value.holder.answerCards) return false;
    if (REMOVED_KEY_TOOLS.has(name)) return method === "tools/call";
    if (caller.value.holder.reach === "tasks" && !TASKS_ONLY_TOOLS.has(name)) return false;

    const gate =
      GATED[name] ?? (OWNER_LISTED.has(name) && method !== "tools/call" ? readsMemory : undefined);
    // New owner tools let the app service explain a direct refusal using its usual wording.
    const section = TOOL_SECTIONS[name];
    if (gate === undefined && section === undefined) return true;
    return yield* asHolder((holder) =>
      Effect.gen(function* () {
        if (gate !== undefined && !(yield* gate(holder))) return false;
        return section === undefined || KinShell.sectionOn(yield* shellOf(holder), section);
      }),
    ).pipe(
      Effect.provideService(calledTool, undefined),
      Effect.orElseSucceed(() => false),
    );
  }),
);

const refuse = (message: string) =>
  HttpServerResponse.jsonUnsafe(
    { error: "invalid_kin_key", message },
    { status: 401, headers: { "cache-control": "no-store", "www-authenticate": "Bearer" } },
  );
const refused = refuse("A live Avalon Flow coding agent key is required.");
const stopped = refuse("Avalon Flow is stopped for this company.");

type Admitted = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  Types.unhandled,
  TasksKeyCaller
>;
/** Every request, every tool call: a bearer key only, re-read each time, so revoking is at once. */
// Stated, not inferred: inferred, the checker's file order can leave these as `unknown`.
const auth = HttpRouter.middleware<{ provides: TasksKeyCaller }>()<
  Types.unhandled,
  HttpServerRequest.HttpServerRequest,
  never,
  KinServer
>(
  Effect.gen(function* () {
    const kin = yield* KinServer;
    const sessions = yield* Effect.serviceOption(SessionStore);
    const files = Option.map(
      Option.all({
        fs: yield* Effect.serviceOption(FileSystem.FileSystem),
        config: yield* Effect.serviceOption(ServerConfig),
      }),
      ({ fs, config }) =>
        Context.make(FileSystem.FileSystem, fs).pipe(Context.add(ServerConfig, config)),
    );
    // Untraced: a span here would wrap the tool call; the HTTP server span already covers it.
    return Effect.fnUntraced(function* (effect: Admitted) {
      if (Option.isNone(kin.services) || Option.isNone(sessions))
        return HttpServerResponse.empty({ status: 503 });
      const services = kin.services.value;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const holder = yield* admit(parseBearerToken(request) ?? "").pipe(
        Effect.provideContext(services),
        Effect.provideService(SessionStore, sessions.value),
        Effect.orElseSucceed(() => Option.none<LiveTasksKey>()),
      );
      if (Option.isNone(holder)) return refused;
      const paused = yield* isOrgPaused(holder.value.orgId).pipe(
        Effect.provideContext(services),
        Effect.option,
      );
      if (Option.isNone(paused)) return refused;
      if (paused.value) return stopped;
      return yield* effect.pipe(
        Effect.provideService(TasksKeyCaller, { holder: holder.value, services, files }),
      );
    });
  }),
).layer;

/**
 * The T3 transport admits only what `auth` would: no agent token (the registry resolves none
 * here) and no outside MCP client, only a live key, as a caller with no thread.
 */
const keyAsClient = Layer.mergeAll(
  Layer.effect(
    McpSessionRegistry.McpSessionRegistry,
    Effect.gen(function* () {
      const registry = yield* McpSessionRegistry.McpSessionRegistry;
      return {
        ...registry,
        resolve: Effect.fn("KinTasksKey.resolveNoAgent")(() => Effect.undefined),
      };
    }),
  ),
  Layer.effect(
    McpHttpServer.McpClientAuthenticator,
    Effect.gen(function* () {
      const environmentId = yield* (yield* ServerEnvironment).getEnvironmentId;
      return McpHttpServer.McpClientAuthenticator.of({
        // The holder `auth` admitted for this request; with none in front, nobody is.
        authenticate: Effect.fn("KinTasksKey.authenticate")(function* () {
          const caller = yield* Effect.serviceOption(TasksKeyCaller);
          if (Option.isNone(caller)) return undefined;
          return {
            environmentId,
            requestNamespace: `kin-tasks:${caller.value.holder.sessionId}`,
            thread: undefined,
            client: undefined,
            capabilities: new Set(),
            issuedAt: yield* Clock.currentTimeMillis,
          };
        }),
      });
    }),
  ),
);

/** `/kin/you/mcp`: these tools and nothing else, with reach-matched instructions per key. */
const makeEndpointEffect = (instructions: string) =>
  HttpRouter.toHttpEffect(
    McpHttpServer.layerMcpTransport(
      Layer.mergeAll(registerToolkit(TasksKeyToolkit, handlers), listed, identifyTool),
      { instructions, name: KIN_PRODUCT_NAME },
    ).pipe(
      Layer.provide(keyAsClient),
      Layer.fresh,
      Layer.updateService(HttpRouter.HttpRouter, (router) => router.prefixed("/kin/you")),
    ),
  );

const MCP_HTTP_METHODS = ["GET", "PUT", "PATCH", "OPTIONS", "DELETE", "POST"] as const;

const endpoint = Layer.unwrap(
  Effect.gen(function* () {
    const tasksHttp = yield* makeEndpointEffect(TASKS_ONLY_INSTRUCTIONS);
    const everythingHttp = yield* makeEndpointEffect(EVERYTHING_KEY_INSTRUCTIONS);
    const dispatch = Effect.flatMap(TasksKeyCaller, (caller) =>
      caller.holder.reach === "tasks" ? tasksHttp : everythingHttp,
    );
    return HttpRouter.use((router) =>
      Effect.forEach(MCP_HTTP_METHODS, (method) => router.add(method, "/kin/you/mcp", dispatch), {
        discard: true,
      }),
    ).pipe(Layer.provide(auth));
  }),
);

/** Mounted only while Kin runs, as `/kin/mcp` is. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const kin = yield* KinServer;
    return Option.isSome(kin.services) ? endpoint : Layer.empty;
  }),
);
