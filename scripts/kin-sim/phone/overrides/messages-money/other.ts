import type { PhoneStep } from "../chat-shell.ts";
import type { SimScenario } from "../../../types.ts";
import type { PhoneWitness } from "../../witness.ts";
import type { PhoneOverride } from "../chat-shell.ts";
import {
  authoredRecipe,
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
const devices = `${root}/people/{ownerPerson}/devices`;
const newReceipt = [...money, tap("Add"), tap("Receipt")];
const task = `${root}/work/W-1`;
const invoice = `${root}/work/INV-1`;
const seek = (label: string): PhoneStep => ({ do: "scroll", target: contains(label) });
const alert = (text: string): PhoneWitness => ({ text, type: "Alert" });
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

const views: Readonly<Record<string, RecipeView>> = {
  "agent-page.activity-empty": inView(agent, [seek("It hasn't changed anything yet.")]),
  "agent-page.changes-huge": inView(agent, [seek("Changed lately")]),
  "agent-page.character-none": inView(agent, [
    seek("Avalon Flow gives it a character on its next start."),
  ]),
  "agent-page.check-ins-empty": inView(agent, [seek("No check-ins.")]),
  "agent-page.in-hand-one": inView(agent, [seek("Check the archive paper order")]),
  "agent-page.pause-pending": inView(
    agent,
    [seek("Pause Finance"), action("Pause Finance")],
    held("Pause Finance"),
  ),
  "agent-page.pause-refused": inView(agent, [...reveal("Pause Finance")]),
  "agent-page.paused": inView(agent, [seek("Finance is paused")]),
  "agent-page.ready": inView(agent, [seek("Responsible for")]),
  "agent-page.retired": inView(agent, [seek("Restore agent")], "Restore agent"),
  "agent-retire.confirm": inView(agent, [...reveal("Retire agent")], alert("Retire Finance?")),
  "agent-retire.only-agent": inView(agent, [seek("only active agent")]),
  "agent-retire.pending": inView(
    agent,
    [...reveal("Retire agent"), tap("Retire agent")],
    held("Retire agent"),
  ),
  "agent-retire.refused": inView(agent, [...reveal("Retire agent"), tap("Retire agent")]),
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
    [...reveal("Void"), tap("Void")],
    held("Void"),
  ),
  "devices.empty": inView(devices, []),
  "devices.link-expired": inView(devices, [tap("Link a device")]),
  "devices.link-pending": inView(devices, [tap("Link a device")], held("Link a device")),
  "devices.read-failed": inView(devices, []),
  "devices.removable": inView(devices, []),
  "devices.renew-failed": inView(devices, [tap("Link a device"), tap("Make a new link")]),
  "devices.renew-pending": inView(
    devices,
    [tap("Link a device"), tap("Make a new link")],
    held("Make a new link"),
  ),
  "goals.edit-manual": home(goal),
  "goals.edit-pin": home(goal, "Pin to a chat"),
  "goals.edit-pin-pending": home([...goal, ...reveal("Mark reached")], held("Mark reached")),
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
  "group-sheet.remove-confirm": home(
    [...workshop, ...reveal("Remove Zoya Sheikh")],
    alert("Remove Zoya Sheikh?"),
  ),
  "kin-frame.no-host": home([]),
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
  "waiting.card-gone": inView(waiting, []),
  "waiting.card-pending": inView(waiting, [tap("Keep the date")], held("Keep the date")),
  "waiting.card-reread": inView(waiting, [tap("Keep the date")]),
  "waiting.legacy-card": inView(waiting, []),
  "waiting.legacy-reread": inView(waiting, [tap("Keep the date")]),
  "waiting.question": inView(waiting, []),
  "waiting.read-failed": inView(waiting, []),
  "waits-for.teammate": inView(waiting, [
    ...reveal("Waiting for Dev Malhotra"),
    ...reveal("Shall we keep the winter catalogue's print date?"),
  ]),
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

function sharedView(name: string): RecipeView | undefined {
  if (name.startsWith("agent-page.") && agentReads.has(name.slice("agent-page.".length)))
    return inView(agent, []);
  if (name.startsWith("subscriptions.")) return inView(subscriptions, []);
  if (/^receipts\.(?:busy|changed|huge|invalid|loading|offline|one)$/.test(name))
    return home(receipts);
  return undefined;
}

export function otherOverride(scenario: SimScenario): PhoneOverride | undefined {
  if (!scenario.id.startsWith("other.")) return undefined;
  const name = scenario.id.slice("other.".length);
  const view = views[name] ?? sharedView(name);
  const recipe = view && authoredRecipe(scenario, view);
  if (!recipe || "unavailable" in recipe) return recipe;
  const text = androidCopy[name];
  const needsScroll =
    name.startsWith("agent-page.") && agentReads.has(name.slice("agent-page.".length));
  if (!text && !needsScroll) return recipe;
  return {
    ...recipe,
    android: {
      witness: text ? { text, inViewport: true } : { ...recipe.witness, scroll: "down" },
      ...(scenario.rules?.length ? { ruleHits: scenario.rules.map(({ id }) => id) } : {}),
    },
  };
}
