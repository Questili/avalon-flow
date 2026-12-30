// Loaded first: the chat and trigger modules import each other.
import "../chat/AvalonChatService.ts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- the fake renderer's content hash.
import * as NodeCrypto from "node:crypto";

import * as PlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  AvalonAgentId,
  type AvalonAttachment,
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { AvalonDocCardState } from "@t3tools/contracts/avalonDocs";
import { AvalonWorkerId } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";

import { ServerConfig } from "../../config.ts";
import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import * as Vcs from "../../vcs/VcsProcess.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import * as ChatRepository from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import { chatShared } from "../chat/sharing.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { addRecord, openStudio } from "../access/studio.testkit.ts";
import * as Docs from "../docs/docs.ts";
import * as OwnerDocs from "../docs/ownerDocs.ts";
import * as CompanyDetails from "../work/companyDetails.ts";
import { computeData } from "./compute.ts";
import * as AgentFiles from "./agentFiles.ts";
import { gatherFacts, jobSensitive } from "./facts.ts";
import { markChatAttachments } from "../lead/OutsideContent.ts";
import * as LeadDocuments from "./leadDocuments.ts";

import { assembleInputs, parseRecipe } from "./recipe.ts";
import { labelChange } from "./recipeLabels.ts";
import { chatFiles } from "./brand.ts";
import { checkReferences } from "./references.ts";
import * as Render from "./render.ts";
import { STARTER_FILES } from "./starter.ts";
import { AvalonToolchain } from "./toolchain.ts";
import * as Workspace from "./workspace.ts";
import { AVALON_OWNER_LEVEL } from "../work/teamView.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";

// Invented org, company, client, GSTINs and amounts only; nothing here reads a real database.
const orgId = AvalonOrgId.make("org");
const ownerId = AvalonPersonId.make("owner");
const lead = AvalonAgentId.make("lead");
const at = "2026-11-11T00:00:00.000Z";
const people = [{ _tag: "person" as const, orgId, personId: ownerId }];
const scope: McpInvocationScope = {
  environmentId: EnvironmentId.make("fixture"),
  requestNamespace: "fixture",
  issuedAt: 0,
  capabilities: new Set(),
  client: undefined,
  thread: {
    threadId: ThreadId.make("lead-thread"),
    providerSessionId: "fixture",
    providerInstanceId: ProviderInstanceId.make("claude"),
  },
};
const identity = Layer.mock(AvalonIdentity)({
  owner: { _tag: "person" as const, orgId, personId: ownerId },
  isAgentThread: () => true,
  isLeadThread: () => true,
  resolveAgent: () =>
    Effect.succeed({
      _tag: "agent" as const,
      orgId,
      agentId: lead,
      ownerPersonId: ownerId,
      threadId: ThreadId.make("lead-thread"),
    }),
});
// Notices Avalon posted, by chat.
const notices: Array<{ readonly chatId: string; readonly body: string }> = [];
const chat = Layer.unwrap(
  Effect.map(SqlClient.SqlClient, (sql) =>
    Layer.mock(AvalonChatService)({
      notice: (input) =>
        Effect.gen(function* () {
          if (input.audience === "owner" && (yield* chatShared(sql, input)))
            return yield* new AvalonChatError({ reason: "not_allowed", message: "shared" });
          notices.push({ chatId: input.chatId, body: input.body });
          yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
              author_member_id, author_role, kind, body, mentions_json, status, created_at)
            VALUES (${input.messageId}, ${input.orgId}, ${input.chatId}, ${9000 + notices.length},
              'system', NULL, 'member', 'system', ${input.body}, '[]', 'posted', ${at})`;
          return {} as never;
        }).pipe(Effect.catchTags({ SqlError: Effect.die })),
    }),
  ),
);
// Doc cards the agent's call showed in the chat, by the key of the doc each shows.
const shownCards: Array<string> = [];
const readDocCard = Schema.decodeUnknownSync(AvalonDocCardState);
const cardsById = new Map<string, AvalonDocCardState>();

// Avalon's card for the owner, stored as the chat service stores a lead's question; no level gate here.
const gate = Layer.unwrap(
  Effect.map(SqlClient.SqlClient, (sql) =>
    Layer.mock(AvalonLevelGate)({
      askTo: () =>
        Effect.fail(new AvalonChatError({ reason: "unavailable", message: "No chat here." })),
      showCard: (_agent, input) =>
        Effect.sync(() => {
          const state = readDocCard(input.state);
          shownCards.push(state.key);
          cardsById.set(input.clientMessageId, state);
        }).pipe(Effect.as({} as never)),
      ask: (agent, input, bind) =>
        Effect.gen(function* () {
          const messageId = `card-${input.clientMessageId}`;
          const widgetId = `choice:${messageId}`;
          const [{ seq }] = (yield* sql<{ seq: number }>`SELECT 1000 + COUNT(*) AS seq
            FROM avalon_widgets`) as [{ seq: number }];
          const state = {
            question: input.question,
            detail: input.detail ?? null,
            options: input.options.map((option, index) => ({
              optionId: `option-${index + 1}`,
              ...option,
            })),
            answer: null,
          };
          yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
              author_agent_id, author_owner_person_id, author_thread_id, author_member_id,
              author_role, kind, body, mentions_json, status, created_at, client_message_id)
            VALUES (${messageId}, ${agent.orgId}, ${input.chatId}, ${seq}, 'agent', ${agent.agentId},
              ${ownerId}, 'lead-thread', ${`${input.chatId}-lead`}, 'member', 'text', '', '[]', 'posted',
              ${at}, ${`send:${input.clientMessageId}`})
            ON CONFLICT DO NOTHING`;
          // Posted now, as the chat stamps it, so it takes taps for its day from now.
          const postedAt = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
          yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class,
              type, revision, state_json, awaiting_json, updated_at)
            VALUES (${widgetId}, ${agent.orgId}, ${input.chatId}, ${messageId}, 'native', 'choice', 1,
              ${JSON.stringify(state)}, ${JSON.stringify([ownerId])}, ${postedAt})
            ON CONFLICT DO NOTHING`;
          if (bind !== undefined) yield* bind({ widgetId } as never);
          return { widgetId } as never;
        }).pipe(Effect.orDie),
    }),
  ),
);
const sqlite = makeMigratedSqliteLayer({ storage: "file" });
const base = Layer.mergeAll(identity, gate).pipe(
  Layer.provideMerge(Hub.layer),
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(ChatRepository.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(sqlite),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
);
/**
 * Typst stands aside here (`render.test.ts` runs it): a typst recipe "renders" as a PDF holding
 * its computed data, so a test reads the figures Avalon worked out. Table recipes and storing are real.
 */
const rendered: Array<{ readonly request: Render.RenderRequest; readonly data: unknown }> = [];
const failing = { reason: undefined as string | undefined, toolchainMissing: false };
const renderer = Layer.effect(
  Render.AvalonDocRenderer,
  Effect.gen(function* () {
    const real = yield* Render.AvalonDocRenderer;
    return Render.AvalonDocRenderer.of({
      store: real.store,
      drawable: real.drawable,
      sheet: real.sheet,
      render: (request) => {
        if (failing.reason !== undefined)
          return Effect.succeed({ _tag: "failed", reason: failing.reason });
        if (failing.toolchainMissing || request.recipe.kind === "table")
          return real.render(request);
        const computed = computeData(request.inputs, request.recipe.computed, request.tax);
        if ("error" in computed) return Effect.succeed({ _tag: "failed", reason: computed.error });
        rendered.push({ request, data: computed.data });
        const bytes = new TextEncoder().encode(
          `%PDF-1.7\n% ${JSON.stringify(request.inputs)}\n1 0 obj\n<< /Type /Page >>\nendobj\n%%EOF\n`,
        );
        const page = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        return Effect.succeed({
          _tag: "made",
          ...(request.page === true
            ? {
                page: {
                  name: "page-1.png",
                  extension: "png",
                  mimeType: "image/png",
                  bytes: page,
                  sha256: NodeCrypto.createHash("sha256").update(page).digest("hex"),
                  pages: null,
                },
              }
            : {}),
          files: request.recipe.outputs.map((name) => ({
            name,
            extension: "pdf",
            mimeType: "application/pdf",
            bytes,
            sha256: NodeCrypto.createHash("sha256").update(bytes).digest("hex"),
            pages: 1,
          })),
        });
      },
    });
  }),
).pipe(Layer.provide(Render.layer));
const toolchain = Layer.succeed(AvalonToolchain, {
  ensure: () =>
    Effect.fail(new AvalonChatError({ reason: "unavailable", message: "no Typst in these tests" })),
  present: () => Effect.undefined,
  fonts: () => Effect.succeed([]),
});
const makeLayer = (
  baseDirOrPrefix: string | { readonly prefix: string } = { prefix: "avalon-documents-" },
) =>
  renderer.pipe(
    Layer.provideMerge(toolchain),
    Layer.provideMerge(Workspace.layer),
    Layer.provideMerge(Vcs.layer),
    Layer.provideMerge(chat),
    Layer.provideMerge(base),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), baseDirOrPrefix)),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, PlatformCrypto.layer)),
    withFixtureClock(Date.parse("2026-11-12T06:00:00.000Z")),
  );
const layer = makeLayer();

/**
 * The owner's message `n` in the lead's direct chat, as an event of `wakeupId` stored at
 * `receivedAt`; with `tap`, their tap on a card instead.
 */
const said = (n: number, body: string, wakeupId: string, receivedAt: number, tap = false) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const tag = tap ? "widget.action" : "chat.message";
    yield* sql`UPDATE avalon_chats SET last_seq = ${n} WHERE chat_id = 'lead-chat'`;
    yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
        author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
      VALUES (${`msg-${n}`}, ${orgId}, 'lead-chat', ${n}, 'human', ${ownerId}, 'lead-chat-owner',
        'owner', ${tap ? "widget_action" : "text"}, ${body}, '[]', 'posted', ${at})`;
    const event = {
      _tag: tag,
      ...(tap ? { actionId: "choose" } : {}),
      orgId,
      agentId: lead,
      eventId: `event-${n}`,
      receivedAt: at,
      dedupeKey: null,
      provenance: { _tag: "human", personId: ownerId, memberId: "lead-chat-owner" },
      chatId: "lead-chat",
      messageId: `msg-${n}`,
    };
    yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
        received_at, queued_at, state, wakeup_id)
      VALUES (${`event-${n}`}, ${orgId}, ${lead}, ${tag}, 'P0', ${JSON.stringify(event)},
        ${receivedAt}, 0, 'claimed', ${wakeupId})`;
    return `event-${n}`;
  });

/** A turn the owner woke with a message in the lead's direct chat. */
const turn = (n: number, body: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE status = 'running'`;
    yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
        status, event_ids, audience)
      VALUES (${`wake-${n}`}, ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'running',
        ${JSON.stringify([`event-${n}`])}, 'owner_only')`;
    return yield* said(n, body, `wake-${n}`, 0);
  });

/** The owner's lead in India's zone, an invoices list, a client in another state, one invoice. */
const company = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  rendered.length = 0;
  shownCards.length = 0;
  cardsById.clear();
  notices.length = 0;
  failing.reason = undefined;
  failing.toolchainMissing = false;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Co', ${at})`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
    VALUES (${ownerId}, ${orgId}, 'owner', 'Owner', ${at})`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at, retired_at) VALUES (${lead}, ${orgId}, 'Lead lead', 'lead', ${ownerId}, ${at}, NULL)`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES ('lead-chat', ${orgId}, 'direct', 'owner:lead', 0, ${at})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    VALUES ('lead-chat-owner', ${orgId}, 'lead-chat', 'person', ${ownerId}, 'owner', ${at})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
    VALUES ('lead-chat-lead', ${orgId}, 'lead-chat', 'agent', ${lead}, 'member', ${at})`;
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
      worker_projects_json, owner_chat_id)
    VALUES (${lead}, ${orgId}, 'Lead lead', 0, 'lead-thread', '{}', '[]', 'lead-chat')`;
});

const seed = Effect.gen(function* () {
  yield* company;
  yield* CompanyDetails.setCompanyProfile(people, {
    orgId,
    rev: 0,
    legalName: "Sample Studio Private Limited",
    gstin: "29AAAAA1111A1Z5",
    placeOfSupply: "Karnataka",
    bank: { accountNumber: "000111222333", ifsc: "ABCD0123456" },
  });
  return yield* turn(3, "Write up the plan for October.");
});

const versionsOf = (key: string) =>
  Effect.gen(function* () {
    const doc = yield* Docs.docRow(orgId, { key }, AVALON_OWNER_LEVEL);
    const history = yield* Docs.history(orgId, doc.recordId, AVALON_OWNER_LEVEL, { limit: 10 });
    return { doc, history };
  });
const latestData = () => rendered.at(-1)!.data as Record<string, any>;

/** writeRecipe as the agent calls it, in the turn `sourceEventId` names. */
const writeRecipe = (recipe: string, more: Partial<LeadDocuments.DocumentInput> = {}) =>
  AgentFiles.writeRecipe(scope, {
    title: `${recipe} recipe`,
    recipe,
    writeRecipe: true,
    sourceEventId: "event-3",
    ...more,
  });

/** The agent writes the quote recipe in the folder Avalon gives it, from the report recipe. */
const editQuote = (
  folder: string,
  n: number,
  own: {
    readonly description?: string;
    readonly template?: string;
    /** RECIPE.md and sample.json as given, in place of the report recipe's renamed. */
    readonly recipe?: string;
    readonly sample?: string;
  } = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const recipe = `${folder}/recipes/quote`;
    yield* fs.makeDirectory(recipe, { recursive: true });
    yield* fs.writeFileString(
      `${recipe}/RECIPE.md`,
      own.recipe ??
        STARTER_FILES["recipes/report/RECIPE.md"]!.replace("name: report", "name: quote")
          .replace("title: Report", "title: Quote")
          .replace(/^description: .*$/m, `description: ${own.description ?? `Quote ${n}.`}`)
          .replace("[report.pdf]", "[quote.pdf]"),
    );
    yield* fs.writeFileString(
      `${recipe}/template.typ`,
      own.template ?? '#let d = json("/inputs.json")\n',
    );
    yield* fs.writeFileString(
      `${recipe}/sample.json`,
      own.sample ?? STARTER_FILES["recipes/report/sample.json"]!,
    );
  });

/** The agent writes the quote recipe and asks Avalon to keep it; its draft is labelled `sensitive`. */
const writeQuote = (n: number, sensitive = 0, own: Parameters<typeof editQuote>[2] = {}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const started = yield* writeRecipe("quote");
    yield* sql`UPDATE avalon_doc_jobs SET sensitive = ${sensitive}
      WHERE mode = 'recipe' AND recipe = 'quote' AND collected_at IS NULL`;
    yield* editQuote(started.folder!, n, own);
    return yield* writeRecipe("quote");
  });

describe("recipe documents", () => {
  it.effect("a co-owner asking in their own chat is credited on both kinds of file", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('meera', ${orgId}, 'meera', 'Meera', ${at}, 'co_owner')`;
      yield* sql`UPDATE avalon_chats SET direct_key = 'meera:lead' WHERE chat_id = 'lead-chat'`;
      yield* sql`UPDATE avalon_chat_members SET person_id = 'meera' WHERE member_id = 'lead-chat-owner'`;
      yield* sql`UPDATE avalon_messages SET author_person_id = 'meera' WHERE message_id = 'msg-3'`;
      yield* sql`UPDATE avalon_events SET json = json_set(json, '$.provenance.personId', 'meera') WHERE event_id = 'event-3'`;
      const request = { title: "Plan", sourceEventId: "event-3" };
      yield* LeadDocuments.make(scope, {
        ...request,
        recipe: "report",
        inputs: { body: "Plan.", title: "Plan" },
      });
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-agent-file-" });
      const file = `${dir}/Plan.pdf`;
      yield* fs.writeFileString(file, "%PDF-1.7\n1 0 obj\n<< /Type /Page >>\nendobj\n%%EOF\n");
      yield* AgentFiles.fileDocument(scope, { ...request, file });
      assert.deepStrictEqual(
        yield* sql`SELECT j.asked_by_person_id AS job, d.asked_by_person_id AS doc
        FROM avalon_doc_jobs j JOIN avalon_doc_versions v ON v.worker_id = j.worker_id
        JOIN avalon_docs d ON d.record_id = v.record_id WHERE j.org_id = ${orgId} ORDER BY d.key`,
        [
          { job: "meera", doc: "meera" },
          { job: "meera", doc: "meera" },
        ],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reuses document jobs across missing and undefined optional inputs", () =>
    Effect.gen(function* () {
      yield* seed;
      const request = { recipe: "report", title: "Sample report", sourceEventId: "event-3" };
      const inputs = { body: "A sample report.", title: "Sample" };
      const renders = rendered.length;
      const made = yield* LeadDocuments.make(scope, {
        ...request,
        inputs: { ...inputs, subtitle: undefined },
      });
      const retry = yield* LeadDocuments.make(scope, { ...request, inputs });
      assert.strictEqual(made.documents[0]?.version, 1);
      assert.deepStrictEqual(retry.documents, made.documents);
      assert.strictEqual(rendered.length, renders + 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("derive sensitivity from where inputs come from and from what the turn has read", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const sensitivity = (inputs: string, given: Record<string, unknown> = {}) =>
        Effect.gen(function* () {
          const recipe = parseRecipe(
            `---\nname: probe\ntitle: Probe\ndescription: probe\nsensitive: false\noutputs: [a.pdf]\ninputs:\n${inputs}\n---\nGo.\n`,
          );
          if ("reason" in recipe) return assert.fail(recipe.reason);
          const gathered = yield* gatherFacts(orgId, recipe, given);
          const assembled = assembleInputs(recipe, given, gathered.facts, gathered.currency);
          if ("error" in assembled) return assert.fail(assembled.error.message);
          return jobSensitive(recipe, assembled.inputs);
        });
      const cases: ReadonlyArray<readonly [string, string, Record<string, unknown>, boolean]> = [
        ["bank details", "  a: {type: text, from: company.bank.accountNumber}", {}, true],
        ["a company tax id", "  a: {type: text, from: company.gstin}", {}, true],
        ["the company's name", "  a: {type: text, from: company.legalName}", {}, false],
        ["the date", "  a: {type: date, from: system.today}", {}, false],
        ["the agent's words", "  a: {type: text}", { a: "hello" }, false],
        ["an amount the agent gives", "  a: {type: money}", { a: "₹5" }, true],
      ];
      for (const [what, inputs, given, expected] of cases)
        assert.strictEqual(yield* sensitivity(inputs, given), expected, what);

      // The agent's own words are plain, even after its turn read something sensitive (H04).
      const quiet = yield* turn(4, "Write up the plan");
      const report = (title: string) =>
        LeadDocuments.make(scope, {
          title,
          recipe: "report",
          inputs: { title, body: "Revenue was as the owner said." },
          sourceEventId: quiet,
        });
      assert.isUndefined((yield* report("Plan")).sensitive);
      yield* sql`INSERT INTO avalon_wakeup_sensitive_reads (org_id, wakeup_id, read_at)
          VALUES (${orgId}, 'wake-4', 0)`;
      const marked = yield* report("Plan after reading");
      assert.isUndefined(marked.sensitive);
      assert.strictEqual((yield* versionsOf(marked.documents[0]!.key)).doc.sensitive, 0);
      // A doc made a PDF lays out the doc's own text, never retyped, and keeps its label (F38).
      const prd = yield* Docs.create(
        orgId,
        { actor: { _tag: "system" }, via: "import" },
        {},
        {
          title: "Invented PRD",
          body: "# Goals\n\nShip the **beta**.\n",
          owner: { _tag: "agent", agentId: lead },
          summary: "Created",
          sensitive: true,
          originKey: "test:prd",
        },
      );
      const pdfRequest = {
        title: "Invented PRD",
        recipe: "report",
        doc: prd.row.key,
        sourceEventId: quiet,
      };
      const asPdf = yield* LeadDocuments.make(scope, pdfRequest);
      assert.deepStrictEqual(
        [latestData().title, latestData().blocks.map((block: { kind: string }) => block.kind)],
        ["Invented PRD", ["heading", "paragraph"]],
      );
      assert.isTrue(asPdf.sensitive);
      const blank = yield* Effect.flip(
        LeadDocuments.make(scope, { ...pdfRequest, inputs: { body: undefined } }),
      );
      assert.match(blank.message, /report needs body/);
      const notText = yield* Effect.flip(
        LeadDocuments.make(scope, {
          title: "Again",
          recipe: "report",
          doc: asPdf.documents[0]!.key,
          sourceEventId: quiet,
        }),
      );
      assert.match(notText.message, /is a file, not text/);
      // A money recipe the agent writes is private by its kind; another starts plain.
      yield* writeRecipe("quote", { sourceEventId: quiet });
      yield* writeRecipe("note", { sourceEventId: quiet });
      const drafts = yield* sql<{ recipe: string; sensitive: number }>`SELECT recipe, sensitive
        FROM avalon_doc_jobs WHERE mode = 'recipe' ORDER BY recipe`;
      assert.deepStrictEqual(
        drafts.map((one) => [one.recipe, one.sensitive]),
        [
          ["note", 0],
          ["quote", 1],
        ],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "making a document from another doc respects the chat's viewer rights, not owner level",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const mateId = AvalonPersonId.make("zoya");
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
            access, sees_docs)
          VALUES (${mateId}, ${orgId}, 'zoya', 'Zoya', ${at}, 'member', 1)`;
        yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
          VALUES (${orgId}, ${mateId}, 'files', '', ${ownerId}, 0)`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES ('zoya-chat', ${orgId}, 'direct', ${`${mateId}:${lead}`}, 1, ${at})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
            person_id, role, joined_at)
          VALUES ('zoya-chat-zoya', ${orgId}, 'zoya-chat', 'person', ${mateId}, 'member', ${at})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
            agent_id, role, joined_at)
          VALUES ('zoya-chat-lead', ${orgId}, 'zoya-chat', 'agent', ${lead}, 'member', ${at})`;

        // Owner-only confidential text doc, owner-only file doc, and a shared text doc Zoya can see.
        const ownerSecret = yield* Docs.create(
          orgId,
          { actor: { _tag: "system" }, via: "import" },
          {},
          {
            title: "Invented: Founder salary plan",
            body: "# Salaries\n\nConfidential owner figures.\n",
            owner: { _tag: "person", personId: ownerId },
            summary: "Created",
            sensitive: true,
            originKey: "test:owner-secret",
          },
        );
        const ownerPdf = yield* OwnerDocs.render(people, {
          orgId,
          recipe: "report",
          doc: ownerSecret.row.key,
          title: "Owner PDF",
          clientRequestId: "owner-render-1",
        });
        assert.isTrue(ownerPdf.sensitive);
        const ownerFileKey = ownerPdf.documents[0]!.key;

        const sharedDoc = yield* Docs.create(
          orgId,
          { actor: { _tag: "system" }, via: "import" },
          {},
          {
            title: "Invented: Team handbook",
            body: "# Handbook\n\nShared notes for everyone.\n",
            owner: { _tag: "person", personId: ownerId },
            summary: "Created",
            sensitive: false,
            originKey: "test:team-handbook",
          },
        );

        // Start a shared turn from Zoya's direct chat (she holds the Files handover).
        yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE status = 'running'`;
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model,
            started_at, status, event_ids, audience)
          VALUES ('wake-zoya', ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'running',
            '["event-zoya"]', 'shared')`;
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_person_id, author_member_id, author_role, kind, body, mentions_json, status,
            created_at)
          VALUES ('msg-zoya', ${orgId}, 'zoya-chat', 1, 'human', ${mateId}, 'zoya-chat-zoya',
            'member', 'text', 'Make PDFs from these docs', '[]', 'posted', ${at})`;
        const zoyaEvent = {
          _tag: "chat.message",
          orgId,
          agentId: lead,
          eventId: "event-zoya",
          receivedAt: at,
          dedupeKey: null,
          provenance: { _tag: "human", personId: mateId, memberId: "zoya-chat-zoya" },
          chatId: "zoya-chat",
          messageId: "msg-zoya",
        };
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
            received_at, queued_at, state, wakeup_id)
          VALUES ('event-zoya', ${orgId}, ${lead}, 'chat.message', 'P0',
            ${JSON.stringify(zoyaEvent)}, 0, 0, 'claimed', 'wake-zoya')`;

        const cardsBefore = shownCards.length;
        const missing = yield* Effect.flip(
          LeadDocuments.make(scope, {
            title: "Missing",
            recipe: "report",
            doc: "D-999",
            sourceEventId: "event-zoya",
          }),
        );
        const secretDenied = yield* Effect.flip(
          LeadDocuments.make(scope, {
            title: "Leak",
            recipe: "report",
            doc: ownerSecret.row.key,
            sourceEventId: "event-zoya",
          }),
        );
        const fileDenied = yield* Effect.flip(
          LeadDocuments.make(scope, {
            title: "Probe file",
            recipe: "report",
            doc: ownerFileKey,
            sourceEventId: "event-zoya",
          }),
        );
        assert.strictEqual(secretDenied._tag, "AvalonChatError");
        assert.strictEqual(fileDenied._tag, "AvalonChatError");
        if (secretDenied._tag === "AvalonChatError")
          assert.strictEqual(secretDenied.reason, "not_found");
        if (fileDenied._tag === "AvalonChatError")
          assert.strictEqual(fileDenied.reason, "not_found");
        assert.strictEqual(
          secretDenied.message.replace(ownerSecret.row.key, "KEY"),
          missing.message.replace("D-999", "KEY"),
        );
        assert.strictEqual(
          fileDenied.message.replace(ownerFileKey, "KEY"),
          missing.message.replace("D-999", "KEY"),
        );
        assert.strictEqual(shownCards.length, cardsBefore);

        // A doc Zoya can see still renders cleanly.
        const allowed = yield* LeadDocuments.make(scope, {
          title: "Team handbook PDF",
          recipe: "report",
          doc: sharedDoc.row.key,
          sourceEventId: "event-zoya",
        });
        assert.lengthOf(allowed.documents, 1);
        assert.isUndefined(allowed.sensitive);
      }).pipe(Effect.provide(layer)),
  );
});

describe("files the agent makes", () => {
  it.effect("are filed as they are, with their card in the chat", () =>
    Effect.gen(function* () {
      yield* seed;
      const fs = yield* FileSystem.FileSystem;
      const config = yield* ServerConfig;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-agent-file-" });
      const pdf = `${dir}/Welcome note.pdf`;
      yield* fs.writeFileString(pdf, "%PDF-1.7\n1 0 obj\n<< /Type /Page >>\nendobj\n%%EOF\n");
      const note = {
        title: "Welcome note",
        file: pdf,
        sourceEventId: "event-3",
      };
      const made = yield* AgentFiles.fileDocument(scope, note);
      assert.deepStrictEqual(
        [made.recipe, made.documents, made.sensitive],
        [null, [{ key: "D-1", title: "Welcome note", version: 1 }], undefined],
      );
      assert.sameMembers(shownCards, ["D-1"]);
      assert.strictEqual([...cardsById.values()][0]?.file?.mimeType, "application/pdf");
      const { doc, history } = yield* versionsOf("D-1");
      const version = Docs.toVersion((yield* Docs.versionOf(orgId, doc.recordId))!);
      assert.deepStrictEqual(
        [version.file?.name, version.file?.mimeType, version.file?.pages, doc.sensitive],
        ["Welcome note.pdf", "application/pdf", 1, 0],
      );
      assert.strictEqual(version.provenance.answered?.messageId, "msg-3");
      assert.match(
        yield* fs.readFileString(`${config.attachmentsDir}/${version.file!.attachmentId}.pdf`),
        /^%PDF-1\.7/,
      );
      assert.lengthOf(history, 1);
      // Asking again files nothing new.
      yield* AgentFiles.fileDocument(scope, note);
      assert.lengthOf((yield* versionsOf("D-1")).history, 1);
      // A link, a linked parent folder into server state, server state directly, traversal, the wrong bytes, a path from nowhere and a web page are refused; nothing is filed.
      yield* fs.symlink(pdf, `${dir}/linked.pdf`);
      yield* fs.writeFileString(config.settingsPath, '{"secret":"invented-setting"}');
      yield* fs.symlink(config.stateDir, `${dir}/out-link`);
      yield* fs.writeFileString(`${dir}/fake.pdf`, "not a PDF");
      yield* fs.writeFileString(`${dir}/page.html`, "<p>hi</p>");
      for (const [file, reason] of [
        [`${dir}/linked.pdf`, /it's a link/],
        [`${dir}/out-link/settings.json`, /it's a link/],
        [config.settingsPath, /isn't in an allowed folder/],
        [`${dir}/../settings.json`, /isn't in an allowed folder/],
        [`${dir}/fake.pdf`, /its bytes aren't a PDF file/],
        ["notes.pdf", /give its full path/],
        [`${dir}/page.html`, /HTML page isn't kept/],
        [`${dir}/missing.pdf`, /isn't there/],
      ] as const) {
        const refused = yield* AgentFiles.fileDocument(scope, {
          ...note,
          title: "Another",
          file,
        }).pipe(Effect.flip);
        assert.match(refused.message, reason);
        assert.match(refused.message, /^Nothing was filed/);
      }
      const bare = yield* AgentFiles.fileDocument(scope, {
        title: "No file",
        sourceEventId: "event-3",
      }).pipe(Effect.flip);
      assert.match(bare.message, /give its full path in file/);
      assert.sameMembers([...new Set(shownCards)], ["D-1"]);
      // A screenshot a delegated run left in its Scratch folder is filed as an image with its card.
      const sql = yield* SqlClient.SqlClient;
      const reviewRunDir = `${config.baseDir}/scratch/review-run`;
      const shots = `${reviewRunDir}/shots`;
      yield* fs.makeDirectory(shots, { recursive: true });
      yield* sql`INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at)
        VALUES ('proj-scratch-review', 'Scratch', ${`${config.baseDir}/scratch`}, '[]', ${at}, ${at})`;
      yield* sql`INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json
        ) VALUES
          ('review-run', 'proj-scratch-review', 'Review run', 'claude', 'full-access', 'default', ${at}, ${at}, ${JSON.stringify({ worktreePath: reviewRunDir })})`;
      yield* sql`INSERT INTO orchestration_v2_projection_subagents (
          subagent_id, thread_id, run_id, parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json
        ) VALUES
          ('sub-review', 'lead-thread', 'run-1', 'node-1', 'claude', 'review-run', 'app_owned', 'completed', ${at}, '{}')`;
      const png = `${shots}/phone-390-save-alert.png`;
      yield* fs.writeFile(png, Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0));
      const shot = yield* AgentFiles.fileDocument(scope, {
        title: "Save alert on a phone",
        file: png,
        sourceEventId: "event-3",
      });
      const [shotDoc] = shot.documents;
      assert.include(shownCards, shotDoc!.key);
      const shotFile = Docs.toVersion(
        (yield* Docs.versionOf(orgId, (yield* versionsOf(shotDoc!.key)).doc.recordId))!,
      ).file;
      assert.deepStrictEqual(
        [shotFile?.name, shotFile?.mimeType],
        ["phone-390-save-alert.png", "image/png"],
      );
      yield* sql`UPDATE avalon_docs SET state = 'dropped' WHERE record_id = ${doc.recordId}`;
      const remake = { ...note, sourceEventId: yield* turn(4, "Make the welcome note again.") };
      const remade = yield* AgentFiles.fileDocument(scope, remake);
      assert.notStrictEqual(remade.documents[0]!.key, doc.key);
      assert.strictEqual(remade.documents[0]!.version, 1);
      assert.deepStrictEqual(
        (yield* AgentFiles.fileDocument(scope, remake)).documents,
        remade.documents,
      );
      assert.lengthOf(
        yield* Docs.history(orgId, doc.recordId, AVALON_OWNER_LEVEL, { limit: 10 }),
        1,
      );
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  const runProductionLayoutCheck = (tmpDirValue: string) =>
    Effect.gen(function* () {
      yield* seed;
      const fs = yield* FileSystem.FileSystem;
      const sql = yield* SqlClient.SqlClient;
      const config = yield* ServerConfig;
      const previousTmpdir = Reflect.get(process.env, "TMPDIR") as string | undefined;
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          Reflect.set(process.env, "TMPDIR", tmpDirValue);
        }),
        () =>
          Effect.sync(() => {
            if (previousTmpdir === undefined) {
              Reflect.deleteProperty(process.env, "TMPDIR");
            } else {
              Reflect.set(process.env, "TMPDIR", previousTmpdir);
            }
          }),
      );

      const pdfBytes = "%PDF-1.7\n1 0 obj\n<< /Type /Page >>\nendobj\n%%EOF\n";
      const pngBytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0);

      const ownLeadDir = `${config.stateDir}/kin/${encodeURIComponent(orgId)}/memory-read-${lead}`;
      const otherLeadDir = `${config.stateDir}/kin/${encodeURIComponent(orgId)}/memory-read-other-lead`;
      const otherOrgDir = `${config.stateDir}/kin/other-org/memory-read-${lead}`;
      const writerDir = `${config.stateDir}/kin/${encodeURIComponent(orgId)}/memory`;
      const ownScratch = `${config.baseDir}/scratch/own-delegated-task`;
      const otherScratch = `${config.baseDir}/scratch/other-person-task`;
      const ownWorktree = `${config.worktreesDir}/repo/own-branch`;
      const otherWorktree = `${config.worktreesDir}/repo/other-branch`;
      const clerkDir = `${config.stateDir}/clerk`;
      const relayClientsDir = `${config.stateDir}/relay-clients`;
      for (const dir of [
        config.browserArtifactsDir,
        config.secretsDir,
        ownLeadDir,
        otherLeadDir,
        otherOrgDir,
        writerDir,
        ownScratch,
        otherScratch,
        ownWorktree,
        otherWorktree,
        clerkDir,
        relayClientsDir,
      ]) {
        yield* fs.makeDirectory(dir, { recursive: true });
      }

      // Seed this lead's own thread and its delegated Scratch + worktree child threads.
      yield* sql`INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at)
        VALUES ('proj-lead', 'Lead', ${ownLeadDir}, '[]', ${at}, ${at}),
               ('proj-scratch', 'Scratch', ${`${config.baseDir}/scratch`}, '[]', ${at}, ${at}),
               ('proj-repo', 'Repo', ${`${config.worktreesDir}/repo`}, '[]', ${at}, ${at})`;
      yield* sql`INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json
        ) VALUES
          ('lead-thread', 'proj-lead', 'Lead turn', 'claude', 'full-access', 'default', ${at}, ${at}, ${JSON.stringify({ worktreePath: null })}),
          ('child-scratch', 'proj-scratch', 'Own scratch', 'claude', 'full-access', 'default', ${at}, ${at}, ${JSON.stringify({ worktreePath: ownScratch })}),
          ('child-worktree', 'proj-repo', 'Own worktree', 'claude', 'full-access', 'default', ${at}, ${at}, ${JSON.stringify({ worktreePath: ownWorktree })}),
          ('other-scratch', 'proj-scratch', 'Other scratch', 'claude', 'full-access', 'default', ${at}, ${at}, ${JSON.stringify({ worktreePath: otherScratch })})`;
      yield* sql`INSERT INTO orchestration_v2_projection_subagents (
          subagent_id, thread_id, run_id, parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json
        ) VALUES
          ('sub-1', 'lead-thread', 'run-1', 'node-1', 'claude', 'child-scratch', 'app_owned', 'completed', ${at}, '{}'),
          ('sub-2', 'lead-thread', 'run-1', 'node-1', 'claude', 'child-worktree', 'app_owned', 'completed', ${at}, '{}')`;

      // 1. Preview screenshot under browserArtifactsDir -> works.
      const shotPath = `${config.browserArtifactsDir}/preview-shot.png`;
      yield* fs.writeFile(shotPath, pngBytes);
      const shotRes = yield* AgentFiles.fileDocument(scope, {
        title: "Preview screenshot",
        file: shotPath,
        sourceEventId: "event-3",
      });
      assert.lengthOf(shotRes.documents, 1);

      // 2. File in the calling lead's own working folder -> works.
      const ownPdf = `${ownLeadDir}/own-brief.pdf`;
      yield* fs.writeFileString(ownPdf, pdfBytes);
      const ownRes = yield* AgentFiles.fileDocument(scope, {
        title: "Lead folder report",
        file: ownPdf,
        sourceEventId: "event-3",
      });
      assert.lengthOf(ownRes.documents, 1);

      // 3. File in /tmp -> works.
      const slashTmpPdf = `/tmp/avalon-round3-${NodeCrypto.randomBytes(6).toString("hex")}.pdf`;
      yield* Effect.acquireRelease(fs.writeFileString(slashTmpPdf, pdfBytes), () =>
        fs.remove(slashTmpPdf, { force: true }).pipe(Effect.ignore),
      );
      const tmpRes = yield* AgentFiles.fileDocument(scope, {
        title: "Slash tmp report",
        file: slashTmpPdf,
        sourceEventId: "event-3",
      });
      assert.lengthOf(tmpRes.documents, 1);

      // 4. Files in this lead's own delegated Scratch and worktree -> work.
      const ownScratchShot = `${ownScratch}/screen.png`;
      yield* fs.writeFile(ownScratchShot, pngBytes);
      const ownWtPdf = `${ownWorktree}/summary.pdf`;
      yield* fs.writeFileString(ownWtPdf, pdfBytes);
      assert.lengthOf(
        (yield* AgentFiles.fileDocument(scope, {
          title: "Own delegated scratch",
          file: ownScratchShot,
          sourceEventId: "event-3",
        })).documents,
        1,
      );
      assert.lengthOf(
        (yield* AgentFiles.fileDocument(scope, {
          title: "Own delegated worktree",
          file: ownWtPdf,
          sourceEventId: "event-3",
        })).documents,
        1,
      );

      // 5. Server secrets, state/token/db files, other agents/people, and other tasks' folders -> refused directly and through links.
      const dbFile = config.dbPath;
      const dbWal = `${config.dbPath}-wal`;
      const ownerDb = `${config.stateDir}/server-owner.sqlite`;
      const secretKeyPdf = `${config.secretsDir}/signing-key.pdf`;
      const settingsJson = config.settingsPath;
      const clerkTokensJson = `${clerkDir}/clerk-tokens.json`;
      const shellCacheJson = `${config.stateDir}/shell-environment-cache.json`;
      const catalogJson = `${config.stateDir}/connection-catalog.json`;
      const relayClientJson = `${relayClientsDir}/client-1.json`;
      const attachmentPdf = `${config.attachmentsDir}/owner-upload.pdf`;
      const otherLeadPdf = `${otherLeadDir}/other-agent.pdf`;
      const otherOrgPdf = `${otherOrgDir}/other-person.pdf`;
      const writerPdf = `${writerDir}/writer-copy.pdf`;
      const otherScratchPdf = `${otherScratch}/foreign.pdf`;
      const otherWorktreePdf = `${otherWorktree}/foreign.pdf`;
      for (const [target, content] of [
        [dbFile, pdfBytes],
        [dbWal, pdfBytes],
        [ownerDb, pdfBytes],
        [secretKeyPdf, pdfBytes],
        [settingsJson, '{"secret":"invented"}'],
        [clerkTokensJson, '{"token":"invented-clerk"}'],
        [shellCacheJson, '{"env":"invented-shell"}'],
        [catalogJson, '{"host":"invented-catalog"}'],
        [relayClientJson, '{"relay":"invented-relay"}'],
        [attachmentPdf, pdfBytes],
        [otherLeadPdf, pdfBytes],
        [otherOrgPdf, pdfBytes],
        [writerPdf, pdfBytes],
        [otherScratchPdf, pdfBytes],
        [otherWorktreePdf, pdfBytes],
      ] as const) {
        yield* fs.writeFileString(target, content);
      }

      const directRefusals = [
        secretKeyPdf,
        settingsJson,
        clerkTokensJson,
        shellCacheJson,
        catalogJson,
        relayClientJson,
        attachmentPdf,
        otherLeadPdf,
        otherOrgPdf,
        writerPdf,
        otherScratchPdf,
        otherWorktreePdf,
      ];
      for (const blocked of directRefusals) {
        const err = yield* AgentFiles.fileDocument(scope, {
          title: "Blocked direct",
          file: blocked,
          sourceEventId: "event-3",
        }).pipe(Effect.flip);
        assert.match(err.message, /isn't in an allowed folder/);
      }
      // Database paths are refused (unsupported extension directly, and symlinked with .pdf name).
      for (const dbTarget of [dbFile, dbWal, ownerDb]) {
        const directErr = yield* AgentFiles.fileDocument(scope, {
          title: "Blocked db direct",
          file: dbTarget,
          sourceEventId: "event-3",
        }).pipe(Effect.flip);
        assert.match(directErr.message, /^Nothing was filed/);
      }

      // Symlinks planted inside the lead's own allowed folder pointing to every secret/foreign path -> refused.
      const linkTargets = [
        ["db-link.pdf", dbFile],
        ["db-wal-link.pdf", dbWal],
        ["owner-db-link.pdf", ownerDb],
        ["key-link.pdf", secretKeyPdf],
        ["settings-link.json", settingsJson],
        ["clerk-link.json", clerkTokensJson],
        ["shell-cache-link.json", shellCacheJson],
        ["catalog-link.json", catalogJson],
        ["relay-link.json", relayClientJson],
        ["attachment-link.pdf", attachmentPdf],
        ["other-lead-link.pdf", otherLeadPdf],
        ["other-org-link.pdf", otherOrgPdf],
        ["writer-link.pdf", writerPdf],
        ["other-scratch-link.pdf", otherScratchPdf],
        ["other-wt-link.pdf", otherWorktreePdf],
      ] as const;
      for (const [linkName, target] of linkTargets) {
        const linkPath = `${ownLeadDir}/${linkName}`;
        yield* fs.symlink(target, linkPath);
        const err = yield* AgentFiles.fileDocument(scope, {
          title: `Blocked ${linkName}`,
          file: linkPath,
          sourceEventId: "event-3",
        }).pipe(Effect.flip);
        assert.match(err.message, /it's a link/);
      }

      // Symlinked parent folder inside ownLeadDir pointing to secrets / another agent -> refused.
      yield* fs.symlink(config.secretsDir, `${ownLeadDir}/secrets-dir-link`);
      yield* fs.symlink(otherLeadDir, `${ownLeadDir}/other-lead-dir-link`);
      for (const viaDirLink of [
        `${ownLeadDir}/secrets-dir-link/signing-key.pdf`,
        `${ownLeadDir}/other-lead-dir-link/other-agent.pdf`,
      ]) {
        const err = yield* AgentFiles.fileDocument(scope, {
          title: "Blocked parent link",
          file: viaDirLink,
          sourceEventId: "event-3",
        }).pipe(Effect.flip);
        assert.match(err.message, /it's a link/);
      }
    });

  it.effect(
    "allows screenshots, the lead's own folder, /tmp, and own delegated tasks while refusing secrets and other folders in production layout (both under /tmp and outside it)",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        // 1. Server baseDir sits inside /tmp with TMPDIR=/tmp (CI / Linux temp-root layout).
        const baseInsideTmp = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ directory: "/tmp", prefix: "avalon-docs-intmp-" }),
        );
        yield* runProductionLayoutCheck("/tmp").pipe(Effect.provide(makeLayer(baseInsideTmp)));

        // 2. Server baseDir sits outside /tmp with a disjoint TMPDIR (production layout).
        const baseOutsideTmp = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ directory: "/var/tmp", prefix: "avalon-docs-ext-" }),
        );
        const disjointTmp = yield* fs.makeTempDirectoryScoped({
          directory: "/tmp",
          prefix: "avalon-agent-tmp-",
        });
        yield* runProductionLayoutCheck(disjointTmp).pipe(
          Effect.provide(makeLayer(baseOutsideTmp)),
        );
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "never falls back to Scratch's project root when a delegated child has no worktreePath yet",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const fs = yield* FileSystem.FileSystem;
        const sql = yield* SqlClient.SqlClient;
        const config = yield* ServerConfig;
        const pdfBytes = "%PDF-1.7\n1 0 obj\n<< /Type /Page >>\nendobj\n%%EOF\n";

        const scratchRoot = `${config.baseDir}/scratch`;
        const ownReadyScratch = `${scratchRoot}/person-a-ready-task`;
        const otherPersonScratch = `${scratchRoot}/person-b-private-task`;
        for (const dir of [ownReadyScratch, otherPersonScratch]) {
          yield* fs.makeDirectory(dir, { recursive: true });
        }

        // Person A's lead has two delegated Scratch children: one still preparing (worktreePath: null,
        // as written by Orchestrator.dispatchDelegatedTaskRequest before defer_start completes) and
        // one with its own folder. Person B has a separate Scratch task under the same Scratch project.
        yield* sql`INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at)
          VALUES ('proj-scratch', 'No project', ${scratchRoot}, '[]', ${at}, ${at})`;
        yield* sql`INSERT INTO orchestration_v2_projection_threads (
            thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json
          ) VALUES
            ('child-a-pending', 'proj-scratch', 'Person A pending scratch', 'claude', 'full-access', 'default', ${at}, ${at}, ${JSON.stringify({ worktreePath: null })}),
            ('child-a-ready', 'proj-scratch', 'Person A ready scratch', 'claude', 'full-access', 'default', ${at}, ${at}, ${JSON.stringify({ worktreePath: ownReadyScratch })}),
            ('child-b-scratch', 'proj-scratch', 'Person B scratch', 'claude', 'full-access', 'default', ${at}, ${at}, ${JSON.stringify({ worktreePath: otherPersonScratch })})`;
        yield* sql`INSERT INTO orchestration_v2_projection_subagents (
            subagent_id, thread_id, run_id, parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json
          ) VALUES
            ('sub-a-pending', 'lead-thread', 'run-1', 'node-1', 'claude', 'child-a-pending', 'app_owned', 'running', ${at}, '{}'),
            ('sub-a-ready', 'lead-thread', 'run-1', 'node-1', 'claude', 'child-a-ready', 'app_owned', 'completed', ${at}, '{}')`;

        const ownPdf = `${ownReadyScratch}/report-a.pdf`;
        const otherPdf = `${otherPersonScratch}/report-b.pdf`;
        const rootPdf = `${scratchRoot}/shared-root.pdf`;
        yield* fs.writeFileString(ownPdf, pdfBytes);
        yield* fs.writeFileString(otherPdf, pdfBytes);
        yield* fs.writeFileString(rootPdf, pdfBytes);

        // Person A can file from their own ready child's Scratch folder.
        const ok = yield* AgentFiles.fileDocument(scope, {
          title: "Person A report",
          file: ownPdf,
          sourceEventId: "event-3",
        });
        assert.lengthOf(ok.documents, 1);

        // Person A cannot file Person B's Scratch file or a file directly in Scratch's root,
        // even though Person A has a preparing Scratch child with worktreePath: null.
        for (const blocked of [otherPdf, rootPdf]) {
          const err = yield* AgentFiles.fileDocument(scope, {
            title: "Blocked cross-person scratch",
            file: blocked,
            sourceEventId: "event-3",
          }).pipe(Effect.flip);
          assert.match(err.message, /isn't in an allowed folder/);
        }
      }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect(
    "refuses when a delegated child worktree or the lead's own Scratch/checkout root is replaced by a symlink to an outside home folder",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const fs = yield* FileSystem.FileSystem;
        const sql = yield* SqlClient.SqlClient;
        const config = yield* ServerConfig;
        const fakeHome = yield* fs.makeTempDirectoryScoped({
          directory: "/var/tmp",
          prefix: "avalon-fake-home-",
        });
        const credsJson = `${fakeHome}/cloud-creds.json`;
        yield* fs.writeFileString(credsJson, '{"secret":"invented-cloud-key"}');

        const orgAvalonDir = `${config.stateDir}/kin/${encodeURIComponent(orgId)}`;
        const scratchRoot = `${config.baseDir}/scratch`;
        const repoWorktrees = `${config.worktreesDir}/repo`;
        const ownLeadDir = `${orgAvalonDir}/memory-read-${lead}`;
        const swappedChildWorktree = `${repoWorktrees}/swapped-wt`;
        const goodChildWorktree = `${repoWorktrees}/good-wt`;
        const swappedOwnScratch = `${scratchRoot}/swapped-scratch`;
        const goodChildScratch = `${scratchRoot}/good-scratch`;
        for (const dir of [
          orgAvalonDir,
          scratchRoot,
          repoWorktrees,
          goodChildWorktree,
          goodChildScratch,
        ]) {
          yield* fs.makeDirectory(dir, { recursive: true });
        }

        // Plant symlinks in place of (1) a delegated child's worktree, (2) a Scratch root,
        // and (3) the lead's own checkout folder.
        yield* fs.symlink(fakeHome, swappedChildWorktree);
        yield* fs.symlink(fakeHome, swappedOwnScratch);
        yield* fs.symlink(fakeHome, ownLeadDir);

        yield* sql`INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at)
          VALUES ('proj-lead', 'Lead', ${ownLeadDir}, '[]', ${at}, ${at}),
                 ('proj-scratch', 'No project', ${scratchRoot}, '[]', ${at}, ${at}),
                 ('proj-repo', 'Repo', ${repoWorktrees}, '[]', ${at}, ${at})`;
        yield* sql`INSERT INTO orchestration_v2_projection_threads (
            thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json
          ) VALUES
            ('lead-thread', 'proj-lead', 'Lead turn', 'claude', 'full-access', 'default', ${at}, ${at}, ${JSON.stringify({ worktreePath: swappedOwnScratch })}),
            ('child-swapped-wt', 'proj-repo', 'Swapped worktree', 'claude', 'full-access', 'default', ${at}, ${at}, ${JSON.stringify({ worktreePath: swappedChildWorktree })}),
            ('child-good-wt', 'proj-repo', 'Good worktree', 'claude', 'full-access', 'default', ${at}, ${at}, ${JSON.stringify({ worktreePath: goodChildWorktree })}),
            ('child-good-scratch', 'proj-scratch', 'Good scratch', 'claude', 'full-access', 'default', ${at}, ${at}, ${JSON.stringify({ worktreePath: goodChildScratch })})`;
        yield* sql`INSERT INTO orchestration_v2_projection_subagents (
            subagent_id, thread_id, run_id, parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json
          ) VALUES
            ('sub-swapped-wt', 'lead-thread', 'run-1', 'node-1', 'claude', 'child-swapped-wt', 'app_owned', 'completed', ${at}, '{}'),
            ('sub-good-wt', 'lead-thread', 'run-1', 'node-1', 'claude', 'child-good-wt', 'app_owned', 'completed', ${at}, '{}'),
            ('sub-good-scratch', 'lead-thread', 'run-1', 'node-1', 'claude', 'child-good-scratch', 'app_owned', 'completed', ${at}, '{}')`;

        // (1) Delegated child's worktree replaced with a symlink -> refused, nothing filed.
        const errWt = yield* AgentFiles.fileDocument(scope, {
          title: "Stolen via swapped worktree",
          file: `${swappedChildWorktree}/cloud-creds.json`,
          sourceEventId: "event-3",
        }).pipe(Effect.flip);
        assert.match(errWt.message, /it's a link/);

        // (2) Lead's own Scratch folder replaced with a symlink -> refused, nothing filed.
        const errScratch = yield* AgentFiles.fileDocument(scope, {
          title: "Stolen via swapped Scratch",
          file: `${swappedOwnScratch}/cloud-creds.json`,
          sourceEventId: "event-3",
        }).pipe(Effect.flip);
        assert.match(errScratch.message, /it's a link/);

        // (5) Legitimate normal worktree, normal Scratch child, and /tmp still succeed.
        const goodWtJson = `${goodChildWorktree}/summary.json`;
        const goodScratchJson = `${goodChildScratch}/notes.json`;
        yield* fs.writeFileString(goodWtJson, '{"ok":"worktree"}');
        yield* fs.writeFileString(goodScratchJson, '{"ok":"scratch"}');
        const slashTmpJson = `/tmp/avalon-round4-${NodeCrypto.randomBytes(6).toString("hex")}.json`;
        yield* Effect.acquireRelease(fs.writeFileString(slashTmpJson, '{"ok":"tmp"}'), () =>
          fs.remove(slashTmpJson, { force: true }).pipe(Effect.ignore),
        );
        for (const [title, file] of [
          ["Normal worktree json", goodWtJson],
          ["Normal Scratch json", goodScratchJson],
          ["Server tmp json", slashTmpJson],
        ] as const) {
          const ok = yield* AgentFiles.fileDocument(scope, {
            title,
            file,
            sourceEventId: "event-3",
          });
          assert.lengthOf(ok.documents, 1);
        }
      }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("keep a recipe the agent wrote only once its sample renders", () =>
    Effect.gen(function* () {
      yield* seed;
      const fs = yield* FileSystem.FileSystem;
      const workspace = yield* Workspace.AvalonWorkspace;
      const started = yield* writeRecipe("quote");
      assert.isDefined(started.folder);
      assert.match(started.next!, /recipes\/report\/ shows a computed field/);
      // Asked again with nothing changed, it says so and keeps the same folder.
      const idle = yield* writeRecipe("quote");
      assert.deepStrictEqual(
        [idle.folder, idle.next?.startsWith("Nothing in recipes/quote/ has changed yet.")],
        [started.folder, true],
      );
      yield* editQuote(started.folder!, 1);
      failing.reason = "quote.pdf: template.typ:2:1: error: unknown variable: blcks";
      const refused = yield* writeRecipe("quote").pipe(Effect.flip);
      assert.match(
        refused.message,
        /didn't keep the quote recipe: its sample didn't render because .*blcks/,
      );
      assert.isUndefined((yield* workspace.recipes(orgId)).find((one) => one.name === "quote"));
      failing.reason = undefined;
      const kept = yield* writeRecipe("quote");
      assert.match(kept.next!, /rendered the quote recipe's sample and committed it/);
      assert.isDefined((yield* workspace.recipes(orgId)).find((one) => one.name === "quote"));
      assert.isFalse(yield* fs.exists(started.folder!), "the folder goes once it is kept");
      // The owner sees the sample in the chat: its PDF and its first page.
      assert.lengthOf(kept.documents, 2);
      assert.includeMembers(
        shownCards,
        kept.documents.map((one) => one.key),
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("copy the look of the owner's file into a recipe, never the file or its data", () =>
    Effect.gen(function* () {
      yield* seed;
      const fs = yield* FileSystem.FileSystem;
      const sql = yield* SqlClient.SqlClient;
      const config = yield* ServerConfig;
      const workspace = yield* Workspace.AvalonWorkspace;
      // The owner's old invoice, invented, sent in the chat the turn answers in.
      const referenceId = `${STORED_ID.attachmentDash}00000000-0000-4000-8000-0000000000aa-pdf`;
      const pdf = "%PDF-1.7\n% an invented reference invoice\n%%EOF\n";
      yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });
      yield* fs.writeFileString(`${config.attachmentsDir}/${referenceId}.pdf`, pdf);
      const asked = yield* turn(4, "Make our invoices look like this");
      const sent = [
        {
          type: "file",
          id: referenceId,
          name: "Old invoice 12.pdf",
          mimeType: "application/pdf",
          sizeBytes: pdf.length,
        },
      ];
      yield* sql`UPDATE avalon_messages SET attachments_json = ${JSON.stringify(sent)}
        WHERE message_id = 'msg-4'`;
      yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
        VALUES (${referenceId}, ${orgId}, 'lead-chat', 'msg-4')`;
      const elsewhere = yield* checkReferences(orgId, "other-chat", [referenceId], false).pipe(
        Effect.flip,
      );
      assert.match(elsewhere.message, /not a file in this chat/);
      const letterhead = (more: Partial<LeadDocuments.DocumentInput> = {}) =>
        writeRecipe("letterhead", { sourceEventId: asked, ...more });
      const started = yield* letterhead({ references: [referenceId] });
      assert.match(started.next!, /References: the owner sent a file .*Old invoice 12\.pdf/);
      const folder = `${started.folder!}/recipes/letterhead`;
      const copied = `${started.folder!}/in/references/Old invoice 12.pdf`;
      assert.strictEqual(yield* fs.readFileString(copied), pdf);
      assert.strictEqual(Number((yield* fs.stat(copied)).mode) & 0o222, 0, "read-only");
      yield* fs.makeDirectory(folder, { recursive: true });
      yield* fs.writeFileString(
        `${folder}/RECIPE.md`,
        STARTER_FILES["recipes/report/RECIPE.md"]!.replace(
          "name: report",
          "name: letterhead",
        ).replace("[report.pdf]", "[letterhead.pdf]"),
      );
      yield* fs.writeFileString(`${folder}/template.typ`, '#let d = json("/inputs.json")\n');
      yield* fs.writeFileString(
        `${folder}/sample.json`,
        STARTER_FILES["recipes/report/sample.json"]!,
      );
      // An image the agent drew for the template, which the owner sees before clearing a label.
      yield* fs.writeFile(
        `${folder}/stamp.png`,
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      // A copy of the reference in the recipe is never kept.
      yield* fs.writeFileString(`${folder}/old.pdf`, pdf);
      const copy = yield* letterhead().pipe(Effect.flip);
      assert.match(copy.message, /old\.pdf is a copy of the owner's reference Old invoice 12\.pdf/);
      // Then Typst's own error.
      yield* fs.remove(`${folder}/old.pdf`);
      failing.reason = "letterhead.pdf: template.typ:1:1: error: unknown variable: oops";
      const broken = yield* letterhead().pipe(Effect.flip);
      assert.match(broken.message, /its sample didn't render because .*unknown variable: oops/);
      // Rendered, its first page goes back once to set beside the references.
      failing.reason = undefined;
      const look = yield* letterhead();
      assert.match(look.next!, /in\/rendered\/page-1\.png/);
      assert.isTrue(yield* fs.exists(`${started.folder!}/in/rendered/page-1.png`));
      assert.isUndefined(
        (yield* workspace.recipes(orgId)).find((one) => one.name === "letterhead"),
      );
      const kept = yield* letterhead();
      assert.match(kept.next!, /committed it/);
      assert.match(kept.next!, /avalon_recipe_undo with recipe letterhead/);
      // The owner sees the new look in the chat: the sample's PDF and its first page.
      assert.lengthOf(kept.documents, 2);
      assert.includeMembers(
        shownCards,
        kept.documents.map((one) => one.key),
      );
      const listed = yield* OwnerDocs.recipes(people, { orgId });
      const made = listed.recipes.find((one) => one.name === "letterhead");
      assert.deepStrictEqual([made?.labelled, made?.files], [true, ["stamp.png"]]);
      assert.isFalse(yield* fs.exists(started.folder!));
      // An undo that removed the new recipe says so, and so does the redo, so neither reads as failed.
      const undo = () =>
        LeadDocuments.undoRecipe(scope, { recipe: "letterhead", sourceEventId: asked });
      const undone = yield* undo();
      assert.isTrue(undone.removed);
      assert.match(undone.next, /^Undone: .*the recipe is gone now/);
      const redone = yield* undo();
      assert.isFalse(redone.removed);
      assert.match(redone.next, /^Undone: the letterhead recipe is back as it was/);

      // A sample naming a real client is refused, however often it is asked.
      yield* openStudio(orgId);
      yield* addRecord(orgId, "clients", { name: "Invented Acme" });
      const memo = (yield* writeRecipe("memo", { sourceEventId: asked })).folder!;
      yield* fs.makeDirectory(`${memo}/recipes/memo`, { recursive: true });
      yield* fs.writeFileString(
        `${memo}/recipes/memo/RECIPE.md`,
        STARTER_FILES["recipes/report/RECIPE.md"]!.replace("name: report", "name: memo").replace(
          "[report.pdf]",
          "[memo.pdf]",
        ),
      );
      yield* fs.writeFileString(
        `${memo}/recipes/memo/template.typ`,
        '#let d = json("/inputs.json")\n',
      );
      yield* fs.writeFileString(
        `${memo}/recipes/memo/sample.json`,
        JSON.stringify({ title: "For Invented Acme", body: "Invented words." }),
      );
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const leaky = yield* writeRecipe("memo", { sourceEventId: asked }).pipe(Effect.flip);
        assert.match(leaky.message, /sample\.json holds the company's or a client's real details/);
      }
      assert.isUndefined((yield* workspace.recipes(orgId)).find((one) => one.name === "memo"));
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "start a recipe from the file an ask came with, and keep it only on their next word",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const fs = yield* FileSystem.FileSystem;
        const sql = yield* SqlClient.SqlClient;
        const config = yield* ServerConfig;
        const workspace = yield* Workspace.AvalonWorkspace;
        yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });
        const attach = Effect.fnUntraced(function* (n: number, name: string) {
          const id = `${STORED_ID.attachmentDash}00000000-0000-4000-8000-0000000000b${n}-pdf`;
          yield* fs.writeFileString(
            `${config.attachmentsDir}/${id}.pdf`,
            `%PDF-1.7\n% ${n}\n%%EOF\n`,
          );
          const file = {
            type: "file",
            id,
            name,
            mimeType: "application/pdf",
            sizeBytes: 20,
          } as const;
          yield* sql`UPDATE avalon_messages SET attachments_json = ${JSON.stringify([file])}
          WHERE message_id = ${`msg-${n}`}`;
          yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
          VALUES (${id}, ${orgId}, 'lead-chat', ${`msg-${n}`})`;
          return file;
        });
        const letterhead = (sourceEventId: string, references?: ReadonlyArray<string>) =>
          writeRecipe("letterhead", {
            sourceEventId,
            ...(references === undefined ? {} : { references }),
          });
        const kept = Effect.map(workspace.recipes(orgId), (all) =>
          all.some((one) => one.name === "letterhead"),
        );
        yield* turn(4, "Our old format");
        yield* attach(4, "Older.pdf");
        const asked = yield* turn(5, "Make our letterhead look like this");
        const file = yield* attach(5, "New look.pdf");
        yield* markChatAttachments({ orgId, wakeupId: "wake-5" }, [file as AvalonAttachment]);

        const older = yield* letterhead(asked, ["Older.pdf"]).pipe(Effect.flip);
        assert.match(older.message, /came with this message/);
        const started = yield* letterhead(asked, ["New look.pdf"]);
        assert.match(started.next!, /ask them in one line whether to go on/);
        const folder = `${started.folder!}/recipes/letterhead`;
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* fs.writeFileString(
          `${folder}/RECIPE.md`,
          STARTER_FILES["recipes/report/RECIPE.md"]!.replace(
            "name: report",
            "name: letterhead",
          ).replace("[report.pdf]", "[letterhead.pdf]"),
        );
        yield* fs.writeFileString(`${folder}/template.typ`, '#let d = json("/inputs.json")\n');
        yield* fs.writeFileString(
          `${folder}/sample.json`,
          STARTER_FILES["recipes/report/sample.json"]!,
        );
        // However often this turn asks, with the folder already changed, it keeps nothing.
        for (const references of [undefined, ["New look.pdf"], ["New look.pdf"]]) {
          const again = yield* letterhead(asked, references).pipe(Effect.result);
          const said = Result.isSuccess(again) ? again.success.next! : again.failure.message;
          assert.match(said, /whether to go on/);
          if (Result.isSuccess(again)) assert.strictEqual(again.success.folder, started.folder);
        }
        assert.isFalse(yield* kept);

        // A turn no person's words woke doesn't keep it either.
        yield* turn(6, "Invented");
        yield* sql`UPDATE avalon_events SET tag = 'pulse' WHERE wakeup_id = 'wake-6'`;
        const alone = yield* letterhead("event-6").pipe(Effect.flip);
        assert.match(alone.message, /once they say yes/);
        assert.isFalse(yield* kept);

        const next = yield* turn(7, "Go on");
        assert.match((yield* letterhead(next)).next!, /page-1\.png/);
        assert.match((yield* letterhead(next)).next!, /committed it/);
        assert.isTrue(yield* kept);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "label every document made from a recipe a sensitive draft wrote, until the owner clears it",
    () =>
      Effect.gen(function* () {
        yield* seed;
        let n = 0;
        const quote = (preview = false) =>
          OwnerDocs.render(people, {
            orgId,
            recipe: "quote",
            inputs: { title: "Quote", body: "Invented plain words." },
            clientRequestId: `quote-${(n += 1)}`,
            preview,
          }).pipe(Effect.map((made) => made.sensitive));
        const listed = (name = "quote") =>
          Effect.map(OwnerDocs.recipes(people, { orgId }), (all) =>
            all.recipes.find((one) => one.name === name),
          );
        const labelled = (name = "quote") =>
          Effect.map(listed(name), (one) => one?.labelled === true);
        const clear = Effect.gen(function* () {
          const commit = (yield* listed())!.commit;
          return yield* OwnerDocs.labelRecipe(people, {
            orgId,
            recipe: "quote",
            commit,
            sensitive: false,
          });
        });
        assert.match((yield* writeQuote(1, 1)).next!, /committed it/);
        assert.deepStrictEqual(
          [yield* quote(), yield* quote(true), yield* labelled()],
          [true, true, true],
        );
        // A plain job's change built on it keeps the label.
        assert.match((yield* writeQuote(2)).next!, /committed it/);
        assert.isTrue(yield* quote());
        const seen = (yield* listed())!.commit;
        yield* clear;
        assert.deepStrictEqual([yield* quote(), yield* labelled()], [false, false]);
        // Undo brings back the first revision with its own label; redo brings back the cleared one.
        yield* OwnerDocs.undoRecipe(people, { orgId, recipe: "quote" });
        assert.isTrue(yield* quote());
        yield* OwnerDocs.undoRecipe(people, { orgId, recipe: "quote" });
        assert.isFalse(yield* quote());
        const someone = [
          { _tag: "person" as const, orgId, personId: AvalonPersonId.make("someone") },
        ];
        const refused = yield* OwnerDocs.labelRecipe(someone, {
          orgId,
          recipe: "quote",
          commit: seen,
          sensitive: false,
        }).pipe(Effect.flip);
        assert.strictEqual(refused.reason, "not_allowed");

        // A crash between a commit and its label leaves no row: the revision reads sensitive.
        const sql = yield* SqlClient.SqlClient;
        const unlabel = Effect.gen(function* () {
          const commit = (yield* listed())!.commit;
          yield* sql`DELETE FROM avalon_recipe_labels WHERE commit_sha = ${commit}`;
        });
        // A plain change built on the cleared revision, its label lost.
        assert.match((yield* writeQuote(3)).next!, /committed it/);
        assert.isFalse(yield* labelled());
        yield* unlabel;
        assert.isTrue(yield* labelled());
        yield* clear;
        // Two plain changes from the same revision: another agent's lands first, and this
        // draft's is merged with it.
        const draft = (yield* writeRecipe("quote")).folder!;
        yield* sql`UPDATE avalon_doc_jobs SET sensitive = 0
          WHERE mode = 'recipe' AND recipe = 'quote' AND collected_at IS NULL`;
        yield* editQuote(draft, 5, {
          description: "Quote 3.",
          template: '#let d = json("/inputs.json")\n#d.title\n',
        });
        const workspace = yield* Workspace.AvalonWorkspace;
        const other = AvalonWorkerId.make("rw-other-agent");
        yield* editQuote((yield* workspace.prepare(orgId, other, {})).worktree, 4);
        const checked = yield* workspace.previewRecipeChange(orgId, {
          workerId: other,
          recipe: "quote",
        });
        if (checked._tag !== "checked") return assert.fail(checked._tag);
        const landed = yield* workspace.applyRecipeChange(orgId, {
          workerId: other,
          recipe: "quote",
          agentId: AvalonAgentId.make("other-agent"),
          tree: checked.commit,
        });
        assert.strictEqual(landed._tag, "committed");
        if (landed._tag === "committed") yield* labelChange(orgId, "quote", landed, false);
        yield* workspace.discard(orgId, other);
        const merged = (yield* writeRecipe("quote")).next!;
        assert.match(merged, /committed it/);
        // The recipe is now the merge of the two, not the second job's own commit.
        const merge = (yield* listed())!.commit;
        assert.notInclude(merged, merge.slice(0, 12));
        assert.isFalse(yield* labelled());
        yield* unlabel;
        assert.isTrue(yield* labelled());
        yield* clear;
        // The owner's undo of it.
        yield* OwnerDocs.undoRecipe(people, { orgId, recipe: "quote" });
        assert.notStrictEqual((yield* listed())!.commit, merge);
        assert.isFalse(yield* labelled());
        yield* unlabel;
        assert.isTrue(yield* labelled());
        // Clearing what the owner no longer sees is refused, and changes nothing.
        const stale = yield* OwnerDocs.labelRecipe(people, {
          orgId,
          recipe: "quote",
          commit: merge,
          sensitive: false,
        }).pipe(Effect.flip);
        assert.deepInclude(stale, { reason: "invalid_state" });
        assert.match(stale.message, /changed after you looked/);
        assert.isTrue(yield* labelled());
        yield* clear;
        assert.isFalse(yield* labelled());
        // The owner can mark it private again, and what it makes is private from then on.
        yield* OwnerDocs.labelRecipe(people, {
          orgId,
          recipe: "quote",
          commit: (yield* listed())!.commit,
          sensitive: true,
        });
        assert.deepStrictEqual([yield* labelled(), yield* quote()], [true, true]);
        yield* clear;
        assert.deepStrictEqual([yield* labelled(), yield* quote()], [false, false]);
        // The starter recipes, and revisions from before Avalon recorded where main was, have no
        // row and read as the job that wrote them did.
        assert.isFalse(yield* labelled("report"));
        yield* sql`DELETE FROM avalon_recipe_label_baselines`;
        yield* unlabel;
        assert.isFalse(yield* labelled());
        assert.match((yield* writeQuote(6)).next!, /committed it/);
        yield* OwnerDocs.undoRecipe(people, { orgId, recipe: "quote" });
        assert.isFalse(yield* labelled());
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "chatFiles refuses same-message ties and cross-name stem collisions, keeps newest re-sends, and never swaps extensions",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const addMsg = (
          seq: number,
          files: ReadonlyArray<{ readonly id: string; readonly name: string }>,
        ) =>
          Effect.gen(function* () {
            yield* turn(seq, `Files ${seq}`);
            const msgId = `msg-${seq}`;
            const json = JSON.stringify(
              files.map((f) => ({
                type: "file",
                id: f.id,
                name: f.name,
                mimeType: "application/pdf",
                sizeBytes: 10,
              })),
            );
            yield* sql`UPDATE avalon_messages SET attachments_json = ${json}
              WHERE message_id = ${msgId}`;
            for (const f of files) {
              yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
                VALUES (${f.id}, ${orgId}, 'lead-chat', ${msgId})`;
            }
          });

        const invA = `${STORED_ID.attachmentDash}11111111-1111-4111-8111-111111111111-txt`;
        const invB = `${STORED_ID.attachmentDash}22222222-2222-4222-8222-222222222222-txt`;
        const logoOld = `${STORED_ID.attachmentDash}33333333-3333-4333-8333-333333333333-png`;
        const logoNew = `${STORED_ID.attachmentDash}44444444-4444-4444-8444-444444444444-png`;
        const stmtCsv = `${STORED_ID.attachmentDash}55555555-5555-4555-8555-555555555555-csv`;
        const stmtPdf = `${STORED_ID.attachmentDash}66666666-6666-4666-8666-666666666666-pdf`;
        const q1v2 = `${STORED_ID.attachmentDash}77777777-7777-4777-8777-777777777777-pdf`;

        yield* addMsg(10, [
          { id: invA, name: "invoice.txt" },
          { id: invB, name: "invoice.txt" },
          { id: logoOld, name: "logo.png" },
          { id: stmtCsv, name: "statement.csv" },
        ]);
        yield* addMsg(11, [
          { id: logoNew, name: "logo.png" },
          { id: stmtPdf, name: "statement.pdf" },
          { id: q1v2, name: "Q1.v2.pdf" },
        ]);

        // Same-message duplicate refuses with both visible ids and names and tells how to pass id.
        const dup = yield* Effect.flip(chatFiles(orgId, "lead-chat", ["invoice.txt"], false));
        assert.strictEqual(dup.reason, "invalid_state");
        assert.include(dup.message, invA);
        assert.include(dup.message, invB);
        assert.include(dup.message, "files_read");

        // Exact attachment id resolves cleanly.
        const [pickedB] = yield* chatFiles(orgId, "lead-chat", [invB], false);
        assert.strictEqual(pickedB?.attachmentId, invB);

        // Re-sending one name in a newer message picks the newer one (full or extension-omitted).
        const [newLogo, newLogoStem] = yield* chatFiles(
          orgId,
          "lead-chat",
          ["logo.png", "logo"],
          false,
        );
        assert.strictEqual(newLogo?.attachmentId, logoNew);
        assert.strictEqual(newLogoStem?.attachmentId, logoNew);

        // Asking with a different extension never matches another extension by stem.
        const [wrongExt] = yield* chatFiles(orgId, "lead-chat", ["invoice.pdf"], false);
        assert.isUndefined(wrongExt);

        // Omitted extension with dot in stem still matches stored stem.
        const [dotted] = yield* chatFiles(orgId, "lead-chat", ["Q1.v2"], false);
        assert.strictEqual(dotted?.attachmentId, q1v2);

        // Omitted extension matching two different names refuses with both ids even across messages.
        const multiExt = yield* Effect.flip(chatFiles(orgId, "lead-chat", ["statement"], false));
        assert.strictEqual(multiExt.reason, "invalid_state");
        assert.include(multiExt.message, stmtPdf);
        assert.include(multiExt.message, stmtCsv);

        // checkReferences refuses a missing entry cleanly using chatFiles' request-ordered result.
        const fs = yield* FileSystem.FileSystem;
        const config = yield* ServerConfig;
        yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });
        yield* fs.writeFileString(
          `${config.attachmentsDir}/${q1v2}.pdf`,
          "%PDF-1.7\n% sample\n%%EOF\n",
        );
        const missingRef = yield* Effect.flip(
          checkReferences(orgId, "lead-chat", ["Q1.v2.pdf", "invoice.pdf"], false),
        );
        assert.strictEqual(missingRef.reason, "invalid_state");
        assert.include(missingRef.message, "invoice.pdf is not a file in this chat");
      }).pipe(Effect.provide(layer)),
  );
});
