// oxlint-disable effecttsgo/global-date, effecttsgo/node-builtin-import -- standalone Node tool, outside an Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import {
  acceptInvite,
  directChat,
  originOf,
  ownerToken,
} from "../../../scripts/avalon-verify/actors.ts";
import { AMBERMILL_PROFILE } from "../../../scripts/avalon-verify/ambermill.ts";
import {
  type Instance,
  ORG as org,
  OWNER_PERSON,
} from "../../../scripts/avalon-verify/instance.ts";
import { RpcConnection } from "../../../scripts/avalon-verify/rpc.ts";
import { liveStarters, type SpaceRole, withStore } from "../../../scripts/avalon-verify/spaces.ts";
import { GRANTS } from "./roles.ts";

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

const PEOPLE = {
  coowner: "Arjun Mehta",
  lead: "Dev Iyer",
  member: "Zoya Sheikh",
  member2: "Kabir Rao",
  member3: "Neha Shah",
} as const;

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

      //    c) A local-CSP HTML visual, and an earlier live figure's sentence, in the same message.
      const earlier = {
        title: "Studio capacity",
        fallback: "Estimate weekly reviews at three per designer.",
      };
      const visualBody = [
        "Here is this week's project delivery snapshot for Lumen Grove Clinics and Orbit Dental Care.",
        "",
        `\`\`\`avalon_visual Studio delivery snapshot\n${VISUAL_FIGURE_ID}\n\`\`\``,
        "",
        "```avalon_ui " + earlier.title,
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
          ...earlier,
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
        body: "Finance check: October retainer for Orbit Dental Care is waiting on payment.",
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
  } finally {
    db.close();
  }
}

export async function seed(instance: Instance) {
  const origin = originOf(instance);
  const cookies: Record<string, string> = { owner: await ownerToken(instance) };
  const owner = await RpcConnection.open(origin, cookies.owner!);
  const call = (method: string, payload: object) => owner.call(method, { orgId: org, ...payload });
  try {
    await call("avalon.people.setOwnerName", { displayName: "Rhea Kapoor" });
    const profile = (await call("avalon.work.companyProfile", {})) as { rev: number };
    await call("avalon.work.setCompanyProfile", { rev: profile.rev, ...AMBERMILL_PROFILE });

    const agents: Record<string, SeededAgent> = {};
    for (const agent of AGENTS) {
      agents[agent.key] = (await call("avalon.lead.create", {
        name: agent.name,
        domain: agent.domain,
        charter: agent.charter,
        intro: agent.intro,
        model: { instanceId: "avalonVerifyScript", model: "script" },
      })) as SeededAgent;
    }
    const chief = agents.chief!.agentId;
    await call("avalon.org.setTeamAgent", { agentId: chief });
    const people: Record<string, string> = {};
    for (const [role, displayName] of Object.entries(PEOPLE)) {
      const invite = (await call("avalon.people.createInvite", { displayName })) as {
        secret: string;
      };
      const res = await acceptInvite(instance, invite.secret, `uifuzz ${role}`);
      people[role] = res.person.personId;
      cookies[role] = res.accessToken;
    }
    await call("avalon.people.setAccess", { personId: people.coowner, access: "co_owner" });

    const roles: SpaceRole[] = [];
    for (const [role, grants] of Object.entries(GRANTS)) {
      const personId = people[role]!;
      await call("avalon.people.setPlaces", {
        personId,
        clients: "clients" in grants,
        money: "invoices" in grants && grants.invoices === "bookkeeper",
      });
      for (const [space, grant] of Object.entries({ tasks: "team", ...grants }))
        roles.push([personId, space, grant]);
    }
    await withStore(instance, new Date().toISOString().slice(0, 16), (store) =>
      liveStarters(store, OWNER_PERSON, roles),
    );
    const commands = NodeFS.readFileSync(new URL("./seed.jsonl", import.meta.url), "utf8")
      .trim()
      .split(/\r?\n/)
      .map((line) =>
        JSON.parse(line, (_, value: unknown) => {
          if (typeof value !== "string" || !value.startsWith("@")) return value;
          const person = people[value.slice(1)];
          if (!person) throw new Error(`Unknown seed role ${value}`);
          return person;
        }),
      );
    const result = (await call("avalon.engine.act", { requestId: "uifuzz", commands })) as {
      _tag: string;
      step?: number;
      say?: string;
    };
    if (result._tag !== "done")
      throw new Error(`seed refused at step ${result.step}: ${result.say ?? result._tag}`);

    const group = (await call("avalon.groups.create", {
      title: "Lumen Grove delivery",
      agentIds: [chief],
      personIds: [people.coowner, people.lead, people.member, people.member3],
      leadAgentId: chief,
    })) as { chatId: string };
    const direct = async (role: "member" | "member2") => {
      const client = await RpcConnection.open(origin, cookies[role]!);
      try {
        return await directChat(client, chief);
      } finally {
        client.close();
      }
    };
    seedChatFixtures({
      baseDir: instance.home,
      people,
      agents,
      groupChatId: group.chatId,
      memberDirectChatId: await direct("member"),
      member2DirectChatId: await direct("member2"),
    });
    return { people, cookies };
  } finally {
    owner.close();
  }
}
