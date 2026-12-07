import {
  KIN_CHATS_SETTLE_AFTER_DEFAULT_HOURS,
  KIN_COMPANY_CHAT_TEAM_ID,
  KIN_TEAM_ROOM_TEAM_ID,
  KinOrgId,
  KinRecordKey,
  kinWorkMove,
  kinWorkMoveOrder,
  kinWorkMoveUnder,
  sessionIsChatOnly,
  type KinAgentId,
  type KinChatSummary,
  type KinPersonId,
  type KinRecord,
  type KinWaitingItem,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Socket from "effect/socket/Socket";
import * as SqlClient from "effect/sql/SqlClient";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { EnvironmentAuth, type AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../../config.ts";
import { ServerEnvironment } from "../../environment/ServerEnvironment.ts";
import { requestUrl } from "../../requestUrl.ts";
import { KinServer } from "../KinServer.ts";
import { KinChatHub } from "../chat/KinChatHub.ts";
import { KinChatService } from "../chat/KinChatServiceKey.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { KinRefreshHub } from "../chat/KinRefreshHub.ts";
import * as LeadAccess from "../lead/LeadAccess.ts";
import * as KinShell from "../shell/KinShell.ts";
import { KinRecords } from "../work/KinRecords.ts";
import * as Work from "../work/ownerWork.ts";

export interface KinFastChatRow {
  readonly chatId: string;
  readonly orgId: string;
  readonly title: string;
  readonly isAgent: boolean;
  readonly initials: string;
  readonly author: string | null;
  readonly preview: string;
  readonly sentAtMs: number | null;
  readonly unread: number;
  readonly needsYou: boolean;
  readonly muted: boolean;
  readonly pinned: boolean;
  readonly company: boolean;
  readonly teamRoom: boolean;
  readonly retired: boolean;
  readonly href: string;
}

export interface KinFastWaitingRow {
  readonly waitingId: string;
  readonly chatId: string;
  readonly orgId: string;
  readonly title: string;
  readonly summary: string;
  readonly href: string | null;
}

export interface KinFastTaskRow {
  readonly key: string;
  readonly title: string;
  readonly state: string;
  readonly due: string | null;
  readonly dueMs: number | null;
  readonly dueLabel: string | null;
  readonly late: boolean;
  readonly urgent: boolean;
  readonly holderId: string | null;
  readonly holderName: string;
  readonly holderInitials: string;
  readonly holderIsMe: boolean;
  readonly holderIsAgent: boolean;
  readonly projectKey: string | null;
  readonly projectName: string | null;
  readonly clientName: string | null;
  readonly moveGroup: "needsYou" | "waiting" | "comingUp" | "noDate" | "rest";
  readonly inMine: boolean;
  readonly createdMs: number;
}

export interface KinFastNav {
  readonly destinations: ReadonlyArray<{
    readonly id: "chats" | "tasks" | "money" | "clients" | "docs";
    readonly label: string;
    readonly href: string;
    readonly badge: number;
  }>;
}

export interface KinFastChatsBoot {
  readonly kind: "chats";
  readonly environmentId: string;
  readonly orgId: string;
  readonly mePersonId: string;
  readonly isTeammate: boolean;
  readonly nowMs: number;
  readonly nav: KinFastNav;
  readonly waiting: ReadonlyArray<KinFastWaitingRow>;
  readonly up: ReadonlyArray<KinFastChatRow>;
  readonly settled: ReadonlyArray<KinFastChatRow>;
  readonly retired: ReadonlyArray<KinFastChatRow>;
  readonly todayTasks: ReadonlyArray<KinFastTaskRow>;
}

export interface KinFastTasksBoot {
  readonly kind: "tasks";
  readonly environmentId: string;
  readonly orgId: string;
  readonly mePersonId: string;
  readonly isTeammate: boolean;
  readonly nowMs: number;
  readonly seq: number;
  readonly canEdit: boolean;
  readonly nav: KinFastNav;
  readonly counts: { readonly mine: number; readonly team: number };
  readonly tasks: ReadonlyArray<KinFastTaskRow>;
}

export type KinFastBootPayload = KinFastChatsBoot | KinFastTasksBoot;

const HOUR_MS = 3_600_000;
const BLOCKED_BOOT_PARAMS = [
  "settings",
  "task",
  "agent",
  "profile",
  "search",
  "new",
  "doc",
  "client",
  "project",
  "deal",
  "list",
  "import",
] as const;

const CARD_PREVIEWS: ReadonlyArray<readonly [string, string]> = [
  ["choice:", "Asked you a question"],
  ["chart:", "Sent a chart"],
  ["visual:", "Sent a visual"],
  ["approval:", "Needs your approval"],
  ["task:", "Started a task"],
  ["reminder:", "Reminder"],
  ["scheduled:", "Scheduled task"],
];

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return `${words[0]![0] ?? ""}${words.at(-1)![0] ?? ""}`.toUpperCase();
}

function formatDueLabel(due: string | null, dueMs: number | null, nowMs: number, timeZone: string): string | null {
  if (!due && dueMs === null) return null;
  const date = dueMs !== null ? new Date(dueMs) : new Date(`${due}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return due ? `Due ${due}` : null;
  const nowYear = new Date(nowMs).getFullYear();
  const sameYear = date.getFullYear() === nowYear;
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: sameYear ? "short" : undefined,
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
  return `Due ${formatted}`;
}

function chatPreviewText(chat: KinChatSummary): string {
  if (chat.lastPreview !== undefined && chat.lastPreview.trim().length > 0) {
    return chat.lastPreview.trim();
  }
  const last = chat.lastMessage;
  if (last === null) return "";
  const body = last.body.trim();
  if (body.length > 0) return body.replace(/\s+/g, " ").slice(0, 140);
  const widget = last.widgets[0];
  if (widget) {
    for (const [prefix, label] of CARD_PREVIEWS) {
      if (widget.widgetId.startsWith(prefix)) return label;
    }
    return "Sent a card";
  }
  if (last.attachments.length > 0) return "Sent an attachment";
  return "";
}

function parseFastBootRoute(url: URL): { readonly view: "chats" | "tasks"; readonly orgId?: string } | null {
  for (const key of BLOCKED_BOOT_PARAMS) {
    if (url.searchParams.has(key)) return null;
  }
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (path === "/kin") return { view: "chats" };
  const tasksMatch = /^\/kin\/([^/]+)\/([^/]+)\/tasks$/.exec(path);
  if (tasksMatch) {
    return { view: "tasks", orgId: decodeURIComponent(tasksMatch[2]!) };
  }
  return null;
}

function buildNav(
  environmentId: string,
  orgId: string,
  isTeammate: boolean,
  unreadChats: number,
  needsYouTasks: number,
  shell: KinShell.Shell | null,
): KinFastNav {
  const base = `/kin/${encodeURIComponent(environmentId)}/${encodeURIComponent(orgId)}`;
  const destinations: Array<{
    readonly id: "chats" | "tasks" | "money" | "clients" | "docs";
    readonly label: string;
    readonly href: string;
    readonly badge: number;
  }> = [
    { id: "chats", label: "Chats", href: "/kin", badge: unreadChats },
    { id: "tasks", label: "Tasks", href: `${base}/tasks`, badge: needsYouTasks },
  ];
  if (!isTeammate) {
    if (!shell || KinShell.sectionOn(shell, "money")) {
      destinations.push({
        id: "money",
        label: shell ? KinShell.sectionName(shell, "money") : "Money",
        href: `${base}/money`,
        badge: 0,
      });
    }
    if (!shell || KinShell.sectionOn(shell, "clients")) {
      destinations.push({
        id: "clients",
        label: shell ? KinShell.sectionName(shell, "clients") : "Clients",
        href: `${base}/clients`,
        badge: 0,
      });
    }
    if (!shell || KinShell.sectionOn(shell, "docs")) {
      destinations.push({
        id: "docs",
        label: shell ? KinShell.sectionName(shell, "docs") : "Docs",
        href: `${base}/docs`,
        badge: 0,
      });
    }
  }
  return { destinations };
}

function projectTasks(
  records: ReadonlyArray<KinRecord>,
  input: {
    readonly mePersonId: KinPersonId;
    readonly ownerLevel: boolean;
    readonly nowMs: number;
    readonly timeZone: string;
    readonly peopleNames: ReadonlyMap<string, string>;
    readonly agentNames: ReadonlyMap<string, string>;
  },
): ReadonlyArray<KinFastTaskRow> {
  const reader = { personId: input.mePersonId, ownerLevel: input.ownerLevel };
  const rows: Array<
    KinFastTaskRow & {
      readonly moveOrderKey: {
        late: boolean;
        dueMs: number | null;
        createdMs: number;
        key: string;
        urgent: boolean;
      };
    }
  > = [];
  for (const rec of records) {
    if (rec.state === "done" || rec.state === "dropped") continue;
    const dueMs = rec.dueAt ? Date.parse(rec.dueAt) : null;
    const validDueMs = dueMs !== null && !Number.isNaN(dueMs) ? dueMs : null;
    const late = rec.late || (validDueMs !== null && validDueMs < input.nowMs);
    const createdMs = Date.parse(rec.createdAt) || 0;
    const urgent = rec.urgent === true;
    const facts = {
      state: rec.state,
      owner: rec.owner,
      waitingOn: rec.waitingOn ?? null,
      late,
      confirmed: rec.confirmed !== false,
      askedBy: null,
      givenBy: rec.givenBy ?? null,
      card: false,
      ...(rec.alsoOn ? { alsoOn: rec.alsoOn } : {}),
    };
    const baseGroup = kinWorkMove(facts, reader);
    if (baseGroup === null) continue;
    const under = kinWorkMoveUnder({ ...facts, dueMs: validDueMs }, reader, input.nowMs);
    const moveGroup: KinFastTaskRow["moveGroup"] = under ?? baseGroup;
    const holderIsMe = rec.owner._tag === "person" && rec.owner.personId === input.mePersonId;
    const holderIsAgent = rec.owner._tag === "agent";
    const holderId =
      rec.owner._tag === "person"
        ? rec.owner.personId
        : rec.owner._tag === "agent"
          ? rec.owner.agentId
          : null;
    const holderName = holderIsMe
      ? "You"
      : rec.owner._tag === "person"
        ? (input.peopleNames.get(rec.owner.personId) ?? "Teammate")
        : rec.owner._tag === "agent"
          ? (input.agentNames.get(rec.owner.agentId) ?? "Agent")
          : "Unassigned";
    const projectKey = rec.project?.key ?? null;
    const projectName = rec.project?.title ?? null;
    const clientName = rec.party?.name ?? null;
    rows.push({
      key: rec.key,
      title: rec.title,
      state: rec.state,
      due: rec.dueAt ?? null,
      dueMs: validDueMs,
      dueLabel: formatDueLabel(rec.dueAt ?? null, validDueMs, input.nowMs, input.timeZone),
      late,
      urgent,
      holderId,
      holderName,
      holderInitials: initialsOf(holderName),
      holderIsMe,
      holderIsAgent,
      projectKey,
      projectName,
      clientName,
      moveGroup,
      inMine: moveGroup !== "rest",
      createdMs,
      moveOrderKey: { late, dueMs: validDueMs, createdMs, key: rec.key, urgent },
    });
  }
  rows.sort((a, b) => kinWorkMoveOrder(a.moveOrderKey, b.moveOrderKey));
  return rows.map(({ moveOrderKey: _order, ...rest }) => rest);
}

export const buildKinFastBoot = Effect.fn("KinFastBoot.build")(function* (
  session: AuthenticatedSession,
  view: "chats" | "tasks",
  requestedOrgId?: string,
) {
  const kin = yield* KinServer;
  if (Option.isNone(kin.services)) return Option.none<KinFastBootPayload>();
  const services = kin.services.value;
  const serverEnv = yield* ServerEnvironment;
  const environmentId = yield* serverEnv.getEnvironmentId;
  const isTeammate = sessionIsChatOnly(session);

  return yield* Effect.gen(function* () {
    const identity = yield* KinIdentity;
    const chatService = yield* KinChatService;
    const nowMs = yield* Clock.currentTimeMillis;
    const people = yield* identity.resolve(session);
    if (people.length === 0) return Option.none<KinFastBootPayload>();

    const orgsResult = yield* chatService.orgs(people);
    const chosenOrg =
      (requestedOrgId
        ? orgsResult.orgs.find((o) => o.orgId === requestedOrgId)
        : undefined) ?? orgsResult.orgs[0];
    if (!chosenOrg) return Option.none<KinFastBootPayload>();
    const orgId = chosenOrg.orgId;
    const meEntry =
      orgsResult.me.find((m) => m.orgId === orgId) ?? orgsResult.me[0];
    if (!meEntry) return Option.none<KinFastBootPayload>();
    const mePersonId = meEntry.personId;

    const agentNames = new Map<string, string>();
    const retiredAgents = new Set<string>();
    for (const a of [...chosenOrg.agents, ...(chosenOrg.otherAgents ?? [])]) {
      agentNames.set(a.agentId, a.displayName);
      if (a.retired) retiredAgents.add(a.agentId);
    }

    const sql = yield* SqlClient.SqlClient;
    const peopleRows = yield* sql<{
      personId: string;
      displayName: string;
      settleAfter: number | null;
    }>`SELECT person_id AS "personId", display_name AS "displayName",
        chats_settle_after_hours AS "settleAfter"
      FROM kin_people WHERE org_id = ${orgId}`.pipe(Effect.orElseSucceed(() => []));
    const peopleNames = new Map<string, string>();
    let mySettleAfter: number | null = null;
    for (const p of peopleRows) {
      peopleNames.set(p.personId, p.displayName);
      if (p.personId === mePersonId) mySettleAfter = p.settleAfter;
    }
    if (meEntry.displayName) peopleNames.set(mePersonId, meEntry.displayName);

    const shell = yield* KinShell.get(orgId).pipe(Effect.orElseSucceed(() => null));

    const chatsSnapshotOpt = yield* Stream.runHead(
      chatService.subscribeChats(people, {
        orgId,
        acceptPreview: true,
        acceptWaitsFor: true,
      }),
    ).pipe(Effect.orElseSucceed(() => Option.none()));
    const chatsSnapshot =
      Option.isSome(chatsSnapshotOpt) && chatsSnapshotOpt.value._tag === "snapshot"
        ? chatsSnapshotOpt.value
        : { chats: [] as ReadonlyArray<KinChatSummary>, waiting: [] as ReadonlyArray<KinWaitingItem> };

    const unreadChats = chatsSnapshot.chats.reduce(
      (sum, c) => sum + (c.archivedAt === null ? c.unread : 0),
      0,
    );

    const workSummary = yield* Work.summary(people, { orgId }).pipe(
      Effect.orElseSucceed(() => null),
    );
    const timeZone = workSummary?.timeZone ?? "UTC";
    const workList = yield* Work.list(people, { orgId, open: true, limit: 200 }).pipe(
      Effect.orElseSucceed(() => null),
    );

    const projectedTasks = projectTasks(workList?.records ?? [], {
      mePersonId,
      ownerLevel: !isTeammate,
      nowMs,
      timeZone,
      peopleNames,
      agentNames,
    });
    const needsYouTasks = projectedTasks.filter((t) => t.moveGroup === "needsYou").length;
    const nav = buildNav(environmentId, orgId, isTeammate, unreadChats, needsYouTasks, shell);

    if (view === "tasks") {
      const mineCount = projectedTasks.filter((t) => t.inMine).length;
      const payload: KinFastTasksBoot = {
        kind: "tasks",
        environmentId,
        orgId,
        mePersonId,
        isTeammate,
        nowMs,
        seq: workSummary?.seq ?? workList?.seq ?? 0,
        canEdit: true,
        nav,
        counts: { mine: mineCount, team: projectedTasks.length },
        tasks: projectedTasks,
      };
      return Option.some<KinFastBootPayload>(payload);
    }

    // Build Chats view
    const mainAgentId: KinAgentId | null = yield* LeadAccess.teamAgent(orgId).pipe(
      Effect.orElseSucceed(() => null),
    );
    const settleHours = mySettleAfter ?? KIN_CHATS_SETTLE_AFTER_DEFAULT_HOURS;
    const settleWindowMs = settleHours * HOUR_MS;

    const waitingByChat = new Set<string>();
    const waitingRows: Array<KinFastWaitingRow> = [];
    for (const item of chatsSnapshot.waiting) {
      if (item.resolvedAt !== null) continue;
      if (item.personId !== mePersonId) continue;
      waitingByChat.add(item.chatId);
      const chat = chatsSnapshot.chats.find((c) => c.chatId === item.chatId);
      const href = chat
        ? `/kin/${encodeURIComponent(environmentId)}/${encodeURIComponent(orgId)}/${encodeURIComponent(item.chatId)}`
        : null;
      waitingRows.push({
        waitingId: item.waitingId,
        chatId: item.chatId,
        orgId: item.orgId,
        title: item.summary,
        summary: item.summary,
        href,
      });
    }

    const mappedChats: Array<{
      readonly row: KinFastChatRow;
      readonly isMain: boolean;
      readonly pinnedAt: string | null;
      readonly rawSortMs: number;
    }> = [];

    for (const chat of chatsSnapshot.chats) {
      if (chat.archivedAt !== null) continue;
      const company = chat.teamId === KIN_COMPANY_CHAT_TEAM_ID;
      const teamRoom = chat.teamId === KIN_TEAM_ROOM_TEAM_ID;
      const otherMember = chat.members.find(
        (m) =>
          m.leftAt === null &&
          !(m.principal._tag === "person" && m.principal.personId === mePersonId),
      );
      const isAgent =
        chat.kind === "router" ||
        (chat.kind === "direct" && otherMember?.principal._tag === "agent");
      const directAgentId =
        chat.kind === "direct" && otherMember?.principal._tag === "agent"
          ? otherMember.principal.agentId
          : null;
      const retired = directAgentId !== null && retiredAgents.has(directAgentId);
      const isMain = mainAgentId !== null && directAgentId === mainAgentId;
      const title =
        chat.title?.trim() ||
        (directAgentId ? agentNames.get(directAgentId) : undefined) ||
        (otherMember?.principal._tag === "person"
          ? peopleNames.get(otherMember.principal.personId)
          : undefined) ||
        (company ? "Company" : teamRoom ? "Team room" : "Chat");
      const myMember = chat.members.find(
        (m) => m.leftAt === null && m.principal._tag === "person" && m.principal.personId === mePersonId,
      );
      const pinnedAt = myMember?.pinnedAt ?? null;
      const muted = myMember?.mutedUntil !== null && myMember?.mutedUntil !== undefined;
      const sentIso = chat.lastMessage?.createdAt ?? null;
      const sentAtMs = sentIso ? Date.parse(sentIso) : null;
      const validSentMs = sentAtMs !== null && !Number.isNaN(sentAtMs) ? sentAtMs : null;
      const lastAuthor = chat.lastMessage?.author ?? null;
      let author: string | null = null;
      if (lastAuthor) {
        if (lastAuthor._tag === "person" && lastAuthor.personId === mePersonId) {
          author = "You";
        } else if (chat.kind === "group") {
          author =
            lastAuthor._tag === "person"
              ? (peopleNames.get(lastAuthor.personId) ?? null)
              : lastAuthor._tag === "agent"
                ? (agentNames.get(lastAuthor.agentId) ?? null)
                : null;
        }
      }
      const href = `/kin/${encodeURIComponent(environmentId)}/${encodeURIComponent(orgId)}/${encodeURIComponent(chat.chatId)}`;
      mappedChats.push({
        row: {
          chatId: chat.chatId,
          orgId: chat.orgId,
          title,
          isAgent,
          initials: initialsOf(title),
          author,
          preview: chatPreviewText(chat),
          sentAtMs: validSentMs,
          unread: chat.unread,
          needsYou: waitingByChat.has(chat.chatId),
          muted,
          pinned: pinnedAt !== null && !company && !isMain,
          company,
          teamRoom,
          retired,
          href,
        },
        isMain,
        pinnedAt,
        rawSortMs: validSentMs ?? 0,
      });
    }

    const live = mappedChats
      .filter((c) => !c.row.retired)
      .sort((a, b) => b.rawSortMs - a.rawSortMs);
    const retired = mappedChats.filter((c) => c.row.retired).map((c) => c.row);

    const fixed = [
      ...live.filter((c) => c.row.company),
      ...live.filter((c) => !c.row.company && c.isMain),
    ];
    const fixedIds = new Set(fixed.map((c) => c.row.chatId));
    const rest = live.filter((c) => !fixedIds.has(c.row.chatId));
    const pinned = rest
      .filter((c) => c.pinnedAt !== null)
      .sort((a, b) => (a.pinnedAt ?? "").localeCompare(b.pinnedAt ?? ""));
    const loose = rest.filter((c) => c.pinnedAt === null);
    const comesUp = (c: (typeof loose)[number]) =>
      c.row.unread > 0 ||
      c.row.needsYou ||
      (settleWindowMs > 0 && c.row.sentAtMs !== null && nowMs - c.row.sentAtMs < settleWindowMs);
    let up = [...fixed, ...pinned, ...loose.filter(comesUp)].map((c) => c.row);
    let settled = loose.filter((c) => !comesUp(c)).map((c) => c.row);
    if (up.length === 0 && settled.length > 0) {
      up = settled.slice(0, 3);
      settled = settled.slice(3);
    }

    const payload: KinFastChatsBoot = {
      kind: "chats",
      environmentId,
      orgId,
      mePersonId,
      isTeammate,
      nowMs,
      nav,
      waiting: waitingRows,
      up,
      settled,
      retired,
      todayTasks: projectedTasks.slice(0, 12),
    };
    return Option.some<KinFastBootPayload>(payload);
  }).pipe(
    Effect.provideContext(services),
    Effect.catchCause((cause) =>
      Effect.logWarning("KinFastBoot.build failed", Cause.pretty(cause)).pipe(
        Effect.as(Option.none<KinFastBootPayload>()),
      ),
    ),
  );
});

const SPA_FRAME_HEADERS = {
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "frame-ancestors 'none'",
} as const;

function injectBootIntoHtml(html: string, payload: KinFastBootPayload): string {
  const headClose = html.indexOf("</head>");
  if (headClose < 0) return html;
  const safeJson = JSON.stringify(payload)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
  const tag = `<script id="kin-boot-data" type="application/json">${safeJson}</script>`;
  const injected = `${html.slice(0, headClose)}${tag}${html.slice(headClose)}`;
  // Fast boot renders within one round-trip, so skip downloading the 111 KB splash PNG while keeping #boot-shell for error recovery.
  return injected.replace(/<img\s+id="boot-shell-logo"[^>]*\/?>/, "");
}

const TaskDoneBody = Schema.Struct({
  orgId: Schema.String,
  key: Schema.String,
  done: Schema.Boolean,
});
const decodeTaskDone = Schema.decodeUnknownEffect(TaskDoneBody);

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const router = yield* HttpRouter.HttpRouter;
    const auth = yield* EnvironmentAuth;
    const serverEnv = yield* ServerEnvironment;
    const config = yield* ServerConfig.ServerConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const serveFastHtml = (view: "chats" | "tasks") =>
      Effect.gen(function* () {
        const staticDir = config.staticDir ?? (yield* ServerConfig.resolveStaticDir());
        if (!staticDir) {
          return HttpServerResponse.text("No static directory configured.", { status: 503 });
        }
        const indexPath = path.resolve(staticDir, "index.html");
        const html = yield* fileSystem.readFileString(indexPath);
        const request = yield* HttpServerRequest.HttpServerRequest;
        const url = requestUrl(request);
        if (Option.isSome(url)) {
          const route = parseFastBootRoute(url.value);
          if (route !== null) {
            const sessionRes = yield* auth.authenticateHttpRequest(request).pipe(Effect.result);
            if (sessionRes._tag === "Success") {
              const payloadOpt = yield* buildKinFastBoot(
                sessionRes.success,
                view,
                route.orgId,
              ).pipe(Effect.provideService(ServerEnvironment, serverEnv));
              if (Option.isSome(payloadOpt)) {
                return HttpServerResponse.text(injectBootIntoHtml(html, payloadOpt.value), {
                  contentType: "text/html; charset=utf-8",
                  headers: {
                    ...SPA_FRAME_HEADERS,
                    "Cache-Control": "private, no-store",
                  },
                });
              }
            }
          }
        }
        return HttpServerResponse.text(html, {
          contentType: "text/html; charset=utf-8",
          headers: {
            ...SPA_FRAME_HEADERS,
            "Cache-Control": "no-cache",
          },
        });
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("KinFastBoot HTML route failed", Cause.pretty(cause)).pipe(
            Effect.as(HttpServerResponse.text("Internal Server Error", { status: 500 })),
          ),
        ),
      );

    if (!config.devUrl) {
      yield* router.add("GET", "/kin", serveFastHtml("chats"));
      yield* router.add("GET", "/kin/:environmentId/:orgId/tasks", serveFastHtml("tasks"));
    }

    yield* router.add(
      "GET",
      "/api/kin/fast/boot",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const url = requestUrl(request);
        if (Option.isNone(url)) return HttpServerResponse.empty({ status: 400 });
        const sessionRes = yield* auth.authenticateHttpRequest(request).pipe(Effect.result);
        if (sessionRes._tag === "Failure") return HttpServerResponse.empty({ status: 401 });
        const viewParam = url.value.searchParams.get("view");
        const view = viewParam === "tasks" ? "tasks" : "chats";
        const orgId = url.value.searchParams.get("orgId") ?? undefined;
        const payload = yield* buildKinFastBoot(sessionRes.success, view, orgId).pipe(
          Effect.provideService(ServerEnvironment, serverEnv),
        );
        if (Option.isNone(payload)) return HttpServerResponse.empty({ status: 404 });
        return yield* HttpServerResponse.json(payload.value, {
          headers: { "cache-control": "private, no-store" },
        });
      }).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 500 }))),
    );

    yield* router.add(
      "POST",
      "/api/kin/fast/task-done",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        if (!(yield* auth.isBrowserOriginAllowed(request))) {
          return HttpServerResponse.empty({ status: 403 });
        }
        const sessionRes = yield* auth.authenticateHttpRequest(request).pipe(Effect.result);
        if (sessionRes._tag === "Failure") return HttpServerResponse.empty({ status: 401 });
        const kin = yield* KinServer;
        if (Option.isNone(kin.services)) return HttpServerResponse.empty({ status: 503 });
        const body = yield* request.json.pipe(Effect.flatMap(decodeTaskDone));
        return yield* Effect.gen(function* () {
          const identity = yield* KinIdentity;
          const people = yield* identity.resolve(sessionRes.success);
          const updated = yield* Work.update(people, {
            orgId: KinOrgId.make(body.orgId),
            key: KinRecordKey.make(body.key),
            state: body.done ? "done" : "open",
          });
          return yield* HttpServerResponse.json(
            { ok: true, key: updated.key, state: updated.state },
            { headers: { "cache-control": "private, no-store" } },
          );
        }).pipe(Effect.provideContext(kin.services.value));
      }).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 400 }))),
    );

    yield* router.add(
      "GET",
      "/api/kin/fast/ws",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const url = requestUrl(request);
        if (Option.isNone(url)) return HttpServerResponse.empty({ status: 400 });
        const sessionRes = yield* auth
          .authenticateWebSocketUpgrade(request, "rpc")
          .pipe(Effect.result);
        if (sessionRes._tag === "Failure") return HttpServerResponse.empty({ status: 401 });
        const kin = yield* KinServer;
        if (Option.isNone(kin.services)) return HttpServerResponse.empty({ status: 503 });
        const services = kin.services.value;
        const requestedOrg = url.value.searchParams.get("orgId");
        const view = url.value.searchParams.get("view") === "tasks" ? "tasks" : "chats";
        const socket = yield* request.upgrade;

        yield* Effect.scoped(
          Effect.gen(function* () {
            const writer = yield* socket.writer;
            const identity = Context.get(services, KinIdentity);
            const people = yield* identity
              .resolve(sessionRes.success)
              .pipe(Effect.provideContext(services));
            const orgId =
              (requestedOrg
                ? people.find((p) => p.orgId === requestedOrg)?.orgId
                : people[0]?.orgId) ?? people[0]?.orgId;
            if (!orgId) {
              yield* writer.write(new Socket.CloseEvent(1008, "No org"));
              return;
            }
            const viewer = people.find((p) => p.orgId === orgId) ?? people[0]!;
            const hub = Context.get(services, KinChatHub);
            const refreshHub = Context.get(services, KinRefreshHub);
            const records = Context.get(services, KinRecords);

            const chatEvents =
              view === "chats"
                ? yield* hub.subscribeForViewer(viewer)
                : Stream.empty;
            const workEvents =
              view === "tasks"
                ? records.changes(orgId).pipe(Stream.catch(() => Stream.empty))
                : Stream.empty;
            const refreshEvents = refreshHub.changes(orgId).pipe(Stream.drop(1));

            const merged = Stream.mergeAll([
              chatEvents.pipe(Stream.as("changed" as const)),
              workEvents.pipe(Stream.as("changed" as const)),
              refreshEvents.pipe(Stream.as("changed" as const)),
            ]);

            yield* merged.pipe(
              Stream.runForEach(() =>
                writer.write(JSON.stringify({ type: "changed" })).pipe(Effect.ignore),
              ),
              Effect.forkScoped,
            );

            yield* socket
              .run(() => Effect.void, {
                onOpen: writer.write(JSON.stringify({ type: "ready" })).pipe(Effect.ignore),
              })
              .pipe(Effect.ignore);
          }),
        );
        return HttpServerResponse.empty();
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("KinFastBoot WS failed", Cause.pretty(cause)).pipe(
            Effect.as(HttpServerResponse.empty({ status: 500 })),
          ),
        ),
      ),
    );
  }),
);
