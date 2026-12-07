import { KinAgentPage, KinLeadsListResult, KinPulseEvent } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { PhoneStep } from "../chat-shell.ts";
import type { SimScenario } from "../../../types.ts";
import type { PhoneWitness } from "../../witness.ts";
import type { PhoneOverride } from "../chat-shell.ts";
import {
  authoredRecipe,
  confirm,
  chief,
  contains,
  held,
  moneyTab as money,
  moreMoney as more,
  moneyView as home,
  reveal,
  root,
  tap,
  type,
  view as inView,
  type RecipeView,
} from "./steps.ts";

const look = [...money, ...reveal("To look at")];
const receipts = [...more, ...reveal("Receipts")];
const openGoals = [...more, ...reveal("Goals")];
const goal = [...openGoals, ...reveal("Bind the winter catalogue")];
const waiting = "kin/waiting";
const subscriptions = `${root}/subscriptions`;
const agent = `${root}/leads/{financeAgent}`;
const chiefAgent = `${root}/leads/{chiefAgent}`;
const project = `${root}/projects/P-1`;
const client = `${root}/clients/C-1`;
const work = `${root}/work`;
const reach = reveal("What it can reach");
const playbooks = reveal("Playbooks it follows");
const recentChanges = reveal("Changed lately");
const results = reveal("Results so far");
const contactList = [...results, ...reveal("People on its list")];
const exportList = [...contactList, ...reveal("Export list")];
const devices = `${root}/people/{ownerPerson}/devices`;
const newReceipt = [...receipts, ...reveal("New receipt")];
const task = `${root}/work/W-1`;
const invoice = `${root}/work/INV-1`;
const seek = (label: string): PhoneStep => ({ do: "scroll", target: contains(label) });
const alert = (text: string): PhoneWitness => ({
  text,
  exact: true,
  alongside: [{ text: "Cancel", type: "Button", inViewport: true }],
});
const action = (target: string): PhoneStep => ({ do: "tap", target: contains(target) });

const newMenu = [tap("New")];
const newAgent = [...newMenu, tap("New agent")];
const newGroup = [...newMenu, tap("New group")];
const attentionMenu = [...look, ...reveal("Later or not needed for Winter catalogue deposit")];
const handled = [...look, ...reveal("Handled (1)")];
const receiptApply = [...receipts, ...reveal("Set against invoice")];
const showTurnReceipt = [action("Changed W-1 and W-2")];
const subCancel = "Mark cancelled: Archive proofing tools";
const undoAttention = "Undo: Winter catalogue deposit";
const header = (title: string): PhoneStep => tap(`${title}.`);
const chatGroup = (title: string) => [...reveal(title), header(title)];
const workshop = chatGroup("Winter catalogue workshop");
const renameGroup: readonly PhoneStep[] = [
  ...workshop,
  ...reveal("Rename group"),
  { do: "type", target: "editable=true", value: "Winter catalogue workshop review" },
  tap("Save"),
];
const brief = "Lumen Grove booking app: brief";
const deleteBrief = [tap("Docs"), ...reveal(brief), tap("More"), tap("Delete")];
const waitQuestion = "Shall we keep the winter catalogue's print date?";
const moneyMore = (absent: string): RecipeView =>
  home([...more, seek("Upload a statement")], {
    text: "Upload a statement",
    alongside: [{ text: "More", exact: true, inViewport: true }],
    withoutText: [absent],
  });

const views: Readonly<Record<string, RecipeView>> = {
  "attention.empty": home(money, {
    text: "In the bank",
    type: "Button",
    withoutText: ["To look at"],
  }),
  "attention.got-it-pending": home([...look, ...reveal("I've got it")], {
    text: "To look at",
    exact: true,
    withoutText: ["Winter catalogue deposit", "I've got it"],
  }),
  "attention.project-overflow": inView(
    project,
    [seek("12 more open project reminders are not listed.")],
    { text: "12 more open project reminders are not listed.", type: "StaticText" },
  ),
  "agent-face.live": inView(chief, [], {
    text: "Chief of staff.",
    exact: true,
    rendered: {
      label: "Chief of staff.",
      descendants: { host: "RNSVGSvgView", atLeast: 2 },
    },
  }),
  "agent-page.activity-empty": inView(agent, [seek("Nothing right now.")], "Nothing right now."),
  "agent-page.changes-huge": inView(agent, [seek("Changed lately")]),

  "agent-page.check-ins-empty": inView(agent, [...reveal("Check-ins"), seek("No check-ins.")]),
  "agent-page.in-hand-one": inView(agent, [seek("Check the archive paper order")]),
  "agent-page.pause-pending": inView(
    agent,
    [seek("Pause Finance"), action("Pause Finance")],
    held("Pause Finance"),
  ),
  "agent-page.pause-refused": inView(agent, [...reveal("Pause Finance")]),
  "agent-page.paused": inView(agent, [seek("Finance is paused")]),
  "agent-page.ready": inView(agent, [seek("Responsible for")]),
  "agent-page.lead-refused": inView(agent, [], "Not one of your agents"),
  "agent-page.reach-empty": inView(
    agent,
    [...reach, seek("No outside accounts are connected.")],
    "No outside accounts are connected.",
  ),
  "agent-page.reach-one": inView(agent, [...reach, ...playbooks, seek("Winter catalogue handoff")]),
  "agent-page.undo-offered": inView(agent, [...recentChanges, seek("Undo")], {
    text: "Undo",
    type: "Button",
    exact: true,
    alongside: [{ text: "Print proof for partner studio 1", inViewport: true }],
  }),
  "agent-page.undo-pending": inView(agent, [...recentChanges, ...reveal("Undo")], held("Undoing…")),
  "agent-page.undo-refused": inView(agent, [...recentChanges, ...reveal("Undo")]),
  "agent-page.retired": inView(agent, [seek("Restore agent")], "Restore agent"),
  "agent-retire.confirm": inView(agent, [...reveal("Retire agent")], alert("Retire Finance?")),
  "agent-retire.only-agent": inView(agent, [seek("only active agent")]),
  "agent-retire.pending": inView(
    agent,
    [...reveal("Retire agent"), confirm("Retire Finance?", "Retire agent")],
    held("Retire agent"),
  ),
  "agent-retire.refused": inView(agent, [
    ...reveal("Retire agent"),
    confirm("Retire Finance?", "Retire agent"),
  ]),
  "agent-retire.restore-refused": inView(agent, [...reveal("Restore agent")]),
  "agent-retire.team-picker": inView(chiefAgent, [
    ...reveal("Retire agent"),
    ...reveal("Choose an agent"),
  ]),
  "agent-sheet.clear-confirm": inView(
    chief,
    [header("Chief of staff"), ...reveal("Clear chat")],
    alert("Clear this chat?"),
  ),
  "agent-sheet.clear-refused": inView(chief, [
    header("Chief of staff"),
    ...reveal("Clear chat"),
    tap("Clear chat"),
  ]),
  "agent-sheet.mute-pending": inView(
    chief,
    [header("Chief of staff"), ...reveal("Mute notifications")],
    held("Mute notifications"),
  ),
  "agent-sheet.mute-refused": inView(chief, [
    header("Chief of staff"),
    ...reveal("Mute notifications"),
  ]),
  "agent-sheet.ready": inView(chief, [header("Chief of staff"), seek("Clear chat")]),
  "attention.aside-lift-pending": home([...handled, ...reveal(undoAttention)], held(undoAttention)),
  "attention.got-it-refused": home([...attentionMenu, tap("I've got it")]),
  "attention.handled-empty": home([...look, seek("Winter catalogue deposit")]),
  "attention.handled-huge": home([
    ...look,
    ...reveal("Handled (150)"),
    seek("Winter catalogue print materials for partner studio 4"),
  ]),
  "attention.handled-one": home(handled, "Undo: Winter catalogue deposit"),
  "attention.huge": home(look, "Winter catalogue deposit"),
  "attention.menu": home(attentionMenu),
  "attention.more-money": home([...look, seek("12 invoices not listed here")]),
  "attention.one": home(look),
  "attention.pick-day": home([...attentionMenu, tap("Later"), tap("Pick a day")]),
  "attention.record-lift-pending": inView(invoice, [...reveal(undoAttention)], held(undoAttention)),
  "attention.undo-pending": home([...handled, ...reveal(undoAttention)], held(undoAttention)),
  "confirm.restore-notes-pending": inView(
    task,
    [...reveal("1 earlier version"), tap("Restore"), tap("Restore")],
    held("Restore"),
  ),
  "credit-note.checking-number": inView(`${root}/work/CN-1`, [...reveal("Issue")]),
  "credit-note.draft": inView(`${root}/work/CN-1`, [seek("Make its PDF")]),
  "credit-note.invalid-amount": inView(invoice, [
    tap("More"),
    tap("Credit note"),
    type("Amount", "0"),
    tap("Save draft"),
  ]),
  "credit-note.issue-pending": inView(
    `${root}/work/CN-1`,
    [...reveal("Issue"), tap("Issue")],
    held("Issue"),
  ),
  "credit-note.save-pending": inView(
    invoice,
    [
      tap("More"),
      tap("Credit note"),
      type("Amount", "1250"),
      type("Reason", "Double-counted paper"),
      tap("Save draft"),
    ],
    held("Save draft"),
  ),
  "credit-note.void-pending": inView(
    `${root}/work/CN-1`,
    [...reveal("Void"), confirm("Void CN-1?", "Void")],
    held("Void"),
  ),
  "devices.empty": inView(devices, []),
  "devices.link-expired": inView(devices, [tap("Link a device")]),
  "devices.link-local-warning": inView(
    devices,
    [tap("Link a device")],
    "only works on this device",
  ),
  "devices.linked": inView(devices, [tap("Link a device")], {
    text: "Ambermill review browser is linked",
    alongside: [{ text: "It's signed in as you.", inViewport: true }],
  }),
  "devices.link-pending": inView(devices, [tap("Link a device")], held("Link a device")),
  "devices.read-failed": inView(devices, []),
  "devices.removable": inView(devices, []),
  "devices.renew-failed": inView(devices, [tap("Link a device"), tap("Make a new link")]),
  "devices.renew-pending": inView(
    devices,
    [tap("Link a device"), tap("Make a new link")],
    held("Make a new link"),
  ),
  "company-country.no-match": inView(`${root}/company`, [
    ...reveal("Country"),
    type("Find a country", "Ambermill imaginary archipelago"),
  ]),
  "goals.empty": moneyMore("Goals"),
  "goals.edit-manual": home(goal),
  "goals.edit-pin": home([...goal, seek("Pin to a chat")], "Pin to a chat"),
  "goals.edit-pin-pending": home([...goal, ...reveal("Mark reached")], {
    ...held("Pin to a chat"),
    alongside: [{ text: "Edit goal", exact: true }],
  }),
  "goals.huge": home(openGoals, { text: "150 behind", type: "Button", expanded: true }),
  "goals.mark-reached-pending": home([...goal, ...reveal("Mark reached")], held("Mark reached")),
  "goals.measure-picker": home([...goal, seek("Money received")]),
  "goals.one": home(openGoals),
  "goals.pin-picker": home([...goal, ...reveal("Pin to a chat")], "Choose a chat"),
  "goals.row-pin": home([...openGoals, seek("Pin to a chat")]),
  "group-sheet.agents-empty": home(chatGroup("Winter catalogue crew")),
  "group-sheet.agents-one": home(
    [...chatGroup("Winter proofing crew"), seek("Answers when no one is named")],
    "Answers when no one is named",
  ),
  "group-sheet.mute-pending": home(
    [...workshop, ...reveal("Mute notifications")],
    held("Mute notifications"),
  ),
  "group-sheet.ready": home([...workshop, seek("Mute notifications")]),
  "group-sheet.rename-failed": home(renameGroup),
  "group-sheet.rename-pending": home(renameGroup, held("Rename group")),
  "group-sheet.remove-confirm": home(
    [...workshop, ...reveal("Remove Zoya Sheikh")],
    alert("Remove Zoya Sheikh?"),
  ),
  "kin-frame.no-host": home([]),
  "kin-frame.no-chat": inView("kin", [], {
    text: "Scheduled",
    alongside: [{ text: "Chats", type: "TabBar" }],
    withoutText: ["Message Chief of staff", "Message Finance"],
  }),
  "list-section.loading": inView(work, [], "Loading Tasks"),
  "list-section.offline-answer": inView(work, [], "Tasks come back when the connection does."),
  "list-section.refused": inView(work, [], {
    text: "Only the owner can open this",
    alongside: [
      { text: "Tasks are shown to the person who runs this workspace", inViewport: true },
    ],
  }),
  "marketing.no-audience": inView(project, [...results, seek("Choose an audience tag")]),
  "marketing.list": inView(project, contactList),
  "marketing.list-loading": inView(project, contactList, {
    text: "Winter print fair",
    exact: true,
    rendered: { host: "ActivityIndicatorView" },
    withoutText: ["Export list", "Couldn't load this list"],
  }),
  "marketing.list-failed": inView(project, contactList, {
    text: "You cannot read this part of the studio.",
    alongside: [{ text: "Couldn't load this list", inViewport: true }],
  }),
  "marketing.export-pending": inView(project, exportList, "Exporting…"),
  "marketing.export-failed": inView(project, exportList),
  "marketing.source-badge": inView(client, [...reveal("Edit"), ...reveal("Winter print fair")], {
    text: "Clear Came from",
    type: "Button",
  }),
  "marketing.contact-tag": inView(client, [
    ...reveal("Contacts"),
    ...reveal("Add contact"),
    ...reveal("print fair signups"),
  ]),
  "nav.files-not-ready": inView("kin", [tap("Docs")], {
    text: "Docs",
    withoutText: ["Files. "],
  }),
  "nav.unread-badge": inView("kin", [], "9 unread"),
  "profile.chat-sheet": inView(
    "kin",
    [...newMenu, tap("Message someone"), ...reveal("Zoya Sheikh"), header("Zoya Sheikh")],
    { text: "Message Zoya Sheikh", type: "Button" },
  ),
  "profile-zone.no-match": inView(
    "settings/kin",
    [
      ...reveal("Your profile"),
      ...reveal("Edit"),
      ...reveal("Pick a time zone"),
      type("Search time zones", "Paper catalogue time"),
    ],
    {
      text: "Search time zones",
      valueIncludes: "Paper catalogue time",
      withoutText: ["Africa/Abidjan", "America/New York"],
    },
  ),
  "profile.settings-dialog": inView("settings/kin", [...reveal("Your profile")], {
    text: "Your profile",
    alongside: [{ text: "Working hours", inViewport: true }],
  }),
  "promises.no-source": inView(client, [], {
    text: "Send the next print proof",
    scroll: "down",
    unobscured: true,
    rendered: { text: "Send the next print proof", minimumHeight: 14 },
    withoutText: ["Promised at the winter print fair", "Open the conversation"],
  }),
  "promises.note-source": inView(client, [seek("Promised at the winter print fair")], {
    text: "Promised at the winter print fair",
    type: "StaticText",
    alongside: [{ text: "Send the next print proof", inViewport: true }],
  }),
  "receipts.empty": moneyMore("Receipts"),
  "since-looked.first-visit": inView(project, [], {
    text: "Lumen Grove patient booking app",
    withoutText: ["Since you looked"],
  }),
  "kin-search.idle": inView(`${root}/search`, [], {
    text: "Search everything",
    alongside: [{ text: "Search tasks", type: "TextField", inViewport: true }],
  }),
  "new-agent.dialog": home(newAgent, {
    text: "What it's responsible for",
    alongside: [{ text: "Name", type: "TextField", inViewport: true }],
  }),
  "new-agent.first-run": home(newAgent),
  "new-agent.failed": home([
    ...newAgent,
    type("Name", "Proof assistant"),
    type("What it's responsible for", "Check studio colour samples"),
    tap("Create"),
  ]),
  "new-agent.pending": home(
    [
      ...newAgent,
      type("Name", "Proof assistant"),
      type("What it's responsible for", "Check studio colour samples"),
      tap("Create"),
    ],
    held("Create"),
  ),
  "new-group.dialog": home(newGroup),
  "new-group.empty": home(newGroup),
  "new-group.loading": home(newGroup),
  "new-group.pending": home(
    [...newGroup, type("Name", "Proof crew"), tap("Create group")],
    held("Create group"),
  ),
  "new-group.refused": home([...newGroup, type("Name", "Proof crew"), tap("Create group")]),
  "new-menu.owner": home(newMenu),
  "new-menu.teammate": home(newMenu),
  "pin.unpin-failed": home([...workshop, ...reveal("Pin to top")]),
  "pin.unpin-pending": home([...workshop, ...reveal("Pin to top")], held("Pin to top")),
  "receipts.advance-and-void": home([...receipts, seek("RC-SIM-002")]),
  "receipts.huge": home([...receipts, seek("Show all 160")]),
  "receipts.apply-pending": home(
    [...receiptApply, tap("Set against invoice")],
    held("Set against invoice"),
  ),
  "receipts.apply-refused": home([...receiptApply, tap("Set against invoice")]),
  "receipts.client-picker": home([...newReceipt, ...reveal("Received from")]),
  "receipts.invalid-amount": home([...newReceipt, type("Amount", "0"), tap("Make receipt")]),
  "receipts.invoice-failed": home(receiptApply),
  "receipts.invoice-loading": home(receiptApply),
  "receipts.invoice-picker": home([...receiptApply, ...reveal("Pick an invoice")]),
  "receipts.mode-picker": home([...newReceipt, ...reveal("How it was paid")]),
  "receipts.new-dialog": home(newReceipt),
  "receipts.save-pending": home(
    [
      ...newReceipt,
      type("Amount", "1300"),
      type("What it is for", "Print sample advance"),
      tap("Make receipt"),
    ],
    held("Make receipt"),
  ),
  "subscriptions.empty": inView(subscriptions, [], {
    text: "No subscriptions yet",
    withoutText: ["Loading subscriptions"],
  }),
  "subscriptions.cancel-pending": inView(subscriptions, [...reveal(subCancel)], held(subCancel)),
  "subscriptions.cancel-refused": inView(subscriptions, [...reveal(subCancel)]),
  "subscriptions.cancelled": inView(subscriptions, [seek("Not cancelled")]),
  "subscriptions.cancelled-notice": inView(subscriptions, [...reveal(subCancel)]),
  "subscriptions.notice-undo-held": inView(subscriptions, [
    ...reveal(subCancel),
    ...reveal("Mark cancelled: Paper sample archive"),
  ]),
  "subscriptions.undo-pending": inView(
    subscriptions,
    [...reveal("Not cancelled")],
    held("Not cancelled"),
  ),
  "turn-receipt.ready": inView(chief, showTurnReceipt),
  "turn-receipt.undo-pending": inView(
    chief,
    [...showTurnReceipt, ...reveal("Undo W-1")],
    held("Undo W-1"),
  ),
  "turn-receipt.undo-refused": inView(chief, [...showTurnReceipt, ...reveal("Undo W-1")]),
  "waiting.answer-failed": inView(waiting, [tap("Keep the date")]),
  "waiting.answer-pending": inView(waiting, [tap("Keep the date")], held("Keep the date")),
  "waiting.card-failed": inView(waiting, [tap("Keep the date")]),
  "waiting.card-gone": inView(waiting, [], {
    text: "Shall we keep the winter catalogue's print date?",
    alongside: [{ text: "Open", type: "Button", exact: true, inViewport: true }],
    withoutText: ["Keep the date", "Move it one week", "Dismiss"],
  }),
  "waiting.card-pending": inView(waiting, [tap("Keep the date")], held("Keep the date")),
  "waiting.card-reread": inView(waiting, [tap("Keep the date")]),
  "waiting.legacy-card": inView(waiting, []),
  "waiting.full-card": inView(waiting, [...reveal(waitQuestion)], {
    text: "The print workshop is holding a slot for the winter catalogue.",
    alongside: [{ text: "Move it one week", type: "Button", inViewport: true }],
  }),
  "waiting.legacy-reread": inView(waiting, [tap("Keep the date")]),
  "waiting.question": inView(waiting, []),
  "waiting.read-failed": inView(waiting, []),
  "waits-for.teammate": inView(waiting, [
    ...reveal("Waiting for Dev Malhotra"),
    ...reveal("Shall we keep the winter catalogue's print date?"),
  ]),
  "undo-toast.offered": inView("kin", deleteBrief, {
    text: `Deleted ${brief}`,
    alongside: [{ text: "Undo", type: "Button", inViewport: true }],
  }),
  "undo-toast.completed": inView("kin", [...deleteBrief, tap("Undo"), seek(brief)], {
    text: brief,
    type: "Button",
    withoutText: [`Deleted ${brief}`],
  }),
  "watch-line.no-watch": inView(invoice, [], {
    text: "No payments yet.",
    alongside: [{ text: "Retainer, Orbit Dental Care", inViewport: true }],
    withoutText: ["watching for the payment", "Look now"],
  }),
  "watch-line.look-pending": inView(invoice, [...reveal("Look now")], held("Look now")),
};

const agentReads = new Set([
  "busy",
  "changed",
  "gone",
  "invalid",
  "lead-refused",
  "offline",
  "refused",
  "refused-device",
]);
const androidCopy: Readonly<Record<string, string>> = {
  "kin-frame.no-host": "Avalon Flow isn't on that computer",
  "subscriptions.busy": "Couldn't load subscriptions",
  "subscriptions.offline": "Couldn't load subscriptions",
  "subscriptions.empty": "No subscriptions yet",
};

function sharedView(name: string, scenario: SimScenario): RecipeView | undefined {
  if (
    name.startsWith("agent-page.") &&
    agentReads.has(name.slice("agent-page.".length)) &&
    typeof scenario.settle === "object" &&
    "text" in scenario.settle
  ) {
    const heading = "Couldn't load this agent";
    return inView(agent, [], {
      text: scenario.settle.text.replace(heading + ". ", ""),
      scroll: "down",
      alongside: [{ text: heading, exact: true, inViewport: true }],
    });
  }
  if (name.startsWith("subscriptions.")) return inView(subscriptions, []);
  if (/^receipts\.(?:busy|changed|huge|invalid|loading|offline|one)$/.test(name))
    return home(receipts);
  return undefined;
}

const agentComputerOnly =
  "The native Agent details screen says character, model, and effort are set on the computer; it does not render this edit or result.";
const unavailable: Readonly<Record<string, string>> = {
  "agent-page.character-none": agentComputerOnly,
  "agent-page.character-save-pending": agentComputerOnly,
  "agent-page.character-save-refused": agentComputerOnly,
  "agent-page.edit-character": agentComputerOnly,
  "agent-page.model-pending": agentComputerOnly,
  "agent-page.model-refused": agentComputerOnly,
  "agent-page.model-warning":
    "The native agent screen does not render the web model fallback warning or model editor.",
  "recommendations.ask-pending":
    "Native Kin Settings provides no Recommendations route or Ask again control.",
  "recommendations.failed": "Native Kin Settings provides no Recommendations route or read state.",
  "recommendations.loading": "Native Kin Settings provides no Recommendations route or read state.",
  "usage.cache-failed": "The native app has no host cache-usage view wired to kin.host.cacheDaily.",
  "usage.cache-ready": "The native app has no host cache-usage view wired to kin.host.cacheDaily.",
};

const requiredHits: Readonly<Record<string, readonly string[]>> = {
  "attention.empty": ["other.fixture.kin.pulse.subscribe"],
  "attention.got-it-pending": ["fault.kin.pulse.handle.hang"],
  "goals.empty": ["other.goal-fixture"],
  "kin-frame.no-chat": ["fault.kin.work.subscribe.hang"],
  "credit-note.void-pending": ["fault.kin.work.void.hang"],
  "goals.edit-pin-pending": ["fault.kin.goals.save.hang"],
  "devices.link-pending": ["fault.kin.people.linkDevice.hang"],
  "marketing.list-loading": ["fault.kin.work.contactList.hang"],
  "nav.files-not-ready": ["fault.kin.files.list.hang"],
  "receipts.empty": ["other.receipts-fixture"],
  "since-looked.first-visit": ["other.fixture.kin.work.project"],
  "waiting.card-gone": ["other.fixture.kin.open.subscribe"],
  "watch-line.no-watch": ["other.fixture.kin.watches.list"],
};

const decodeAgentPage = Schema.decodeUnknownSync(Schema.toCodecJson(KinAgentPage));
const leadsCodec = Schema.toCodecJson(KinLeadsListResult);
const decodeLeads = Schema.decodeUnknownSync(leadsCodec);
const encodeLeads = Schema.encodeSync(leadsCodec);

function phoneAgentSetup(scenario: SimScenario): SimScenario["setup"] {
  if (!["other.agent-page.in-hand-one", "other.agent-page.retired"].includes(scenario.id))
    return undefined;
  const setup = scenario.setup;
  if (!setup) return undefined;
  return async (sim) =>
    setup({
      ...sim,
      setRules: async (rules) => {
        const page = rules.find(({ match }) => match.method === "kin.lead.page")?.action;
        if (page?.kind !== "replace") throw new Error("Native agent fixture is missing its page");
        const { profile } = decodeAgentPage(page.value);
        const directory = decodeLeads(
          await sim.rpc("owner", "kin.leads.list", { includeRetired: true }),
        );
        if (!directory.leads.some(({ agentId }) => agentId === profile.agentId))
          throw new Error("Native agent fixture is missing its directory row");
        await sim.setRules([
          ...rules,
          {
            id: "phone-agent-directory-profile",
            match: { method: "kin.leads.list", payloadContains: { includeRetired: true } },
            action: {
              kind: "replace",
              value: encodeLeads({
                ...directory,
                leads: directory.leads.map((lead) =>
                  lead.agentId === profile.agentId ? profile : lead,
                ),
              }),
            },
          },
        ]);
      },
    });
}

const pulseCodec = Schema.toCodecJson(KinPulseEvent);
const isEncodedPulse = Schema.is(Schema.toEncoded(pulseCodec));
const encodePulse = Schema.encodeUnknownSync(pulseCodec);

function phoneOtherRules(scenario: SimScenario) {
  return scenario.rules?.map((rule) => {
    const { match, action } = rule;
    if (
      rule.id !== "other.fixture.kin.pulse.subscribe" ||
      match.method !== "kin.pulse.subscribe" ||
      action.kind !== "replace" ||
      isEncodedPulse(action.value)
    )
      return rule;
    return { ...rule, action: { ...action, value: encodePulse(action.value) } };
  });
}

export function otherOverride(scenario: SimScenario): PhoneOverride | undefined {
  if (!scenario.id.startsWith("other.")) return undefined;
  const name = scenario.id.slice("other.".length);
  const reason = unavailable[name];
  if (reason) return { unavailable: reason };
  const view = views[name] ?? sharedView(name, scenario);
  const recipe = view && authoredRecipe(scenario, view);
  const ruleHits =
    requiredHits[name] ??
    (name.startsWith("agent-page.") && agentReads.has(name.slice("agent-page.".length))
      ? scenario.rules?.map(({ id }) => id)
      : undefined);
  if (!recipe || !("route" in recipe)) return recipe;
  const rules = phoneOtherRules(scenario);
  const setup = phoneAgentSetup(scenario);
  const text = androidCopy[name];
  const androidAgentRead =
    name.startsWith("agent-page.") && agentReads.has(name.slice("agent-page.".length))
      ? authoredRecipe(scenario, inView(agent, []))
      : undefined;
  const androidWitness: PhoneWitness | undefined = text
    ? { text, inViewport: true }
    : androidAgentRead
      ? { ...androidAgentRead.witness, scroll: "down" }
      : undefined;
  return {
    ...recipe,
    ...(androidWitness
      ? {
          android: {
            witness: androidWitness,
            ...(scenario.rules?.length ? { ruleHits: scenario.rules.map(({ id }) => id) } : {}),
          },
        }
      : {}),
    ...(rules === undefined ? {} : { rules }),
    ...(setup === undefined ? {} : { setup, ruleHits: ["phone-agent-directory-profile"] }),
    ...(ruleHits === undefined ? {} : { ruleHits }),
  };
}
