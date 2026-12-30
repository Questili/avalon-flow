import { sha256Hex } from "../shortHash.ts";
import { capText } from "../text.ts";
import {
  type AvalonAgentId,
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { AvalonWorkerId } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import type { AvalonWorkPrincipal } from "@t3tools/contracts/avalonWork";
import { stableStringify } from "@t3tools/shared/relaySigning";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as Docs from "../docs/docs.ts";
import type { Writer } from "../docs/writer.ts";
import type { AvalonViewer } from "../work/teamView.ts";
import { dayIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";
import { gatherFacts, jobSensitive } from "./facts.ts";
import { type TaxRegime } from "./compute.ts";
import { assembleInputs, type Value } from "./recipe.ts";
import { recipeLabelled, recipeLabelRow } from "./recipeLabels.ts";
import { AvalonDocRenderer } from "./render.ts";
import type { Taken } from "./returnPath.ts";
import { AvalonWorkspace, type StoredRecipe } from "./workspace.ts";

// A recipe's document, made by the server in the call that asks for it: the exact inputs, rendered
// (`render.ts`), each file filed as a version of its doc with provenance from the job row written
// here.

const sha256 = sha256Hex;
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const NOTHING = "Nothing was made.";
/** A lone file goes out under its document's title: "January accounts.pdf", never "report.pdf". */
const namedFor = (title: string, made: string) => {
  const stem = title
    .replaceAll(/[/\\:*?"<>|\p{Cc}]+/gu, " ")
    .replaceAll(/\s+/g, " ")
    .replaceAll(/^[ .]+|[ .]+$/g, "");
  return stem === "" ? made : `${capText(stem, 100)}${/\.[a-z0-9]+$/i.exec(made)?.[0] ?? ""}`;
};

/** Who asked: an agent in its turn, or the owner from a client. */
export type Requester =
  | {
      readonly _tag: "agent";
      readonly agentId: AvalonAgentId;
      readonly wakeupId: string;
      readonly writer: Writer;
      readonly chatId: string | null;
      readonly answered: { readonly messageId: string; readonly personId: AvalonPersonId } | null;
    }
  | { readonly _tag: "owner"; readonly personId: AvalonPersonId; readonly writer: Writer };

export type MakeRequest = {
  readonly orgId: AvalonOrgId;
  readonly recipe: string;
  /** Only the recipe's inputs that are the requester's; never what Avalon reads itself. */
  readonly given: Readonly<Record<string, unknown>>;
  /** A doc whose own text is the recipe's body, such as a PRD made a PDF with report. */
  readonly doc?: string | undefined;
  readonly title: string;
  readonly requester: Requester;
  /** Names the job: the same key again returns what it made. */
  readonly jobKey: string;
  /** Checked again in the transaction that files the result: still allowed to make it. */
  readonly admit: Effect.Effect<void, AvalonChatError, SqlClient.SqlClient>;
  readonly viewer: Effect.Effect<
    AvalonViewer,
    AvalonChatError | SqlError.SqlError,
    SqlClient.SqlClient
  >;
  /** Render without filing: the owner's preview. */
  readonly preview?: boolean;
};

export type MadeDocument = {
  readonly recordId: string;
  readonly key: string;
  readonly title: string;
  readonly version: number;
};
export type Made = {
  readonly jobId: string;
  readonly recipe: string;
  readonly sensitive: boolean;
  readonly documents: ReadonlyArray<MadeDocument>;
  /** Only for a preview: the files, never filed. */
  readonly files: ReadonlyArray<Taken>;
  /** What this call filed, to show as cards; empty when a retry found the stored outcome. */
  readonly written: ReadonlyArray<Docs.Written>;
};

const Stored = Schema.fromJsonString(
  Schema.Struct({
    documents: Schema.Array(
      Schema.Struct({
        recordId: Schema.String,
        key: Schema.String,
        title: Schema.String,
        version: Schema.Number,
      }),
    ),
  }),
);
const decodeStored = Schema.decodeUnknownOption(Stored);
const encodeStored = Schema.encodeEffect(Stored);
type Plan = {
  readonly inputs: Readonly<Record<string, Value>>;
  readonly inputsHash: string;
  readonly sensitive: boolean;
  readonly docOrigin: string;
  readonly logo: { readonly bytes: Uint8Array; readonly extension: string } | null;
  readonly tax: TaxRegime;
  readonly country: string | null | undefined;
};

/** The doc's latest text as the body (and its title as the title) of a recipe that lays out Markdown. */
const fromDoc = Effect.fn("AvalonDocMaker.fromDoc")(function* (
  request: MakeRequest,
  recipe: StoredRecipe,
) {
  if (request.doc === undefined) return { given: request.given, sensitive: false };
  const takes = (name: string) =>
    recipe.inputs.some((one) => one.name === name && one.from === "agent");
  if (!takes("body"))
    return yield* invalid(
      `The ${recipe.name} recipe doesn't lay out a doc's text; the report recipe does. ${NOTHING}`,
    );
  const row = yield* Docs.docRow(request.orgId, { key: request.doc }, yield* request.viewer);
  const latest = yield* Docs.versionOf(request.orgId, row.recordId);
  if (latest === undefined || latest.bodyKind !== "markdown")
    return yield* invalid(
      `${row.key} is a file, not text, so it is already what it is. ${NOTHING}`,
    );
  return {
    given: {
      ...(takes("title") ? { title: latest.title } : {}),
      body: latest.body,
      ...request.given,
    },
    sensitive: row.sensitive === 1 || row.inheritedSensitive === 1,
  };
});

/** The exact inputs, the company's own details and the requester's, and what follows from them. */
const plan = Effect.fn("AvalonDocMaker.plan")(function* (
  request: MakeRequest,
  recipe: StoredRecipe,
) {
  const source = yield* fromDoc(request, recipe);
  const gathered = yield* gatherFacts(request.orgId, recipe, source.given);
  const assembled = assembleInputs(recipe, source.given, gathered.facts, gathered.currency);
  if ("error" in assembled) return yield* assembled.error;
  // The logo's bytes are part of what was rendered, though the template sees only its path.
  // India's GST leaves the hash as it was before other taxes, so its documents read as unchanged.
  const plainGst = gathered.tax._tag === "gst" && gathered.tax.notRegistered === undefined;
  const inputsHash = sha256(
    stableStringify(
      gathered.logo === null && plainGst
        ? assembled.inputs
        : {
            inputs: assembled.inputs,
            ...(gathered.logo === null ? {} : { logo: gathered.logo.sha256 }),
            ...(plainGst ? {} : { tax: gathered.tax }),
          },
    ),
  );
  return {
    inputs: assembled.inputs,
    inputsHash,
    sensitive: source.sensitive || jobSensitive(recipe, assembled.inputs),
    docOrigin: `recipe:${recipe.name}:${inputsHash}`,
    logo: gathered.logo,
    tax: gathered.tax,
    country: gathered.country,
  } satisfies Plan;
});

// In a source document, an explicit blank replaces the source text rather than inheriting it.
export const givenForKey = (given: MakeRequest["given"], doc: MakeRequest["doc"]) =>
  doc === undefined
    ? given
    : {
        ...given,
        ...(Object.hasOwn(given, "body") && given.body === undefined ? { body: null } : {}),
        ...(Object.hasOwn(given, "title") && given.title === undefined ? { title: null } : {}),
      };

export const makeDocument = Effect.fn("AvalonDocMaker.make")(function* (request: MakeRequest) {
  const sql = yield* SqlClient.SqlClient;
  const workspace = yield* AvalonWorkspace;
  const renderer = yield* AvalonDocRenderer;
  const jobId = AvalonWorkerId.make(
    `rd-${sha256(`${request.orgId}:${request.jobKey}`).slice(0, 32)}`,
  );
  const given = givenForKey(request.given, request.doc);
  const fingerprint = sha256(
    stableStringify({
      recipe: request.recipe,
      given,
      // Only when set, so a request made before docs could be named keeps its fingerprint.
      ...(request.doc === undefined ? {} : { doc: request.doc }),
      title: request.title,
      preview: request.preview === true,
    }),
  );
  // A preview files nothing, so it neither takes a request id nor finds what one made.
  const [done] =
    request.preview === true
      ? []
      : yield* sql<{
          outcomeJson: string | null;
          recipe: string;
          sensitive: number;
          request: string | null;
        }>`
    SELECT outcome_json AS "outcomeJson", recipe, sensitive, request_sha256 AS request
    FROM avalon_doc_jobs WHERE org_id = ${request.orgId} AND worker_id = ${jobId} ORDER BY worker_id`;
  if (done?.request != null && done.request !== fingerprint)
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: `${NOTHING} This request id was already used to ask for a different document; ask with a new one.`,
    });
  const stored = done?.outcomeJson == null ? undefined : decodeStored(done.outcomeJson);
  if (done !== undefined && stored?._tag === "Some")
    return {
      jobId,
      recipe: done.recipe,
      sensitive: done.sensitive === 1,
      documents: stored.value.documents,
      files: [],
      written: [],
    } satisfies Made;

  const recipes = yield* workspace.recipes(request.orgId);
  const recipe = recipes.find((one) => one.name === request.recipe);
  if (recipe === undefined)
    return yield* new AvalonChatError({
      reason: "not_found",
      message: `There is no recipe ${request.recipe}. Recipes here: ${recipes.map((one) => one.name).join(", ") || "none"}. ${NOTHING}`,
    });
  const first = yield* plan(request, recipe);
  // Git can tell us the history of this fixed revision before filing. Only its label can change.
  const labelled = first.sensitive || (yield* recipeLabelled(request.orgId, recipe));
  const now = yield* Clock.currentTimeMillis;
  const day = dayIn(now, yield* ownerZone(request.orgId));
  const rendered = yield* renderer.render({
    orgId: request.orgId,
    recipe,
    commit: recipe.commit,
    inputs: first.inputs,
    day,
    logo: first.logo,
    tax: first.tax,
    country: first.country,
  });
  if (rendered._tag === "failed")
    return yield* invalid(
      `${NOTHING} The ${recipe.name} recipe didn't render because ${rendered.reason}`,
    );
  if (request.preview === true) {
    yield* request.admit;
    return {
      jobId,
      recipe: recipe.name,
      sensitive: labelled,
      documents: [],
      files: rendered.files,
      written: [],
    } satisfies Made;
  }
  const attachments = new Map<string, string>();
  for (const file of rendered.files)
    attachments.set(file.name, yield* renderer.store(request.orgId, jobId, file));

  const requester = request.requester;
  const agentId = requester._tag === "agent" ? requester.agentId : null;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* request.admit;
      // The figures and labels again, as they are now: what was rendered must still be them.
      const final = yield* plan(request, recipe);
      if (final.inputsHash !== first.inputsHash)
        return yield* invalid(
          `${NOTHING} The figures changed while Avalon Flow was rendering; ask again.`,
        );
      const sensitive =
        labelled ||
        final.sensitive ||
        (yield* recipeLabelRow(request.orgId, recipe.name, recipe.commit)) === 1;
      const inserted =
        yield* sql`INSERT INTO avalon_doc_jobs (org_id, worker_id, agent_id, wakeup_id,
          mode, recipe, recipe_commit, inputs_sha256, sensitive,
          doc_origin, worktree_path, branch, chat_id, audience, answered_message_id,
          answered_author_kind, answered_author_id, created_at, removed_at, given_json, title,
          asked_by_person_id, request_sha256)
        VALUES (${request.orgId}, ${jobId}, ${agentId ?? ""},
          ${requester._tag === "agent" ? requester.wakeupId : ""}, 'document', ${recipe.name},
          ${recipe.commit}, ${final.inputsHash},
          ${sensitive ? 1 : 0}, ${final.docOrigin}, '', '',
          ${requester._tag === "agent" ? requester.chatId : null}, 'owner_only',
          ${requester._tag === "agent" ? (requester.answered?.messageId ?? null) : null},
          ${requester._tag === "agent" && requester.answered !== null ? "person" : null},
          ${requester._tag === "agent" ? (requester.answered?.personId ?? null) : null},
          ${now}, ${now}, ${stableStringify(given)}, ${request.title},
          ${requester._tag === "owner" ? requester.personId : (requester.writer.askedBy ?? null)}, ${fingerprint})
        ON CONFLICT (org_id, worker_id) DO NOTHING RETURNING worker_id`;
      if (inserted.length === 0)
        return yield* invalid(`${NOTHING} This request is already being made; ask again.`);
      const owner: AvalonWorkPrincipal =
        requester._tag === "agent"
          ? { _tag: "agent", agentId: requester.agentId }
          : { _tag: "person", personId: requester.personId };
      const documents: Array<MadeDocument> = [];
      const written: Array<Docs.Written> = [];
      for (const file of rendered.files) {
        const title =
          rendered.files.length === 1 ? request.title : `${request.title} · ${file.name}`;
        const filed = yield* Docs.fileVersion(
          request.orgId,
          requester.writer,
          {
            ...(requester._tag === "agent" && requester.answered !== null
              ? {
                  answered: {
                    messageId: requester.answered.messageId,
                    author: { _tag: "person", personId: requester.answered.personId },
                  },
                }
              : {}),
            audience: "owner_only",
          },
          {
            docOrigin: `${final.docOrigin}:${file.name}`,
            originKey: `${STORED_ID.docJob}${jobId}:${file.name}`,
            title: capText(title, 200),
            summary: `Generated ${recipe.name}`,
            owner,
            sensitive,
            file: {
              attachmentId: attachments.get(file.name)!,
              name: rendered.files.length === 1 ? namedFor(request.title, file.name) : file.name,
              mimeType: file.mimeType,
              bytes: file.bytes.length,
              sha256: file.sha256,
              pages: file.pages,
              recipe: { name: recipe.name, commit: recipe.commit },
              inputsHash: final.inputsHash,
              workerId: jobId,
              number: null,
              draft: false,
            },
          },
        );
        written.push(filed);
        documents.push({
          recordId: filed.row.recordId,
          key: filed.row.key,
          title: filed.row.title,
          version: filed.version.version,
        });
      }
      yield* sql`UPDATE avalon_doc_jobs SET collected_at = ${now},
          outcome_json = ${yield* encodeStored({ documents })}
        WHERE org_id = ${request.orgId} AND worker_id = ${jobId}`;
      return {
        jobId,
        recipe: recipe.name,
        sensitive,
        documents,
        files: [],
        written,
      } satisfies Made;
    }),
  );
});
