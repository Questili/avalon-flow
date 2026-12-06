import { KinRecommendationsResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { replace } from "./list-variants.ts";
import { hang, readFault } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const method = "kin.recommendations.list";
const ask = "kin.recommendations.askAgain";
const open = {
  web: "/kin?settings=recommendations",
  phone: "Open Settings, then Recommendations",
};
const decode = Schema.decodeUnknownSync(Schema.toCodecJson(KinRecommendationsResult));
const listed = replace(
  method,
  decode({
    rows: [
      {
        recId: "sim-catalogue-recommendation",
        rule: "raised_daily_limit",
        noticed: "The print handoff stopped twice at the daily limit.",
        outcome: "Set aside on Dec 1",
        postedAt: "2026-12-01T09:00:00.000Z",
        decidedAt: "2026-12-01T10:00:00.000Z",
        action: { kind: "ask_again", label: "Ask again" },
      },
    ],
  }),
);

export const recommendationsLoading = {
  id: "other.recommendations.loading",
  title: "Recommendations: waiting for the first read",
  covers: ["web.recommendations.loading-rows-null"],
  as: "co-owner",
  open,
  rules: [hang(method)],
  settle: { text: "Loading…" },
} satisfies SimScenario;

export const recommendationsFailed = {
  ...recommendationsLoading,
  id: "other.recommendations.failed",
  title: "Recommendations: the first read failed",
  covers: ["web.recommendations.failed-asyncresult-isfailure-result"],
  rules: [readFault(method, "busy")],
  settle: { text: "Couldn't load Avalon Flow's recommendations." },
} satisfies SimScenario;

export const recommendationAskPending = {
  ...recommendationsLoading,
  id: "other.recommendations.ask-pending",
  title: "Recommendations: Ask again has not answered",
  covers: ["web.recommendations.pending", "web.recommendations.variant-action-kind-ask-again"],
  rules: [listed, hang(ask)],
  steps: [{ do: "tap", target: "Ask again" }],
  settle: { text: "Ask again" },
} satisfies SimScenario;
