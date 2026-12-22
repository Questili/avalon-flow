import {
  KinChatError,
  type KinEngineAdjustApplyResult,
  type KinEngineAdjustPatch,
  type KinEngineAdjustPreview,
  type KinEngineAdjustUndoResult,
  type KinEngineAdjustView,
  type KinEngineDraftView,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import { readBody } from "../build/body.ts";
import type { Asker, DraftState } from "../build/build.ts";
import type { DraftStore } from "../build/drafts.ts";
import type { SpaceStore, Who } from "../types.ts";
import { inspectSpace } from "./inspect.ts";
import { assessImpact, buildMigrationCommands, type AdjustPlan } from "./migrate.ts";
import { isLooksOnly, rewriteSpaceBody } from "./rewrite.ts";

const refuse = (message: string) => new KinChatError({ reason: "not_allowed", message });
const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const isChatError = (error: unknown): error is KinChatError =>
  typeof error === "object" && error !== null && "_tag" in error && error._tag === "KinChatError";

const kept = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isChatError(error)
        ? Effect.void
        : Effect.logWarning("Adjusting a Space failed", { error: String(error) }),
    ),
    Effect.mapError((error) =>
      isChatError(error)
        ? error
        : new KinChatError({ reason: "unavailable", message: "Spaces are unavailable right now." }),
    ),
  );

const NOT_OWNER = "Only an owner can change a Space's settings.";
const NO_SPACE = "There is no Space like that here any more.";

export type AdjustDeps = {
  readonly store: SpaceStore;
  readonly drafts: DraftStore;
  readonly saveDraft: (
    asker: Asker,
    input: {
      readonly space: string;
      readonly body: string;
      readonly rev?: number;
      readonly adjust?: AdjustPlan;
    },
  ) => Effect.Effect<DraftState, KinChatError | SqlError>;
  readonly viewDraft: (state: DraftState) => KinEngineDraftView;
};

/** Hand-editing a Space: looks publish at once with undo; meaning saves a draft for check & card. */
export const makeSpaceAdjust = (deps: AdjustDeps) => {
  const { store, drafts } = deps;
  const ownerOnly = (asker: Asker) => (asker.owner ? Effect.void : Effect.fail(refuse(NOT_OWNER)));
  const ownerWho = (asker: Asker): Who => ({ id: asker.personId, owner: true, roles: [] });

  const loadLive = Effect.fn("SpaceAdjust.loadLive")(function* (orgId: string, space: string) {
    const company = yield* store.company(orgId);
    const source = company.sources.find((one) => one.space === space);
    if (source === undefined) return yield* invalid(NO_SPACE);
    const read = readBody(space, source.body);
    if (read.def === undefined) return yield* invalid("This Space couldn't be read.");
    return { company, source, def: read.def };
  });

  const read = (asker: Asker, space: string): Effect.Effect<KinEngineAdjustView, KinChatError> =>
    kept(
      Effect.gen(function* () {
        yield* ownerOnly(asker);
        const { company, source, def } = yield* loadLive(asker.orgId, space);
        const draft = yield* drafts.get(asker.orgId, space);
        const draftWaits = draft !== undefined && draft.body !== source.body;
        return yield* inspectSpace({
          store,
          orgId: asker.orgId,
          who: ownerWho(asker),
          company,
          space,
          version: source.version,
          def,
          draftWaits,
        });
      }),
    );

  const preview = (
    asker: Asker,
    input: {
      readonly space: string;
      readonly version: number;
      readonly patch: KinEngineAdjustPatch;
    },
  ): Effect.Effect<KinEngineAdjustPreview, KinChatError> =>
    kept(
      Effect.gen(function* () {
        yield* ownerOnly(asker);
        const { company, source } = yield* loadLive(asker.orgId, input.space);
        if (source.version !== input.version)
          return yield* invalid(
            "This Space changed since you opened Settings. Reload to see the latest version.",
          );
        const rewrite = rewriteSpaceBody({
          sources: company.sources,
          companyC: company.c,
          space: input.space,
          body: source.body,
          patch: input.patch,
        });
        if (rewrite.kind === "none" && rewrite.problems.length === 0)
          return {
            kind: "none",
            summary: [],
            impact: [],
            problems: [],
            canApply: false,
          } satisfies KinEngineAdjustPreview;

        const assessed = yield* assessImpact({
          store,
          orgId: asker.orgId,
          who: ownerWho(asker),
          company,
          space: input.space,
          rewrite,
        });
        return {
          kind: rewrite.kind,
          summary: [...rewrite.summary],
          impact: [...assessed.impact],
          problems: [...assessed.problems],
          canApply: assessed.problems.length === 0,
        } satisfies KinEngineAdjustPreview;
      }),
    );

  const apply = (
    asker: Asker,
    input: {
      readonly space: string;
      readonly version: number;
      readonly patch: KinEngineAdjustPatch;
      readonly overDraft?: boolean | undefined;
    },
  ): Effect.Effect<KinEngineAdjustApplyResult, KinChatError> =>
    kept(
      Effect.gen(function* () {
        yield* ownerOnly(asker);
        const { company, source } = yield* loadLive(asker.orgId, input.space);
        if (source.version !== input.version)
          return yield* invalid(
            "This Space changed since you opened Settings. Reload to see the latest version.",
          );
        const rewrite = rewriteSpaceBody({
          sources: company.sources,
          companyC: company.c,
          space: input.space,
          body: source.body,
          patch: input.patch,
        });
        if (rewrite.kind === "none" && rewrite.problems.length === 0)
          return yield* invalid("Nothing changed.");

        const assessed = yield* assessImpact({
          store,
          orgId: asker.orgId,
          who: ownerWho(asker),
          company,
          space: input.space,
          rewrite,
        });
        if (assessed.problems.length > 0) return yield* invalid(assessed.problems[0]!.say);

        // Looks-only changes go live immediately with one-tap undo.
        if (rewrite.kind === "looks") {
          const nextVersion = source.version + 1;
          const nextSources = company.sources.map((one) =>
            one.space === input.space ? { ...one, version: nextVersion, body: rewrite.body } : one,
          );
          const done = yield* store.publish(asker.orgId, {
            sources: nextSources,
            over: company.definition,
            checkId: "looks",
            by: asker.personId,
            notes: [
              {
                did: "published",
                space: input.space,
                version: nextVersion,
                said: rewrite.summary,
              },
            ],
          });
          if (!done.ok) return yield* invalid(done.say);
          return {
            _tag: "applied",
            version: nextVersion,
            undoFrom: source.version,
            summary: [...rewrite.summary],
          } satisfies KinEngineAdjustApplyResult;
        }

        // Meaning changes always make a draft to check and tap on the publish card.
        const existingDraft = yield* drafts.get(asker.orgId, input.space);
        if (
          existingDraft !== undefined &&
          existingDraft.body !== source.body &&
          input.overDraft !== true
        ) {
          return yield* invalid(
            "There is already a draft of this Space that isn't live yet. Saving replaces it.",
          );
        }

        const plan: AdjustPlan | undefined =
          rewrite.stageMoves.length > 0 ||
          rewrite.choiceMoves.length > 0 ||
          rewrite.removedStages.length > 0 ||
          rewrite.removedChoices.length > 0
            ? {
                stageMoves: rewrite.stageMoves,
                choiceMoves: rewrite.choiceMoves,
                removedStages: rewrite.removedStages,
                removedChoices: rewrite.removedChoices,
                summary: rewrite.summary,
              }
            : undefined;

        const movePlan =
          plan === undefined
            ? { ok: true as const, records: 0 }
            : yield* buildMigrationCommands({
                store,
                orgId: asker.orgId,
                who: ownerWho(asker),
                company,
                plan,
              });
        if (!movePlan.ok) return yield* invalid(movePlan.say);

        const state = yield* deps.saveDraft(asker, {
          space: input.space,
          body: rewrite.body,
          rev: existingDraft?.rev ?? 0,
          ...(plan === undefined ? {} : { adjust: plan }),
        });

        return {
          _tag: "draft",
          draft: deps.viewDraft(state),
          summary: [...rewrite.summary],
          moves: movePlan.records,
        } satisfies KinEngineAdjustApplyResult;
      }),
    );

  const undoLooks = (
    asker: Asker,
    input: { readonly space: string; readonly version: number; readonly backTo: number },
  ): Effect.Effect<KinEngineAdjustUndoResult, KinChatError> =>
    kept(
      Effect.gen(function* () {
        yield* ownerOnly(asker);
        const { company, source, def: liveDef } = yield* loadLive(asker.orgId, input.space);
        if (source.version !== input.version)
          return yield* invalid("This Space changed again since then, so undo is no longer ready.");
        const versions = yield* store.versions(asker.orgId, input.space);
        const target = versions.find((one) => one.version === input.backTo);
        if (target === undefined)
          return yield* invalid("Couldn't find the version to undo back to.");
        const targetRead = readBody(input.space, target.body);
        if (targetRead.def === undefined || !isLooksOnly(liveDef, targetRead.def))
          return yield* invalid("That change wasn't looks-only. Use Versions to go back instead.");

        const nextVersion = source.version + 1;
        const summary = [`Undid the last display change (back to version ${input.backTo}).`];
        const nextSources = company.sources.map((one) =>
          one.space === input.space ? { ...one, version: nextVersion, body: target.body } : one,
        );
        const done = yield* store.publish(asker.orgId, {
          sources: nextSources,
          over: company.definition,
          checkId: "looks-undo",
          by: asker.personId,
          notes: [
            {
              did: "published",
              space: input.space,
              version: nextVersion,
              said: summary,
              backTo: input.backTo,
            },
          ],
        });
        if (!done.ok) return yield* invalid(done.say);
        return { version: nextVersion, summary } satisfies KinEngineAdjustUndoResult;
      }),
    );

  return { read, preview, apply, undoLooks };
};
export type SpaceAdjust = ReturnType<typeof makeSpaceAdjust>;
