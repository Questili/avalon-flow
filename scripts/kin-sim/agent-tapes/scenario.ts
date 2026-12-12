// oxlint-disable effecttsgo/node-builtin-import -- resolves a checked-in fixture relative to the declaring module.
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import type { SimScenario, WebAnchor } from "../types.ts";
import { playbackRules, readTape } from "./record.ts";

type Options = Pick<SimScenario, "id" | "title" | "covers" | "rules" | "steps"> & {
  readonly witness: string | WebAnchor;
  readonly expectedRules?: ReadonlyArray<string>;
};

/** Web-only owner tape. Native/role fixtures must not inherit unproved web tape claims. */
export function hostedScenario(moduleUrl: string, id: string, options: Options): SimScenario {
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error("Invalid agent tape id");
  const tape = NodeURL.fileURLToPath(new URL(`./hosted/${id}.ndjson`, import.meta.url));
  const { agentTape } = readTape(tape).header;
  if (agentTape.source !== "hosted" || agentTape.prompt.id !== id)
    throw new Error("Scenario needs a hosted tape with matching provenance");
  const { expectedRules, witness, rules, ...scenario } = options;
  return {
    ...scenario,
    as: "owner",
    tape: NodePath.relative(NodePath.dirname(NodeURL.fileURLToPath(moduleUrl)), tape),
    open: { web: `/kin/{environmentId}/{orgId}/${agentTape.chatId}` },
    rules: [...playbackRules(agentTape.chatId), ...(rules ?? [])],
    settle: "idle",
    webProof: {
      witness: [typeof witness === "string" ? { target: witness, scroll: true } : witness],
      expectedRules: ["agent-tape-chat", ...(expectedRules ?? [])],
    },
  };
}
