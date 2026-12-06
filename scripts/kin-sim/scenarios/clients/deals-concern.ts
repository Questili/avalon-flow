import { concerned, listReply } from "./deal-fixtures.ts";
import { failureWords, readFailure, webFailureWitness } from "./read-states.ts";
import {
  concern,
  dealsRoute,
  fail,
  hold,
  ids,
  phoneConcern,
  phoneDeals,
  scene,
  tap,
} from "./shared.ts";

const triggerName = `Deals that raised ${concern}: 2 deals, 2 open · 0 won · 0 lost`;
const open = { web: dealsRoute, phone: phoneConcern };
const steps = [tap(triggerName)];
const list = (...states: string[]) => ids("web.deals", ...states);

export const summary = scene("deals-concerns", {
  title: "What we hear across two deals",
  covers: [...list("empty-rows-length-0.one"), "phone.deals.concerns"],
  open: { web: dealsRoute, phone: phoneDeals },
  rules: [listReply(concerned)],
  settle: "What we hear",
});

export const loading = scene("deals-concern-loading", {
  title: "Loading the deals that raised a concern",
  covers: [
    ...list("dialog-kin-deals-raisedby", "loading-kin-deals-refused"),
    "phone.deals-concern.loading",
  ],
  open,
  steps,
  rules: [hold("kin.work.deals", { concern }), listReply(concerned)],
  settle: `Loading Deals that raised ${concern}`,
});

export const ready = scene("deals-concern-ready", {
  title: "Two deals that raised a concern",
  covers: [
    ...list("dialog-kin-deals-raisedby", "variant-state-tag-ready", "badge-outline"),
    "phone.deals-concern.many",
  ],
  open,
  steps,
  rules: [listReply(concerned)],
  settle: "role=dialog >> role=button[name=/^Clinic welcome packs/]",
  webProof: {
    witness: [{ target: 'css=button:has-text("Clinic welcome packs")', within: "role:dialog" }],
  },
});

export const refused = scene("deals-concern-refused", {
  title: "The concern is counted but its deals are refused",
  covers: [...list("notice-kin-deals-refused-2"), "phone.deals-concern.refused"],
  open,
  steps,
  rules: [
    fail("kin.work.deals", "not_allowed", "The deals for this concern are private.", { concern }),
    listReply(concerned),
  ],
  settle: "Deals aren't yours to see",
});

export function failed(failure: keyof typeof failureWords) {
  return scene(`deals-concern-${failure}`, {
    title: `Concern deals read ${failure}`,
    covers: [
      ...list(`failed-kin-deals-loadfailed-2.${failure}`),
      `phone.deals-concern.deals-failed-${failure === "changed" ? "conflict" : failure}`,
    ],
    open,
    steps,
    rules: [readFailure("kin.work.deals", failure, { concern }), listReply(concerned)],
    settle: failureWords[failure],
    webProof: { witness: webFailureWitness(failure) },
  });
}
