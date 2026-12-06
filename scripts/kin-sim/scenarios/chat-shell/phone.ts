import {
  blankChat,
  chat,
  defect,
  delay,
  hang,
  inbox,
  inboxRows,
  noIdentity,
  orgs,
  printableGroup,
  reject,
  replace,
  seedFor,
  snapshot,
  unauthorized,
} from "./fixture.ts";
import phoneCatalogue from "../../catalogue/phone.json" with { type: "json" };
import { phoneMethods } from "./phone-methods.ts";
import type { SimHandle, SimRule, SimScenario } from "./types.local.ts";

type Role = SimScenario["as"];
const isRole = (role: string | undefined): role is Role =>
  role === "owner" || role === "co-owner" || role === "lead" || role === "teammate";
const catalogue = new Map(phoneCatalogue.map((entry) => [entry.id, entry]));

const connect = {
  coldOffline:
    "Start with the isolated host already paired but no screen cache. Do not try to pair while the socket is refused.",
  warmOffline:
    "Before applying this case, open the destination online, wait for its live data, and return without clearing this phone's cache. Open the destination again after applying.",
  reconnect:
    "Before applying, pair while online. Reopen the destination and tap Reconnect. Inspect it while it is dialing.",
  noHost:
    "Use a fresh isolated app profile or forget the isolated host first; do not sign out of a real team.",
  standIn:
    "Use two isolated Kin hosts. Pair both, choose the usual one, then take only that host offline while the other host is reachable.",
  join: "Use a disposable phone profile and a newly minted invite from this simulator, never a real team link.",
} as const;

const offline = async (sim: SimHandle) => {
  await sim.offline(120_000);
  await sim.drop();
};

const plain = (id: string) => id.replace(/^phone\./, "").replace(/[.-]/g, " ");
const nativeFailure = (method: string) =>
  defect(method, "Simulated request failure before the response arrived.");

export function problemRule(method: string, state: string): SimRule {
  if (state === "failed:no-answer") return nativeFailure(method);
  if (state === "refused:device" || state === "refused:unauthorized") return unauthorized(method);
  if (state === "failed:busy") return reject(method, "unavailable", "The host is busy.");
  if (state === "failed:conflict")
    return reject(method, "conflict", "This changed while you had it open.");
  if (state === "failed:not-found")
    return reject(method, "not_found", "That entry isn't there any more.");
  if (state === "refused:not-allowed")
    return reject(method, "not_allowed", "You can't do that here.");
  return reject(method, "invalid_state", "Check the details and try again.");
}

const groupOpening = (id: string) => (sim: SimHandle) =>
  printableGroup(
    sim,
    id === "phone.group.no-agent" ? "Print discussion without an agent" : undefined,
    {
      agents: id !== "phone.group.no-agent",
    },
  ).then(() => undefined);

type Recipe = {
  readonly rules?: ReadonlyArray<SimRule>;
  readonly setup?: NonNullable<SimScenario["setup"]>;
};

function sharedConnection(
  id: string,
  as: Role,
): { readonly instruction: string; readonly recipe: Recipe } | undefined {
  const pieces = id.split(".");
  const area = pieces[1];
  const key = pieces[2];
  if (
    !["chats", "chat", "waiting", "this-phone", "home"].includes(area ?? "") ||
    pieces.length !== 3
  )
    return;
  const method = area === "chat" ? chat : inbox;
  if (key === "loading" || key === "loading-slow" || key === "skeleton")
    return {
      instruction:
        key === "loading-slow"
          ? "Wait a little over 10 seconds without tapping Retry."
          : "Open while the first read is held.",
      recipe: { rules: [key === "loading-slow" ? delay(method) : hang(method)] },
    };
  if (key === "no-identity" || key === "no-identity-teammate") {
    return {
      instruction: "Keep the isolated device paired while the directory response omits its person.",
      recipe: { setup: async (sim) => sim.setRules([await noIdentity(sim, as)]) },
    };
  }
  if (key === "unauthorized" || key === "unauthorized-teammate" || key === "access-ended")
    return {
      instruction: "Open the destination after the simulator refuses the device permission.",
      recipe: { rules: [unauthorized(area === "chat" ? chat : orgs)] },
    };
  if (key === "failed" || key === "error-chat" || key === "error-orgs")
    return {
      instruction: "Open without a prior cached answer.",
      recipe: { rules: [problemRule(key === "error-orgs" ? orgs : method, "failed:error")] },
    };
  if (key === "offline" || key === "offline-reconnect-failed" || key === "reconnect-failed")
    return {
      instruction:
        connect.coldOffline +
        (key.endsWith("failed")
          ? " Tap Reconnect and leave the socket refused until the attempt fails."
          : ""),
      recipe: { setup: offline },
    };
  if (key === "stale-offline" || key === "dock-cached-cold-start")
    return { instruction: connect.warmOffline, recipe: { setup: offline } };
  if (
    key === "stale-disconnected" ||
    key === "stale-reconnecting" ||
    key === "offline-reconnecting" ||
    key === "reconnecting" ||
    key === "connecting"
  )
    return {
      instruction:
        (key.startsWith("stale-") ? connect.warmOffline : connect.reconnect) +
        " Drop the socket and observe the first redial before it succeeds or becomes offline.",
      recipe: {},
    };
  if (key === "no-host" || key === "no-host-teammate")
    return { instruction: connect.noHost, recipe: {} };
  if (key === "no-host-unreachable" || key === "no-host-teammate-unreachable")
    return { instruction: connect.coldOffline, recipe: { setup: offline } };
  if (key === "stand-in") return { instruction: connect.standIn, recipe: {} };
}

const missingCall = (method: string): SimRule => ({
  id: method + ":older-host",
  match: { method },
  action: { kind: "defect", message: "Unknown request tag: " + method },
});

const minimumPhoneLevel = (link: string | null) =>
  replace("kin.app.requirement", { minimumLevel: 1_000_000, link, hostVersion: "0.0.0-sim" });

function phoneInbox(
  as: Role,
  change: (rows: Awaited<ReturnType<typeof inboxRows>>) => ReadonlyArray<unknown>,
): Recipe {
  return {
    setup: async (sim) => {
      const rows = await inboxRows(sim, as);
      if (rows.length === 0) throw new Error("Expected live inbox rows in the lifecycle seed.");
      await sim.setRules([replace(inbox, snapshot(change(rows)))]);
    },
  };
}

function inboxCardinality(as: Role, count: number): Recipe {
  return phoneInbox(as, (rows) =>
    Array.from({ length: count }, (_, index) => {
      const row = rows.find((entry) => entry.kind === "team_group") ?? rows[0]!;
      const number = String(index + 1).padStart(3, "0");
      return {
        ...row,
        kind: "project_group",
        chatId: "sim-paper-planning-" + number,
        title: "Print desk " + number + ": December exhibition wayfinding and paper samples",
        unread: 1,
      };
    }),
  );
}

function unreadFirst(as: Role, count: number): Recipe {
  return phoneInbox(as, (rows) => {
    const target = rows.find((entry) => entry.kind === "direct") ?? rows[0]!;
    return [{ ...target, unread: count }];
  });
}

const companyChat = async (sim: SimHandle) => {
  const seed = await seedFor(sim);
  await sim.rpc("owner", "kin.groups.setCompany", { leadAgentId: seed.agents.chief!.agentId });
};

const selected: Readonly<Record<string, (as: Role) => Recipe>> = {
  "phone.group.company-room": () => ({ setup: companyChat }),
  "phone.group.company-room-failed": () => ({
    setup: companyChat,
    rules: [problemRule("kin.groups.setCompany", "failed:set-company")],
  }),

  "phone.home.host-older-notice": () => ({ rules: [missingCall("kin.app.requirement")] }),
  "phone.home.host-older-dismissed": () => ({ rules: [missingCall("kin.app.requirement")] }),
  "phone.update.updating": () => ({ rules: [minimumPhoneLevel(null)] }),
  "phone.update.no-link": () => ({ rules: [minimumPhoneLevel(null)] }),
  "phone.update.store": () => ({
    rules: [minimumPhoneLevel("https://updates.ambermill.example/phone")],
  }),
  "phone.update.store-open-failed": () => ({
    rules: [minimumPhoneLevel("avalon-sim-no-store://update")],
  }),
  "phone.home.dock-badge-chats": (as) => unreadFirst(as, 8),
  "phone.chats.row.unread": (as) => unreadFirst(as, 8),
  "phone.chats.row.unread-huge": (as) => unreadFirst(as, 999),
  "phone.chats.row.read": (as) => unreadFirst(as, 0),
  "phone.chats.row.skeleton": () => ({ rules: [hang(inbox)] }),
  "phone.chats.many": (as) => inboxCardinality(as, 12),
  "phone.chats.huge": (as) => inboxCardinality(as, 350),
  "phone.group-form.empty": () => ({
    rules: [
      replace("kin.leads.list", { leads: [] }),
      replace("kin.people.list", { people: [], joined: [] }),
    ],
  }),

  "phone.chat.error-after-load": () => ({ rules: [nativeFailure(chat)] }),
  "phone.chat.gone-disabled": () => ({ rules: [reject(chat, "disabled", "Chat disabled")] }),
  "phone.chat.gone-limit": () => ({ rules: [reject(chat, "limit", "Chat subscription limit")] }),
  "phone.chat.gone-not-found": () => ({ rules: [reject(chat, "not_found", "Chat not found")] }),
  "phone.chat.empty-group": () => ({
    rules: [replace(chat, blankChat)],
    setup: groupOpening("phone.group.no-agent"),
  }),
  "phone.chat.empty-direct-unknown": () => ({ rules: [replace(chat, blankChat), hang(inbox)] }),
  "phone.chat.empty-say-hello": () => ({ rules: [replace(chat, blankChat)] }),
  "phone.chat.empty-intro": () => ({ rules: [replace(chat, blankChat)] }),
  "phone.group.loading": () => ({
    rules: [hang("kin.chat.members")],
    setup: groupOpening("phone.group.loading"),
  }),
  "phone.group.failed": () => ({
    rules: [problemRule("kin.chat.members", "failed:load")],
    setup: groupOpening("phone.group.failed"),
  }),
  "phone.group.busy": () => ({
    rules: [delay("kin.groups.rename")],
    setup: groupOpening("phone.group.busy"),
  }),
  "phone.group.problem": () => ({
    rules: [problemRule("kin.groups.rename", "failed:action")],
    setup: groupOpening("phone.group.problem"),
  }),
  "phone.group.company-room-loading": () => ({
    setup: companyChat,
    rules: [hang("kin.leads.list")],
  }),
  "phone.group-form.loading": () => ({ rules: [hang("kin.people.list")] }),
  "phone.group-form.load-failed": () => ({
    rules: [problemRule("kin.people.list", "failed:load")],
  }),
  "phone.group-form.field-error": () => ({
    rules: [reject("kin.groups.create", "invalid_state", "Pick a different group name.")],
  }),
  "phone.group-form.problem": () => ({ rules: [problemRule("kin.groups.create", "failed:save")] }),
  "phone.group-form.saving": () => ({ rules: [delay("kin.groups.create")] }),
  "phone.invite.problem": () => ({
    rules: [problemRule("kin.people.createInvite", "failed:save")],
  }),
  "phone.invite.refused": () => ({
    rules: [reject("kin.people.createInvite", "limit", "This team has reached its invite limit.")],
  }),
  "phone.waiting.empty": () => ({ rules: [replace(inbox, snapshot())] }),
  "phone.chats.empty": () => ({ rules: [replace(inbox, snapshot())] }),
  "phone.chats.empty-teammate": () => ({ rules: [replace(inbox, snapshot())] }),
  "phone.chats.empty-first-agent": () => ({
    rules: [replace(inbox, snapshot()), replace("kin.leads.list", { leads: [] })],
  }),
  "phone.chats.empty-with-agent-rows": () => ({ rules: [replace(inbox, snapshot())] }),
  "phone.chats.one": (as) => ({
    setup: async (sim) => {
      const row =
        (await inboxRows(sim, as)).find((one) => one.kind === "direct") ??
        (await inboxRows(sim, as))[0];
      if (!row) throw new Error("Expected a seeded chat");
      await sim.setRules([replace(inbox, snapshot([row]))]);
    },
  }),
};

const phoneInstructions: Readonly<Record<string, string>> = {
  "phone.group.bad-link": "Open the group-details route with the group identifier omitted.",
  "phone.group.company-room":
    "Open the seeded Company chat (not a private group). Tap its title, then Who answers for teammates.",
  "phone.group.company-room-failed":
    "Open the seeded Company chat, tap its title, select a different answerer, and inspect the failure.",
  "phone.group.company-room-loading":
    "Open the seeded Company chat, then tap its title while the list of answerers is held.",
  "phone.group.busy":
    "Open Print planning desk, tap its title, choose Rename, enter Print planning desk revised, then save.",
  "phone.group.problem":
    "Open Print planning desk, tap its title, choose Rename, enter Print planning desk revised, then save.",
  "phone.group.answerer":
    "Open Print planning desk, tap its title, then tap Who answers. Keep the picker open.",
  "phone.group.confirm-remove":
    "Open Print planning desk, tap its title, then Remove next to Dev. Do not confirm.",
  "phone.group.confirm-clear":
    "Open Print planning desk, tap its title, then Clear chat. Do not confirm.",
  "phone.group.confirm-delete":
    "Open Print planning desk, tap its title, then Delete group. Do not confirm.",
  "phone.group-form.field-error":
    "Chats → + → New group. Enter Print planning desk, select Dev, and save.",
  "phone.group-form.problem":
    "Chats → + → New group. Enter Print planning desk, select Dev, and save.",
  "phone.group-form.saving":
    "Chats → + → New group. Enter Print planning desk, select Dev, and save.",
  "phone.group-form.discard":
    "Chats → + → New group. Enter Print planning desk, then close without saving.",
  "phone.home.host-older-dismissed":
    "Open home with the older-host notice visible, then tap Dismiss.",
  "phone.update.updating":
    "Launch an isolated native build with a test update source and a lower app level. Inspect the update check while it is still in flight.",
  "phone.update.store":
    "Launch a lower-level isolated native build with OTA updates disabled and leave the Update offer open. Do not open the example link.",
  "phone.update.no-link":
    "Launch a lower-level isolated native build with OTA updates disabled and inspect the no-link notice.",
  "phone.update.store-open-failed":
    "Launch a lower-level isolated native build with OTA updates disabled, then tap Update with the deliberately unsupported test URL scheme.",
  "phone.invite.ready":
    "Settings → Team → Add teammate. Leave the form open without making a link.",
  "phone.invite.match":
    "Settings → Team → Add teammate. Enter Zoya Sheikh and inspect the existing-person notice.",
  "phone.invite.problem":
    "Settings → Team → Add teammate. Enter Rowan Proof, choose Teammate, then Make link.",
  "phone.invite.refused":
    "Settings → Team → Add teammate. Enter Rowan Proof, choose Teammate, then Make link.",
  "phone.invite-link.ready":
    connect.join + " Settings → Team → Add teammate → Make link. Leave the QR/share sheet open.",
  "phone.invite-link.dropped":
    connect.join +
    " With its QR/share sheet open, revoke that pending invite from another isolated owner session.",
  "phone.chat.unpaired":
    "Open a chat deep link with an invented environment id that has never been paired in this profile.",
  "phone.chat.error-after-load":
    connect.warmOffline +
    " Configure a one-shot chat-stream failure on the next subscription, then re-open the cached chat while the socket is online.",
  "phone.chat.load-earlier-loading":
    "Open a chat with history older than the initial backlog. Tap Load earlier with the history read held.",
  "phone.chat.load-earlier-failed":
    "Open a chat with history older than the initial backlog. Tap Load earlier with the history failure active.",
  "phone.chats.pin-failed": "Long-press the Chief of staff chat row and select Pin.",
  "phone.chat.mute-failed": "Open Chief of staff and use the bar menu to mute the chat.",
};

export function phoneCase(id: string): SimScenario {
  const entry = catalogue.get(id);
  if (entry?.surface !== "phone") throw new Error("Unknown phone catalogue entry: " + id);
  const { reach: route, state, cause: trigger, roles } = entry;
  const prefersTeammate =
    id.includes("teammate") ||
    [
      "phone.chat.access-ended",
      "phone.home.access-ended",
      "phone.this-phone.devices-row",
      "phone.group.read-only",
    ].includes(id);
  const as = prefersTeammate && roles.includes("teammate") ? "teammate" : roles[0];
  if (!isRole(as)) throw new Error("No seeded viewer role for " + id);
  const method = phoneMethods[id];
  const shared = sharedConnection(id, as);
  const group =
    id.startsWith("phone.group.") && !id.endsWith(".bad-link") && !id.includes(".company-room");
  const recipe = shared?.recipe ??
    selected[id]?.(as) ?? {
      ...(group ? { setup: groupOpening(id) } : {}),
      ...(method === undefined
        ? {}
        : {
            rules: [
              state.startsWith("loading")
                ? hang(method)
                : state.startsWith("pending:")
                  ? delay(method)
                  : problemRule(method, state),
            ],
          }),
    };
  return {
    id: "chat-shell." + id,
    title: plain(id),
    covers: [id],
    as,
    ...recipe,
    open: {
      phone: [
        phoneInstructions[id] ??
          (group ? "Chats → Print planning desk → tap the group title" : route),
        shared?.instruction,
        "Target: " + trigger,
      ]
        .filter(Boolean)
        .join(" · "),
    },
    settle: "idle",
  };
}
