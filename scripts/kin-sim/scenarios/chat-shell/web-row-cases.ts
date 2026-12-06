import { Schema } from "effect";
import { KinGroupSetCompanyResult, KinOrgsListResult } from "@t3tools/contracts";
import {
  hang,
  inbox,
  inboxRows,
  mainChat,
  orgs,
  replace,
  seedFor,
  snapshot,
  toChat,
  waitingRules,
  webCase,
} from "./fixture.ts";
import type { SimHandle } from "./types.local.ts";

const decodeCompany = Schema.decodeUnknownSync(KinGroupSetCompanyResult);
const decodeDirectory = Schema.decodeUnknownSync(KinOrgsListResult);
const list = (id: string) => "web.chat-list-kin-sidebar." + id;
const when = "2026-12-01T09:00:00.000Z";

async function paneRow(
  sim: SimHandle,
  kind: "unread" | "muted" | "fresh" | "pinned" | "waiting" | "waits-for",
) {
  const selected =
    kind === "pinned" ? await mainChat(sim, "owner", "finance") : await mainChat(sim);
  const row = (await inboxRows(sim)).find(({ chatId }) => chatId === selected);
  if (!row) throw new Error("Expected a seeded direct chat.");
  const seed = await seedFor(sim);
  const personId = seed.people.owner!.personId;
  const members = row.members.map((member) =>
    member.principal._tag === "person" && member.principal.personId === personId
      ? {
          ...member,
          ...(kind === "muted" || kind === "fresh"
            ? { mutedUntil: "2036-12-01T09:00:00.000Z" }
            : {}),
          ...(kind === "pinned" ? { pinnedAt: when } : {}),
        }
      : member,
  );
  const waiting =
    kind !== "waiting" && kind !== "waits-for"
      ? []
      : [
          {
            waitingId: "sim-print-check",
            orgId: row.orgId,
            chatId: row.chatId,
            personId,
            messageId: row.lastMessage?.messageId ?? null,
            widgetId: null,
            reason: "question",
            createdAt: when,
            resolvedAt: null,
            resolution: null,
            question: "Which paper sample should the printers use?",
            ...(kind === "waits-for"
              ? {
                  waitsFor: {
                    personId: seed.people.meera!.personId,
                    name: seed.people.meera!.displayName,
                  },
                }
              : {}),
          },
        ];
  const chats = [{ ...row, members, unread: kind === "unread" ? 27 : 0, fresh: kind === "fresh" }];
  await sim.setRules(
    waiting.length ? waitingRules(chats, waiting) : [replace(inbox, snapshot(chats))],
  );
  return "/kin";
}

const withRow = (kind: Parameters<typeof paneRow>[1]) => ({
  setup: (sim: SimHandle) => paneRow(sim, kind),
  route: "/kin",
  hits:
    kind === "waiting" || kind === "waits-for"
      ? [inbox + ":replace", "kin.open.subscribe:replace"]
      : [inbox + ":replace"],
});

const menu = {
  do: "tap",
  target: 'css:[aria-label="New chat, group, agent or teammate"]',
} as const;

async function companyChat(sim: SimHandle) {
  const seed = await seedFor(sim);
  const result = decodeCompany(
    await sim.rpc("owner", "kin.groups.setCompany", { leadAgentId: seed.agents.chief!.agentId }),
  );
  if (result.chat === null) throw new Error("No Company chat in the fixture.");
  return result.chat.chatId;
}

export const rowCases = {
  "list-company-members-loading": webCase(
    "list-company-members-loading",
    "The company row is present before its member names arrive",
    [list("loading-members-undefined")],
    { css: 'a[aria-label^="Company chat"]:not(:has-text("You,"))' },
    {
      route: "/kin",
      setup: async (sim) => {
        const chatId = await companyChat(sim);
        await sim.setRules([
          {
            id: "company-members-wait",
            match: { method: "kin.chat.members", payloadContains: { chatId } },
            action: { kind: "hang" },
          },
        ]);
        return "/kin";
      },
      hits: ["company-members-wait"],
    },
  ),
  "list-waiting-for-teammate": webCase(
    "list-waiting-for-teammate",
    "The waiting banner has a read-only fold for Meera's question",
    [list("variant-open-3")],
    { css: 'button[aria-label^="Waiting for Meera Iyer"]' },
    {
      ...withRow("waits-for"),
      steps: [
        { do: "tap", target: 'css:button[aria-expanded="false"]:has-text("Waiting on you")' },
      ],
    },
  ),
  "list-empty-no-target": webCase(
    "list-empty-no-target",
    "An empty inbox goes offline, without a target for the first-agent action",
    [list("loading-mine-null"), list("empty-kin-chats-empty-title")],
    { text: "No chats yet" },
    {
      rules: [replace(inbox, snapshot()), replace("kin.leads.list", { leads: [] })],
      hits: [inbox + ":replace"],
      when: { text: "Create your first agent" },
      onPage: async (sim) => {
        await sim.offline(90_000);
        await sim.drop();
      },
    },
  ),
  "list-row-title-loading": webCase(
    "list-row-title-loading",
    "An inbox row waits for the directory to supply its agent's name",
    [list("loading-2")],
    { css: 'a[href*="/kin-default/"] [data-slot="skeleton"]' },
    {
      when: { text: "Wrote the brief." },
      onPage: async (sim) => {
        const row = (await inboxRows(sim)).find(
          ({ kind, title }) => kind === "direct" && title === null,
        );
        if (!row) throw new Error("No untitled seeded direct chat.");
        await sim.setRules([hang(orgs), replace(inbox, snapshot([{ ...row, unread: 1 }]))]);
      },
      reload: true,
      hits: [orgs + ":hang", inbox + ":replace"],
    },
  ),
  "list-unread-badge": webCase(
    "list-unread-badge",
    "Unread chat has a count on the row",
    [list("badge-default")],
    { text: "27" },
    withRow("unread"),
  ),
  "list-muted-row": webCase(
    "list-muted-row",
    "A muted chat has its notification status in the row",
    [list("variant-view-muted")],
    { css: 'a[aria-label^="Chief of staff"][aria-label*="Muted."]' },
    withRow("muted"),
  ),
  "list-quiet-new": webCase(
    "list-quiet-new",
    "A quiet new activity dot, not an unread count",
    [list("first-run-row-quietnew")],
    { css: 'a[aria-label^="Chief of staff"][aria-label*="New messages."]' },
    withRow("fresh"),
  ),
  "list-pinned-row": webCase(
    "list-pinned-row",
    "The Finance chat is pinned to the top",
    [list("variant-props-pinned-true")],
    { css: 'a[aria-label^="Finance"][aria-label*="Pinned."]' },
    withRow("pinned"),
  ),
  "list-needs-you-badge": webCase(
    "list-needs-you-badge",
    "A waiting choice marks its chat Needs you",
    [list("variant-row-needsyou"), list("badge-warning-needs-you"), list("badge-default-2")],
    { css: 'a[aria-label^="Chief of staff"]:has-text("Needs you")' },
    withRow("waiting"),
  ),
  "list-waiting-open": webCase(
    "list-waiting-open",
    "Waiting on you unfolds a question and a link to its chat",
    [list("variant-open-2"), list("variant-row-openschat")],
    { text: "Which paper sample should the printers use?" },
    {
      ...withRow("waiting"),
      steps: [
        { do: "tap", target: 'css:button[aria-expanded="false"]:has-text("Waiting on you")' },
      ],
    },
  ),
  "list-retired-row": webCase(
    "list-retired-row",
    "The retired Finance chat is retained in a separate shelf",
    [list("variant-open"), list("variant-row-retired")],
    { css: 'a[aria-label^="Finance"][aria-label*="Retired."]' },
    {
      setup: async (sim) => {
        const seed = await seedFor(sim);
        const answer = decodeDirectory(await sim.rpc("owner", orgs));
        const directory = {
          ...answer,
          orgs: answer.orgs.map((entry) => ({
            ...entry,
            agents: entry.agents.map((agent) =>
              agent.agentId === seed.agents.finance!.agentId ? { ...agent, retired: true } : agent,
            ),
          })),
        };
        await sim.setRules([replace(orgs, directory)]);
        return "/kin";
      },
      route: "/kin",
      hits: [orgs + ":replace"],
      steps: [{ do: "tap", target: 'css:button:has-text("Retired")' }],
    },
  ),
  "list-company-row": webCase(
    "list-company-row",
    "A company chat shows who is in it beneath the preview",
    [list("variant-row-company-props-me-undefined")],
    { css: 'a[aria-label^="Company chat"]:has-text("You,")' },
    {
      setup: async (sim) => {
        await companyChat(sim);
        return "/kin";
      },
      route: "/kin",
    },
  ),
  "list-new-group": webCase(
    "list-new-group",
    "Co-owner can open the group creation sheet",
    [],
    { text: "New group" },
    {
      as: "co-owner",
      steps: [menu, { do: "tap", target: "New group" }],
    },
  ),
  "list-new-person": webCase(
    "list-new-person",
    "Lead can choose a teammate for a private conversation",
    [],
    { text: "Message someone" },
    {
      as: "lead",
      steps: [menu, { do: "tap", target: "Message someone" }],
    },
  ),
  "list-invite": webCase(
    "list-invite",
    "Owner can open the teammate invite form",
    [],
    { text: "Make link" },
    {
      steps: [menu, { do: "tap", target: "Add teammate" }],
    },
  ),
  "chat-clear-done": webCase(
    "chat-clear-done",
    "A successful clear closes the group confirmation and acknowledges it",
    ["web.clear-chat-preview.toast-success-kin-clear-chat-done"],
    { text: "Chat cleared" },
    {
      setup: async (sim) => {
        const id = await mainChat(sim, "owner", "finance");
        await sim.setRules([replace("kin.chats.clear", { keptFiles: 2 })]);
        return toChat(sim, id);
      },
      hits: ["kin.chats.clear:replace"],
      steps: [
        { do: "tap", target: 'css:[aria-label="Finance: open details"]' },
        { do: "tap", target: "Clear chat" },
        { do: "tap", target: 'css:[role="alertdialog"] button:has-text("Clear chat")' },
      ],
    },
  ),
} as const;
