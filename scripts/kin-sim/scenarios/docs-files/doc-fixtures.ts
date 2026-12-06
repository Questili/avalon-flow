import { KinDocDetail, KinDocsListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle } from "../../types.ts";
import { rule } from "./support.ts";

const decodeDetail = Schema.decodeUnknownSync(KinDocDetail);
const decodeList = Schema.decodeUnknownSync(KinDocsListResult);

export const BRIEF = "D-10";
export const BRIEF_TITLE = "Lumen Grove booking app: brief";
export const docPhone = "Docs → " + BRIEF_TITLE;
export const docWeb = "docs?doc=" + BRIEF;

export const readBrief = async (sim: SimHandle) =>
  decodeDetail(await sim.rpc("owner", "kin.docs.get", { key: BRIEF }));

export async function reviseBrief(sim: SimHandle) {
  const doc = await readBrief(sim);
  if (doc.latest.version >= 2) return;
  const scope = doc.outline.find((section) => section.id === "scope");
  if (scope === undefined) throw new Error("The lifecycle brief needs its Scope heading");
  await sim.agentSay({
    agent: "chief",
    person: "owner",
    say: "Update the clinic brief with the confirmed delivery scope.",
    calls: [
      {
        name: "doc_edit",
        arguments: {
          key: doc.key,
          summary: "Confirmed how patients choose reminders",
          sourceEventId: "$event",
          operations: [
            {
              op: "replace_section",
              section: scope.id,
              hash: scope.hash,
              text: "## Delivery scope\nPatients can opt in to email or SMS reminders from the staff view.",
            },
          ],
        },
      },
    ],
    reply: "I added the confirmed delivery scope.",
  });
  if ((await readBrief(sim)).latest.version < 2)
    throw new Error("The scripted agent did not write the revised brief");
}

export const pauseDocsRows = rule("kin.docs.subscribe", { kind: "hang" });
export const docsPage = {
  docs: [],
  total: 0,
  nextCursor: null,
  seq: 40,
  asOf: "2026-12-04T09:00:00.000Z",
};

export async function briefRows(sim: SimHandle) {
  const list = decodeList(await sim.rpc("owner", "kin.docs.list", { acceptSlimLatest: true }));
  const brief = list.docs.find(({ key }) => key === BRIEF);
  if (brief === undefined) throw new Error("The lifecycle seed needs the clinic brief in Docs");
  return { list, brief };
}

export async function briefDetailRule(sim: SimHandle, details: Partial<KinDocDetail>) {
  const doc = await readBrief(sim);
  return rule("kin.docs.get", { kind: "replace", value: { ...doc, ...details } }, { key: BRIEF });
}

export async function removedBriefRules(sim: SimHandle) {
  const { list, brief } = await briefRows(sim);
  const docs = list.docs.filter(({ key }) => key !== brief.key);
  return [
    pauseDocsRows,
    rule(
      "kin.docs.list",
      {
        kind: "replace",
        value: { ...list, docs, total: docs.length, nextCursor: null },
      },
      { archived: false, files: false },
    ),
    await briefDetailRule(sim, { archived: true, deletable: true }),
  ];
}

export const readersFixture = {
  readers: "draft",
  readersCan: ["draft", "owners", "team"],
  draftOf: { name: "Zoya" },
} as const satisfies Partial<KinDocDetail>;
