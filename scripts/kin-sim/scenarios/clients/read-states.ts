import {
  dealRoute,
  dealsRoute,
  fail,
  hold,
  ids,
  noAnswer,
  phoneDeal,
  phoneDeals,
  phoneStages,
  scene,
  stagesRoute,
} from "./shared.ts";

type Read = "deal" | "deals";
type Failure = "offline" | "busy" | "changed" | "invalid";

const reads = {
  deal: {
    id: "deal-page",
    open: { web: dealRoute, phone: phoneDeal },
    loading: "Loading deal",
    gone: "This deal is gone, or no longer yours to see.",
    notice: "notice-kin-deals-title",
    loadingIds: ["loading-state-tag-loading", "loading-kin-deals-title"],
    phone: "phone.deal",
    failurePrefix: "deal-failed",
  },
  deals: {
    id: "deals",
    open: { web: dealsRoute, phone: phoneDeals },
    loading: "Loading Deals",
    gone: "Deals aren't yours to see",
    notice: "notice-kin-deals-refused",
    loadingIds: ["loading"],
    phone: "phone.deals",
    failurePrefix: "list-failed",
  },
} as const;

export function readLoading(kind: Read) {
  const target = reads[kind];
  return scene(`${target.id}-loading`, {
    title: `Loading ${kind === "deal" ? "a deal" : "Deals"}`,
    covers: [...ids(`web.${target.id}`, ...target.loadingIds), `${target.phone}.loading`],
    open: target.open,
    rules: [hold(`kin.work.${kind}`)],
    settle: target.loading,
  });
}

export function readNotice(kind: Read, reason: "not_allowed" | "not_found") {
  const target = reads[kind];
  return scene(`${target.id}-${reason === "not_allowed" ? "refused" : "gone"}`, {
    title: `Unavailable ${kind === "deal" ? "deal page" : "Deals list"} (${reason === "not_allowed" ? "refused" : "missing"})`,
    covers: [
      ...ids(
        `web.${target.id}`,
        target.notice,
        ...(kind === "deals" ? ["failed-notread-null-state-tag-failed"] : []),
      ),
      ...(kind === "deal" ? ["phone.deal.gone"] : ["phone.deals.not-read"]),
    ],
    open: target.open,
    rules: [fail(`kin.work.${kind}`, reason, "This deal is not available.")],
    settle: target.gone,
  });
}

export const invalidWords = "This deal filter is no longer valid.";
export const changedWords =
  "This changed while you were looking at it. Here is the latest, so check it and try again.";

export function readFailure(method: string, failure: Failure, match?: unknown) {
  switch (failure) {
    case "offline":
      return noAnswer(method, match);
    case "busy":
      return fail(method, "unavailable", "The deal service is busy.", match);
    case "changed":
      return fail(method, "conflict", "The deal changed since it was read.", match);
    case "invalid":
      return fail(method, "invalid_state", invalidWords, match);
  }
}

export const failureWords = {
  offline: "Deals didn't load.. Check your connection to the server and try again.",
  busy: "Deals didn't load.. Avalon Flow isn't answering right now. Try again in a moment.",
  changed: changedWords,
  invalid: invalidWords,
} as const;

export function webFailureWitness(failure: Failure) {
  const message = failureWords[failure];
  const qualifier = message.includes(".. ") ? message.split(".. ")[1] : undefined;
  return [
    {
      target: qualifier
        ? `css=[role="alert"]:has-text("Deals didn't load"):has-text(${JSON.stringify(qualifier)})`
        : message,
      scroll: true,
    },
  ];
}

export function failedRead(kind: Read, failure: Failure) {
  const target = reads[kind];
  return scene(`${target.id}-${failure}`, {
    title: `${kind === "deal" ? "Deal page" : "Deals list"} read ${failure}`,
    covers: [
      `web.${target.id}.failed-kin-deals-loadfailed.${failure}`,
      `${target.phone}.${target.failurePrefix}-${failure === "changed" ? "conflict" : failure}`,
    ],
    open: target.open,
    rules: [readFailure(`kin.work.${kind}`, failure)],
    settle: failureWords[failure],
    webProof: { witness: webFailureWitness(failure) },
  });
}

export const stagesLoading = scene("stages-loading", {
  title: "Deal stages still loading in settings",
  covers: ["web.settings-deals-stages.loading-state-tag-loading", "phone.deal-stages.loading"],
  open: { web: stagesRoute, phone: phoneStages },
  rules: [hold("kin.work.dealStages")],
  settle: "Loading…",
});
