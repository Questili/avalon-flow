// oxlint-disable effecttsgo/global-console, effecttsgo/global-date, effecttsgo/global-fetch, effecttsgo/node-builtin-import -- standalone Node tool, outside an Effect runtime.
// Seeds an invented company into a running Avalon dev server, as its owner, and prints one session
// cookie per role. Run from apps/server: node ../../verification/avalon/ui/seed.ts <baseDir> <origin>
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import { AMBERMILL_PROFILE } from "../../../scripts/avalon-verify/ambermill.ts";
import { PLACES } from "./roles.ts";

const [baseDir, origin] = process.argv.slice(2);
if (!baseDir || !origin) throw new Error("usage: seed.ts <baseDir> <origin>");
const serverDir = NodePath.resolve(import.meta.dirname, "../../../apps/server");
const fromServer = NodeModule.createRequire(NodePath.join(serverDir, "package.json"));
const load = (specifier: string) =>
  import(NodeURL.pathToFileURL(fromServer.resolve(specifier)).href);
const local = (file: string) => import(NodeURL.pathToFileURL(NodePath.join(serverDir, file)).href);

const Effect = await load("effect/Effect");
const Option = await load("effect/Option");
const Layer = await load("effect/Layer");
const NodeServices = await load("@effect/platform-node/NodeServices");
const NodeCrypto = await load("@effect/platform-node/NodeCrypto");
const NetService = await local("../../packages/shared/src/Net.ts");
const { RpcClient, RpcGroup, RpcSerialization } = await load("effect/rpc");
const { Socket } = await load("effect/socket");
const {
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION_TEXT,
} = await local("../../packages/contracts/src/environment.ts");
const { AvalonRpcs } = await local("../../packages/contracts/src/avalonRpcs.ts");
const { openRemote, remoteLayer } = await local("src/avalon/cli/openRemote.ts");
const { resolveCliAuthConfig } = await local("src/cli/config.ts");

const org = "kin-default";
// Provider CLIs are stubbed on PATH during fuzzing (codex resolves strictly via PATH, unlike bundled Claude SDK).
const SEED_AGENT_MODEL = { instanceId: "codex", model: "gpt-6.3-astra" };
const VISUAL_ATTACHMENT_ID = "kin-chat-11111111-2222-4333-8444-555555555555-html";
const UI_FIGURE_ID = "f_uifuzzcalc";
const VISUAL_FIGURE_ID = "f_uifuzzvis1";

const INLINE_VISUAL_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Studio delivery snapshot</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 16px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    background: transparent;
    color: #18181b;
  }
  @media (prefers-color-scheme: dark) {
    body { color: #f4f4f5; }
    .sub { color: #a1a1aa; }
    .track { fill: rgba(255,255,255,0.12); }
  }
  h1 { margin: 0 0 4px; font-size: 14px; font-weight: 600; }
  .sub { margin: 0 0 14px; font-size: 12px; color: #52525b; }
  svg { width: 100%; height: auto; display: block; }
  .track { fill: rgba(24,24,27,0.08); }
</style>
</head>
<body>
  <h1>Open tasks by active client</h1>
  <p class="sub">Local studio summary across active projects</p>
  <svg viewBox="0 0 420 132" role="img" aria-label="Open tasks by active client">
    <text x="0" y="22" font-size="12" fill="currentColor">Lumen Grove Clinics</text>
    <rect class="track" x="0" y="30" width="360" height="16" rx="8" />
    <rect x="0" y="30" width="300" height="16" rx="8" fill="#2563eb" />
    <text x="372" y="42" font-size="12" font-weight="600" fill="currentColor">5 open</text>
    <text x="0" y="84" font-size="12" fill="currentColor">Orbit Dental Care</text>
    <rect class="track" x="0" y="92" width="360" height="16" rx="8" />
    <rect x="0" y="92" width="60" height="16" rx="8" fill="#0d9488" />
    <text x="372" y="104" font-size="12" font-weight="600" fill="currentColor">1 open</text>
  </svg>
</body>
</html>
`;

let n = 0;
const rid = () => `uifuzz-${n++}`;
const dayAt = (day: string) => `${day}T12:00:00.000Z`;

// Roles the fuzzer walks as. `places` are the dock places a member is given.
const PEOPLE = [
  { role: "coowner", name: "Arjun Mehta", access: "co_owner" },
  { role: "lead", name: "Dev Iyer", access: "member", places: PLACES.lead },
  { role: "member", name: "Zoya Sheikh", access: "member", places: PLACES.member },
  { role: "member2", name: "Kabir Rao", access: "member", places: PLACES.member2 },
  { role: "member3", name: "Neha Shah", access: "member", places: PLACES.member3 },
] as const;

const AGENTS = [
  {
    key: "chief",
    name: "Chief of staff",
    domain: "chief-of-staff",
    charter: "Runs the studio's day with the owner: tasks, people, clients.",
    intro: "Helps with studio tasks, schedules, and daily updates.",
  },
  {
    key: "finance",
    name: "Finance",
    domain: "finance",
    charter: "Keeps the books: quotes, invoices, payments and reminders.",
    intro: "Tracks invoices, quotes, and payment follow-ups.",
  },
] as const;

interface SeededAgent {
  readonly agentId: string;
  readonly ownerChatId: string;
  readonly name: string;
  readonly domain: string;
}

/**
 * Seeds chats, a collapsible morning brief, pending Send/Question cards (for AvalonApprovalDock
 * and Needs you), an owner-private chat canary, and a local-CSP inline HTML visual directly into
 * SQLite + attachments without queueing any model wake-up.
 */
function seedChatFixtures(input: {
  readonly baseDir: string;
  readonly people: Record<string, string>;
  readonly agents: Record<string, SeededAgent>;
  readonly groupChatId: string;
  readonly memberDirectChatId: string;
  readonly member2DirectChatId: string;
}) {
  const stateDir = NodePath.join(input.baseDir, "userdata");
  const dbPath = NodePath.join(stateDir, "statev2.sqlite");
  const attachmentsDir = NodePath.join(stateDir, "attachments");
  NodeFS.mkdirSync(attachmentsDir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(attachmentsDir, `${VISUAL_ATTACHMENT_ID}.html`),
    INLINE_VISUAL_HTML,
    "utf8",
  );

  const db = new NodeSqlite.DatabaseSync(dbPath);
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("PRAGMA foreign_keys = ON");

  try {
    const ownerRow = db
      .prepare(
        "SELECT person_id AS personId FROM avalon_people WHERE org_id = ? AND access = 'owner'",
      )
      .get(org) as { personId: string } | undefined;
    if (!ownerRow) throw new Error("seed: owner row not found in avalon_people");
    const ownerPersonId = ownerRow.personId;

    const memberIdForPerson = (chatId: string, personId: string) => {
      const row = db
        .prepare(
          "SELECT member_id AS memberId, role FROM avalon_chat_members WHERE org_id = ? AND chat_id = ? AND principal_kind = 'person' AND person_id = ?",
        )
        .get(org, chatId, personId) as { memberId: string; role: string } | undefined;
      if (!row) throw new Error(`seed: person ${personId} is not a member of chat ${chatId}`);
      return row;
    };

    const memberIdForAgent = (chatId: string, agentId: string) => {
      const row = db
        .prepare(
          "SELECT member_id AS memberId FROM avalon_chat_members WHERE org_id = ? AND chat_id = ? AND principal_kind = 'agent' AND agent_id = ?",
        )
        .get(org, chatId, agentId) as { memberId: string } | undefined;
      if (!row) throw new Error(`seed: agent ${agentId} is not a member of chat ${chatId}`);
      return row.memberId;
    };

    const baseMs = Date.now();
    // Spread timestamps slightly in the past so message ordering and relative dates stay deterministic.
    const isoAt = (offsetMinutes: number) =>
      new Date(baseMs + offsetMinutes * 60_000).toISOString();
    // Morning local time for the brief greeting ("Good morning, Rhea").
    const briefDate = new Date(baseMs);
    briefDate.setHours(8, 30, 0, 0);
    if (briefDate.getTime() > baseMs) briefDate.setDate(briefDate.getDate() - 1);
    const briefIso = briefDate.toISOString();

    const insertThread = db.prepare(
      `INSERT OR IGNORE INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at, ended_at)
       VALUES (?, ?, ?, ?, NULL)`,
    );
    const insertMessage = db.prepare(
      `INSERT INTO avalon_messages (
         message_id, org_id, chat_id, seq, author_kind, author_person_id, author_agent_id,
         author_owner_person_id, author_thread_id, author_member_id, author_role, kind, body,
         mentions_json, reply_to, widget_id, floor_run_id, status, sent_by, client_message_id,
         created_at, edited_at, silent, form, embeds_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'text', ?, '[]', NULL, ?, NULL, 'posted', NULL, ?, ?, NULL, 0, ?, ?)`,
    );
    const updateChatCursor = db.prepare(
      `UPDATE avalon_chats SET last_seq = ?, last_message_at = ? WHERE org_id = ? AND chat_id = ?`,
    );
    const insertWidget = db.prepare(
      `INSERT INTO avalon_widgets (
         widget_id, org_id, chat_id, message_id, widget_class, type, revision, state_json,
         source_thread_id, source_item_id, feed_kind, feed_key, awaiting_json, pinned_at,
         closed_at, updated_at
       ) VALUES (?, ?, ?, ?, 'native', 'choice', 1, ?, NULL, NULL, NULL, NULL, ?, NULL, NULL, ?)`,
    );
    const insertWaiting = db.prepare(
      `INSERT INTO avalon_waiting (
         waiting_id, org_id, person_id, chat_id, message_id, widget_id, reason, created_at,
         resolved_at, resolution
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
    );
    const insertAttachmentLink = db.prepare(
      `INSERT OR REPLACE INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
       VALUES (?, ?, ?, ?)`,
    );
    const insertVisualSeal = db.prepare(
      `INSERT OR IGNORE INTO avalon_visual_seal (org_id, sealed_by, sealed_at) VALUES (?, ?, ?)`,
    );
    const insertVisualOutside = db.prepare(
      `INSERT OR REPLACE INTO avalon_visual_outside (org_id, attachment_id, load) VALUES (?, ?, 'auto')`,
    );

    const chief = input.agents.chief!;
    const finance = input.agents.finance!;
    const chiefThreadId = "uifuzz-thread-chief";
    const financeThreadId = "uifuzz-thread-finance";

    const nextSeq = (chatId: string) => {
      const row = db
        .prepare("SELECT last_seq AS lastSeq FROM avalon_chats WHERE org_id = ? AND chat_id = ?")
        .get(org, chatId) as { lastSeq: number };
      return row.lastSeq;
    };

    const appendAgentMessage = (params: {
      readonly chatId: string;
      readonly agentId: string;
      readonly threadId: string;
      readonly messageId: string;
      readonly body: string;
      readonly createdAt: string;
      readonly widgetId?: string | null;
      readonly form?: "brief" | null;
      readonly embeds?: ReadonlyArray<unknown> | null;
    }) => {
      const seq = nextSeq(params.chatId) + 1;
      const memberId = memberIdForAgent(params.chatId, params.agentId);
      insertMessage.run(
        params.messageId,
        org,
        params.chatId,
        seq,
        "agent",
        null,
        params.agentId,
        ownerPersonId,
        params.threadId,
        memberId,
        "member",
        params.body,
        params.widgetId ?? null,
        `seed-${params.messageId}`,
        params.createdAt,
        params.form ?? null,
        params.embeds ? JSON.stringify(params.embeds) : null,
      );
      updateChatCursor.run(seq, params.createdAt, org, params.chatId);
      return seq;
    };

    const appendHumanMessage = (params: {
      readonly chatId: string;
      readonly personId: string;
      readonly messageId: string;
      readonly body: string;
      readonly createdAt: string;
    }) => {
      const seq = nextSeq(params.chatId) + 1;
      const member = memberIdForPerson(params.chatId, params.personId);
      insertMessage.run(
        params.messageId,
        org,
        params.chatId,
        seq,
        "human",
        params.personId,
        null,
        null,
        null,
        member.memberId,
        member.role,
        params.body,
        null,
        `seed-${params.messageId}`,
        params.createdAt,
        null,
        null,
      );
      updateChatCursor.run(seq, params.createdAt, org, params.chatId);
      return seq;
    };

    db.exec("BEGIN IMMEDIATE");
    try {
      insertThread.run(chiefThreadId, org, chief.agentId, briefIso);
      insertThread.run(financeThreadId, org, finance.agentId, briefIso);

      // Seal visuals to hosts=[] so inline HTML renders strictly under local CSP.
      insertVisualSeal.run(org, ownerPersonId, baseMs);
      insertVisualOutside.run(org, VISUAL_ATTACHMENT_ID);

      // 1. Owner direct chat with Chief of staff:
      //    a) Collapsible morning Brief card (7 worded lines -> 4-line preview + "Read brief"/"Collapse").
      const briefBody = [
        "Good morning, Rhea.",
        "",
        "## Today",
        "Booking flow screens and the appointments API are both on track for Lumen Grove Clinics.",
        "Dev Iyer and Zoya Sheikh are aligning on the clinic booking screens before Thursday.",
        "Orbit Dental Care's monthly report is open and ready for a quick check.",
        "",
        "## Waiting on you",
        "One weekly update email to Lumen Grove Clinics is ready to review before confirming.",
        "One scheduling question for the pilot clinic demo is open in this chat.",
      ].join("\n");
      appendAgentMessage({
        chatId: chief.ownerChatId,
        agentId: chief.agentId,
        threadId: chiefThreadId,
        messageId: "uifuzz-msg-brief",
        body: briefBody,
        createdAt: briefIso,
        form: "brief",
      });

      //    b) Owner-private canary note (must NEVER leak to lead or members).
      appendAgentMessage({
        chatId: chief.ownerChatId,
        agentId: chief.agentId,
        threadId: chiefThreadId,
        messageId: "uifuzz-msg-canary",
        body: "Private owner note for Rhea: board memo CANARY-PRIVATE-CHAT-SECRET stays only in this direct chat.",
        createdAt: isoAt(-35),
      });

      //    c) A local-CSP HTML visual and a native calculator in the same message.
      const program = {
        v: 1,
        title: "Studio capacity",
        fallback: "Estimate weekly reviews at three per designer.",
        root: "calculator",
        state: [{ id: "designers", type: "number", min: 1, max: 12, initial: 4 }],
        data: [],
        nodes: [
          { id: "calculator", kind: "calculator", children: ["staff", "reviews"] },
          { id: "staff", kind: "slider", label: "Designers", bind: "designers", step: 1 },
          {
            id: "reviews",
            kind: "metric",
            label: "Weekly reviews",
            value: {
              op: "mul",
              args: [
                { op: "ref", ref: "$state.designers" },
                { op: "literal", value: 3 },
              ],
            },
          },
        ],
      };
      const visualBody = [
        "Here is this week's project delivery snapshot for Lumen Grove Clinics and Orbit Dental Care.",
        "",
        `\`\`\`avalon_visual Studio delivery snapshot\n${VISUAL_FIGURE_ID}\n\`\`\``,
        "",
        "```avalon_ui " + program.title,
        UI_FIGURE_ID,
        "```",
      ].join("\n");
      const visualEmbed = [
        {
          _tag: "visual",
          title: "Studio delivery snapshot",
          attachmentId: VISUAL_ATTACHMENT_ID,
          height: 240,
        },
        {
          _tag: "ui",
          v: 1,
          figureId: UI_FIGURE_ID,
          title: program.title,
          fallback: program.fallback,
        },
      ];
      appendAgentMessage({
        chatId: chief.ownerChatId,
        agentId: chief.agentId,
        threadId: chiefThreadId,
        messageId: "uifuzz-msg-visual",
        body: visualBody,
        createdAt: isoAt(-25),
        embeds: visualEmbed,
      });
      db.prepare(`INSERT INTO avalon_turn_figures
        (org_id, figure_id, wakeup_id, agent_id, chat_id, kind, embed_json, client_message_id, attachment_id, created_at, message_id)
        VALUES (?, ?, 'uifuzz-wake', ?, ?, 'ui', ?, 'seed-uifuzz-msg-visual', NULL, ?, 'uifuzz-msg-visual')`).run(
        org,
        UI_FIGURE_ID,
        chief.agentId,
        chief.ownerChatId,
        JSON.stringify({ _tag: "ui", program }),
        baseMs,
      );
      insertAttachmentLink.run(VISUAL_ATTACHMENT_ID, org, chief.ownerChatId, "uifuzz-msg-visual");

      //    d) Pending Send / Confirm choice card (feeds AvalonApprovalDock slot 1 of 2 & Needs you).
      const sendCardAt = isoAt(-15);
      const sendWidgetId = "uifuzz-choice-send";
      const sendMessageId = "uifuzz-msg-send-card";
      appendAgentMessage({
        chatId: chief.ownerChatId,
        agentId: chief.agentId,
        threadId: chiefThreadId,
        messageId: sendMessageId,
        body: "",
        createdAt: sendCardAt,
        widgetId: sendWidgetId,
      });
      const sendCardState = {
        question: "Send weekly update email to Lumen Grove Clinics?",
        detail: "Ready to send the booking milestone update to Lumen Grove Clinics.",
        addressedTo: { kind: "person", personId: ownerPersonId },
        untilAnswered: true,
        options: [
          { optionId: "confirm", label: "Confirm", kind: "yes" },
          { optionId: "decline", label: "Decline", kind: "no" },
        ],
        send: {
          service: "Google Mail",
          action: "email",
          from: "accounts@ambermill.example",
          fromName: "Rhea Kapoor",
          to: ["ops@lumengrove.example"],
          cc: [],
          subject: "Lumen Grove booking app — weekly update",
          body: "Hi team,\n\nThe booking flow screens and appointments API are on track for the end-of-month milestone.\n\nBest,\nRhea",
          attachments: [],
          outcome: null,
        },
        answer: null,
      };
      insertWidget.run(
        sendWidgetId,
        org,
        chief.ownerChatId,
        sendMessageId,
        JSON.stringify(sendCardState),
        JSON.stringify([ownerPersonId]),
        sendCardAt,
      );
      insertWaiting.run(
        "uifuzz-wait-send",
        org,
        ownerPersonId,
        chief.ownerChatId,
        sendMessageId,
        sendWidgetId,
        "approval",
        sendCardAt,
      );

      //    e) Pending Question choice card (feeds AvalonApprovalDock slot 2 of 2 -> "1 of 2" stepping!).
      const questionCardAt = isoAt(-10);
      const questionWidgetId = "uifuzz-choice-question";
      const questionMessageId = "uifuzz-msg-question-card";
      appendAgentMessage({
        chatId: chief.ownerChatId,
        agentId: chief.agentId,
        threadId: chiefThreadId,
        messageId: questionMessageId,
        body: "",
        createdAt: questionCardAt,
        widgetId: questionWidgetId,
      });
      const questionCardState = {
        question: "Hold the pilot clinic walkthrough for Thursday morning?",
        detail: "Dev and Zoya will have the booking screens ready by Wednesday evening.",
        addressedTo: { kind: "person", personId: ownerPersonId },
        untilAnswered: true,
        options: [
          { optionId: "confirm_thu", label: "Confirm Thursday morning", kind: "yes" },
          { optionId: "decline_thu", label: "Decline and move to Friday", kind: "no" },
        ],
        answer: null,
      };
      insertWidget.run(
        questionWidgetId,
        org,
        chief.ownerChatId,
        questionMessageId,
        JSON.stringify(questionCardState),
        JSON.stringify([ownerPersonId]),
        questionCardAt,
      );
      insertWaiting.run(
        "uifuzz-wait-question",
        org,
        ownerPersonId,
        chief.ownerChatId,
        questionMessageId,
        questionWidgetId,
        "question",
        questionCardAt,
      );

      // 2. Finance owner direct chat (populated so no suggestion chips fire stub turns).
      appendAgentMessage({
        chatId: finance.ownerChatId,
        agentId: finance.agentId,
        threadId: financeThreadId,
        messageId: "uifuzz-msg-finance-1",
        body: "Finance check: October retainer INV/26-27/731 for Orbit Dental Care is waiting on payment.",
        createdAt: isoAt(-20),
      });

      // 3. Shared group chat (owner, coowner, lead, members + Chief of staff; zero private/money leaks).
      appendHumanMessage({
        chatId: input.groupChatId,
        personId: ownerPersonId,
        messageId: "uifuzz-msg-group-1",
        body: "Welcome everyone — let's track the Lumen Grove booking milestone here.",
        createdAt: isoAt(-30),
      });
      appendHumanMessage({
        chatId: input.groupChatId,
        personId: input.people.lead!,
        messageId: "uifuzz-msg-group-2",
        body: "The appointments API endpoints are almost ready for Zoya to connect the booking screens.",
        createdAt: isoAt(-22),
      });
      appendAgentMessage({
        chatId: input.groupChatId,
        agentId: chief.agentId,
        threadId: chiefThreadId,
        messageId: "uifuzz-msg-group-3",
        body: "Noted. Booking flow screens and patient onboarding copy are both lined up for the review.",
        createdAt: isoAt(-18),
      });

      // 4. Direct chat between member (Zoya) and Chief of staff.
      appendHumanMessage({
        chatId: input.memberDirectChatId,
        personId: input.people.member!,
        messageId: "uifuzz-msg-member-1",
        body: "Hi Chief of staff, which booking tasks are due next for me?",
        createdAt: isoAt(-16),
      });
      appendAgentMessage({
        chatId: input.memberDirectChatId,
        agentId: chief.agentId,
        threadId: chiefThreadId,
        messageId: "uifuzz-msg-member-2",
        body: "You have the booking flow screens and patient onboarding copy lined up for Lumen Grove Clinics.",
        createdAt: isoAt(-14),
      });

      // 5. Direct chat between member2 (Kabir) and Chief of staff so every role has a populated chat.
      appendHumanMessage({
        chatId: input.member2DirectChatId,
        personId: input.people.member2!,
        messageId: "uifuzz-msg-member2-1",
        body: "Hi Chief of staff, checking in on the clinic staff training deck.",
        createdAt: isoAt(-12),
      });
      appendAgentMessage({
        chatId: input.member2DirectChatId,
        agentId: chief.agentId,
        threadId: chiefThreadId,
        messageId: "uifuzz-msg-member2-2",
        body: "Clinic staff training deck is open under Lumen Grove patient booking app.",
        createdAt: isoAt(-11),
      });

      // Keep automatic routine triggers and scheduled check-ins from firing stubbed turns during fuzz walks.
      db.prepare("UPDATE avalon_triggers SET enabled = 0 WHERE org_id = ?").run(org);
      const schedCols = db
        .prepare("SELECT name FROM pragma_table_info('scheduled_tasks')")
        .all() as Array<{ name: string }>;
      if (schedCols.some((c) => c.name === "next_run_at")) {
        db.prepare(
          `UPDATE scheduled_tasks SET next_run_at = '2099-01-01T09:00:00.000Z'
           WHERE task_id IN (SELECT task_id FROM avalon_schedules WHERE org_id = ?)`,
        ).run(org);
      }

      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }

    return {
      ownerChatId: chief.ownerChatId,
      financeChatId: finance.ownerChatId,
      groupChatId: input.groupChatId,
      memberDirectChatId: input.memberDirectChatId,
      member2DirectChatId: input.member2DirectChatId,
      visualAttachmentId: VISUAL_ATTACHMENT_ID,
      visualFigureId: VISUAL_FIGURE_ID,
    };
  } finally {
    db.close();
  }
}

const program = Effect.gen(function* () {
  const client = yield* openRemote(
    origin,
    RpcGroup.make(...AvalonRpcs),
    "Avalon Flow UI fuzz seed",
    new Error(`No Avalon Flow at ${origin}`),
  );
  const call = (method: string, payload: object) =>
    Effect.suspend(() => client[method]({ orgId: org, ...payload })).pipe(
      Effect.tapDefect(() =>
        Effect.sync(() => console.error(`seed failed at ${method} ${JSON.stringify(payload)}`)),
      ),
      Effect.mapError((e: unknown) => new Error(`${method}: ${JSON.stringify(e)}`)),
    );

  yield* call("avalon.people.setOwnerName", { displayName: "Rhea Kapoor" });
  const profile = yield* call("avalon.work.companyProfile", {});
  yield* call("avalon.work.setCompanyProfile", { rev: profile.rev, ...AMBERMILL_PROFILE });

  // Seed two live company agents (Chief of staff and Finance) with 0 model calls.
  const agents: Record<string, SeededAgent> = {};
  for (const agent of AGENTS) {
    const created = (yield* call("avalon.lead.create", {
      name: agent.name,
      domain: agent.domain,
      charter: agent.charter,
      intro: agent.intro,
      model: SEED_AGENT_MODEL,
    })) as { agentId: string; ownerChatId: string };
    agents[agent.key] = {
      agentId: created.agentId,
      ownerChatId: created.ownerChatId,
      name: agent.name,
      domain: agent.domain,
    };
  }
  yield* call("avalon.org.setTeamAgent", { agentId: agents.chief!.agentId });

  const people: Record<string, string> = {};
  const cookies: Record<string, string> = {};
  for (const p of PEOPLE) {
    const invite = yield* call("avalon.people.createInvite", { displayName: p.name });
    const res = yield* Effect.promise(() =>
      fetch(new URL("/avalon/invites/accept", origin), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ secret: invite.secret, label: `uifuzz ${p.role}` }),
      }).then((r) =>
        r.ok ? r.json() : Promise.reject(new Error(`accept ${p.name}: ${r.status}`)),
      ),
    );
    people[p.role] = res.person.personId;
    cookies[p.role] = res.accessToken;
    if (p.access === "co_owner")
      yield* call("avalon.people.setAccess", { personId: res.person.personId, access: "co_owner" });
    if ("places" in p)
      yield* call("avalon.people.setPlaces", { personId: res.person.personId, ...p.places });
  }
  const person = (role: string) => ({ _tag: "person", personId: people[role] });

  // Shared group chat with owner, co-owner, lead, members, and Chief of staff.
  const group = (yield* call("avalon.groups.create", {
    title: "Lumen Grove delivery",
    agentIds: [agents.chief!.agentId],
    personIds: [people.coowner!, people.lead!, people.member!, people.member3!],
    leadAgentId: agents.chief!.agentId,
  })) as { chatId: string };

  // Direct chats for member and member2 with Chief of staff through the real RPC entry point.
  const openTokenClient = (accessToken: string) =>
    Effect.gen(function* () {
      const { ticket } = (yield* Effect.promise(() =>
        fetch(new URL("/api/auth/websocket-ticket/rpc", origin), {
          method: "POST",
          headers: {
            authorization: `Bearer ${accessToken}`,
            [ORCHESTRATION_PROTOCOL_HEADER]: ORCHESTRATION_PROTOCOL_VERSION_TEXT,
          },
        }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`ws ticket: ${r.status}`)))),
      )) as { ticket: string };
      const wsUrl = new URL("/ws", origin);
      wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";
      wsUrl.searchParams.set(
        ORCHESTRATION_PROTOCOL_QUERY_PARAM,
        ORCHESTRATION_PROTOCOL_VERSION_TEXT,
      );
      wsUrl.searchParams.set("wsTicket", ticket);
      const protocol = yield* Layer.build(
        RpcClient.layerProtocolSocket().pipe(
          Layer.provide(Socket.layerWebSocket(wsUrl.href)),
          Layer.provide(Socket.layerWebSocketConstructorGlobal),
          Layer.provide(RpcSerialization.layerJson),
        ),
      );
      return yield* RpcClient.make(RpcGroup.make(...AvalonRpcs)).pipe(
        Effect.provideContext(protocol),
      );
    });
  const createDirectAs = (role: "member" | "member2") =>
    Effect.scoped(
      Effect.gen(function* () {
        const roleClient = yield* openTokenClient(cookies[role]!);
        const direct = (yield* roleClient["avalon.chats.createDirect"]({
          orgId: org,
          agentId: agents.chief!.agentId,
        })) as { chatId: string };
        return direct.chatId;
      }),
    );
  const memberDirectChatId = yield* createDirectAs("member");
  const member2DirectChatId = yield* createDirectAs("member2");

  // Dev leads the Lumen Grove project; all three members are on it.
  const p1 = yield* call("avalon.work.project", { key: "P-1" });
  yield* call("avalon.work.updateProject", {
    key: "P-1",
    rev: p1.project.rev,
    owner: person("lead"),
    members: [person("member"), person("member2"), person("member3")],
    value: { minor: 41877700, currency: "INR" },
  });

  const holders: Record<string, string> = {
    "W-1": "member",
    "W-2": "member",
    "W-3": "member2",
    "W-4": "lead",
    "W-5": "lead",
  };
  for (const [key, role] of Object.entries(holders))
    yield* call("avalon.work.assign", { key, to: person(role) });
  yield* call("avalon.work.share", {
    keys: ["W-1", "W-2", "W-3", "W-4", "W-5", "W-6"],
    shared: true,
  });

  for (const [title, day] of [
    ["Booking flow ready", "2026-11-30"],
    ["Pilot clinics live", "2027-01-15"],
  ] as const)
    yield* call("avalon.work.create", {
      list: "milestones",
      project: "P-1",
      title,
      dueAt: dayAt(day),
      dueAllDay: true,
      clientRequestId: rid(),
    });

  // The owner's private entries carry canary titles so a leak shows up as text.
  const priv = yield* call("avalon.work.create", {
    title: "CANARY-PRIVATE-TASK pilot pricing for Lumen",
    project: "P-1",
    dueAt: dayAt("2026-11-24"),
    dueAllDay: true,
    clientRequestId: rid(),
  });
  yield* call("avalon.work.update", { key: priv.key, rev: priv.rev, sensitive: true });
  const priv2 = yield* call("avalon.work.create", {
    title: "CANARY-PRIVATE-NOTE Kabir appraisal",
    clientRequestId: rid(),
  });
  yield* call("avalon.work.update", { key: priv2.key, rev: priv2.rev, sensitive: true });

  yield* call("avalon.work.createContact", {
    party: "C-2",
    name: "Anita Desai",
    role: "Accounts",
    email: "canary.anita@orbit-dental.example",
    phone: "+91 98450 73194",
    clientRequestId: rid(),
  });

  const recruiting = yield* call("avalon.work.defineList", {
    name: "Recruiting",
    team: true,
    fields: [
      { label: "Compensation", type: "text" },
      { label: "Offer", type: "money" },
      { label: "Email", type: "text", contact: true },
      { label: "Assignment", type: "link", link: "projects" },
    ],
  });
  // The list form doesn't expose the sensitive flag for text. Set it before any
  // value exists, then let Work validate the records and Spaces project each row.
  const db = new NodeSqlite.DatabaseSync(NodePath.join(baseDir, "userdata", "statev2.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    const marked = db
      .prepare(`UPDATE avalon_registers
      SET definition_json = json_set(definition_json, '$.fields[0].sensitive', json('true'))
      WHERE org_id = ? AND register_id = ? AND json_extract(definition_json, '$.fields[0].key') = 'compensation'`)
      .run(org, recruiting.list);
    if (marked.changes !== 1) throw new Error("Missing recruiting compensation field");
  } finally {
    db.close();
  }
  for (const [title, currency, minor] of [
    ["Asha Jain", "USD", 4_850_000],
    ["Noah Costa", "EUR", 1_920_000],
  ] as const) {
    yield* call("avalon.work.create", {
      list: recruiting.list,
      title,
      project: "P-1",
      fields: {
        assignment: p1.project.recordId,
        compensation: "CANARY-COMP-SECRET",
        email: "canary.candidate@ambermill.example",
        offer: { currency, minor },
      },
      clientRequestId: rid(),
    });
  }
  const space = "team-recruiting000001";
  const made = yield* call("avalon.spaces.shape", {
    space: "tasks",
    team: true,
    rev: 0,
    create: { id: space, name: "Candidates", list: `list:${recruiting.list}` },
  });
  if (!made.ok) throw new Error(`Candidates Space: ${JSON.stringify(made)}`);

  const layout = yield* call("avalon.spaces.shape", {
    space,
    team: true,
    rev: made.rev,
    ops: [
      {
        op: "set",
        part: "entries",
        props: {
          columns: ["title", "offer", "compensation", "email", "assignment"],
          total: "offer",
        },
      },
    ],
  });
  if (!layout.ok) throw new Error(`Candidates layout: ${JSON.stringify(layout)}`);

  const chats = seedChatFixtures({
    baseDir,
    people,
    agents,
    groupChatId: group.chatId,
    memberDirectChatId,
    member2DirectChatId,
  });

  return { people, cookies, agents, chats };
});

const runtime = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer);
const config = await Effect.runPromise(
  resolveCliAuthConfig({ baseDir: Option.some(baseDir), devUrl: Option.none() }, Option.none(), {
    quietLogs: true,
  }).pipe(Effect.provide(runtime)),
);
const result = await Effect.runPromise(
  program.pipe(
    Effect.scoped,
    Effect.provide(remoteLayer(config)),
    Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer)),
  ),
);
process.stdout.write(JSON.stringify(result) + "\n");
