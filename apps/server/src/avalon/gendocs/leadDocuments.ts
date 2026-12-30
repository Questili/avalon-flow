import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { stableStringify } from "@t3tools/shared/relaySigning";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { isOrgPaused } from "../lead/orgState.ts";
import { toolAdmitted } from "../lead/SharedTools.ts";
import { docViewer, shown } from "../docs/leadDocs.ts";
import { admitted, type Lead, leadTool, sourceOf, writerFor } from "../work/leadWork.ts";
import { givenForKey, makeDocument, type Requester } from "./make.ts";
import { recipeLabelled, undoRecipe as undoLabelled } from "./recipeLabels.ts";
import { REFERENCE_CAPS } from "./references.ts";
import { AvalonWorkspace } from "./workspace.ts";
import { TurnEvent } from "../lead/eventIds.ts";
import { PrintLook } from "../spaceEngine/prints/look.ts";
import { fileRecordPdf } from "../spaceEngine/prints/recordPdf.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";

/**
 * `avalon_recipes`, `avalon_recipe_undo` and `avalon_document`: a recipe's file made in the call, or a file
 * the agent made in its own session, filed as it is.
 */

const recipeName = TrimmedNonEmptyString.check(Schema.isPattern(/^[a-z][a-z0-9-]{1,39}$/));
export const DocumentInput = Schema.Struct({
  record: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(120))).annotate({
    description: "Record id: alone, or with look.",
  }),
  print: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(80))).annotate({
    description: "Which page.",
  }),
  look: Schema.optional(PrintLook).annotate({
    description: "With record: only what changes. {} reads it.",
  }),
  title: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(120))).annotate({
    description: "Leave out with record.",
  }),
  recipe: Schema.optional(recipeName).annotate({
    description: "From avalon_recipes, or the one to write.",
  }),
  doc: Schema.optional(AvalonRecordKey).annotate({
    description: "Doc key the report recipe lays out.",
  }),
  inputs: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  file: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(4096))).annotate({
    description: "Full path to your PDF, image, CSV, XLSX, DOCX, PPTX, Markdown, text or JSON.",
  }),
  writeRecipe: Schema.optional(Schema.Boolean),
  references: Schema.optional(
    Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(128))).check(
      Schema.isMaxLength(REFERENCE_CAPS.files),
    ),
  ).annotate({
    description: "First writeRecipe call: names of owner files (PDF or image) to copy the look of.",
  }),
  sourceEventId: TurnEvent,
});
export type RecordInput = typeof DocumentInput.Type;
/** A file no record names: the agent does. */
export type DocumentInput = RecordInput & { readonly title: string };
export const DocumentResult = Schema.Struct({
  recipe: Schema.NullOr(Schema.String),
  /** The docs made or filed, already shown as a card in the chat. */
  documents: Schema.Array(
    Schema.Struct({ key: Schema.String, title: Schema.String, version: Schema.Number }),
  ),
  sensitive: Schema.optional(Schema.Literal(true)),
  look: Schema.optional(PrintLook),
  /** writeRecipe: the folder holding the recipe to edit, until Avalon keeps it. */
  folder: Schema.optional(Schema.String),
  /** writeRecipe: what to do next; a made file: what to call it. */
  next: Schema.optional(Schema.String),
});

const RecipeInputRow = Schema.Struct({
  name: Schema.String,
  type: Schema.String,
  /** Where Avalon reads it. */
  from: Schema.String,
  required: Schema.Boolean,
  description: Schema.optional(Schema.String),
  columns: Schema.optional(Schema.Array(Schema.String)),
});
const AgentInputRow = RecipeInputRow.mapFields(({ from: _from, ...fields }) => fields);
export const RecipesInput = Schema.Struct({
  recipe: Schema.optional(recipeName).annotate({
    description:
      "One recipe in full: also the inputs Avalon Flow reads itself, the fields it computes and its output files.",
  }),
});
export const RecipesResult = Schema.Struct({
  recipes: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      title: Schema.String,
      description: Schema.String,
      /** Starts only from an owner-only turn, and makes a sensitive doc. */
      confidential: Schema.Boolean,
      /** The inputs the agent gives, with their rules and table columns. */
      agentInputs: Schema.Array(AgentInputRow),
      /** Only when one recipe is read. */
      kind: Schema.optional(Schema.String),
      storedInputs: Schema.optional(Schema.Array(RecipeInputRow)),
      computed: Schema.optional(Schema.Array(Schema.String)),
      outputs: Schema.optional(Schema.Array(Schema.String)),
    }),
  ),
});

export const recipes = leadTool(
  "AvalonDocuments.recipes",
  (lead, input: typeof RecipesInput.Type) =>
    Effect.gen(function* () {
      yield* admitted(lead, "avalon_recipes", input);
      const all = yield* (yield* AvalonWorkspace).recipes(lead.orgId);
      const stored =
        input.recipe === undefined ? all : all.filter((recipe) => recipe.name === input.recipe);
      if (input.recipe !== undefined && stored.length === 0)
        return yield* invalid(
          `No recipe is called ${input.recipe}. avalon_recipes with no recipe lists them.`,
        );
      const labelled = yield* Effect.forEach(stored, (recipe) =>
        recipeLabelled(lead.orgId, recipe),
      );
      return {
        recipes: stored.map((recipe, index) => {
          const inputs = recipe.inputs.map((one) => ({
            name: one.name,
            type: one.type,
            from: one.from,
            required: one.required,
            ...(one.description === undefined ? {} : { description: one.description }),
            ...(one.type === "table" ? { columns: Object.keys(one.columns) } : {}),
          }));
          return {
            name: recipe.name,
            title: recipe.title,
            description: recipe.description,
            confidential: recipe.sensitive || labelled[index] === true,
            agentInputs: inputs
              .filter((one) => one.from === "agent")
              .map(({ from: _from, ...row }) => row),
            ...(input.recipe === undefined
              ? {}
              : {
                  kind: recipe.kind,
                  storedInputs: inputs.filter((one) => one.from !== "agent"),
                  computed: recipe.computed.map(([name]) => name),
                  outputs: [...recipe.outputs],
                }),
          };
        }),
      };
    }),
);

const denied = (message: string) => new AvalonChatError({ reason: "not_allowed", message });
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

/** The agent as a requester: its turn, the chat it answers in and the message it answers. */
export const requesterOf = Effect.fn("AvalonDocuments.requester")(function* (
  lead: Lead,
  sourceEventId: string,
) {
  const source = yield* sourceOf(lead, sourceEventId);
  const writer = yield* writerFor(lead);
  const person = writer.askedBy;
  return {
    _tag: "agent",
    agentId: lead.agentId,
    wakeupId: lead.wakeupId,
    writer,
    chatId: writer.chatId ?? null,
    answered:
      source === undefined || person === null
        ? null
        : { messageId: source.messageId, personId: person },
  } satisfies Requester;
});
/** Re-checked in the transaction that files the result: the turn may still make it. */
export const stillAdmitted = (lead: Lead, tool: string, args: unknown) =>
  toolAdmitted(lead, tool, args).pipe(
    Effect.flatMap((ok) =>
      ok
        ? Effect.void
        : Effect.fail(
            denied("This turn can't make documents any more, because someone else is in it."),
          ),
    ),
  );

/** `avalon_document` with a recipe: Avalon makes it now and shows its doc card in the chat. */
export const make = leadTool("AvalonDocuments.make", (lead, input: DocumentInput) =>
  Effect.gen(function* () {
    yield* admitted(lead, "avalon_document", input);
    if (yield* isOrgPaused(lead.orgId)) return yield* denied(REFUSAL_WORDS.paused);
    const { recipe } = input;
    if (recipe === undefined) return yield* invalid("Name the recipe in recipe. Nothing was made.");
    const given = input.inputs ?? {};
    const made = yield* makeDocument({
      orgId: lead.orgId,
      recipe,
      given,
      doc: input.doc,
      title: input.title,
      requester: yield* requesterOf(lead, input.sourceEventId),
      jobKey: `agent:${lead.wakeupId}:${input.sourceEventId}:${recipe}::${input.title}:${stableStringify(givenForKey(given, input.doc))}${input.doc === undefined ? "" : `:${input.doc}`}`,
      admit: stillAdmitted(lead, "avalon_document", input),
      viewer: docViewer(lead),
    });
    for (const one of made.written) yield* shown(lead, one, true);
    return {
      recipe: made.recipe,
      documents: made.documents.map((doc) => ({
        key: doc.key,
        title: doc.title,
        version: doc.version,
      })),
      ...(made.sensitive ? { sensitive: true as const } : {}),
      ...(made.documents.length === 0 ? {} : { next: filedLine(made.documents) }),
    };
  }),
);

/** `avalon_document` with a record: its own page, as whoever asked could print it. */
export const ofRecord = leadTool("AvalonDocuments.ofRecord", (lead, input: RecordInput) =>
  Effect.gen(function* () {
    yield* admitted(lead, "avalon_document", input);
    if (yield* isOrgPaused(lead.orgId)) return yield* denied(REFUSAL_WORDS.paused);
    const { record, print, sourceEventId } = input;
    if (record === undefined || (input.recipe ?? input.file ?? input.doc) !== undefined)
      return yield* invalid("Nothing was made. record goes alone, or with print.");
    const { answered } = yield* requesterOf(lead, sourceEventId);
    const { written, sensitive, leavesOut, plain } = yield* fileRecordPdf(
      lead,
      "avalon_document",
      { record, print },
      answered === null
        ? undefined
        : {
            messageId: answered.messageId,
            author: { _tag: "person", personId: answered.personId },
          },
    );
    yield* shown(lead, written, true);
    const { key } = written.row;
    return {
      recipe: null,
      documents: [{ key, title: written.row.title, version: written.version.version }],
      ...(sensitive ? { sensitive: true as const } : {}),
      next: `${filedLine([written.row])} To mail it, attach ${key}.${
        plain === undefined
          ? ""
          : ` It is the plain page: its look couldn't be drawn (${plain}). Tell them, and offer to fix the look.`
      }${
        leavesOut.length
          ? ` It holds only the record's own details, not its ${leavesOut.join(", ")}: never say it does. If they asked for those too, make a file that has them.`
          : ""
      }`,
    };
  }),
);

const filedLine = (documents: ReadonlyArray<{ readonly title: string }>) =>
  `Filed, with its card in the chat, which shows what is in it. Say in one line that ${documents.map((doc) => JSON.stringify(doc.title)).join(" and ")} ${documents.length > 1 ? "are" : "is"} ready, never its key, and nothing the card shows.`;

export const UndoInput = Schema.Struct({
  recipe: TrimmedNonEmptyString.check(Schema.isPattern(/^[a-z][a-z0-9-]{1,39}$/)).pipe(
    Schema.annotateEncoded({
      description: "The recipe whose last change to undo. Undo again to redo it.",
    }),
  ),
  sourceEventId: TurnEvent,
});
export const UndoResult = Schema.Struct({
  recipe: Schema.String,
  commit: Schema.String,
  /** True when the change undone made the recipe: it is gone until undone again. */
  removed: Schema.Boolean,
  next: Schema.String,
});

const undoneLine = (recipe: string, removed: boolean) =>
  removed
    ? `Undone: the ${recipe} recipe's last change was making it, so the recipe is gone now. Undo again to bring it back.`
    : `Undone: the ${recipe} recipe is back as it was before its last change, and files made from now on use it. Undo again to redo the change.`;

export const undoRecipe = leadTool(
  "AvalonDocuments.undoRecipe",
  (lead, input: typeof UndoInput.Type) =>
    Effect.gen(function* () {
      yield* admitted(lead, "avalon_recipe_undo", input);
      yield* sourceOf(lead, input.sourceEventId);
      const undone = yield* undoLabelled(lead.orgId, input.recipe, {
        _tag: "agent",
        agentId: lead.agentId,
      });
      if (undone._tag === "refused")
        return yield* new AvalonChatError({
          reason: "invalid_state",
          message: `Nothing changed: ${undone.reason}.`,
        });
      return {
        recipe: input.recipe,
        commit: undone.commit,
        removed: undone.removed,
        next: undoneLine(input.recipe, undone.removed),
      };
    }),
);
