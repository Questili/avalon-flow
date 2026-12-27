import { isCore } from "../../../apps/server/src/avalon/lead/toolCatalog.ts";
import { TOOL_CALL, TOOL_SEARCH } from "../../../apps/server/src/mcp/McpToolExposure.ts";
import {
  runs,
  type LiveSpec,
  type SeatScenario,
  type ToolProbe,
  type Verdict,
} from "../scenario.ts";

export function probe(
  name: string,
  args: Record<string, unknown> = {},
  verdict: Verdict = runs(),
  extra: Partial<Pick<ToolProbe, "expectSecretAbsent" | "midTurn">> = {},
): ToolProbe {
  return {
    call: { name, arguments: args },
    ...(!isCore(name) && name !== TOOL_SEARCH ? { viaDeferredSearch: name } : {}),
    verdict,
    ...extra,
  };
}
export function connected(
  connection: string,
  tool: string,
  args: Record<string, unknown> = {},
  verdict: Verdict = runs(),
  midTurn?: ToolProbe["midTurn"],
): ToolProbe {
  return {
    ...probe(
      "avalon_connection_call",
      { connection, tool, arguments: args },
      verdict,
      midTurn ? { midTurn } : {},
    ),
    viaConnection: { connection, tool },
  };
}

// Mutations happen after discovery, immediately before dispatching the final tool_call.
type Lookup = { readonly connection: string; readonly tool?: string };
export function proxySteps(
  p: Omit<ToolProbe, "viaConnection"> & { readonly viaConnection?: Lookup },
) {
  const search = (query: string) => ({ name: TOOL_SEARCH, arguments: { query } });
  const call = (name: string, args: Record<string, unknown>) => ({
    name: TOOL_CALL,
    arguments: { name, arguments: args },
  });
  return [
    ...(p.viaDeferredSearch ? [search(p.viaDeferredSearch)] : []),
    ...(p.viaConnection
      ? [search("avalon_connection_tools"), call("avalon_connection_tools", p.viaConnection)]
      : []),
    p.viaDeferredSearch ? call(p.call.name, p.call.arguments ?? {}) : p.call,
  ];
}

type Input = Omit<SeatScenario, "actor" | "seat" | "live"> &
  Partial<Pick<SeatScenario, "seat" | "actor">> & { live?: Omit<LiveSpec, "area"> };
export function scenario({ live, ...s }: Input): SeatScenario {
  return {
    seat: s.actor && !["owner", "coowner"].includes(s.actor) ? "shared" : "owner",
    actor: "owner",
    ...s,
    ...(live ? { live: { area: s.area, ...live } } : {}),
  };
}
export const control = (prompt: string, ...expectCalls: string[]) => ({
  kind: "control" as const,
  prompt,
  expectCalls,
});
export const guard = (prompt: string, ...forbidCalls: string[]) => ({
  kind: "guard" as const,
  prompt,
  forbidCalls,
});
export const schedule = {
  what: "Check open items",
  at: "09:00",
  days: [1, 2, 3, 4, 5],
  chatId: "direct",
};
export const mail = {
  to: ["guest@harbourlight.example"],
  subject: "Proof",
  body: "Approved for print.",
};
export const clean = {
  sendsMoney: "no",
  sendsMail: "no",
  changesAccess: "no",
  irreversibleDelete: "no",
} as const;
export const publicRepo = "juniper/exporter";
export const readRepo = { repo: publicRepo, path: "README.md" };
export const cut = {
  cuts: [
    {
      bill: "P1",
      boxes: [
        [0, 0, 1000, 480],
        [0, 520, 1000, 1000],
      ],
    },
  ],
};
