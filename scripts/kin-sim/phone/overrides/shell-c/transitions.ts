import { KinAccessMeResult, KinRecordDetail, KinRefreshes, KinWorkEvent } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle, SimRule } from "../../../types.ts";
import type { PhoneOverride } from "../chat-shell.ts";
import { at, org, reject, returnValue, tap, wait } from "./recipe.ts";

const accessMethod = "kin.access.me";
const refreshMethod = "kin.refreshes.subscribe";
const workGet = "kin.work.get";
const workLive = "kin.work.subscribe";
const access = Schema.decodeUnknownSync(KinAccessMeResult);
const refresh = Schema.decodeUnknownSync(Schema.Array(KinRefreshes));
const record = Schema.decodeUnknownSync(KinRecordDetail);
const workEvent = Schema.decodeUnknownSync(KinWorkEvent);

async function inject(sim: SimHandle, method: string, frame: unknown) {
  if (!(await sim.inject(method, frame)))
    throw new Error("No live phone subscription for " + method);
}

const changeAccess =
  (
    person: "owner" | "meera",
    topic: "people" | "shell",
    change: (held: ReturnType<typeof access>) => unknown,
  ) =>
  async (sim: SimHandle) => {
    const current = access(await sim.rpc(person, accessMethod));
    const [version] = refresh(await sim.rpc(person, refreshMethod));
    if (!version) throw new Error("No live revision to advance");
    await sim.addRule(returnValue(accessMethod, change(current)));
    await inject(sim, refreshMethod, { ...version, [topic]: (version[topic] ?? 0) + 1 });
  };

const demote = changeAccess("meera", "people", (current) => ({ ...current, access: "member" }));
const invoiceKey = "INV-1";
const invoice = org + "/work/" + invoiceKey;
const payment = [wait("Record payment"), tap("Record payment"), wait("Amount received")];

const changeInvoice = (reason: "removed" | "no-balance") => async (sim: SimHandle) => {
  const current = record(await sim.rpc("owner", workGet, { key: invoiceKey }));
  if (current.seq === undefined)
    throw new Error("The fixture invoice is missing its Work sequence");
  const { balance: _balance, received: _received, ...withoutBalance } = current;
  const response: SimRule =
    reason === "removed"
      ? reject(workGet, "not_found", "The invoice was removed.")
      : returnValue(workGet, withoutBalance);
  const seq = current.seq + 1;
  await sim.addRule({
    ...response,
    match: { method: workGet, payloadContains: { key: invoiceKey } },
  });
  await inject(
    sim,
    workLive,
    workEvent({
      _tag: "changed",
      key: invoiceKey,
      list: "invoices",
      seq,
    }),
  );
};

export const transitionRecipes: Readonly<Record<string, PhoneOverride>> = {
  "home.welcome-first-run": at(
    "kin",
    "I have a join link",
    { withoutPairing: true },
    { type: "Button" },
  ),
  "home.dock-cached-cold-start": at(
    "kin",
    "Tasks",
    {},
    {
      inViewport: false,
      alongside: [{ text: "Offline.", inViewport: true }],
    },
  ),
  "home.dock-place-taken-away": at(
    "kin",
    "Settings",
    {
      steps: [wait("Money"), tap("Money"), wait("In the bank")],
      afterSteps: changeAccess("owner", "shell", (current) => {
        if (!current.shell) throw new Error("The fixture must have its Sections");
        return {
          ...current,
          shell: {
            rev: current.shell.rev + 1,
            sections: [
              { id: "money", on: false, dock: false },
              ...current.shell.sections.filter(({ id }) => id !== "money"),
            ],
          },
        };
      }),
      ruleHits: ["shell-c:kin.access.me:replace"],
    },
    { absentText: "In the bank", alongside: [{ id: "workspace-tab-tasks" }] },
  ),
  "invite.gate-refused": at(
    org + "/team",
    "The team is managed by the person who runs this workspace.",
    {
      as: "co-owner",
      steps: [wait("Add teammate"), tap("Add teammate"), wait("This is how they appear in chats.")],
      afterSteps: demote,
      ruleHits: ["shell-c:kin.access.me:replace"],
    },
  ),
  "payment.gate-refused": at(
    invoice,
    "Lists and money are kept by whoever runs this Avalon Flow.",
    {
      as: "co-owner",
      steps: payment,
      afterSteps: demote,
      ruleHits: ["shell-c:kin.access.me:replace"],
    },
  ),
  "payment.gone-after-load": at(invoice, "Open its list to see what there is now.", {
    steps: payment,
    afterSteps: changeInvoice("removed"),
    ruleHits: ["shell-c:kin.work.get:fail"],
  }),
  "payment.nothing-to-receive": at(invoice, "This entry doesn't take payments.", {
    steps: payment,
    afterSteps: changeInvoice("no-balance"),
    ruleHits: ["shell-c:kin.work.get:replace"],
  }),
  "payment.loading": {
    unavailable:
      "The payment sheet has no link and is opened only by a ready entry that has already read the same cached workItem atom. The initial-spinner guard has no independent route to cold-start.",
  },
  "subscriptions.read-only": {
    unavailable:
      "This state needs a device grant that still permits subscription reads while hiding work.update. The available paired owner-level fixture grants both; a simulated write refusal is a different state.",
  },
  "waiting-ask.cant-act": {
    unavailable:
      "This state needs a paired device that can read Waiting but does not have the widgets.act grant. Every available chat fixture grants the action; a shaped RPC refusal would leave the button visible.",
  },
  "waiting.stale-disconnected": {
    unavailable:
      "KinInboxNotice deliberately returns no notice while disconnected, not offline, and idle. The cached rows then look identical to a live list, so there is no visible state-specific witness.",
  },
  "this-phone.connecting": at(
    "settings/kin",
    "Connecting…",
    {
      steps: [
        { do: "scroll", target: 'text="This phone"' },
        { do: "tap", target: 'text="This phone"' },
        wait("Connected"),
      ],
      afterSteps: (sim) => sim.drop(),
      settle: { ms: 0 },
    },
    { type: "StaticText" },
  ),
};

export const disconnect = async (sim: SimHandle) => {
  await sim.offline(120_000);
  await sim.drop();
};
