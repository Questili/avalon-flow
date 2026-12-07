import { KinProjectPage } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle, SimRule } from "../../types.ts";
import { concerned, listReply } from "./deal-fixtures.ts";
import { readFailure, failureWords } from "./read-states.ts";
import { hold, ids, reply, scene, tap } from "./shared.ts";

const key = "P-1";
const name = "Clinic print sample campaign";
const scope = { campaign: key };
const open = { web: `clients?tab=projects&project=${key}` };
const steps = [tap("Results so far"), tap("Deals from them")];
const list = (...states: string[]) => ids("web.deals", ...states);
const projectPage = Schema.decodeUnknownSync(KinProjectPage);

function campaign(read: SimRule) {
  return async (sim: SimHandle) => {
    const project = projectPage(await sim.rpc("owner", "kin.work.project", { key }));
    const result = {
      ...project,
      project: { ...project.project, name, campaign: true },
      results: {
        prospects: 0,
        clients: 2,
        open: { count: 2, values: [] },
        won: { count: 0, values: [] },
        audience: 0,
      },
    } satisfies KinProjectPage;
    await sim.setRules([reply("kin.work.project", result, { key }), read]);
  };
}

export const loading = scene("campaign-deals-loading", {
  title: "Loading a campaign's counted deals",
  covers: list("dialog-2", "loading-state-tag-loading", "loading-kin-deals-refused-2"),
  open,
  steps: [...steps, { do: "wait", target: 'css=[role="dialog"] [data-slot="skeleton"]' }],
  setup: campaign(hold("kin.work.deals", scope)),
  settle: { text: 'css=[role="dialog"] [data-slot="skeleton"]' },
});

export const ready = scene("campaign-deals-ready", {
  title: "The deals counted by a campaign",
  covers: list("dialog-2"),
  open,
  steps,
  setup: campaign(listReply(concerned, scope)),
  settle: "Clinic welcome packs",
});

export function failed(failure: keyof typeof failureWords) {
  return scene(`campaign-deals-${failure}`, {
    title: `Campaign deals read ${failure}`,
    covers: list(`failed-kin-deals-loadfailed-3.${failure}`),
    open,
    steps,
    setup: campaign(readFailure("kin.work.deals", failure, scope)),
    webProof: {
      witness: [{ target: failureWords[failure], within: "role:dialog", scroll: true }],
      expectedRules: [readFailure("kin.work.deals", failure, scope).id],
    },
    settle: failureWords[failure],
  });
}
