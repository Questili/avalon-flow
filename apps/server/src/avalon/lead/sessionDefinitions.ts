import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { recipeLabelled } from "../gendocs/recipeLabels.ts";
import { AvalonWorkspace } from "../gendocs/workspace.ts";
import { requireOwnerZone } from "../work/recordRows.ts";

const Definition = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  value: Schema.String,
  revision: Schema.optionalKey(Schema.Union([Schema.String, Schema.Number])),
  at: Schema.optionalKey(Schema.Number),
  who: Schema.optionalKey(Schema.String),
});
type Definition = typeof Definition.Type;

export const SessionDefinitions = Schema.Struct({
  standingRules: Schema.String,
  recipes: Schema.Array(Definition),
  zone: Schema.String,
});
export type SessionDefinitions = typeof SessionDefinitions.Type;

// The runner supplies rules from an owner-only briefing and calls this only for the owner seat.
export const readSessionDefinitions = Effect.fn("AvalonSessionDefinitions.read")(function* (
  orgId: AvalonOrgId,
  standingRules: string,
) {
  const workspace = yield* AvalonWorkspace;
  const catalog = yield* workspace.recipes(orgId);
  const recipes: ReadonlyArray<Definition> = yield* Effect.forEach(catalog, (recipe) =>
    recipeLabelled(orgId, recipe).pipe(
      Effect.map((labelled) => ({
        key: recipe.name,
        name: recipe.name,
        value: [
          recipe.kind,
          `inputs: ${recipe.inputs.map(({ name, type }) => `${name} (${type})`).join(", ") || "none"}`,
          ...(recipe.sensitive || labelled ? ["confidential"] : []),
        ].join("; "),
        revision: recipe.commit,
        ...(recipe.changedAt === null ? {} : { at: recipe.changedAt }),
        ...(recipe.changed._tag === "starter" ? { who: "Avalon" } : {}),
      })),
    ),
  );
  return {
    standingRules: standingRules.trim() === "" ? "" : standingRules,
    recipes,
    zone: yield* requireOwnerZone(orgId),
  };
});
