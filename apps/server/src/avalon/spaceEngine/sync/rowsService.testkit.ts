import { type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineSyncService } from "@t3tools/contracts/avalonEngineSync";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AvalonConnections } from "../../connections/ConnectionsService.ts";
import type { SpaceRead } from "../../connections/spaceRead.ts";

/** An invented service that lists its rows a page at a time, each after the last id of the one before. */
export const makeRowsService = () => {
  const state = {
    rows: [] as ReadonlyArray<Readonly<Record<string, unknown>>>,
    page: 500,
    asOf: undefined as string | undefined,
    whole: true as boolean | undefined,
    /** Answers this instead of a page, from the page numbered. */
    instead: undefined as { readonly from: number; readonly answer: SpaceRead } | undefined,
    /** Runs before each page, as what happens meanwhile. */
    meanwhile: undefined as ((page: number) => Effect.Effect<void>) | undefined,
    calls: [] as Array<{ readonly connectionId: string; readonly args: unknown }>,
  };
  const service: AvalonEngineSyncService = {
    connectionId: "yard",
    label: "Harbour yard",
    tools: [{ tool: "records", asks: [{ name: "kind", kind: "text", need: true }] }],
  };
  const spaceRead = Effect.fnUntraced(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly connectionId: string;
    readonly args: Readonly<Record<string, unknown>>;
  }): Effect.fn.Return<SpaceRead> {
    const { cursor } = input.args;
    state.calls.push({ connectionId: input.connectionId, args: input.args });
    const page = typeof cursor === "string" ? Number(cursor.split("|")[1]) : 0;
    if (state.meanwhile) yield* state.meanwhile(page);
    if (state.instead && page >= state.instead.from) return state.instead.answer;
    const sorted = state.rows.toSorted((a, b) => (String(a["id"]) < String(b["id"]) ? -1 : 1));
    const after = typeof cursor === "string" ? cursor.split("|")[0]! : "";
    const left = sorted.filter((row) => String(row["id"]) > after);
    const items = left.slice(0, state.page);
    const isLast = left.length <= state.page;
    return {
      _tag: "answer",
      label: service.label,
      value: {
        kind: input.args["kind"],
        ...(state.asOf === undefined ? {} : { asOf: state.asOf }),
        items,
        ...(isLast ? {} : { next: `${String(items.at(-1)!["id"])}|${page + 1}` }),
        whole: isLast ? state.whole : false,
      },
    };
  });
  const layer = Layer.succeed(AvalonConnections, {
    spaceRead,
    spaceServices: () => Effect.succeed([service]),
  } as unknown as AvalonConnections["Service"]);
  return { state, layer };
};
