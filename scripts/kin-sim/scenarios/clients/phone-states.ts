import { concerned, listReply } from "./deal-fixtures.ts";
import { changedWords, invalidWords, readFailure } from "./read-states.ts";
import { fail, hold, phoneClient, phoneDeals, phoneStages, scene } from "./shared.ts";

export const slowClients = scene("phone-clients-slow", {
  title: "The Clients place is waiting for its initial Work stream",
  covers: ["phone.place.clients.loading-slow"],
  open: { phone: "Home → Clients" },
  rules: [hold("kin.work.subscribe")],
  settle: { ms: 11_000 },
});

export const malformedClient = scene("phone-client-bad-link", {
  title: "A client link with an invalid client key",
  covers: ["phone.client.bad-link"],
  open: { phone: phoneClient.replace(/C-1$/, "missing-client") },
  settle: "This link doesn't name a client",
});

export const malformedDeal = scene("phone-deal-bad-link", {
  title: "A deal link with an invalid deal key",
  covers: ["phone.deal.bad-link"],
  open: { phone: "kin/:environmentId/:orgId/deals/missing-deal" },
  settle: "idle",
});

export const searchNone = scene("phone-deals-search-none", {
  title: "A search query that matches none of the deals on the phone",
  covers: ["phone.deals.search-none"],
  open: { phone: `${phoneDeals} → Search deals → type silver pencils` },
  rules: [listReply(concerned)],
  settle: "Nothing matches “silver pencils”",
});

const stageFailures = {
  offline: "Check your connection to the server and try again.",
  busy: "Avalon Flow isn't answering right now. Try again in a moment.",
  changed: changedWords,
  invalid: invalidWords,
} as const;

export function failedStage(failure: keyof typeof stageFailures) {
  return scene(`phone-stages-${failure}`, {
    title: `The legacy phone stages link has a ${failure} read`,
    covers: [`phone.deal-stages.stages-failed-${failure === "changed" ? "conflict" : failure}`],
    open: { phone: phoneStages },
    rules: [readFailure("kin.work.dealStages", failure)],
    settle: stageFailures[failure],
  });
}

export const refusedStages = scene("phone-stages-refused", {
  title: "The legacy stages link refuses its reader",
  covers: ["phone.deal-stages.refused"],
  open: { phone: phoneStages },
  as: "teammate",
  rules: [fail("kin.work.dealStages", "not_allowed", "You cannot read these stages.")],
  settle: "The owner and co-owners set the stages. Ask them to change one.",
});

export const duplicateStage = scene("phone-stages-invalid-edit", {
  title: "A duplicate stage name is invalid before save",
  covers: ["phone.deal-stages.invalid"],
  open: { phone: `${phoneStages} → Edit In talks → rename to New → Save stages` },
  settle: "idle",
});
