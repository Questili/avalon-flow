import { KinChatId, KinMessageId } from "@t3tools/contracts";
import { backlogRule, backlogScene } from "../../../scenarios/chat-messages/fixtures.ts";
import waitFixture from "../../../scenarios/chat-messages/wait-choice-menu.ts";
import {
  postAttachments,
  showPostedAttachments,
} from "../../../scenarios/chat-messages/attachment-fixtures.ts";
import {
  KinChat,
  KinChatStreamEvent,
  KinOrgsListResult,
  KinLeadsListResult,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import {
  blankChat,
  chat,
  defect,
  hang,
  inbox,
  inboxRows,
  mainChat,
  printableGroup,
  replace,
  seedFor,
  snapshot,
  toChat,
  unauthorized,
} from "../../../scenarios/chat-shell/fixture.ts";
import { webCases } from "../../../scenarios/chat-shell/web-cases.ts";
import { detailCases } from "../../../scenarios/chat-shell/web-detail-cases.ts";
import { feedCases } from "../../../scenarios/chat-shell/web-feed-cases.ts";
import { liveFeedCases } from "../../../scenarios/chat-shell/web-live-feed-cases.ts";
import { pinCases } from "../../../scenarios/chat-shell/web-pin-cases.ts";
import type { SimHandle } from "../../../types.ts";
import type { PhoneOverride } from "../chat-shell.ts";
import { overrides as shared } from "../chat-shell.ts";
import {
  chief,
  nativeChatLink,
  org,
  recipe,
  scrollTo,
  steps,
  tap,
  tapLabel,
  tapWithin,
  type,
  waitFor,
} from "./recipe.ts";

const finance = org + "/chats/{financeChat}";
const held = [chat + ":replace"];
const decodeEvent = Schema.decodeUnknownSync(KinChatStreamEvent);
const decodeLeads = Schema.decodeUnknownSync(KinLeadsListResult);
const decodeOrgs = Schema.decodeUnknownSync(KinOrgsListResult);
const decodeChat = Schema.decodeUnknownSync(KinChat);

const fromWeb = (web: {
  readonly prepare?: ((sim: SimHandle) => Promise<string>) | undefined;
  readonly hits: ReadonlyArray<string>;
}) => ({
  setup: null,
  resolveRoute: async (sim: SimHandle, link: string) => {
    if (!web.prepare) throw new Error("The reusable web fixture doesn't define a seed route");
    return nativeChatLink(link, await web.prepare(sim));
  },
  ruleHits: web.hits,
});

const receipt = "Wrote the brief.";
const earlier = "Load earlier messages";
const paging = fromWeb(detailCases["chat-earlier-available"]);
const earlierMessage = "The approved cover stock is in the bindery.";
const earlierMessageId = KinMessageId.make("sim-shell-a-earlier-proof");
const landOnEarlier = async (sim: SimHandle, link: string) => {
  const route = await paging.resolveRoute(sim, link);
  const original = (await sim.state()).rules.find((rule) => rule.match.method === chat);
  if (original?.action.kind !== "replace") throw new Error("Expected a seeded short backlog");
  const event = decodeEvent(original.action.value);
  if (event._tag !== "backlog" || event.messages[0] === undefined)
    throw new Error("No later message to anchor the fixture history");
  const first = event.messages[0];
  await sim.addRule(
    replace("kin.chat.history", {
      messages: [
        {
          ...first,
          messageId: earlierMessageId,
          seq: first.seq - 1,
          body: earlierMessage,
          createdAt: "2026-11-29T09:05:00.000Z",
        },
      ],
      widgets: [],
      hasMore: false,
    }),
  );
  const to = new URL(route);
  to.searchParams.set("message", earlierMessageId);
  return to.toString();
};
const working = fromWeb(feedCases["chat-stop-one"]);
const retired = fromWeb(feedCases["chat-retired-composer"]);
const live = fromWeb(liveFeedCases["chat-unseen-messages"]);
const preparePair = async (sim: SimHandle) => {
  const seed = await seedFor(sim);
  return decodeChat(
    await sim.rpc("owner", "kin.chats.withPerson", { personId: seed.people.zoya!.personId }),
  ).chatId;
};
const pair = {
  resolveRoute: async (sim: SimHandle, link: string) =>
    nativeChatLink(link, await toChat(sim, await preparePair(sim))),
};
const goOffline = async (sim: SimHandle) => {
  await sim.offline(90_000);
  await sim.drop();
};
const plainMessage = "The cotton-paper samples are ready to compare.";
const moreFeed = (count: number, title = `Ambermill paper samples (${count} proofs)`) => ({
  resolveRoute: async (sim: SimHandle, link: string) => {
    const chatId = await printableGroup(sim, title);
    const seed = await seedFor(sim);
    const row = (await inboxRows(sim)).find((one) => one.chatId === chatId);
    const personId = seed.people.owner!.personId;
    const member = row?.members.find(
      (one) => one.principal._tag === "person" && one.principal.personId === personId,
    );
    if (!member) throw new Error("The paper samples fixture has no owner membership");
    const messages = Array.from({ length: count }, (_, index) => {
      const seq = index + 1;
      return {
        orgId: "kin-default",
        chatId,
        seq,
        messageId: `sim-print-${seq}`,
        author: { _tag: "human", personId, memberId: member.memberId },
        authorRole: "owner",
        kind: "text",
        body:
          `Ambermill proof ${seq}: ` +
          (count < 50 ? plainMessage : "### Proof notes\n\n" + plainMessage.repeat(12)),
        intent: null,
        mentions: [],
        replyTo: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        editedAt: null,
        widgetId: null,
        createdAt: DateTime.formatIso(DateTime.makeUnsafe(1796029200000 + seq * 60_000)),
      };
    });
    await sim.addRule(replace(chat, decodeEvent({ ...blankChat, messages, lastSeq: count })));
    return nativeChatLink(link, await toChat(sim, chatId));
  },
  ruleHits: held,
});

type InboxRow = Awaited<ReturnType<typeof inboxRows>>[number];
function guestRow(row: InboxRow, owner: string): InboxRow {
  return {
    ...row,
    members: row.members.map((member) =>
      member.principal._tag === "person" && member.principal.personId === owner
        ? { ...member, role: "guest" }
        : member,
    ),
  };
}

const readOnly = async (sim: SimHandle, chatId: string) => {
  const rows = await inboxRows(sim);
  const owner = (await seedFor(sim)).people.owner!.personId;
  await sim.addRule(
    replace(
      inbox,
      snapshot(rows.map((row) => (row.chatId === chatId ? guestRow(row, owner) : row))),
    ),
  );
};

const failedPrint = backlogScene("sim-phone-failed-face", "The print check could not start", {
  covers: [],
  messages: [
    { by: "viewer", body: "Check the paper proofs." },
    {
      by: "system",
      messageId: KinMessageId.make("kin-failed:sim-phone-print"),
      body: "Couldn't start checking the paper proofs.",
    },
  ],
  settle: "idle",
});
const actualFace = (pose: "idle" | "reading" | "failed") => ({
  text: "Chief of staff.",
  exact: true,
  type: "Button",
  rendered: { facePose: pose },
});
const freshAgentChat =
  (agentKey: "chief" | "finance", key: string, from?: string, readOnly = false) =>
  async (sim: SimHandle, link: string) => {
    const seed = await seedFor(sim);
    const rows = await inboxRows(sim);
    const main = rows.find((row) => row.chatId === seed.agents[agentKey]?.ownerChatId);
    if (!main) throw new Error(`No seeded ${agentKey} chat to copy`);
    const chatId = KinChatId.make(`sim-shell-a-${key}`);
    if (from !== undefined) {
      const original = (await sim.state()).rules.find((rule) => rule.id === from);
      if (original?.action.kind !== "replace") throw new Error("Expected a synthetic chat backlog");
      const event = decodeEvent(original.action.value);
      if (event._tag !== "backlog") throw new Error("Expected a backlog event");
      await sim.removeRule(original.id);
      await sim.addRule(
        backlogRule(from, chatId, {
          ...event,
          messages: event.messages.map((message) => ({ ...message, chatId })),
        }),
      );
    }
    const summary = { ...main, chatId, unread: 0 };
    await sim.addRule(
      replace(
        inbox,
        snapshot([readOnly ? guestRow(summary, seed.people.owner!.personId) : summary]),
      ),
    );
    return nativeChatLink(link, await toChat(sim, chatId));
  };
export const freshChief = (key: string, from?: string, readOnly = false) =>
  freshAgentChat("chief", key, from, readOnly);
const readingFace = {
  ...(waitFixture.setup ? { setup: waitFixture.setup } : {}),
  resolveRoute: freshChief("reading-face", "wait-choice-menu"),
  ruleHits: ["wait-choice-menu", inbox + ":replace"],
};
const failedFaceRecipe = recipe(chief, actualFace("failed"), {
  ...(failedPrint.setup ? { setup: failedPrint.setup } : {}),
  resolveRoute: freshChief("failed-face", "sim-phone-failed-face"),
  ruleHits: ["sim-phone-failed-face", inbox + ":replace"],
});

export const chatRecipes: Readonly<Record<string, PhoneOverride>> = {
  "agent-face.idle": recipe(chief, actualFace("idle"), {
    resolveRoute: freshChief("quiet-face"),
    rules: [replace(chat, blankChat)],
    ruleHits: [inbox + ":replace", ...held],
  }),
  "agent-face.working": recipe(chief, actualFace("reading"), readingFace),
  "agent-face.failed": failedFaceRecipe,
  "chat.bar-face-failed": failedFaceRecipe,
  "chat.access-ended": recipe(chief, "Join again", {
    as: "teammate",
    rules: [unauthorized(chat)],
    resolveRoute: async (sim, link) =>
      nativeChatLink(link, await toChat(sim, await mainChat(sim, "teammate"))),
  }),
  "chat.bar-privacy-line": recipe(chief, "Only you two can read this.", pair),
  "chat.bar-task-line": recipe(chief, "Working on 1 task", fromWeb(feedCases["chat-cards-group"])),
  "chat.bar-working": recipe(
    chief,
    { text: "Reading the print notes", rendered: { component: "KinFitted" } },
    readingFace,
  ),
  "chat.composer": recipe(
    chief,
    { text: "Message Chief of staff", exact: true, minimumHeight: 30 },
    {
      resolveRoute: freshChief("open-composer"),
      rules: [replace(chat, blankChat)],
      ruleHits: [inbox + ":replace", ...held],
    },
  ),
  "chat.composer-notices-only": recipe(
    chief,
    {
      text: "Avalon Flow posts notices here. To ask for something, message an agent.",
      unobscured: true,
    },
    fromWeb(webCases["chat-router"]),
  ),
  "chat.composer-read-only-agent": recipe(
    chief,
    "You can read this chat, but you can no longer message Chief of staff.",
    {
      resolveRoute: freshChief("read-only-agent", undefined, true),
      rules: [replace(chat, blankChat)],
      ruleHits: [inbox + ":replace", ...held],
    },
  ),
  "chat.composer-read-only-person": recipe(
    chief,
    {
      text: "You can read this chat, but you and Zoya Sheikh can no longer message each other.",
      unobscured: true,
    },
    {
      resolveRoute: async (sim, link) => {
        const id = await preparePair(sim);
        await readOnly(sim, id);
        return nativeChatLink(link, await toChat(sim, id));
      },
      ruleHits: [inbox + ":replace"],
    },
  ),
  "chat.composer-retired": recipe(
    finance,
    "Finance has been retired, so it won't see new messages.",
    {
      ...retired,
      resolveRoute: async (sim, link) => {
        const path = await feedCases["chat-retired-composer"].prepare!(sim);
        const original = (await sim.state()).rules.find(
          (rule) => rule.match.method === "kin.leads.list",
        );
        if (original?.action.kind !== "replace")
          throw new Error("Expected the retired directory fixture");
        const value = decodeLeads(original.action.value);
        const agentId = (await seedFor(sim)).agents.finance!.agentId;
        await sim.removeRule(original.id);
        await sim.addRule(
          replace("kin.leads.list", {
            ...value,
            leads: value.leads.filter((row) => row.agentId !== agentId),
          }),
        );
        return nativeChatLink(link, path);
      },
    },
  ),
  "chat.composer-retired-restore": recipe(
    finance,
    {
      text: "Restore",
      exact: true,
      type: "Button",
      alongside: [{ text: "Finance is retired, so it won't see new messages." }],
    },
    retired,
  ),
  "chat.composer-retired-restoring": recipe(
    finance,
    {
      text: "Restoring…",
      exact: true,
      type: "Button",
      enabled: false,
    },
    {
      ...retired,
      rules: null,
      resolveRoute: async (sim, link) => {
        const route = await retired.resolveRoute(sim, link);
        await sim.addRule(hang("kin.lead.restore"));
        return route;
      },
      steps: steps(
        waitFor("Restore"),
        tap("Restore"),
        waitFor("Restore Finance?"),
        tapWithin("Restore", "Restore Finance?"),
      ),
      ruleHits: [...(retired.ruleHits ?? []), "kin.lead.restore:hang"],
    },
  ),
  "chat.empty-direct-unknown": recipe(chief, "Say hello to get started", {
    setup: async (sim) => {
      const directory = decodeOrgs(await sim.rpc("owner", "kin.orgs.list"));
      await sim.addRule(
        replace("kin.orgs.list", {
          ...directory,
          orgs: directory.orgs.map((row) => ({ ...row, agents: [] })),
        }),
      );
      await sim.addRule(replace(chat, blankChat));
    },
    resolveRoute: freshChief("unknown-direct"),
    rules: null,
    ruleHits: ["kin.orgs.list:replace", inbox + ":replace", ...held],
  }),
  "chat.empty-group": recipe(chief, "Everyone in this chat reads what you write here.", {
    resolveRoute: async (sim, link) =>
      nativeChatLink(
        link,
        await toChat(sim, await printableGroup(sim, "Ambermill empty proof room")),
      ),
    rules: [replace(chat, blankChat)],
    ruleHits: held,
  }),
  "chat.empty-intro": recipe(
    chief,
    { text: "What can you do?", scroll: "down" },
    {
      rules: [replace(chat, blankChat)],
      ruleHits: held,
    },
  ),
  "chat.empty-retired": recipe(
    finance,
    { text: "There's nothing here from you or Finance.", unobscured: true },
    {
      ...retired,
      resolveRoute: async (sim, link) => {
        await retired.resolveRoute(sim, link);
        return freshAgentChat("finance", "empty-retired")(sim, link);
      },
      ruleHits: [...retired.ruleHits, inbox + ":replace"],
    },
  ),
  "chat.empty-say-hello": recipe(chief, "Say hello to Chief of staff", {
    as: "teammate",
    rules: [replace(chat, blankChat)],
    resolveRoute: async (sim, link) =>
      nativeChatLink(link, await toChat(sim, await mainChat(sim, "teammate"))),
  }),
  "chat.error-after-load": recipe(
    chief,
    {
      text: "Avalon Flow didn't answer.",
      alongside: [{ text: plainMessage, inViewport: true }],
      scroll: "up",
    },
    {
      ...moreFeed(1, "Ambermill reconnect proofs"),
      rules: [],
      steps: steps(waitFor(plainMessage)),
      afterSteps: async (sim) => {
        await sim.removeRule(chat + ":replace");
        await sim.addRule(defect(chat, "Updates to this chat couldn't load."));
        await sim.drop();
      },
      ruleHits: [chat + ":defect"],
    },
  ),
  "chat.error-chat": recipe(
    chief,
    { text: "Retry", exact: true, type: "Button" },
    {
      resolveRoute: freshChief("cold-chat-error"),
      rules: [defect(chat, "Could not read the paper proofs chat.")],
      ruleHits: [chat + ":defect", inbox + ":replace"],
    },
  ),
  "chat.error-orgs": recipe(
    chief,
    {
      text: "Could not read the Ambermill directory.",
      alongside: [{ text: "Retry", type: "Button" }],
    },
    {
      rules: [defect("kin.orgs.list", "Could not read the Ambermill directory.")],
      ruleHits: ["kin.orgs.list:defect"],
    },
  ),
  "chat.file-preview": recipe(
    finance,
    {
      text: "Ambermill print collection.pdf",
      exact: true,
      type: "StaticText",
      absentLabels: ["Open Ambermill print collection.pdf"],
    },
    {
      setup: async (sim) => {
        const row = await postAttachments(sim, ["Ambermill print collection.pdf"], "");
        await showPostedAttachments(sim, "sim-shell-a-pdf", [row]);
      },
      steps: steps(
        waitFor("Ambermill print collection.pdf"),
        tap("Open Ambermill print collection.pdf"),
      ),
      ruleHits: ["sim-shell-a-pdf"],
    },
  ),
  "chat.group-stop-notice": recipe(
    chief,
    {
      text: "All agents are stopped. Messages wait until you resume them in Settings.",
      unobscured: true,
    },
    {
      resolveRoute: async (sim, link) => {
        const id = await printableGroup(sim, "Ambermill stop notice", { agents: true });
        const seed = await seedFor(sim);
        await sim.addRule(
          replace("kin.org.get", {
            orgId: "kin-default",
            paused: true,
            pausedAt: "2026-12-06T09:05:00.000Z",
            pausedBy: seed.people.owner!.personId,
            reason: null,
          }),
        );
        return nativeChatLink(link, await toChat(sim, id));
      },
      ruleHits: ["kin.org.get:replace"],
    },
  ),
  "chat.gone-disabled": recipe(chief, {
    text: "Avalon Flow is turned off on this server",
    unobscured: true,
  }),
  "chat.gone-left": recipe(
    chief,
    "You were removed from this chat",
    fromWeb(detailCases["chat-removed"]),
  ),
  "chat.gone-limit": recipe(chief, { text: "Too many chats are open", unobscured: true }),
  "chat.gone-not-found": recipe(chief, { text: "This chat isn't available", unobscured: true }),
  "chat.huge": recipe(chief, "Ambermill proof 1000:", moreFeed(1000)),
  "chat.loading": recipe(
    chief,
    {
      text: "Chief of staff.",
      type: "Button",
      exact: true,
      rendered: { component: "LoadingStrip" },
    },
    { resolveRoute: freshChief("cold-loading"), ruleHits: [chat + ":hang", inbox + ":replace"] },
  ),
  "chat.landing-on-message": recipe(
    chief,
    { text: earlierMessage, minimumHeight: 16 },
    {
      rules: null,
      resolveRoute: landOnEarlier,
      ruleHits: [...held, "kin.chat.history:replace"],
    },
  ),
  "chat.load-earlier": recipe(chief, { text: earlier, exact: true, scroll: "up" }, paging),
  "chat.load-earlier-failed": recipe(chief, "Couldn't load earlier messages.", {
    ...paging,
    steps: steps(scrollTo(earlier, -1), tap(earlier)),
  }),
  "chat.load-earlier-loading": recipe(
    chief,
    { text: earlier, exact: true, enabled: false },
    {
      ...paging,
      rules: [hang("kin.chat.history")],
      steps: steps(scrollTo(earlier, -1), tap(earlier)),
      ruleHits: [...held, "kin.chat.history:hang"],
    },
  ),
  "chat.many": recipe(chief, "Ambermill proof 18:", moreFeed(18)),
  "chat.message-actions": recipe(chief, "Select text", {
    ...moreFeed(1),
    steps: steps(waitFor("Ambermill proof 1:"), {
      do: "longpress",
      target: tapLabel("Ambermill proof 1:").target,
    }),
  }),
  "chat.mute": recipe(
    chief,
    { text: "Mute notifications", exact: true, type: "Switch", scroll: "down" },
    {
      ...fromWeb(webCases["chat-router"]),
      steps: steps(tap("Avalon Flow notices."), scrollTo("Mute notifications")),
    },
  ),
  "chat.mute-failed": recipe(chief, "Muting this chat", {
    ...fromWeb(webCases["chat-router"]),
    steps: steps(tap("Avalon Flow notices."), scrollTo("Mute notifications"), {
      do: "tap",
      target: 'role=switch label="Mute notifications"',
    }),
    ruleHits: ["kin.chats.mute:invalid_state"],
  }),
  "chat.new-messages-pill": recipe(chief, "1 new message. Scroll to the latest.", {
    ...live,
    steps: steps({ do: "scroll", value: "-700" }),
    ...(liveFeedCases["chat-unseen-messages"].afterSteps
      ? { afterSteps: liveFeedCases["chat-unseen-messages"].afterSteps }
      : {}),
  }),
  "chat.no-host": recipe("kin/%20/{orgId}/chats/{chiefChat}", "Avalon Flow isn't on that computer"),
  "chat.no-identity": recipe(chief, "You're not in Avalon Flow on this server yet"),
  "chat.offline": recipe(chief, "This chat loads when Avalon Flow reconnects.", {
    resolveRoute: async (_sim, link) => link.replace(/[^/]+$/, "sim-offline-never-seen"),
  }),
  "chat.offline-reconnect-failed": {
    ...recipe(chief, "Couldn't reconnect to Avalon Flow", {
      steps: steps(waitFor("Reconnect"), tap("Reconnect")),
      resolveRoute: async (_sim, link) => link.replace(/[^/]+$/, "sim-reconnect-never-seen"),
    }),
  },
  "chat.one": recipe(chief, plainMessage, moreFeed(1, "Ambermill single proof")),
  "chat.pins-strip": recipe(
    chief,
    {
      text: "Printer proofs and two pins.",
      type: "Button",
      rendered: { component: "KinChatPinsStrip" },
    },
    fromWeb(pinCases["pin-strip-menu"]),
  ),
  "chat.receipt-sheet": recipe(
    chief,
    {
      text: "Lumen Grove booking app: brief",
      alongside: [{ text: "What this reply changed", inViewport: true }],
    },
    {
      steps: steps(
        waitFor("Changed D-10. Show the changes"),
        tap("Changed D-10. Show the changes"),
      ),
    },
  ),
  "chat.title.plain": recipe(
    chief,
    {
      text: "Chief of staff.",
      type: "Button",
      exact: true,
      alongside: [{ text: "Message Chief of staff", inViewport: true }],
    },
    {
      resolveRoute: freshChief("plain-title"),
      rules: [replace(chat, blankChat)],
      ruleHits: [inbox + ":replace", ...held],
    },
  ),
  "chat.scroll-to-end": recipe(chief, "Scroll to end", {
    ...live,
    steps: steps({ do: "scroll", value: "-700" }),
  }),
  "chat.stale-offline": recipe(
    chief,
    {
      text: "Offline. Last updated",
      alongside: [{ text: receipt, inViewport: true }],
    },
    {
      setup: null,
      steps: steps(waitFor(receipt)),
      afterSteps: goOffline,
    },
  ),
  "chat.stale-reconnecting": recipe(
    chief,
    {
      text: "Updating. Last updated",
      alongside: [{ text: receipt, inViewport: true }],
    },
    {
      steps: steps(waitFor(receipt)),
      afterSteps: async (sim) => {
        await sim.addRule(hang(chat));
        await sim.drop();
      },
      ruleHits: [chat + ":hang"],
    },
  ),
  "chat.stand-in": {
    unavailable:
      "Requires a second isolated host paired to this simulator; this slice is fenced to one named instance.",
  },
  "chat.stop-failed": recipe(
    chief,
    { text: "Couldn't stop", exact: true, unobscured: true },
    {
      ...working,
      steps: steps(waitFor("Stop Chief of staff"), tap("Stop Chief of staff")),
    },
  ),
  "chat.unauthorized": recipe(chief, {
    text: "This phone can't read your chats",
    unobscured: true,
  }),
  "chat.unpaired": shared["phone.chat.unpaired"]!,
  "chat.waiting-sheet": recipe(
    chief,
    {
      text: "The bindery has the signed proof.",
      alongside: [{ text: "Messages to send after the reply" }, { text: "Send now" }],
    },
    {
      ...(waitFixture.setup ? { setup: waitFixture.setup } : {}),
      rules: null,
      steps: steps(
        waitFor("Reading the print notes"),
        type("Message Chief of staff", "The bindery has the signed proof."),
        tap("Choose when to send"),
        tap("Send after the reply"),
        waitFor("1 waiting"),
        tap("1 waiting"),
      ),
      ruleHits: ["wait-choice-menu"],
    },
  ),
  "chat.working-sheet": recipe(
    chief,
    {
      text: "Working now",
      alongside: [{ text: "Inspect the binding samples", inViewport: true }],
    },
    {
      ...fromWeb(feedCases["chat-cards-group"]),
      steps: steps(waitFor("Waiting on a worker"), tap("Waiting on a worker")),
    },
  ),
};
