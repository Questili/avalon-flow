import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";
import { readAliases, readCatalogue, resolveCover } from "../catalogue/index.ts";
import { listScenarios } from "../core/scenarios.ts";
import { prove } from "./proof.ts";
import { commonSample } from "./sample.ts";
import { derivedRoles, roleMatrix } from "./variants.ts";

class RoleProofError extends Schema.TaggedError<RoleProofError>()("RoleProofError", {
  message: Schema.String,
}) {}

const derivedId = /\.as-(?:lead|teammate|co-owner)$/;

export async function coverage() {
  const catalogue = readCatalogue();
  const aliases = readAliases();
  const webIds = new Set(catalogue.filter((row) => row.surface === "web").map(({ id }) => id));
  const all = await listScenarios();
  const authored = all.filter(({ scenario }) => !derivedId.test(scenario.id));
  const { variants, pending } = roleMatrix(authored, catalogue, aliases);
  return {
    roles: ["owner", ...derivedRoles].map((role) => {
      const recipes = variants.filter(({ scenario }) => scenario.as === role);
      const webCatalogue = catalogue.filter(
        (entry) => entry.surface === "web" && entry.roles.some((one) => one === role),
      );
      const eligible = new Set(webCatalogue.map(({ id }) => id));
      const original = authored.filter(
        ({ scenario }) => scenario.as === role && scenario.open.web !== undefined,
      );
      const webClaims = original.flatMap(({ scenario }) => [
        ...new Set(
          scenario.covers.flatMap((id) => {
            const resolved = resolveCover(id, webIds, aliases);
            return resolved.status === "current" || resolved.status === "alias"
              ? [resolved.id]
              : [];
          }),
        ),
      ]);
      const originalClaims = new Set(webClaims.filter((id) => eligible.has(id)));
      const variantClaims = new Set(recipes.flatMap(({ scenario }) => scenario.covers));
      const needs = pending.filter((entry) => entry.as === role);
      const runnableIds = new Set(recipes.map(({ scenario }) => scenario.id));
      return {
        role,
        catalogueWebIds: eligible.size,
        authoredWebScenarios: original.length,
        authoredNonmatchingWebClaims: webClaims.filter((id) => !eligible.has(id)).length,
        authoredWebIds: originalClaims.size,
        derivedWebRecipes: recipes.length,
        derivedWebIds: variantClaims.size,
        derivedWebIdsWithoutOriginal: [...variantClaims].filter((id) => !originalClaims.has(id))
          .length,
        webScenariosNeedingWitness: new Set(
          needs
            .filter((entry) => entry.surface === "web" && !runnableIds.has(entry.id))
            .map(({ id }) => id),
        ).size,
        additionalWebClaimsNeedingWitness: needs
          .filter((entry) => entry.surface === "web" && runnableIds.has(entry.id))
          .reduce((n, entry) => n + entry.covers.length, 0),
        nativeScenariosNeedingWitness: Object.fromEntries(
          ["phone", "desktop"].map((surface) => [
            surface,
            new Set(needs.filter((entry) => entry.surface === surface).map(({ id }) => id)).size,
          ]),
        ),
        reverseAndSeedChecks: all.filter(
          ({ scenario }) => scenario.as === role && scenario.id.startsWith("roles."),
        ).length,
      };
    }),
    pending,
  };
}

const census = Command.make("coverage", { details: Flag.Boolean("details") }, ({ details }) =>
  Effect.promise(coverage).pipe(
    Effect.flatMap(({ roles, pending }) =>
      Console.log(JSON.stringify(details ? { roles, pending } : roles, null, 2)),
    ),
  ),
);

const proof = Command.make(
  "prove",
  {
    instance: Flag.String("instance"),
    out: Flag.String("out"),
    role: Flag.String("role").pipe(
      Flag.filter(
        (role) => derivedRoles.some((one) => one === role),
        () => "Expected co-owner, lead, or teammate",
      ),
      Flag.optional,
    ),
    only: Flag.String("only").pipe(Flag.optional),
    width: Flag.String("width").pipe(
      Flag.filter(
        (width) => ["390", "1440", "both"].includes(width),
        () => "Expected 390, 1440, or both",
      ),
      Flag.withDefault("1440"),
    ),
  },
  (options) =>
    Effect.gen(function* () {
      const all = yield* Effect.promise(() => listScenarios());
      const selectedRole = Option.getOrUndefined(options.role);
      const selectedIds = Option.getOrUndefined(options.only)?.split(",");
      const byId = new Map(all.map((module) => [module.scenario.id, module]));
      const expected =
        selectedIds ??
        commonSample.flatMap((base) =>
          (selectedRole ? [selectedRole] : ["lead", "teammate"]).map(
            (role) => `${base}.as-${role}`,
          ),
        );
      const modules = expected
        .filter((id) => selectedIds !== undefined || selectedRole !== "co-owner" || byId.has(id))
        .map((id) => {
          const module = byId.get(id);
          if (
            !module ||
            !derivedId.test(id) ||
            (selectedRole && module.scenario.as !== selectedRole)
          )
            throw new RoleProofError({ message: `No eligible role recipe for ${id}` });
          return module;
        });
      yield* Console.log(`Running ${modules.length} role recipes in one browser`);
      // Playwright owns the browser and its ephemeral contexts; the operator owns the named server.
      const result = yield* Effect.promise(() =>
        prove(
          options.instance,
          options.out,
          modules,
          options.width === "both" ? [1440, 390] : [Number(options.width)],
          (line) => process.stdout.write(line + "\n"),
        ),
      );
      yield* Console.log(`${result.passed.length} passed, ${result.failed.length} failed`);
      if (result.failed.length)
        return yield* new RoleProofError({ message: "Role proof failures; inspect proof.json" });
    }),
);

if (import.meta.main)
  Command.run(Command.make("roles").pipe(Command.withSubcommands([census, proof])), {
    version: "1.0.0",
  }).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
