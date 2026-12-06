import { KinBriefsResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle } from "../../../types.ts";
import askFixture from "../../../scenarios/chat-messages/ask-in-place.ts";
import { hang, reject, replace } from "../../../scenarios/chat-shell/fixture.ts";
import { problemRule } from "../../../scenarios/chat-shell/phone.ts";
import type { PhoneOverride } from "../chat-shell.ts";
import { freshChief } from "./chats.ts";
import {
  accessMethod,
  bills,
  chief,
  company,
  failureWords,
  org,
  recipe,
  refuseOwnerControls,
  scrollTo,
  scrollToLabel,
  steps,
  tap,
  tapLabel,
  tapBelow,
  tapWithin,
  type,
  waitFor,
} from "./recipe.ts";

const sender = "print-billing@ambermill.example";
const approvedSender = "bindery@ambermill.example";
const newSender = "paper-billing@ambermill.example";
const senderList = "kin.billSenders.list";
const addSender = "kin.billSenders.add";
const senders = ["waiting", "approved", "declined"].map((state, index) => ({
  address: [sender, approvedSender, "samples@ambermill.example"][index],
  name: ["Ambermill print desk", "Ambermill bindery", "Ambermill samples"][index],
  state,
  seenCount: 2,
  firstSeenAt: 1796550000000,
  lastSeenAt: 1796550000000,
  decidedAt: null,
  decidedBy: null,
  askedInChat: state === "waiting",
}));
const senderRules = [replace(senderList, { rows: senders })];
const emptySenders = replace(senderList, { rows: [] });
const show = (text: string) => ({ text, scroll: "down", inViewport: true }) as const;
const waitTap = (label: string) => steps(waitFor(label), tap(label));
const noBillingSenders =
  "No billing senders yet. When Avalon Flow sees mail that looks like a bill from a new address, a card in chat asks whether to read its bills.";
const add = steps(
  scrollToLabel("No billing senders yet"),
  tapBelow("Add address", noBillingSenders),
);
const fill = steps(
  ...add,
  waitFor("Email address"),
  type("Email address", newSender),
  tap("Continue"),
);
const approveNewSender = `Read bills from ${newSender}?`;
const approve = steps(...fill, waitFor(approveNewSender), tapWithin("Approve", approveNewSender));
const decline = steps(scrollTo(`Decline: ${sender}`), tap(`Decline: ${sender}`));
const decodeBriefs = Schema.decodeUnknownSync(KinBriefsResult);
const briefs = async (sim: SimHandle) => {
  const { zone } = decodeBriefs(await sim.rpc("owner", "kin.briefs.list"));
  await sim.addRule(
    replace("kin.briefs.list", {
      zone,
      briefs: [
        { kind: "morning", at: "09:00", days: [1, 2, 3, 4, 5], around: true, on: true },
        { kind: "evening", at: "17:00", days: [1, 2, 3, 4, 5], around: true, on: false },
      ],
    }),
  );
};

const profile = org + "/people/{ownerPerson}";
const team = org + "/team";
const away = steps(scrollTo("Set away…"), tap("Set away…"));
const handOver = "Give all open tasks to…";
const handMethod = "kin.work.handOver";
const hand = steps(
  scrollToLabel("Zoya Sheikh"),
  tapLabel("Zoya Sheikh"),
  scrollToLabel("Tasks."),
  tapLabel("Tasks."),
  scrollTo(handOver),
);
const choose = steps(...hand, tap(handOver));
const handCount = replace(handMethod, { keys: ["W-1"], kept: 0 });
const confirmHand = steps(...choose, scrollToLabel("Arjun Rao"), tapLabel("Arjun Rao"));
const askMethod = "kin.asks.get";
const readErrorTypes = {
  offline: "failed:no-answer",
  busy: "failed:busy",
  "device-refused": "refused:device",
  "not-allowed": "refused:not-allowed",
  gone: "failed:not-found",
  conflict: "failed:conflict",
  invalid: "failed:invalid",
} as const;
const askCue = "I asked you a question about the proofs.";
const openAsk = steps(waitFor(askCue), scrollToLabel(askCue), tapLabel(askCue));
const askRoute = freshChief("private-question", "ask-in-place");
const askSetup =
  (key: keyof typeof readErrorTypes | "loading") =>
  async (sim: Parameters<NonNullable<typeof askFixture.setup>>[0]) => {
    await askFixture.setup?.(sim);
    const keep = (await sim.state()).rules.filter((rule) => rule.match.method !== askMethod);
    await sim.setRules([
      ...keep,
      key === "loading" ? hang(askMethod) : problemRule(askMethod, readErrorTypes[key]),
    ]);
  };
const senderErrors = Object.fromEntries(
  Object.entries(readErrorTypes).map(([key, error]) => {
    const rule = problemRule(senderList, error);
    const hidden = key === "device-refused" || key === "not-allowed";
    const retry = key === "offline" || key === "busy" || key === "gone";
    return [
      `bill-senders.list-failed-${key}`,
      recipe(
        company,
        hidden
          ? {
              ...show("Time zone"),
              exact: true,
              alongside: [{ text: "Bank alert addresses", exact: true, inViewport: true }],
              absentLabels: ["Billing senders"],
            }
          : retry
            ? {
                ...show("load billing senders"),
                type: "Button",
                alongside: [{ text: "Try again" }],
              }
            : show(failureWords[key as keyof typeof failureWords]),
        { rules: [rule], ruleHits: [rule.id] },
      ),
    ];
  }),
);
const askErrors = Object.fromEntries(
  Object.entries(readErrorTypes).map(([key, error]) => [
    `ask-sheet.ask-failed-${key}`,
    recipe(
      chief,
      show(
        key === "gone" || key === "not-allowed"
          ? "This is no longer waiting on you."
          : failureWords[key as keyof typeof failureWords],
      ),
      {
        setup: askSetup(key as keyof typeof readErrorTypes),
        rules: null,
        resolveRoute: askRoute,
        steps: openAsk,
        ruleHits: ["ask-in-place", problemRule(askMethod, error).id],
      },
    ),
  ]),
);

export const settingsRecipes: Readonly<Record<string, PhoneOverride>> = {
  ...senderErrors,
  ...askErrors,
  "ask-sheet.loading": recipe(
    chief,
    { type: "ActivityIndicator", alongside: [{ text: "Asked of you", exact: true }] },
    {
      setup: askSetup("loading"),
      rules: null,
      resolveRoute: askRoute,
      steps: openAsk,
      ruleHits: ["ask-in-place", askMethod + ":hang"],
    },
  ),
  "ask-sheet.ready": recipe(chief, show("Matte cream stock"), {
    ...(askFixture.setup ? { setup: askFixture.setup } : {}),
    resolveRoute: askRoute,
    steps: openAsk,
    ruleHits: ["ask-in-place", "read-private-paper-question"],
  }),
  "away.section": recipe(profile, show("Set away…")),
  "away.problem": recipe(profile, "An away date couldn't be saved in this fixture.", {
    rules: [
      reject(
        "kin.people.updateProfile",
        "invalid_state",
        "An away date couldn't be saved in this fixture.",
      ),
    ],
    steps: steps(...away, waitFor("Away until"), scrollTo("Save"), tap("Save")),
  }),
  "away.hand-over": recipe(team, handOver, { steps: hand }),
  "away.loading": recipe(
    team,
    {
      text: handOver,
      exact: true,
      inViewport: false,
      rendered: { host: "ActivityIndicatorView" },
    },
    { rules: [hang(handMethod)], steps: choose, ruleHits: [handMethod + ":hang"] },
  ),
  "away.confirm": recipe(team, "To Arjun Rao", { rules: [handCount], steps: confirmHand }),
  "away.notice": recipe(team, "1 task given to Arjun Rao.", {
    rules: [handCount],
    steps: steps(...confirmHand, tap("Give it")),
  }),
  "away.said": recipe(team, "Given back.", {
    rules: [handCount],
    steps: steps(...confirmHand, tap("Give it"), ...waitTap("Undo")),
  }),
  "away.hand-problem": recipe(team, "These tasks couldn't be handed over.", {
    rules: [
      { ...handCount, match: { method: handMethod, payloadContains: { dryRun: true } } },
      { ...reject(handMethod, "invalid_state", "These tasks couldn't be handed over.") },
    ],
    steps: steps(...confirmHand, tap("Give it")),
  }),
  "bill-sender-add.ready": recipe(company, "Use the exact From address on the bill emails.", {
    rules: [emptySenders],
    steps: add,
  }),
  "bill-sender-add.confirm": recipe(company, approveNewSender, {
    rules: [emptySenders],
    steps: fill,
  }),
  "bill-sender-add.added": recipe(company, "Billing sender approved", {
    rules: [
      emptySenders,
      replace(addSender, { message: "Avalon Flow will read bills from the Ambermill paper desk." }),
    ],
    steps: approve,
    ruleHits: [addSender + ":replace"],
  }),
  "bill-sender-add.gate-refused": recipe(
    company,
    { text: "Company details aren't open to you", absentLabels: ["Email address"] },
    {
      rules: [emptySenders],
      steps: steps(...add, waitFor("Use the exact From address on the bill emails.")),
      afterSteps: refuseOwnerControls,
      ruleHits: [accessMethod + ":replace"],
    },
  ),
  "bill-sender-add.problem": recipe(company, "Check the details and try again.", {
    rules: [emptySenders, problemRule(addSender, "failed:invalid")],
    ruleHits: [addSender + ":invalid_state"],
    steps: approve,
  }),
  "bill-senders.loading": recipe(company, show("Loading billing senders")),
  "bill-senders.many": recipe(
    company,
    { ...show(approvedSender), alongside: [{ text: sender, inViewport: true }] },
    { rules: senderRules, ruleHits: [senderList + ":replace"] },
  ),
  "bill-senders.confirm": recipe(company, `Decline ${sender}?`, {
    rules: senderRules,
    steps: decline,
  }),
  "bill-senders.problem": recipe(company, show("The test billing sender couldn't be declined."), {
    rules: [
      ...senderRules,
      reject(
        "kin.billSenders.decline",
        "invalid_state",
        "The test billing sender couldn't be declined.",
      ),
    ],
    steps: steps(...decline, tap("Decline")),
  }),
  "bill-senders.said": recipe(
    company,
    show("Avalon Flow will read bills from the Ambermill print desk."),
    {
      rules: [
        ...senderRules,
        replace("kin.billSenders.approve", {
          message: "Avalon Flow will read bills from the Ambermill print desk.",
        }),
      ],
      steps: steps(
        scrollTo(`Approve: ${sender}`),
        tap(`Approve: ${sender}`),
        waitFor(`Read bills from ${sender}?`),
        tapWithin("Approve", `Read bills from ${sender}?`),
      ),
      ruleHits: ["kin.billSenders.approve:replace"],
    },
  ),
  "bills.empty-legacy": recipe(bills, "Couldn't load these bills", {
    rules: [reject("kin.bills.list", "unavailable", "The host is busy.")],
    ruleHits: ["kin.bills.list:unavailable"],
  }),
  "bills.scan-problem": recipe(bills, "Couldn't open the chat", {
    rules: [reject("kin.chats.createDirect", "unavailable", "The host is busy.")],
    steps: steps(waitFor("Scan bills"), tap("Scan bills")),
  }),
  "brief-form.ready": recipe(
    "settings/kin",
    { text: "Days", exact: true, scroll: "down" },
    {
      setup: briefs,
      steps: steps(scrollToLabel("Morning brief,"), tapLabel("Morning brief,")),
    },
  ),
  "briefs.section": recipe("settings/kin", show("Evening summary"), { setup: briefs }),
};
