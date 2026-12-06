import { formatKinMoney, KIN_DEFAULT_HOME_CURRENCY, KinAccessMeResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { blankChat } from "../../../scenarios/chat-shell/fixture.ts";
import type { SimHandle } from "../../../types.ts";
import type { PhoneOverride } from "../chat-shell.ts";
import { disconnect } from "./transitions.ts";
import {
  at,
  chief,
  fill,
  org,
  reject,
  returnValue,
  rule,
  scroll,
  tap,
  wait,
  waiting,
} from "./recipe.ts";

const accessMethod = "kin.access.me";
const chatMethod = "kin.chat.subscribe";
const appRequirement = "kin.app.requirement";
const readAccess = Schema.decodeUnknownSync(KinAccessMeResult);
const section = (on: boolean) => ({
  setup: async (sim: SimHandle) => {
    const access = readAccess(await sim.rpc("owner", accessMethod));
    const shell = access.shell;
    if (!shell) throw new Error("The lifecycle seed does not report its Sections");
    await sim.setRules([
      returnValue(accessMethod, {
        ...access,
        shell: {
          ...shell,
          sections: [{ id: "deals", on }, ...shell.sections.filter((row) => row.id !== "deals")],
        },
      }),
    ]);
  },
});
const task = org + "/work/W-1";
const client = org + "/clients/C-1";
const invoice = org + "/work/INV-1";
const team = org + "/team";
const inviteMethod = "kin.people.createInvite";
const invite = [wait("Add teammate"), tap("Add teammate")];
const name = "Piper Vale";
const inviteName = (value: string) => ({
  ...fill("Their name", value),
  target: 'editable=true label="Their name"',
});
const sendInvite = [...invite, inviteName(name), tap("Make link")];
const fakeInvite = returnValue(inviteMethod, {
  inviteId: "phone-sim-proof",
  secret: "invalid-fixture-proof-only",
  displayName: name,
  handle: "piper-vale",
  expiresAt: "2030-12-06T09:00:00.000Z",
});
const firstChat = returnValue(chatMethod, blankChat);
const profile = org + "/people/kin-default-owner";
const bank = returnValue("kin.bankSenders.list", {
  rows: [
    ["waiting", "verify"],
    ["approved", "settled"],
    ["declined", "old"],
  ].map(([state, prefix]) => ({
    address: `${prefix}@ambermill-bank-notices.example`,
    bankName: "Ambermill Test Bank",
    state,
    accounts: [],
    firstSeenAt: null,
    decidedAt: null,
    decidedBy: null,
    recordedCount: 0,
    heldCount: 0,
  })),
});
const bankSteps = [
  tap("Money"),
  scroll(800),
  tap("Statements, bank alerts, rates and more"),
  scroll(600),
];

const requirement = (link: string | null) =>
  returnValue(appRequirement, { minimumLevel: 1_000_000, link, hostVersion: "0.0.0-sim" });

const touch = [tap("Add"), tap("Log contact")];
const thisPhone = [scroll(850), { do: "tap", target: 'text="This phone"' } as const];
const phone = (text: string) => at("settings/kin", text, { steps: thisPhone });
const watching = "Avalon Flow is watching: Ambermill proof tray";
const watches = returnValue("kin.watches.list", {
  watches: [
    {
      watchId: "sim-proof-tray",
      kind: "asked",
      about: "Ambermill proof tray",
      state: "open",
      lookedAt: null,
      nextLookAt: null,
      lastOutcome: null,
      lastLine: null,
      looking: false,
      aside: null,
      closedAt: null,
      closedHow: null,
      closedBy: null,
      source: "phone-sim",
      closesWhen: "The printer checks the tray",
      recordKey: "W-1",
      agentId: null,
      agentName: null,
      latestBy: null,
      setAfterOutside: false,
      createdAt: "2026-12-06T09:00:00.000Z",
    },
  ],
});

export const screenRecipes: Readonly<Record<string, PhoneOverride>> = {
  "home.catalog-not-ready": {
    unavailable:
      "Secure-storage catalog hydration renders a bare View with no visible state-specific witness and no server-controlled wait.",
  },
  "home.access-ended": at("kin", "Your access to Avalon Flow has ended", { as: "teammate" }),
  "home.docked": at(
    "kin",
    "Tasks",
    { android: { witness: { type: "TabBar" } } },
    { type: "Button" },
  ),

  "home.dock-badge-chats": {
    route: "kin",
    witness: { id: "workspace-tab-threads", value: "8 items" },
  },
  "home.dock-badge-tasks": {
    route: "kin",
    witness: { id: "workspace-tab-tasks", value: "7 items" },
    rules: [
      returnValue("kin.open.subscribe", {
        _tag: "snapshot",
        hash: "shell-c-task-count",
        read: {
          asOf: "2026-12-06T09:00:00.000Z",
          counts: { needsYou: 7, waiting: 0, tasks: 7 },
          rows: [],
        },
      }),
    ],
  },

  "home.host-older-notice": at("kin", "This company's Avalon Flow is older than this app."),
  "home.host-older-dismissed": at(
    "kin",
    "Settings",
    {
      steps: [wait("This company's Avalon Flow is older than this app."), tap("Dismiss message")],
    },
    { absentText: "This company's Avalon Flow is older than this app." },
  ),
  "home.chats-only-no-dock": at(
    "kin",
    "Settings",
    { rules: [rule("kin.orgs.list", { kind: "hang" })] },
    { absentText: "Tasks" },
  ),
  "section-switch.on": at(
    org + "/settings/deals",
    "Deals",
    { ...section(true), steps: [scroll(1200)] },
    {
      type: "Switch",
      value: "1",
    },
  ),
  "section-switch.off": at(org + "/settings/deals", "Deals is off, so these settings aren't used", {
    ...section(false),
    steps: [scroll(1200)],
  }),
  "intro.country-needed": at(chief, "Choose your company's country", {
    setup: async (sim: SimHandle) => {
      const access = readAccess(await sim.rpc("owner", accessMethod));
      await sim.setRules([
        returnValue(accessMethod, { ...access, country: null, countryNeeded: true }),
        firstChat,
      ]);
    },
  }),
  "update.no-link": at("kin", "for the update link.", { rules: [requirement(null)] }),
  "update.store": at("kin", "Open the App Store", {
    rules: [requirement("https://apps.apple.com/app/id000000000")],
    android: {
      witness: { text: "Open Google Play", inViewport: true },
      rules: [requirement("https://play.google.com/store/apps/details?id=example.sim.fixture")],
    },
  }),
  "update.store-open-failed": {
    unavailable:
      "The gate accepts HTTPS links only. Forcing iOS to reject a valid openURL handoff needs an OS or product hook outside this fixture.",
  },
  "waiting.offline-reconnect-failed": at(waiting, "Couldn't reconnect to Avalon Flow", {
    steps: [tap("Reconnect")],
  }),
  "waiting.offline-reconnecting": at(waiting, "Reconnecting…", {
    setup: async (sim) => {
      await sim.offline(120_000);
      await sim.drop();
    },
    steps: [tap("Reconnect")],
    settle: { ms: 0 },
  }),
  "waiting.no-host": at(waiting, "Avalon Flow isn't on that computer", {
    rules: [
      rule("kin.orgs.list", { kind: "defect", message: "Unknown request tag: kin.orgs.list" }),
    ],
  }),
  "waiting.no-host-teammate": at(waiting, "Ask your team whether your Avalon Flow moved", {
    rules: [
      rule("kin.orgs.list", { kind: "defect", message: "Unknown request tag: kin.orgs.list" }),
    ],
  }),
  "waiting.no-host-unreachable": at(waiting, "Can't reach your Avalon Flow"),
  "waiting.no-host-teammate-unreachable": at(waiting, "Can't reach your team's Avalon Flow"),
  "waiting.stale-offline": at(waiting, "Offline. Last updated"),
  "waiting.stand-in": {
    unavailable:
      "Requires a second isolated saved host, which is outside this slice's one-instance fixture.",
  },
  "invite.bad-link": {
    unavailable:
      "KinInvite is an internal sheet; there is no inbound deep link that can supply malformed route parameters.",
  },
  "rules.row-hidden": at(
    "settings/kin",
    "This phone",
    { steps: [scroll(850)] },
    { absentText: "Standing rules" },
  ),
  "invite.ready": at(team, "This is how they appear in chats.", { steps: invite }),
  "invite.match": at(team, "Someone called Meera Iyer is already on the team.", {
    steps: [...invite, inviteName("Meera Nelson")],
  }),
  "invite.problem": at(team, "The print team's join link couldn't be made.", {
    steps: sendInvite,
    rules: [reject(inviteMethod, "invalid_state", "The print team's join link couldn't be made.")],
  }),
  "invite.refused": at(team, "This team has reached its invite limit.", { steps: sendInvite }),
  "invite-link.ready": at(team, "Share link", { steps: sendInvite, rules: [fakeInvite] }),
  "invite-link.dropped": at(
    team,
    `The connection dropped before the link could be shown. Make a new link for ${name} from Team once you're back online.`,
    {
      steps: [...sendInvite, wait("Share link")],
      rules: [fakeInvite],
      afterSteps: disconnect,
    },
  ),
  "qr-code.shown": at(
    profile + "/devices",
    "Scan this with the new phone, or open the link in the new browser.",
    {
      rules: [
        returnValue("kin.people.linkDevice", {
          linkId: "phone-sim-device-proof",
          secret: "invalid-device-fixture-proof-only",
          expiresAt: "2030-12-06T09:00:00.000Z",
        }),
      ],
      steps: [wait("Link a device"), tap("Link a device")],
    },
  ),
  "time-zone.ready": at(profile, "Search time zones", {
    steps: [tap("Edit profile"), scroll(550), { do: "tap", target: 'text="Change"' }],
  }),
  "sender-address.shown": at("kin", "verify@ambermill-bank-notices.example", {
    rules: [bank],
    steps: bankSteps,
  }),
  "status-chip.tones": at("kin", "Declined", { rules: [bank], steps: [...bankSteps, scroll(250)] }),
  "this-phone.about": phone("About"),
  "this-phone.your-kin": phone("The computer your Avalon Flow runs on."),
  "this-phone.devices-row": phone("Your devices"),
  "this-phone.other-teams": {
    unavailable:
      "Other teams shows a joined team other than the selected host. The assigned fixture has only one saved team; proof requires a second isolated host.",
  },
  "this-phone.connected": phone(" · Connected"),
  "this-phone.sign-out": phone("Sign out of Ambermill Studio"),
  "this-phone.forget": at(
    "settings/kin",
    "This phone stops trying to reach it and removes the chats it holds from it.",
    {
      steps: [...thisPhone, { do: "tap", target: 'text="Forget"' }],
    },
  ),
  "this-phone.sign-out-confirm": at("settings/kin", "and removes the chats it holds.", {
    steps: [
      ...thisPhone,
      wait("Sign out of Ambermill Studio"),
      tap("Sign out of Ambermill Studio"),
    ],
  }),
  "this-phone.offline": at("settings/kin", "Reconnect", { steps: thisPhone }),
  "this-phone.reconnecting": at(
    "settings/kin",
    "Reconnecting…",
    {
      setup: disconnect,
      steps: [...thisPhone, wait("Reconnect"), tap("Reconnect")],
      settle: { ms: 0 },
    },
    { type: "Button", enabled: false },
  ),
  "this-phone.notice": at("settings/kin", "Ambermill Studio may still notify this phone", {
    setup: disconnect,
    steps: [
      ...thisPhone,
      wait("Ambermill Shell C"),
      tap("Sign out of Ambermill Studio"),
      wait(
        "This phone signs out of Ambermill Studio on Ambermill Shell C and removes the chats it holds.",
      ),
      tap("Sign out"),
    ],
  }),
  "this-phone.reconnect-failed": at("settings/kin", "Couldn't reconnect", {
    steps: [...thisPhone, tap("Reconnect")],
  }),
  "page-fold.closed": at(
    task,
    "With, project, client and more",
    {},
    { expanded: false, type: "Button" },
  ),
  "next-step.custom-head": at(task, "Due"),
  "watch-line.shown": at(task, watching, { rules: [watches] }),
  "plain-sheet.frame": at(task, "Look now", {
    rules: [watches],
    steps: [wait(watching), tap(watching)],
  }),
  "tab.frame": at("kin", "Search tasks", { steps: [tap("Tasks")] }),
  "list-banner.shown": at("kin", "teammates", {}, { aboveDock: true }),
  "payment.gone": {
    unavailable:
      "KinPayment is an internal sheet; no inbound link can supply the malformed route parameters this guard requires.",
  },
  "payment.problem": at(invoice, "The print deposit could not be recorded.", {
    rules: [
      reject("kin.work.recordPayment", "not_allowed", "The print deposit could not be recorded."),
    ],
    steps: [
      tap("Record payment"),
      fill("Amount received", "500"),
      tap(
        `Record ${formatKinMoney(50_000, KIN_DEFAULT_HOME_CURRENCY, { cents: "always" })} received`,
      ),
    ],
  }),
  "touch-form.bad-link": {
    unavailable:
      "KinTouchForm is an internal sheet; no inbound link can supply missing client parameters.",
  },
  "touch-form.ready": at(client, "What happened", { steps: touch }),
  "touch-form.failed": at(client, "The print room could not log this contact.", {
    steps: [...touch, fill("What happened", "We discussed the proofs."), tap("Log it")],
    rules: [
      reject("kin.work.logTouch", "not_allowed", "The print room could not log this contact."),
    ],
  }),
};

export { task, watches, watching };
