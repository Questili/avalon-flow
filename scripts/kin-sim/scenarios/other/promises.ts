import { KinPartyPage, KinRecord } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { replace } from "./list-variants.ts";
import type { SimScenario } from "./types.local.ts";

const key = "C-1";
const party = "kin.work.party";
const codec = Schema.toCodecJson(KinPartyPage);
const decodeParty = Schema.decodeUnknownSync(codec);
const encodeParty = Schema.encodeSync(codec);
const decodeRecord = Schema.decodeUnknownSync(Schema.toCodecJson(KinRecord));
const title = "Send the next print proof";
const note = "Promised at the winter print fair";

function promise(withNote: boolean) {
  const setup: NonNullable<SimScenario["setup"]> = async (sim) => {
    const record = decodeRecord(await sim.rpc("owner", "kin.work.get", { key: "W-1" }));
    const page = decodeParty(await sim.rpc("owner", party, { key }));
    const rule = replace(
      party,
      encodeParty({
        ...page,
        weOwe: {
          ...page.weOwe,
          total: 1,
          records: [
            {
              ...record,
              title,
              category: "obligation",
              ...(withNote ? { from: { kind: "note", note } } : {}),
            },
          ],
        },
      }),
    );
    await sim.setRules([{ ...rule, match: { method: party, payloadContains: { key } } }]);
  };
  return setup;
}

const open = {
  web: `/kin/$environmentId/$orgId/clients?client=${key}`,
  phone: "Open the Lumen Grove Clinics client and look at Promises",
};

export const promiseWithoutSource = {
  id: "other.promises.no-source",
  title: "Client promise: no provenance was supplied",
  covers: ["web.promises.loading-promise-null-promise-from-null"],
  as: "owner",
  open,
  setup: promise(false),
  settle: { text: title },
} satisfies SimScenario;

export const promiseWithNote = {
  ...promiseWithoutSource,
  id: "other.promises.note-source",
  title: "Client promise: its provenance is plain words, not a link",
  covers: ["web.promises.loading-open-null"],
  setup: promise(true),
  settle: { text: note },
} satisfies SimScenario;
