import { KinProjectPage } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { replace } from "./list-variants.ts";
import { hang, readFault, webFaultText } from "./read-faults.ts";
import type { SimRule, SimScenario } from "./types.local.ts";

const project = "kin.work.project";
const contacts = "kin.work.contactList";
const exporting = "kin.work.exportContacts";
const codec = Schema.toCodecJson(KinProjectPage);
const decode = Schema.decodeUnknownSync(codec);
const encode = Schema.encodeSync(codec);
const title = "Winter print fair";
const audience = "print fair signups";
const open = {
  web: "/kin/$environmentId/$orgId/clients?project=P-1",
  phone: "Open Clients › Campaigns › Winter print fair › Results so far",
};

function withCampaign(audienceTag: string | null, rules: ReadonlyArray<SimRule>) {
  const setup: NonNullable<SimScenario["setup"]> = async (sim) => {
    const page = decode(await sim.rpc("owner", project, { key: "P-1" }));
    const rule = replace(
      project,
      encode({
        ...page,
        project: { ...page.project, name: title, campaign: true, audience: audienceTag },
        results: {
          prospects: 0,
          clients: 0,
          open: { count: 0, values: [] },
          won: { count: 0, values: [] },
          audience: 0,
        },
      }),
    );
    await sim.setRules([
      { ...rule, match: { method: project, payloadContains: { key: "P-1" } } },
      ...rules,
    ]);
  };
  return setup;
}

const results = [{ do: "tap", target: "Results so far" }] as const;
const list = [...results, { do: "tap", target: "People on its list" }] as const;
const readyList = replace(contacts, { title: audience, contacts: [], total: 0, details: true });
const scene = (id: string, title: string, covers: ReadonlyArray<string>, text: string) =>
  ({
    id: `other.marketing.${id}`,
    title: `Campaign results: ${title}`,
    covers: covers.map((part) => `web.came-from-marketing.${part}`),
    as: "owner",
    open,
    settle: { text },
  }) satisfies SimScenario;

export const marketingScenarios = [
  {
    ...scene(
      "no-audience",
      "not linked to an audience",
      ["loading-props-audience-null"],
      "Choose an audience tag to make its list.",
    ),
    setup: withCampaign(null, []),
    steps: results,
  },
  {
    ...scene("list", "opens an empty contact list", ["dialog"], "No one on this list yet."),
    setup: withCampaign(audience, [readyList]),
    steps: list,
  },
  {
    ...scene("list-loading", "waits for the contact list", ["loading-view-null"], "Loading…"),
    setup: withCampaign(audience, [hang(contacts)]),
    steps: list,
  },
  {
    ...scene(
      "list-failed",
      "cannot read the contact list",
      ["failed-asyncresult-isfailure-result"],
      webFaultText("refused", ""),
    ),
    setup: withCampaign(audience, [readFault(contacts, "refused")]),
    steps: list,
  },
  {
    ...scene("export-pending", "is exporting the contact list", ["pending"], "Exporting…"),
    setup: withCampaign(audience, [readyList, hang(exporting)]),
    steps: [...list, { do: "tap", target: "Export list" }],
  },
  {
    ...scene(
      "export-failed",
      "cannot export the contact list",
      [
        "failed-asyncresult-isfailure-result-squashatomcommandfailure",
        "variant-typeof-state-object",
      ],
      webFaultText("refused", ""),
    ),
    setup: withCampaign(audience, [readyList, readFault(exporting, "refused")]),
    steps: [...list, { do: "tap", target: "Export list" }],
  },
] satisfies ReadonlyArray<SimScenario>;
