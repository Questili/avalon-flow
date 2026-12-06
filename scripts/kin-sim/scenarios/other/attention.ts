import { otherWebProof } from "./proof-expectations.ts";
import { KinPulseEvent } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { replace } from "./list-variants.ts";
import { hang, readFault } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const title = "Winter catalogue deposit";
const open = {
  web: "/kin/$environmentId/$orgId/money?money=look",
  phone: "Open Money, then To look at",
};
const pulseCodec = Schema.toCodecJson(KinPulseEvent);
const decode = Schema.decodeUnknownSync(pulseCodec);
const encode = Schema.encodeSync(pulseCodec);
const method = "kin.pulse.subscribe";
const at = "2026-12-06T09:00:00.000Z";
const moneyFact = (index: number) =>
  ({
    sense: "invoice_overdue",
    family: "money",
    key: `invoice_overdue:INV-${index + 1}:simulator`,
    subject: {
      kind: "record",
      key: `INV-${index + 1}`,
      title:
        index === 0 ? title : `Winter catalogue print materials for partner studio ${index + 1}`,
    },
    scope: {},
    since: at,
    consequence: "The print workshop is still waiting on this deposit.",
    actor: { _tag: "owner" },
    sensitive: true,
    wake: "sweep",
    handled: null,
  }) as const;

function pulse(
  facts: ReadonlyArray<unknown>,
  options: { readonly scope?: unknown; readonly setAside?: ReadonlyArray<unknown> } = {},
) {
  const read = decode({
    _tag: "snapshot",
    hash: "fixture-attention",
    read: { asOf: at, total: facts.length, facts, setAside: options.setAside ?? [] },
  });
  return [
    replace("kin.refreshes.subscribe", { streams: ["pulse", "money"] }),
    {
      ...replace(method, encode(read)),
      match: {
        method,
        ...(options.scope === undefined ? {} : { payloadContains: { scope: options.scope } }),
      },
    },
  ];
}

const forMoney = (count: number) =>
  pulse(
    Array.from({ length: count }, (_, index) => moneyFact(index)),
    {
      scope: { family: "money" },
    },
  );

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
  webProof: otherWebProof("other.attention.got-it-pending"),
  title: "Needs attention: the last row hides while Got it is pending",
  covers: ["web.needs-attention-rows.empty-open-length-0-asides-length-0"],
  rules: [...forMoney(1), hang("kin.pulse.handle")],
  steps: [{ do: "tap", target: "I've got it" }],
  settle: { text: "To look at" },
} satisfies SimScenario;

export const attentionPickDay = {
  ...attentionMenu,
  id: "other.attention.pick-day",
  title: "Needs attention: pick when to revisit a record",
  covers: ["web.needs-attention-rows.dialog"],
  steps: [
    ...attentionMenu.steps,
    { do: "tap", target: "Later" },
    { do: "tap", target: "Pick a day" },
  ],
  settle: { text: `Set aside until: ${title}` },
} satisfies SimScenario;

const handled = {
  by: { _tag: "person", personId: "kin-default-owner" },
  at,
  until: null,
  note: null,
};
const aside = {
  record: { key: "INV-1", title },
  covers: "only",
  until: null,
  at,
  by: handled.by,
  onWordOf: null,
  mine: false,
  note: null,
  liftable: true,
  byYou: true,
  yourWord: false,
};
const handledProps = (count: number) =>
  pulse([
    moneyFact(0),
    ...Array.from({ length: count }, (_, i) => ({ ...moneyFact(i + 1), handled })),
  ]);
const asideProps = pulse([moneyFact(1), { ...moneyFact(0), handled, aside }], {
  setAside: [aside],
});

export const attentionHandledEmpty = {
  ...attentionCount(1),
  id: "other.attention.handled-empty",
  title: "Needs attention: the section has no Handled fold yet",
  covers: [
    "web.needs-attention-rows.empty-count-0",
    "web.needs-attention-rows.empty-props-lines-length-0",
  ],
} satisfies SimScenario;

export const attentionHandledOne = {
  ...attentionCount(1),
  id: "other.attention.handled-one",
  title: "Needs attention: one handled fact in the fold",
  covers: ["web.needs-attention-rows.empty-count-0.one", "web.needs-attention-rows.variant-open"],
  rules: handledProps(1),
  steps: [{ do: "tap", target: "Handled (1)" }],
  settle: { text: "Undo" },
} satisfies SimScenario;

export const attentionHandledHuge = {
  ...attentionHandledOne,
  id: "other.attention.handled-huge",
  title: "Needs attention: expand 150 handled facts",
  covers: ["web.needs-attention-rows.empty-count-0.huge"],
  rules: handledProps(150),
  steps: [{ do: "tap", target: "Handled (150)" }],
  settle: { text: "Winter catalogue print materials for partner studio 4" },
} satisfies SimScenario;

export const attentionUndoPending = {
  ...attentionHandledOne,
  id: "other.attention.undo-pending",
  title: "Needs attention: Undo still pending for a handled fact",
  covers: ["web.needs-attention-rows.pending-kin-attention-undo-2"],
  rules: [...attentionHandledOne.rules, hang("kin.pulse.handle")],
  steps: [...attentionHandledOne.steps, { do: "tap", target: "Undo" }],
} satisfies SimScenario;

export const attentionAsideLiftPending = {
  ...attentionUndoPending,
  id: "other.attention.aside-lift-pending",
  title: "Needs attention: lifting a set-aside invoice is pending",
  covers: [
    "web.needs-attention-rows.variant-row-liftable",
    "web.needs-attention-rows.pending-kin-attention-undo",
  ],
  rules: [...asideProps, hang("kin.pulse.aside")],
  settle: { text: "Set aside until lifted · by you" },
} satisfies SimScenario;

export const attentionRecordAside = {
  ...attentionAsideLiftPending,
  id: "other.attention.record-lift-pending",
  title: "Invoice: lifting its own set-aside state is pending",
  covers: [
    "web.needs-attention-rows.variant-row-liftable-2",
    "web.needs-attention-rows.pending-kin-attention-undo-3",
  ],
  open: {
    web: "/kin/$environmentId/$orgId/money?list=invoices&task=INV-1",
    phone: "Open Money, Invoices, then INV-1",
  },
  steps: [{ do: "tap", target: "Undo" }],
} satisfies SimScenario;

export const attentionGotItRefused = {
  ...attentionCount(1),
  id: "other.attention.got-it-refused",
  title: "Needs attention: the row returns when Got it is refused",
  covers: ["web.needs-attention-rows.variant-opens"],
  rules: [...forMoney(1), readFault("kin.pulse.handle", "refused")],
  steps: [{ do: "tap", target: "I've got it" }],
  settle: { text: "You cannot read this part of the studio." },
} satisfies SimScenario;

export const attentionOverflow = {
  ...attentionCount(1),
  id: "other.attention.more-money",
  title: "Needs attention: the overflow line links back to Money",
  covers: [
    "web.needs-attention-rows.empty-props-lines-length-0.one",
    "web.needs-attention-rows.empty-line-open-type-none.one",
  ],
  rules: pulse([
    moneyFact(0),
    {
      ...moneyFact(1),
      sense: "sense_overflow",
      key: "sense_overflow:money:simulator",
      subject: { kind: "overflow", key: "money", title: "12 invoices not listed here" },
    },
  ]),
  settle: { text: "12 invoices not listed here" },
} satisfies SimScenario;

const overflow = "12 more open project reminders are not listed.";
export const attentionWorkOverflow = {
  ...attentionOverflow,
  id: "other.attention.project-overflow",
  webProof: otherWebProof("other.attention.project-overflow"),
  title: "Project attention: overflow is a non-interactive line",
  covers: ["web.needs-attention-rows.empty-line-open-type-none"],
  open: {
    web: "/kin/$environmentId/$orgId/clients?project=P-1",
    phone: "Open Clients › Lumen Grove patient booking app › Needs attention",
  },
  rules: pulse([
    {
      ...moneyFact(0),
      sense: "entry_late",
      family: "work",
      sensitive: false,
      key: "entry_late:W-1:simulator",
      subject: { kind: "record", key: "W-1", title: "Confirm the proof delivery date" },
      scope: { projectKey: "P-1" },
      consequence: "The workshop needs the date before it can release the next print batch.",
    },
    {
      ...moneyFact(1),
      sense: "sense_overflow",
      family: "work",
      sensitive: false,
      key: "sense_overflow:work:simulator",
      subject: { kind: "overflow", key: "work", title: overflow },
      scope: { projectKey: "P-1" },
    },
  ]),
  settle: { text: overflow },
} satisfies SimScenario;
