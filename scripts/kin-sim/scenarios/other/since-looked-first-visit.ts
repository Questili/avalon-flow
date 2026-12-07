import { otherWebProof } from "./proof-expectations.ts";
import { KinProjectPage } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { replace } from "./list-variants.ts";
import type { SimScenario } from "./types.local.ts";

const method = "kin.work.project";
const key = "P-1";
const codec = Schema.toCodecJson(KinProjectPage);
const decode = Schema.decodeUnknownSync(codec);
const encode = Schema.encodeSync(codec);

export default {
  id: "other.since-looked.first-visit",
  webProof: otherWebProof("other.since-looked.first-visit"),
  title: "Project: no since-you-looked line on the first visit",
  covers: ["web.since-you-looked-line.loading-view-null"],
  as: "owner",
  open: {
    web: `/kin/$environmentId/$orgId/clients?project=${key}`,
    phone: "Open Clients › Lumen Grove patient booking app",
  },
  async setup(sim) {
    const { sinceLooked: _summary, ...page } = decode(await sim.rpc("owner", method, { key }));
    const rule = replace(method, encode({ ...page, lookedAt: null }));
    await sim.setRules([{ ...rule, match: { method, payloadContains: { key } } }]);
  },
  settle: { text: "Lumen Grove patient booking app" },
} satisfies SimScenario;
