import { KinPulseEvent } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { replace } from "./list-variants.ts";
import { hang } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const title = "Winter catalogue deposit";
const open = {
  web: "/kin/$environmentId/$orgId/money?money=look",
  phone: "Open Money, then To look at",
};
const decode = Schema.decodeUnknownSync(Schema.toCodecJson(KinPulseEvent));
const method = "kin.pulse.subscribe";
const at = "2026-12-06T09:00:00.000Z";
function forMoney(count: number) {
  const read = decode({
    _tag: "snapshot",
    hash: `fixture-money-attention-${count}`,
    read: {
      asOf: at,
      total: count,
      facts: Array.from({ length: count }, (_, index) => ({
        sense: "invoice_overdue",
        family: "money",
        key: `invoice_overdue:INV-${index + 1}:simulator`,
        subject: {
          kind: "record",
          key: `INV-${index + 1}`,
          title:
            index === 0
              ? title
              : `Winter catalogue print materials for partner studio ${index + 1}`,
        },
        scope: {},
        since: at,
        consequence: "The print workshop is still waiting on this deposit.",
        actor: { _tag: "owner" },
        sensitive: true,
        wake: "sweep",
        handled: null,
      })),
    },
  });
  return [
    replace("kin.refreshes.subscribe", { streams: ["pulse", "money"] }),
    {
      ...replace(method, read),
      match: { method, payloadContains: { scope: { family: "money" } } },
    },
  ];
}
export function attentionCount(count: 0 | 1 | 150): SimScenario {
  const kind = count === 0 ? "empty" : count === 1 ? "one" : "huge";
  return {
    id: `other.attention.${kind}`,
    title: `Money: ${count} open facts in Needs attention`,
    covers: [
      `web.needs-attention-rows.empty-open-length-0-asides-length-0${count === 0 ? "" : "." + kind}`,
      ...(count === 1
        ? [
            "web.needs-attention-rows.variant-opens",
            "web.needs-attention-rows.loading-row-whatsnext-null",
          ]
        : []),
    ],
    as: "owner",
    open,
    rules: forMoney(count),
    settle: { text: count === 0 ? "To look at" : title },
  };
}

export const attentionMenu = {
  ...attentionCount(1),
  id: "other.attention.menu",
  title: "Needs attention: Later and Not needed actions",
  covers: ["web.needs-attention-rows.menu"],
  steps: [{ do: "tap", target: `Later or not needed for ${title}` }],
  settle: { text: "Not needed" },
} satisfies SimScenario;

export const attentionPending = {
  ...attentionCount(1),
  id: "other.attention.got-it-pending",
  title: "Needs attention: the last row hides while Got it is pending",
  covers: ["web.needs-attention-rows.empty-open-length-0-asides-length-0"],
  rules: [...forMoney(1), hang("kin.pulse.handle")],
  steps: [{ do: "tap", target: "I've got it" }],
  settle: { text: "To look at" },
} satisfies SimScenario;
