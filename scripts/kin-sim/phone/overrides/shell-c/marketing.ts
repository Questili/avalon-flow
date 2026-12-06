import { KinProjectPage } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle, SimRule } from "../../../types.ts";
import type { PhoneOverride } from "../chat-shell.ts";
import { at, failures, hold, org, returnValue, rule, tap, wait } from "./recipe.ts";

const projectKey = "P-1";
const projectMethod = "kin.work.project";
const contacts = "kin.work.contactList";
const deals = "kin.work.deals";
const exportContacts = "kin.work.exportContacts";
const decode = Schema.decodeUnknownSync(KinProjectPage);
const project = org + "/projects/" + projectKey;
const client = org + "/clients/C-1";
const results = "Results so far. 2 prospects · 3 clients · 4 deals · 1 won · 2 contacts";
const resultsSteps = [wait("Results so far"), tap(results)];
const dealSteps = [...resultsSteps, tap("Deals from them")];
const audienceSteps = [...resultsSteps, tap("People on its list")];
const noContacts = returnValue(contacts, { contacts: [], total: 0, details: true });

function campaign(...controls: ReadonlyArray<SimRule>) {
  return {
    rules: null,
    setup: async (sim: SimHandle) => {
      const current = decode(await sim.rpc("owner", projectMethod, { key: projectKey }));
      await sim.setRules([
        returnValue(projectMethod, {
          ...current,
          project: { ...current.project, campaign: true, audience: "proof-event" },
          results: {
            prospects: 2,
            clients: 3,
            open: { count: 4, values: [] },
            won: { count: 1, values: [] },
            audience: 2,
          },
        }),
        ...controls,
      ]);
    },
  };
}

export const marketingRecipes: Readonly<Record<string, PhoneOverride>> = {
  ...Object.fromEntries(
    (["offline", "busy", "device-refused", "not-allowed"] as const).map((name) => {
      const [failure, witness] = failures[name];
      return [
        "marketing-list.deals-failed-" + name,
        at(
          project,
          name === "not-allowed" || name === "device-refused"
            ? "They're for the owner, co-owners and teammates with Clients on."
            : witness,
          { ...campaign(failure(deals)), steps: dealSteps },
        ),
      ];
    }),
  ),
  "marketing.campaign": at(project, "4 deals · 1 won", campaign()),
  "marketing.export": at(project, "Export list", {
    ...campaign(noContacts),
    steps: audienceSteps,
  }),
  "marketing.tags": at(client, "Add a tag", {
    steps: [tap("Add"), tap("Add contact")],
  }),
  "marketing.came-from": at(client, "Or type where they came from", {
    steps: [tap("More"), tap("Edit")],
  }),
  "marketing-list.bad-link": {
    unavailable:
      "KinMarketingList is an internal sheet; its caller always supplies validated project or client inputs.",
  },
  "marketing-list.empty-source": {
    unavailable:
      "Every caller supplies a tag, campaign, client or came-from filter. An empty-source route has no inbound link.",
  },
  "marketing-list.none": at(project, "No one on this list yet.", {
    ...campaign(noContacts),
    steps: audienceSteps,
  }),
  "marketing-list.deals-loading": at(
    project,
    "In progress",
    {
      ...campaign(hold(deals)),
      steps: dealSteps,
    },
    { type: "ProgressIndicator" },
  ),
  "marketing-list.loading": at(
    project,
    "In progress",
    {
      ...campaign(hold(contacts)),
      steps: audienceSteps,
    },
    { type: "ProgressIndicator" },
  ),
  "marketing-list.refused": at(project, "Deals aren't yours to see", {
    ...campaign(failures["not-allowed"][0](deals)),
    steps: dealSteps,
  }),
  "marketing-list.export-loading": at(project, "Exporting…", {
    ...campaign(noContacts, hold(exportContacts)),
    steps: [...audienceSteps, wait("Export list"), tap("Export list")],
  }),
  "marketing-list.export-none": {
    unavailable:
      "The host exports a header-only CSV for zero contacts; the current client uses the same native share sheet, not a distinct nothing-to-export state.",
  },
  "marketing.older-host.none": at(client, "Or type where they came from", {
    rules: [
      rule("kin.work.marketing", {
        kind: "defect",
        message: "Unknown request tag: kin.work.marketing",
      }),
    ],
    steps: [tap("More"), tap("Edit")],
  }),
};
