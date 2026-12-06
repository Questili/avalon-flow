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
type Failure = "offline" | "busy";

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
    ...(reason === "not_found"
      ? {
          open: {
            web: dealRoute.replace("DL-501", "DL-99999"),
            phone: phoneDeal.replace("DL-501", "DL-99999"),
          },
        }
      : {
          rules: [
            fail(
              `kin.work.${kind}`,
              reason,
              "Deals are for the owner, co-owners and teammates with Clients on.",
            ),
          ],
        }),
    settle: target.gone,
  });
}

export function readFailure(method: string, failure: Failure, match?: unknown) {
  switch (failure) {
    case "offline":
      return noAnswer(method, match);
    case "busy":
      return fail(method, "unavailable", "Avalon Flow is unavailable.", match);
  }
}

export const failureWords = {
  offline: "contains:Check your connection to the server and try again.",
  busy: "contains:Avalon Flow isn't answering right now. Try again in a moment.",
} as const;

export function failedRead(kind: Read, failure: Failure) {
  const target = reads[kind];
  return scene(`${target.id}-${failure}`, {
    title: `${kind === "deal" ? "Deal page" : "Deals list"} read ${failure}`,
    covers: [
      `web.${target.id}.failed-kin-deals-loadfailed.${failure}`,
      `${target.phone}.${target.failurePrefix}-${failure}`,
    ],
    open: target.open,
    rules: [readFailure(`kin.work.${kind}`, failure)],
    settle: failureWords[failure],
    webProof: {
      witness: [{ target: failureWords[failure], scroll: true }, { target: "button:Try again" }],
      expectedRules: [readFailure(`kin.work.${kind}`, failure).id],
    },
  });
}

export const stagesLoading = scene("stages-loading", {
  title: "Deal stages still loading in settings",
  covers: ["web.settings-deals-stages.loading-state-tag-loading", "phone.deal-stages.loading"],
  open: { web: stagesRoute, phone: phoneStages },
  rules: [hold("kin.work.dealStages")],
  settle: "Loading…",
});
