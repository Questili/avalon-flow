import { KinRecordId, type KinContact, type KinWatch } from "@t3tools/contracts";
import type { SimRule } from "../../types.ts";
import {
  clientFixture,
  clientKey,
  clientName,
  loggedTouch,
  withTouches,
} from "./client-fixtures.ts";
import { client, date } from "./deal-fixtures.ts";
import {
  clientRoute,
  fail,
  hold,
  noAnswer,
  phoneClient,
  reply,
  scene,
  scrollTo,
  tap,
} from "./shared.ts";

const open = { web: clientRoute, phone: phoneClient };
const scope = { key: clientKey };
const callName = "Nina Bell";
const historyOpen = { web: clientRoute, phone: `${phoneClient} → History` };
const history = [tap('role=button[name="History"]')];
const work = "kin.work.party";

function readState(id: string, title: string, phoneState: string, rule: SimRule, settle: string) {
  return scene(`client-${id}`, {
    title,
    covers: [`phone.client.${phoneState}`],
    open,
    rules: [rule],
    settle,
  });
}

export const loading = readState(
  "loading",
  "Loading the client page",
  "loading",
  hold(work, scope),
  "Loading client",
);
export const failed = readState(
  "failed",
  "A client read gets no answer",
  "failed",
  noAnswer(work, scope),
  "Couldn't load this client. Check your connection to the server and try again.",
);
export const gone = readState(
  "gone",
  "A previously valid client link is gone",
  "gone-after-load",
  fail(work, "not_found", "This client is gone.", scope),
  "This client doesn't exist or isn't shared with you.",
);
export const refused = readState(
  "refused",
  "A private client read is refused",
  "refused",
  fail(work, "not_allowed", "This client is private.", scope),
  "This client doesn't exist or isn't shared with you.",
);

export const ownerActions = scene("client-owner-actions", {
  title: "The client actions available to the owner",
  covers: ["phone.client.actions-owner"],
  open: { web: clientRoute, phone: `${phoneClient} → More actions` },
  steps: [tap('role=button[name="More"]')],
  settle: "New invoice",
});

export const readOnly = scene("client-teammate-read-only", {
  title: "A teammate can view the client without editing it",
  covers: ["phone.client.read-only"],
  as: "teammate",
  open,
  settle: `role=heading[name="${clientName}"]`,
});

export const nextEmpty = scene("client-next-empty", {
  title: "A client with nothing next",
  covers: ["phone.client.next-empty"],
  open,
  setup: clientFixture((page) => ({ ...page, weOwe: { records: [], total: 0 } })),
  settle: "No next step",
});

export const projectsEmpty = scene("client-projects-empty", {
  title: "A client with no projects",
  covers: ["phone.client.projects-empty"],
  open,
  setup: clientFixture((page) => ({ ...page, projects: [] })),
  steps: [scrollTo("No projects for them yet.")],
  settle: "No projects for them yet.",
});

export const seeded = scene("client-next-and-projects", {
  title: "A client with next work and an active project",
  covers: ["phone.client.next", "phone.client.projects"],
  open,
  steps: [scrollTo("role=button[name=/^Lumen Grove patient booking app\\. At risk/]")],
  settle: "role=button[name=/^Lumen Grove patient booking app\\. At risk/]",
});

const contact = {
  recordId: KinRecordId.make("sim-nina-bell"),
  key: "CT-501",
  party: client,
  name: callName,
  role: "Clinic operations",
  email: "nina@example.test",
  phone: null,
  emails: ["nina@example.test"],
  phones: [],
  tags: ["Print review"],
  notes: "Prefers the afternoon delivery.",
  active: true,
  sensitive: false,
  sensitiveFields: [],
  rev: 1,
  updatedAt: date,
} satisfies KinContact;

export const contacts = scene("client-contacts", {
  title: "The contact sheet with an operations contact",
  covers: ["phone.client.contacts"],
  open: { web: clientRoute, phone: `${phoneClient} → Contacts` },
  setup: clientFixture((page) => ({ ...page, contacts: [contact] })),
  steps: [tap("role=button[name=/^Contacts ./]")],
  settle: callName,
});

export const credit = scene("client-credit", {
  title: "Unapplied credit on the client page",
  covers: ["phone.client.credit"],
  open,
  setup: clientFixture((page) => ({
    ...page,
    credit: [
      { key: "RCT-501", amount: { currency: "INR", minor: 280_000 }, receivedOn: "2026-11-15" },
    ],
  })),
  steps: [scrollTo("₹2,800.00 from 15 Nov")],
  settle: "₹2,800.00 from 15 Nov",
});

export const tags = scene("client-tags", {
  title: "Tags on a client",
  covers: ["phone.client.tags"],
  open,
  setup: clientFixture((page) => ({
    ...page,
    party: { ...page.party, tags: ["Embossed cover", "Printed samples"] },
  })),
  steps: [tap("role=button[name=/^Details Address/]"), scrollTo("Printed samples")],
  settle: "Printed samples",
});

const watch = {
  watchId: "sim-print-samples",
  kind: "asked",
  about: "an answer on the printed samples",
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
  source: "Client call",
  closesWhen: "The clinic signs off on the new cover.",
  recordKey: clientKey,
  agentId: null,
  agentName: null,
  latestBy: null,
  setAfterOutside: false,
  createdAt: date,
} satisfies KinWatch;

export const watching = scene("client-watch", {
  title: "A watch for a reply on the client's print samples",
  covers: ["phone.client.watch"],
  open,
  rules: [reply("kin.watches.list", { watches: [watch] }, { recordKey: clientKey })],
  settle: "Avalon Flow is watching: an answer on the printed samples",
});

export const historyLoading = scene("client-history-loading", {
  title: "Loading the client's history",
  covers: ["phone.client.history-loading"],
  open: historyOpen,
  steps: history,
  rules: [hold("kin.work.history", scope)],
  settle: "Loading history",
});

export const historyEmpty = scene("client-history-empty", {
  title: "A client without history",
  covers: ["phone.client.history-empty"],
  open: historyOpen,
  steps: history,
  rules: [reply("kin.work.history", { items: [], nextCursor: null, seq: 100 }, scope)],
  settle: "Nothing has happened yet.",
});

export const historyMany = scene("client-history-many", {
  title: "A client's history of work and project changes",
  covers: ["phone.client.history"],
  open: historyOpen,
  steps: history,
  settle: "role=button[name=/Booking flow ready/]",
});

export const removeRefused = scene("phone-client-remove-refused", {
  title: "The phone refuses removal of a logged contact",
  covers: ["phone.client.refused-notice"],
  open: { phone: `${phoneClient} → Last contact → Call → Remove` },
  setup: withTouches(
    [loggedTouch()],
    fail(
      "kin.work.removeTouch",
      "not_allowed",
      "Only the person who logged this contact can remove it.",
    ),
  ),
  settle: "Only the person who logged this contact can remove it.",
});
