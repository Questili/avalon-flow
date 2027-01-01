import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { type AvalonChatId, AvalonChoiceCardState } from "@t3tools/contracts/avalonChat";
import { formatAvalonMoney } from "@t3tools/contracts/avalonCurrency";
import { AvalonDocCardState } from "@t3tools/contracts/avalonDocs";
import { AvalonEngineActInput, type AvalonEngineCommand } from "@t3tools/contracts/avalonEngine";
import { localeOf, numberLocaleOf } from "@t3tools/contracts/avalonRegion";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { ServerConfig } from "../../../config.ts";
import * as DocumentText from "../../../provider/DocumentText.ts";
import * as AttachmentStore from "../../chat/AvalonAttachmentStore.ts";
import { AvalonChatRepository } from "../../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { AvalonIdentity } from "../../chat/AvalonIdentity.ts";
import { mailFileBytes, mailFilesBlocked } from "../../files/mailFiles.ts";
import * as AvalonFiles from "../../files/AvalonFiles.ts";
import { openToAll } from "../../docs/homes.ts";
import * as LeadDocuments from "../../gendocs/leadDocuments.ts";
import * as LevelGate from "../../lead/LevelGate.ts";
import { CHIEF_OF_STAFF_DOMAIN } from "../../lead/orgLeads.ts";
import { computeData } from "../../gendocs/compute.ts";
import { taxRegimeOf } from "../../gendocs/facts.ts";
import { billedRecipe } from "../../gendocs/recipes.testkit.ts";
import { AvalonDocRenderer } from "../../gendocs/render.ts";
import * as BlobStore from "../../storage/BlobStore.ts";
import {
  agentId,
  arjun,
  askTurn,
  groupId,
  asksLayer,
  meera,
  orgId,
  rhea,
  seed as seedAsks,
  started,
  threadId,
  zoya,
} from "../../questions/AvalonAsks.testkit.ts";
import { AvalonAsks } from "../../questions/AvalonAsks.ts";
import { rolesKept } from "../../people/rolesBack.ts";
import { letterNote } from "./changed.ts";
import {
  attachmentOf,
  PreparedJson,
  printedChanged,
  subjectClosed,
  withPagesRemade,
} from "../../connections/Sending.ts";
import { sha256Hex } from "../../shortHash.ts";
import {
  CompanyAsOf,
  newCompanyProfileJson,
  type ProfilePatch,
  readProfile,
  setPrintLook,
  setProfile,
  UNNAMED_ORG,
} from "../../work/companyProfile.ts";
import { makeSpaceBuild, SpaceBuildHost } from "../build/build.ts";
import { sqlDrafts } from "../build/drafts.ts";
import { compileSources } from "../company.ts";
import type { CompanyDetails } from "../companyDetails.ts";
import { cx, decide, empty, run, type Cmd } from "../engine.ts";
import { starterSources } from "../starters/starters.ts";
import { rightsOf } from "../service/rights.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import type { RawRow } from "../types.ts";
import { planFor } from "../../widgets/cardPlans.ts";
import { CodingAgentTap } from "../../work/keyCall.ts";
import { formatPrintValue } from "./format.ts";
import { invoiceContactAsk } from "./invoiceContact.ts";
import { buildPrintDocument, type PrintDocumentData } from "./layout.ts";
import { contrast, lookRefusal, type PrintLook, styleOf } from "./look.ts";
import { changeLook, takeLook } from "./offerLook.ts";
import * as SpacePrints from "./SpacePrints.ts";
import { printsOf } from "./words.ts";

const pdfSaying = (words: string) =>
  new TextEncoder().encode(`%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n%%EOF\n${words}`);
const FAKE_PDF = pdfSaying("");
const FAKE_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const readAct = Schema.decodeEffect(AvalonEngineActInput);
const decodeChoice = Schema.decodeUnknownSync(AvalonChoiceCardState);
const decodePrepared = Schema.decodeUnknownSync(PreparedJson);

type SheetCapture = {
  template: string;
  data: PrintDocumentData;
  files: ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array }>;
  day: string;
};

let lastSheet: SheetCapture | undefined;
/** What the renderer makes next. */
let drawn = FAKE_PDF;
/** Why no page can be drawn in a look. */
let unfit: string | undefined;
type LookedSheet = { readonly look?: { readonly accent: string; readonly table: string } };
const lastLook = () => (lastSheet!.data as LookedSheet).look;

const mockRenderer = (wait: Effect.Effect<void>) =>
  Layer.succeed(
    AvalonDocRenderer,
    AvalonDocRenderer.of({
      render: () => Effect.succeed({ _tag: "failed", reason: "unused" }),
      drawable: () => Effect.undefined,
      store: () => Effect.succeed("unused"),
      sheet: (input) => {
        if (unfit !== undefined && (input.data as LookedSheet).look !== undefined)
          return Effect.succeed({ _tag: "failed", reason: unfit });
        lastSheet = {
          template: input.template,
          data: input.data as PrintDocumentData,
          files: input.files,
          day: input.day,
        };
        return Effect.as(wait, {
          _tag: "made" as const,
          files: [
            {
              name: "sheet.pdf",
              extension: "pdf",
              mimeType: "application/pdf",
              bytes: drawn,
              sha256: sha256Hex(drawn),
              pages: 1,
            },
          ],
          page: {
            name: "sheet-page-1.png",
            extension: "png",
            mimeType: "image/png",
            bytes: FAKE_PNG,
            sha256: sha256Hex(FAKE_PNG),
            pages: null,
          },
        });
      },
    }),
  );

const makeFullLayer = (wait = Effect.void, db: "memory" | "file" = "memory") => {
  const config = ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-prints-" });
  const base = asksLayer(db).pipe(
    Layer.provideMerge(mockRenderer(wait)),
    Layer.provideMerge(config),
    Layer.provideMerge(NodeServices.layer),
  );
  const storage = BlobStore.hostLayer.pipe(Layer.provideMerge(base));
  return SpacePrints.layer.pipe(
    Layer.provideMerge(AttachmentStore.layer.pipe(Layer.provide(DocumentText.layer))),
    Layer.provideMerge(SpaceEngine.layer),
    Layer.provideMerge(SpaceRecords.layer),
    Layer.provideMerge(AvalonFiles.layer),
    Layer.provideMerge(storage),
  );
};

let seq = 0;
const act = Effect.fn("test.act")(function* (
  who: typeof rhea | typeof zoya,
  commands: ReadonlyArray<AvalonEngineCommand>,
) {
  const engine = yield* SpaceEngine.SpaceEngine;
  const input = yield* readAct({
    orgId,
    requestId: `req-${(seq += 1)}`,
    commands,
  });
  const result = yield* engine.act([who], input);
  if (result._tag !== "done") throw new Error(JSON.stringify(result));
  return result;
});

/** More roles: one reads a part of an invoice and may change it, the rest read all there is. */
const MORE: Readonly<Record<string, string>> = {
  invoices: `
  drafter: { invoices: { see: all, show: [number, what, stage, file], do: [add, edit] } }
  biller:
    invoices: { see: all, show: all, do: [edit] }
    payments: { see: all, show: all, do: [] }
    credit_notes: { see: all, show: all, do: [] }`,
  clients: `
  all_read: { clients: { see: all, show: all, do: [] } }
  other_read: { clients: { see: "name = 'Somebody else'", show: all, do: [] } }`,
  projects: "\n  all_read: { projects: { see: all, show: all, do: [] } }",
};
const withRoles = () =>
  starterSources().map((source) => ({
    ...source,
    body: source.body.replace("\nroles:\n", `\nroles:${MORE[source.space] ?? ""}\n`),
  }));

const seedCompany = Effect.fn("test.seedPrints")(function* () {
  drawn = FAKE_PDF;
  yield* seedAsks();
  const sql = yield* SqlClient.SqlClient;
  const store = yield* SpaceRecords.SpaceRecords;
  const { definition } = yield* store.company(orgId);
  const pub = yield* store.publish(orgId, {
    sources: withRoles(),
    over: definition,
    checkId: "check-prints",
    by: rhea.personId,
  });
  assert.isTrue(pub.ok);

  // Give Zoya access to tasks and projects, NOT clients or invoices.
  yield* store.setRoles(orgId, {
    space: "tasks",
    person: zoya.personId,
    roles: ["team"],
    by: rhea.personId,
  });
  yield* store.setRoles(orgId, {
    space: "projects",
    person: zoya.personId,
    roles: ["team"],
    by: rhea.personId,
  });

  // Set company header settings (India: INR, en-IN, GSTIN, address, footer).
  yield* setProfile(
    orgId,
    { _tag: "person", personId: rhea.personId },
    {
      legalName: "Tidewater Freight Pvt Ltd",
      tradeName: "Tidewater",
      address: "14 Dockyard Road, Kochi",
      gstin: "32AABCT1234F1Z5",
      country: "IN",
      brand: { primaryColor: "#1d4ed8", footer: "Thank you for your business." },
    },
    undefined,
  );

  // Active company mail connection with mail_send tool so printMail can create a send card.
  yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url_host,
      auth, reach, state, account_label, send_as_json, created_at, updated_at)
    VALUES (${orgId}, 'mail-1', 'google', 'Gmail', 'builtin', '', 'oauth', 'closed', 'active',
      'accounts@tidewater.example',
      ${JSON.stringify([{ address: "accounts@tidewater.example", name: "Tidewater Accounts", isDefault: true }])},
      ${started}, ${started})`;
  yield* sql`INSERT INTO avalon_connection_tools (org_id, connection_id, tool_name, definition_json,
      pin_digest, mode, suggested_mode, open_world, first_seen_at)
    VALUES (${orgId}, 'mail-1', 'mail_send', '{}', 'pin-mail-send', 'ask', 'ask', 1, ${started})`;

  const [lead] = yield* sql<{ chatId: string }>`SELECT owner_chat_id AS "chatId" FROM avalon_leads
    WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
  yield* sql`UPDATE avalon_leads SET domain = ${CHIEF_OF_STAFF_DOMAIN}
    WHERE org_id = ${orgId} AND agent_id = ${agentId}`;

  const created = yield* act(rhea, [
    {
      do: "add",
      kind: "clients",
      as: "client",
      with: {
        name: "Kaveri Foods",
        address: "22 MG Road, Bengaluru",
        place_of_supply: "Karnataka",
      },
    },
    {
      do: "add",
      kind: "projects",
      as: "proj",
      with: { name: "Packaging refresh", client: "$client", lead: zoya.personId },
    },
    {
      do: "add",
      kind: "tasks",
      as: "task",
      with: {
        what: "Finalise dielines",
        owner: zoya.personId,
        project: "$proj",
        due: "2026-12-05",
      },
    },
    {
      do: "add",
      kind: "invoices",
      as: "inv",
      with: {
        what: "Packaging design",
        client: "$client",
        project: "$proj",
        bill_to_email: "billing@kaveri.example",
        tax_percent: 18,
        due: "2026-12-16",
      },
    },
    {
      do: "add",
      kind: "lines",
      as: "line1",
      with: { invoice: "$inv", what: "Carton packs", code: "998391", qty: 4, rate: 2500000 },
    },
    {
      do: "add",
      kind: "accounts",
      as: "bank",
      with: { name: "Main HDFC", opened_on: "2026-04-01" },
    },
  ]);

  const id = (as: string) => created.wrote.find((one) => one.as === as)!.id;
  return {
    orgId,
    clientId: id("client"),
    projectId: id("proj"),
    taskId: id("task"),
    invoiceId: id("inv"),
    bankId: id("bank"),
    ownerChatId: lead!.chatId,
  };
});

const readDocCard = Schema.decodeUnknownSync(Schema.fromJsonString(AvalonDocCardState));

type AgentAsks = Omit<LeadDocuments.RecordInput, "sourceEventId">;
type AgentScope = Parameters<typeof LeadDocuments.ofRecord>[0];
/** `avalon_document` with these arguments, in a turn `who`'s message in `chatId` woke. */
const asksForPdf = (who: typeof rhea, chatId: AvalonChatId, input: AgentAsks) =>
  inTurn(who, chatId, input, LeadDocuments.ofRecord);
const asksForLook = (who: typeof rhea, chatId: AvalonChatId, record: string, look: PrintLook) =>
  inTurn(who, chatId, { record, look }, changeLook);
const inTurn = Effect.fn("test.inTurn")(function* <A, E, R>(
  who: typeof rhea,
  chatId: AvalonChatId,
  input: AgentAsks,
  tool: (scope: AgentScope, input: LeadDocuments.RecordInput) => Effect.Effect<A, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE org_id = ${orgId}`;
  const lead = yield* askTurn(`pdf? ${(seq += 1)}`, chatId, who);
  yield* sql`UPDATE avalon_wakeups SET thread_id = ${threadId} WHERE wakeup_id = ${lead.wakeupId}`;
  const [event] = yield* sql<{ id: string }>`SELECT event_id AS id FROM avalon_events
    WHERE org_id = ${orgId} AND wakeup_id = ${lead.wakeupId}`;
  const build = makeSpaceBuild({
    store: yield* SpaceRecords.SpaceRecords,
    drafts: yield* sqlDrafts,
    engine: "test",
    people: () => Effect.succeed([]),
    check: () => Stream.empty,
  });
  const scope = {
    environmentId: EnvironmentId.make("environment"),
    thread: {
      threadId,
      providerSessionId: "test",
      providerInstanceId: ProviderInstanceId.make("x"),
    },
    capabilities: new Set<never>(),
    issuedAt: 0,
  } as unknown as AgentScope;
  return yield* tool(scope, {
    ...input,
    sourceEventId: event!.id,
  } as LeadDocuments.RecordInput).pipe(
    Effect.provideService(SpaceBuildHost, build),
    Effect.provideService(AvalonIdentity, {
      ...(yield* AvalonIdentity),
      resolveAgent: () => Effect.succeed(lead),
    }),
  );
});
const docCards = (chatId: AvalonChatId) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) =>
      sql<{ state: string }>`SELECT state_json AS state FROM avalon_widgets
      WHERE org_id = ${orgId} AND chat_id = ${chatId} AND type = 'doc' ORDER BY rowid`,
  ).pipe(Effect.map((rows) => rows.map((row) => readDocCard(row.state))));
const agentLayer = () => LevelGate.layer.pipe(Layer.provideMerge(makeFullLayer()));

/** The invoice's own mail, as its Email button drafts it. */
const invoiceMail = Effect.fn("test.invoiceMail")(function* (record: string) {
  const sql = yield* SqlClient.SqlClient;
  const { mail } = yield* SpacePrints.SpacePrints;
  const { widgetId } = yield* mail([rhea], { orgId, space: "invoices", record });
  const [asked] = yield* sql<{ payload: string }>`SELECT payload_json AS payload
    FROM avalon_connection_asks WHERE widget_id = ${widgetId}`;
  const draft = decodePrepared(asked!.payload);
  return draft._tag === "email" ? draft : assert.fail("no mail");
});

describe("a record's PDF from an agent", () => {
  it.effect(
    "shows an owner one card with the Space's file name, for what the record says now",
    () =>
      Effect.gen(function* () {
        const seeded = yield* seedCompany();
        const chat = (yield* (yield* AvalonChatService).createDirect(rhea, { orgId, agentId }))
          .chatId;
        const record = seeded.invoiceId;
        const person = yield* (yield* SpacePrints.SpacePrints).print([rhea], {
          orgId,
          space: "invoices",
          record,
        });

        const made = yield* asksForPdf(rhea, chat, { record });
        const [card, ...more] = yield* docCards(chat);
        assert.lengthOf(more, 0);
        assert.strictEqual(card?.file?.name, person.name);
        assert.strictEqual(card?.file?.sha256, person.sha256);
        assert.strictEqual(made.documents[0]?.key, card?.key);
        assert.isFalse(yield* openToAll(orgId, [zoya.personId], card!.recordId));

        // Asked again it is the same file; changed since, the next version of it.
        assert.strictEqual((yield* asksForPdf(rhea, chat, { record })).documents[0]?.version, 1);
        yield* act(rhea, [
          {
            do: "add",
            kind: "lines",
            with: { invoice: record, what: "Labels", code: "998391", qty: 1, rate: 100000 },
          },
        ]);
        const again = yield* asksForPdf(rhea, chat, { record });
        assert.deepStrictEqual(
          again.documents.map((one) => [one.key, one.version]),
          [[card!.key, 2]],
        );
        assert.lengthOf(lastSheet!.data.tables[0]!.rows, 2);
        // One the owner deleted stays deleted: asked again, it is a new file.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE avalon_docs SET state = 'dropped' WHERE key = ${card!.key}`;
        const fresh = (yield* asksForPdf(rhea, chat, { record })).documents[0];
        assert.notStrictEqual(fresh?.key, card!.key);
        assert.strictEqual(fresh?.version, 1);
        const wrong = yield* asksForPdf(rhea, chat, { record, print: "poster" }).pipe(Effect.flip);
        assert.include(wrong.message, "There is: invoice.");
      }).pipe(Effect.provide(agentLayer())),
  );

  it.effect("gives a teammate only what they could print, and a chat others read nothing", () =>
    Effect.gen(function* () {
      const seeded = yield* seedCompany();
      const sql = yield* SqlClient.SqlClient;
      const chat = (yield* (yield* AvalonChatService).createDirect(zoya, { orgId, agentId }))
        .chatId;
      yield* sql`INSERT INTO avalon_session_bindings (org_id, person_id, session_id, bound_at)
        VALUES (${orgId}, ${zoya.personId}, 'zoya-phone', 0)`;
      const project = { record: seeded.projectId };
      lastSheet = undefined;
      yield* asksForPdf(zoya, chat, project).pipe(Effect.flip);
      assert.isUndefined(lastSheet, "making files isn't handed to her");

      yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, given_by, given_at)
        VALUES (${orgId}, ${zoya.personId}, 'files', ${rhea.personId}, 0)`;
      const shut = yield* asksForPdf(zoya, chat, { record: seeded.invoiceId }).pipe(Effect.flip);
      const none = yield* asksForPdf(zoya, chat, { record: "invoices:999" }).pipe(Effect.flip);
      assert.strictEqual(
        shut.message.replace(seeded.invoiceId, "ID"),
        none.message.replace("invoices:999", "ID"),
      );
      assert.lengthOf(yield* docCards(chat), 0);
      assert.isUndefined(lastSheet);

      yield* asksForPdf(zoya, chat, project);
      const [card] = yield* docCards(chat);
      assert.include(JSON.stringify(lastSheet!.data), "Packaging refresh");
      assert.notInclude(JSON.stringify(lastSheet!.data), "Kaveri Foods");
      assert.isTrue(yield* openToAll(orgId, [zoya.personId], card!.recordId));
      assert.isFalse(yield* openToAll(orgId, [arjun.personId], card!.recordId));

      // On a mail her page is held to what she may see of the project, not to an owner's page.
      const attached = yield* attachmentOf(orgId, card!.key);
      const draft = yield* invoiceMail(seeded.invoiceId);
      const hers = { ...draft, attachments: [attached] };
      assert.isNull(yield* printedChanged(orgId, hers, zoya.personId));
      yield* act(rhea, [
        { do: "edit", id: seeded.projectId, with: { name: "Packaging relaunch" } },
      ]);
      assert.include(yield* printedChanged(orgId, hers, zoya.personId), "is out of date");

      const shared = yield* asksForPdf(rhea, groupId, { record: seeded.invoiceId }).pipe(
        Effect.flip,
      );
      assert.notInclude(shared.message, "Kaveri");
      assert.lengthOf(yield* docCards(groupId), 0);
    }).pipe(Effect.provide(agentLayer())),
  );

  it.effect("holds a teammate's page with money on it to what it said, and keeps it hers", () =>
    Effect.gen(function* () {
      const seeded = yield* seedCompany();
      const sql = yield* SqlClient.SqlClient;
      const chat = (yield* (yield* AvalonChatService).createDirect(zoya, { orgId, agentId }))
        .chatId;
      yield* sql`INSERT INTO avalon_session_bindings (org_id, person_id, session_id, bound_at)
        VALUES (${orgId}, ${zoya.personId}, 'zoya-phone', 0)`;
      yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, given_by, given_at)
        VALUES (${orgId}, ${zoya.personId}, 'files', ${rhea.personId}, 0)`;
      const draft = yield* invoiceMail(seeded.invoiceId);
      yield* sql`UPDATE avalon_people SET sees_money = 1
        WHERE org_id = ${orgId} AND person_id = ${zoya.personId}`;
      const store = yield* SpaceRecords.SpaceRecords;
      for (const [space, role] of [
        ["invoices", "biller"],
        ["projects", "all_read"],
        ["clients", "other_read"],
      ] as const)
        yield* store.setRoles(orgId, {
          space,
          person: zoya.personId,
          roles: [role],
          by: rhea.personId,
        });
      const { wrote } = yield* act(rhea, [
        { do: "move", id: seeded.invoiceId, by: "issue", with: { issued: "2026-11-20" } },
        {
          do: "add",
          kind: "credit_notes",
          with: { invoice: seeded.invoiceId, amount: 100000, reason: "One size dropped" },
        },
      ]);
      const credit = wrote.at(-1)!.id;
      const { stored } = yield* SpacePrints.SpacePrints;
      type Changes = Extract<AvalonEngineCommand, { readonly do: "edit" }>["with"];
      const hers: Array<{
        readonly record: string;
        readonly withIt: typeof draft;
        readonly edit: Changes;
        readonly was: Changes;
      }> = [];
      for (const { space, record, isWhole, edit, was } of [
        // One nobody laid out leaves out what she can't open, so an owner's says more.
        {
          space: "projects",
          record: seeded.projectId,
          isWhole: false,
          edit: { name: "Packaging again" },
          was: { name: "Packaging refresh" },
        },
        // One laid out is made for her only when she may read all of it.
        {
          space: "invoices",
          record: credit,
          isWhole: true,
          edit: { reason: "Two sizes dropped" },
          was: { reason: "One size dropped" },
        },
      ]) {
        const page = { orgId, space, record };
        const [own, owners] = [yield* stored([zoya], page), yield* stored([rhea], page)];
        assert.strictEqual(own.saysHash === owners.saysHash, isWhole, space);
        const made = yield* asksForPdf(zoya, chat, { record });
        const file = yield* attachmentOf(orgId, made.documents[0]!.key);
        assert.strictEqual(file.entryRecordId, record);
        assert.isUndefined(file.printed, "only an owner's page says what it said itself");
        const withIt = { ...draft, attachments: [file] };
        hers.push({ record, withIt, edit, was });
        for (const { personId } of [zoya, rhea])
          assert.isNull(yield* printedChanged(orgId, withIt, personId), space);
        yield* act(rhea, [{ do: "edit", id: record, with: edit }]);
        for (const { personId } of [zoya, rhea])
          assert.include(yield* printedChanged(orgId, withIt, personId), "is out of date", space);
        assert.isUndefined(
          yield* withPagesRemade(orgId, withIt, rhea.personId),
          "her page isn't swapped for an owner's",
        );
      }

      // Each says again what hers says. She leaves: that alone makes neither old.
      for (const { record, was } of hers) yield* act(rhea, [{ do: "edit", id: record, with: was }]);
      yield* sql`UPDATE avalon_people SET removed_access_json = json_object('access', access,
          'roles', ${rolesKept(sql, orgId, zoya.personId)}), sees_money = 0, removed_at = 1
        WHERE org_id = ${orgId} AND person_id = ${zoya.personId}`;
      assert.isEmpty((yield* store.held(orgId)).filter((one) => one.person === zoya.personId));
      for (const { record, withIt, edit } of hers) {
        assert.isNull(yield* printedChanged(orgId, withIt, rhea.personId), record);
        yield* act(rhea, [{ do: "edit", id: record, with: edit }]);
        assert.include(yield* printedChanged(orgId, withIt, rhea.personId), "is out of date");
      }
    }).pipe(Effect.provide(agentLayer())),
  );

  it("says a letter's amount is old only when it is what was left to pay, written whole", () => {
    const note = (owed: string | undefined, letter: string) =>
      letterNote(
        [
          {
            title: "INV/26-27/001",
            noun: "invoice",
            record: true,
            company: false,
            added: undefined,
            now: { label: "Balance due", value: "₹12.00" },
            owed,
            isPaid: false,
          },
        ],
        letter,
      );
    const isOld = (amount: string) =>
      `The letter was written with ${amount}, so change it before you send.`;
    assert.include(note("₹37,200.00", "Please pay ₹37,200 today."), isOld("₹37,200"));
    assert.include(note("PKR 1,500", "PKR 1,500 is due."), isOld("PKR 1,500"));
    for (const [owed, letter] of [
      [undefined, "Your invoice total is ₹47,200. Please pay what is left."],
      ["₹27.00", "INV/26-27/001 is due on 27 December 2026."],
      ["₹2,026.00", "Due in 2026, or 2,026 days."],
      ["₹27.00", "₹27,000, ₹27.50, ₹27 lakh and ₹127 are other amounts."],
    ] as const)
      assert.strictEqual(
        note(owed, letter),
        "INV/26-27/001 changed after the PDF was made. The PDF is updated: Balance due ₹12.00. Check that the letter still fits.",
      );
  });
});

describe("a page's own look", () => {
  const DARK: PrintLook = {
    page: "#101312",
    text: "#f5efe0",
    accent: "#7fd8b5",
    onAccent: "#10231c",
    heading: "Libertinus Serif",
    top: "heading",
    table: "band",
    foot: "page",
    whole: true,
  };
  const tap = { orgId, personId: rhea.personId };
  const lookCards = Effect.fn("test.lookCards")(function* (chatId: AvalonChatId) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string; open: number; state: string }>`SELECT widget_id AS id,
        closed_at IS NULL AS open, state_json AS state FROM avalon_widgets
      WHERE org_id = ${orgId} AND chat_id = ${chatId} AND type = 'choice' ORDER BY rowid`;
    return yield* Effect.forEach(rows, ({ id, open, state }) =>
      Effect.map(planFor({ orgId, chatId, widgetId: id, optionId: "option-1" }), (sealed) => {
        if (sealed?.plan?.kind !== "print_look") throw new Error("no look on this card");
        return { plan: sealed.plan, open: open === 1, state };
      }),
    );
  });
  const directWith = (who: typeof rhea) =>
    Effect.flatMap(AvalonChatService, (chats) => chats.createDirect(who, { orgId, agentId })).pipe(
      Effect.map((chat) => chat.chatId),
    );

  it.effect("is shown on a record, used on an owner's own tap, and never on what went out", () =>
    Effect.gen(function* () {
      const { invoiceId: draft, clientId } = yield* seedCompany();
      const prints = yield* SpacePrints.SpacePrints;
      const chat = yield* directWith(rhea);
      const print = Effect.fn("test.print")(function* (record: string) {
        const made = yield* prints.print([rhea], { orgId, space: "invoices", record });
        return { data: lastSheet!.data, look: lastLook(), plain: made.plain };
      });
      const bill = { client: clientId, what: "Print", tax_percent: 18, typed_total: 118000 };
      const { wrote } = yield* act(rhea, [
        { do: "add", kind: "invoices", as: "before", with: bill },
        { do: "add", kind: "invoices", as: "during", with: bill },
      ]);
      const id = (as: string) => wrote.find((one) => one.as === as)!.id;
      const issue = (record: string) =>
        act(rhea, [{ do: "move", id: record, by: "issue", with: { issued: "2026-11-20" } }]);
      yield* issue(id("before"));
      const before = yield* print(id("before"));

      const dim = yield* asksForLook(rhea, chat, draft, { ...DARK, text: "#444444" }).pipe(
        Effect.flip,
      );
      assert.include(dim.message, "text #444444 can't be read on page #101312");
      assert.lengthOf(yield* lookCards(chat), 0);
      yield* asksForLook(rhea, chat, draft, DARK);
      assert.strictEqual(lastLook()?.accent, "#7fd8b5");
      // The preview opens for the owner who has to look at it, and for nobody who is not one.
      const shown = (yield* docCards(chat)).at(-1)!.file!;
      assert.strictEqual(shown.name, "Invoice look preview.pdf");
      const { attachmentReadable } = yield* AvalonChatService;
      assert.isTrue(yield* attachmentReadable([rhea], shown.attachmentId));
      assert.isFalse(yield* attachmentReadable([zoya], shown.attachmentId));
      assert.isUndefined((yield* print(draft)).look);
      // One thing changed on what they were last shown; the older card can't be tapped any more.
      const blue = yield* asksForLook(rhea, chat, draft, { accent: "#8ab4ff" });
      assert.deepStrictEqual(blue.look, { ...DARK, accent: "#8ab4ff" });
      const cards = yield* lookCards(chat);
      assert.deepStrictEqual(
        cards.map((one) => one.open),
        [false, true],
      );
      assert.include(cards[1]!.state, "Any that already went out keep the look they had.");
      assert.notInclude(cards[1]!.state, "logo");

      const { plan } = cards[1]!;
      const agentTap = takeLook(tap, plan).pipe(
        Effect.provideService(CodingAgentTap, { sessionId: "key", label: "laptop" }),
      );
      const teammate = takeLook({ orgId, personId: zoya.personId }, plan);
      for (const refused of [agentTap, teammate])
        assert.strictEqual((yield* Effect.flip(refused)).message.slice(0, 13), "Only an owner");
      assert.strictEqual((yield* takeLook(tap, plan)).title, "In use");

      const dark = yield* print(draft);
      assert.strictEqual(dark.look?.table, "band");
      assert.strictEqual(dark.data.totals[0]?.value, "₹1,00,000");
      assert.deepStrictEqual(yield* print(id("before")), before);

      // By the order of changes: issued, and put away, within one moment of the clock.
      yield* issue(id("during"));
      const looks = (on: boolean) =>
        prints.setLook([rhea], { orgId, space: "invoices", kind: "invoices", on });
      assert.deepStrictEqual((yield* looks(false)).pages, [
        { kind: "invoices", label: "Invoice", on: false },
      ]);
      assert.isUndefined((yield* print(draft)).look);
      assert.strictEqual((yield* print(id("during"))).look?.accent, "#8ab4ff");
      // Company details saved meanwhile leave it be.
      yield* setProfile(
        orgId,
        { _tag: "person", personId: rhea.personId },
        { tradeName: "Tide" },
        undefined,
      );
      yield* looks(true);
      assert.strictEqual((yield* print(draft)).look?.accent, "#8ab4ff");
      const others = yield* prints
        .setLook([zoya], { orgId, space: "invoices", kind: "invoices", on: false })
        .pipe(Effect.flip);
      assert.strictEqual(others.reason, "not_allowed");

      unfit = "template.typ line 3: unknown variable";
      const plain = yield* print(draft);
      const { next } = yield* asksForPdf(rhea, chat, { record: draft });
      unfit = undefined;
      assert.deepStrictEqual([plain.plain, plain.look], [true, undefined]);
      assert.strictEqual(plain.data.totals[0]?.value, "₹1,00,000.00");
      assert.include(next!, "its look couldn't be drawn (template.typ line 3");

      // One a later version wrote is no look here, and takes no detail of the company's with it.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_company_profile
        SET profile_json = json_set(profile_json, '$.printLooks.invoices.look.table', 'ribbon')`;
      const odd = yield* print(draft);
      assert.isUndefined(odd.look);
      assert.strictEqual(odd.data.company.name, "Tidewater Freight Pvt Ltd");
    }).pipe(Effect.provide(agentLayer())),
  );

  it.effect("says so on the card when no page of a kind is ever kept as it was", () =>
    Effect.gen(function* () {
      const { projectId } = yield* seedCompany();
      const sql = yield* SqlClient.SqlClient;
      const chat = yield* directWith(rhea);
      yield* asksForLook(rhea, chat, projectId, { accent: "#1d4ed8" });
      const [card] = yield* lookCards(chat);
      assert.include(card!.state, "All of them print in it, older ones too.");

      const { attachmentsDir } = yield* ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(attachmentsDir, { recursive: true });
      yield* fs.writeFile(`${attachmentsDir}/logo-1.png`, FAKE_PNG);
      const logo = {
        attachmentId: "logo-1",
        name: "logo.png",
        mimeType: "image/png" as const,
        bytes: FAKE_PNG.length,
        width: null,
        height: null,
        sha256: sha256Hex(FAKE_PNG),
      };
      yield* setProfile(orgId, { _tag: "person", personId: rhea.personId }, { logo }, undefined);
      yield* asksForLook(rhea, chat, projectId, { accent: "#0f766e" });
      const marked = (yield* lookCards(chat)).at(-1);
      assert.include(marked!.state, "Check your logo is easy to see on it.");

      yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, given_by, given_at)
        VALUES (${orgId}, ${zoya.personId}, 'files', ${rhea.personId}, 0)`;
      yield* sql`INSERT INTO avalon_session_bindings (org_id, person_id, session_id, bound_at)
        VALUES (${orgId}, ${zoya.personId}, 'zoya-phone', 0)`;
      const theirs = yield* directWith(zoya);
      const refused = yield* asksForLook(zoya, theirs, projectId, { accent: "#1d4ed8" }).pipe(
        Effect.flip,
      );
      assert.include(refused.message, "Only an owner");
      assert.lengthOf(yield* lookCards(theirs), 0);
    }).pipe(Effect.provide(agentLayer())),
  );

  it("refuses what can't be read or drawn, and keeps a stamp visible on any page", () => {
    assert.isUndefined(lookRefusal(DARK, null));
    assert.include(lookRefusal({ page: "black" }, null)!, "written like #1f2933");
    assert.include(lookRefusal({ heading: "Comic Sans" }, null)!, "Libertinus Serif, ");
    assert.include(lookRefusal({ accent: "#ffff00", onAccent: "#ffffff" }, null)!, "onAccent");
    assert.include(lookRefusal({ soft: "#dddddd" }, null)!, "it takes 3");
    for (const page of ["#000000", "#101312", "#7a1f1f", "#777777", "#dc2626", "#ffffff"]) {
      const { stamp, warn, mark } = styleOf({ page, text: "#ffffff" }, "#1d4ed8");
      assert.isAtLeast(contrast(stamp, page), 1.3);
      assert.isAtLeast(contrast(warn, page), 4);
      assert.isAtLeast(contrast(mark, page), 3);
    }
  });
});

describe("SpacePrints", () => {
  it.effect("renders company header, parts table, sums, locale dates and mail hint", () =>
    Effect.gen(function* () {
      const seeded = yield* seedCompany();
      const prints = yield* SpacePrints.SpacePrints;
      const engine = yield* SpaceEngine.SpaceEngine;

      // Record page advertises the kind's print variants.
      const invPage = yield* engine.page([rhea], {
        orgId,
        space: "invoices",
        record: seeded.invoiceId,
      });
      assert.deepStrictEqual(invPage.about?.prints, [{ id: "invoice", label: "Invoice" }]);

      // Bank has `prints: []`, so printing is omitted and refused.
      const bankPage = yield* engine.page([rhea], {
        orgId,
        space: "bank",
        record: seeded.bankId,
      });
      assert.isUndefined(bankPage.about?.prints);
      const bankErr = yield* prints
        .print([rhea], { orgId, space: "bank", record: seeded.bankId })
        .pipe(Effect.flip);
      assert.strictEqual(bankErr.reason, "invalid_state");

      // Before issuing: unnumbered draft with parts table and computed sums.
      const draftPdf = yield* prints.print([rhea], {
        orgId,
        space: "invoices",
        record: seeded.invoiceId,
        variant: "invoice",
      });
      assert.strictEqual(draftPdf.mimeType, "application/pdf");
      assert.strictEqual(draftPdf.pages, 1);
      assert.isDefined(lastSheet);
      assert.strictEqual(lastSheet!.data.heading, "Tax invoice");
      assert.isTrue(lastSheet!.data.unnumbered);
      assert.strictEqual(lastSheet!.data.company.name, "Tidewater Freight Pvt Ltd");
      assert.strictEqual(lastSheet!.data.company.subtitle, "Tidewater");
      assert.strictEqual(lastSheet!.data.company.address.join(), "14 Dockyard Road, Kochi");
      assert.strictEqual(lastSheet!.data.company.primaryColor, "#1d4ed8");
      assert.strictEqual(lastSheet!.data.company.footer, "Thank you for your business.");
      assert.strictEqual(lastSheet!.data.party?.name, "Kaveri Foods");
      assert.include(lastSheet!.data.party?.lines.join(" "), "22 MG Road, Bengaluru");
      assert.strictEqual(lastSheet!.data.tables.length, 1);
      assert.strictEqual(lastSheet!.data.tables[0]!.rows.length, 1);
      assert.include(lastSheet!.data.tables[0]!.rows[0]!, "4");
      assert.deepStrictEqual(
        lastSheet!.data.totals.map((one) => `${one.label}: ${one.value}`),
        ["Taxable value: ₹1,00,000.00", "IGST at 18%: ₹18,000.00", "Total: ₹1,18,000.00"],
      );
      assert.strictEqual(draftPdf.mail?.to, "billing@kaveri.example");
      assert.isTrue(draftPdf.mail?.canSend);

      // Issue the invoice so it receives its serial number.
      yield* act(rhea, [
        { do: "move", id: seeded.invoiceId, by: "issue", with: { issued: "2026-11-27" } },
      ]);
      const issuedPdf = yield* prints.print([rhea], {
        orgId,
        space: "invoices",
        record: seeded.invoiceId,
        variant: "invoice",
      });
      assert.isFalse(lastSheet!.data.unnumbered);
      assert.match(lastSheet!.data.serial ?? "", /^INV\/26-27\/001$/);
      assert.strictEqual(issuedPdf.name, "INV-26-27-001.pdf");

      // Any kind without `prints:` (like tasks) still prints cleanly.
      const taskPdf = yield* prints.print([zoya], {
        orgId,
        space: "tasks",
        record: seeded.taskId,
      });
      assert.strictEqual(taskPdf.title, "Task");
      assert.strictEqual(lastSheet!.data.heading, "Task");
      assert.strictEqual(lastSheet!.data.title, "Finalise dielines");
      assert.strictEqual(lastSheet!.data.tables.length, 0);
      assert.isFalse(taskPdf.mail?.canSend);
    }).pipe(Effect.provide(makeFullLayer())),
  );

  it.effect("addresses an invoice to who gets that client's invoices, or to nobody", () =>
    Effect.gen(function* () {
      const { clientId: client, projectId: project, invoiceId } = yield* seedCompany();
      const prints = yield* SpacePrints.SpacePrints;
      const add = Effect.fn("test.addOne")(function* (kind: string, given: object) {
        const { wrote } = yield* act(rhea, [
          { do: "add", kind, as: "one", with: { client, ...given } } as AvalonEngineCommand,
        ]);
        return wrote.find((one) => one.as === "one")!.id;
      });
      const to = (record: string) =>
        Effect.map(
          prints.print([rhea], { orgId, space: "invoices", record }),
          ({ mail }) => mail?.to,
        );
      const bare = yield* add("invoices", { what: "Tape", project });
      const quote = yield* add("quotes", { what: "Tape" });
      const other = yield* add("invoices", { what: "Tape", bill_to_name: "Deccan Exports" });

      // The only person there is, but nobody said they get the invoices.
      yield* add("contacts", { name: "Anu", emails: ["anu@kaveri.example"] });
      assert.isUndefined(yield* to(bare));

      // Who gets them has no address: the only one who has an address isn't suggested instead.
      const bala = yield* add("contacts", { name: "Bala", billing: "yes" });
      assert.isUndefined(yield* to(bare));

      yield* act(rhea, [{ do: "edit", id: bala, with: { emails: ["bala@kaveri.example"] } }]);
      assert.strictEqual(yield* to(bare), "bala@kaveri.example");
      // An address on the invoice comes first; a quote, or one billed to somebody else, isn't theirs.
      assert.strictEqual(yield* to(invoiceId), "billing@kaveri.example");
      assert.isUndefined(yield* to(quote));
      assert.isUndefined(yield* to(other));

      // What comes after issuing names the same person, and nobody once there is no such person.
      const next = prints.next([rhea], { orgId, space: "invoices", record: bare });
      yield* act(rhea, [
        { do: "add", kind: "lines", with: { invoice: bare, what: "Tape", rate: 100 } },
        { do: "move", id: bare, by: "issue", with: { issued: "2026-11-27" } },
      ] as ReadonlyArray<AvalonEngineCommand>);
      assert.deepStrictEqual(yield* next, { to: "bala@kaveri.example" });

      yield* act(rhea, [{ do: "move", id: bala, by: "leave" }]);
      assert.isUndefined(yield* to(bare));
      assert.deepStrictEqual(yield* next, {});
    }).pipe(Effect.provide(makeFullLayer())),
  );

  it("finds who gets the invoices only by the rule that says so", () => {
    const asked = (change: (body: string) => string) => {
      const made = compileSources(
        starterSources().map((source) =>
          source.space === "clients" ? { ...source, body: change(source.body) } : source,
        ),
      );
      assert.deepStrictEqual(made.problems, []);
      const { c } = made;
      const kind = c.kinds.invoices!;
      const row = (of: string, id: string, cells: RawRow["cells"]): RawRow => ({
        id,
        kind: of,
        rev: 1,
        stage: null,
        currency: null,
        cells,
      });
      return invoiceContactAsk(
        c,
        rightsOf(c, { id: "rhea", owner: true, roles: [] }),
        kind,
        printsOf(kind.d, kind.name).get("invoice"),
        row("invoices", "invoices:1", { client: "clients:1", billed_name: "Kaveri" }),
        new Map([["clients:1", row("clients", "clients:1", { name: "Kaveri" })]]),
      );
    };
    const rule = `where: "billing = 'yes' and stage = 'active'"`;
    const swap = (from: string, into: string) => (body: string) => {
      assert.include(body, from);
      return body.replace(from, into);
    };
    assert.deepStrictEqual(asked((body) => body)?.ask, {
      kind: "contacts",
      linked: { field: "client", to: "clients:1" },
      filters: [
        { name: "billing", is: ["yes"] },
        { name: "stage", is: ["active"] },
      ],
      size: 2,
    });
    // A rule about something else, or one that says more than who it is, chooses nobody.
    assert.isUndefined(asked(swap(rule, `where: "private = 'yes' and stage = 'active'"`)));
    assert.isUndefined(asked(swap(rule, `where: "billing = 'yes' or stage = 'active'"`)));
    // Nor does a person whose mail isn't filed under the client.
    assert.isUndefined(
      asked(
        swap("received_mail: { from: emails, about: client }", "received_mail: { from: emails }"),
      ),
    );
  });

  it.effect("prints only supported tax claims on invoices and drafts", () =>
    Effect.gen(function* () {
      const { clientId, invoiceId } = yield* seedCompany();
      const prints = yield* SpacePrints.SpacePrints;
      const issue = Effect.fnUntraced(function* (patch: ProfilePatch, own: "yes" | "no") {
        yield* setProfile(orgId, { _tag: "person", personId: rhea.personId }, patch, undefined);
        const { wrote } = yield* act(rhea, [
          { do: "edit", id: clientId, with: { accounts_for_tax: own, tax_number: "T-77" } },
          {
            do: "add",
            kind: "invoices",
            as: "bill",
            with: {
              what: "Design",
              client: clientId,
              bill_to_place: "Japan",
              typed_total: 10000,
              tax_percent: 0,
            },
          },
          { do: "move", id: "$bill", by: "issue", with: { issued: "2026-11-27" } },
        ]);
        const record = wrote.find((one) => one.as === "bill")!.id;
        yield* prints.print([rhea], { orgId, space: "invoices", record });
        const { notes, party } = lastSheet!.data;
        return { notes: notes.map((one) => one.value), lines: party?.lines };
      });
      const without = yield* issue({ placeOfSupply: "Kerala" }, "no");
      const withLetter = yield* issue({ lutNumber: "AD290426000001" }, "no");
      const missing = yield* issue({ gstin: null }, "yes");
      const unregistered = yield* issue({ taxRegistered: false }, "yes");
      assert.deepEqual(
        [without.notes, missing.notes, unregistered.notes],
        [[], [], ["GST not charged: the supplier is not registered under GST."]],
      );
      assert.notInclude(unregistered.lines!.join(" "), "T-77");
      assert.include(withLetter.lines!.join(" "), "T-77");
      assert.include(withLetter.notes, "AD290426000001");
      yield* prints.print([rhea], { orgId, space: "invoices", record: invoiceId });
      assert.isTrue(lastSheet!.data.totals.some((one) => one.label.includes("18%")));
      assert.isEmpty(lastSheet!.data.notes);
    }).pipe(Effect.provide(makeFullLayer(Effect.void, "file"))),
  );

  it.effect("prints one set of tax lines for each rate, and a state with its code", () =>
    Effect.gen(function* () {
      const { invoiceId: invoice } = yield* seedCompany();
      const prints = yield* SpacePrints.SpacePrints;
      const line = (what: string, rate: number, tax_percent: number) =>
        ({ do: "add", kind: "lines", with: { invoice, what, rate, tax_percent } }) as const;
      yield* act(rhea, [
        { do: "edit", id: invoice, with: { bill_to_place: "Kerala" } },
        line("Menus", 99999, 5),
        line("Samples", 101, 5),
        line("Old stock", 77777, 0),
        { do: "move", id: invoice, by: "issue", with: { issued: "2026-11-27" } },
      ]);
      yield* prints.print([rhea], {
        orgId,
        space: "invoices",
        record: invoice,
        variant: "invoice",
      });
      const { totals, facts, company } = lastSheet!.data;
      assert.deepStrictEqual(
        totals.map((one) => `${one.label} ${one.value}`),
        [
          "Taxable value ₹1,01,778.77",
          "Value taxed at 18% ₹1,00,000.00",
          "CGST at 9% ₹9,000.00",
          "SGST at 9% ₹9,000.00",
          "Value taxed at 5% ₹1,001.00",
          "CGST at 2.5% ₹25.03",
          "SGST at 2.5% ₹25.03",
          "Value taxed at 0% ₹777.77",
          "Total ₹1,19,828.83",
        ],
      );
      assert.strictEqual(facts[0]?.value, "Kerala (32)");
      assert.include(company.lines, "State: Kerala (32)");
    }).pipe(Effect.provide(makeFullLayer())),
  );

  const abroad: Readonly<
    Record<
      string,
      {
        readonly profile: ProfilePatch;
        readonly lines: ReadonlyArray<Readonly<Record<string, string | number>>>;
        readonly heading: string;
        readonly company: ReadonlyArray<string>;
        readonly totals: ReadonlyArray<string>;
      }
    >
  > = {
    US: {
      profile: { tax: { name: "Sales tax", rate: "8.25", pricesInclude: false } },
      lines: [{ rate: 120000 }],
      heading: "Invoice",
      company: [],
      totals: ["Before tax $1,200.00", "Sales tax at 8.25% $99.00", "Total $1,299.00"],
    },
    DE: {
      profile: {
        tax: { name: "VAT", rate: "19", pricesInclude: false },
        taxNumber: "DE123456789",
        bank: { accountNumber: "DE89370400440532013000", swift: "COBADEFFXXX" },
      },
      lines: [{ rate: 123450 }, { rate: 10000, tax_percent: 7 }],
      heading: "Invoice",
      company: ["VAT number DE123456789"],
      totals: [
        "Before tax €1.334,50",
        "Value taxed at 19% €1.234,50",
        "VAT at 19% €234,56",
        "Value taxed at 7% €100,00",
        "VAT at 7% €7,00",
        "Total €1.576,06",
      ],
    },
    AE: {
      profile: {
        tax: { name: "VAT", rate: "5", pricesInclude: false },
        taxNumber: "100123456700003",
      },
      lines: [{ rate: 100050 }],
      heading: "Tax invoice",
      company: ["TRN 100123456700003"],
      totals: [
        "Before tax AED\u00a01,000.50",
        "VAT at 5% AED\u00a050.03",
        "Total AED\u00a01,050.53",
      ],
    },
    JP: {
      profile: {
        tax: { name: "Consumption tax", rate: "10", pricesInclude: true },
        taxNumber: "T1234567890123",
      },
      lines: [
        { rate: 3333, qty: 3 },
        { rate: 151, qty: 7, tax_percent: 8 },
      ],
      heading: "Invoice",
      company: ["Registration number T1234567890123"],
      totals: [
        "Before tax ¥10,069",
        "Value taxed at 10% ¥9,090",
        "Consumption tax at 10% ¥909",
        "Value taxed at 8% ¥979",
        "Consumption tax at 8% ¥78",
        "Total ¥11,056",
      ],
    },
    CA: {
      profile: {
        tax: { name: "GST", rate: "5", pricesInclude: false },
        taxNumber: "123456789RT0001",
        secondTax: { name: "QST", rate: "9.975", number: "1234567890TQ0001" },
      },
      lines: [{ rate: 10000 }],
      heading: "Invoice",
      company: ["GST/HST number 123456789RT0001 · QST number 1234567890TQ0001"],
      totals: [
        "Before tax CA$100.00",
        "GST at 5% CA$5.00",
        "QST at 9.975% CA$9.98",
        "Total CA$114.98",
      ],
    },
    KW: {
      profile: {},
      lines: [{ rate: 1250750 }],
      heading: "Invoice",
      company: [],
      totals: ["Total KWD\u00a01,250.750"],
    },
  };
  it.effect.each(Object.entries(abroad))(
    "a new company in %s waits for its country, then bills in its own words and money",
    ([country, one]) =>
      Effect.gen(function* () {
        yield* seedCompany();
        const sql = yield* SqlClient.SqlClient;
        const engine = yield* SpaceEngine.SpaceEngine;
        yield* sql`UPDATE avalon_company_profile SET updated_at = 0,
          profile_json = ${yield* newCompanyProfileJson} WHERE org_id = ${orgId}`;
        const { wrote } = yield* act(rhea, [
          { do: "add", kind: "invoices", as: "inv", with: { what: "Work" } },
        ]);
        const invoice = wrote[0]!.id;
        const early = yield* engine.act(
          [rhea],
          yield* readAct({
            orgId,
            requestId: `early-${country}`,
            commands: [{ do: "add", kind: "lines", with: { invoice, what: "Work", rate: 100 } }],
          }),
        );
        assert.strictEqual(early._tag, "refused");
        const save = (patch: ProfilePatch) =>
          setProfile(orgId, { _tag: "person", personId: rhea.personId }, patch, undefined);
        const chosen = yield* save({ country });
        yield* save(one.profile);
        const rate = one.profile.tax?.rate;
        yield* act(rhea, [
          {
            do: "edit",
            id: invoice,
            with: {
              tax_percent: rate == null ? 0 : Number(rate),
              prices_include_tax: one.profile.tax?.pricesInclude ? "yes" : "no",
              ...(one.profile.secondTax?.rate
                ? { second_tax_percent: Number(one.profile.secondTax.rate) }
                : {}),
            },
          },
          ...one.lines.map(
            (line) =>
              ({ do: "add", kind: "lines", with: { invoice, what: "Work", ...line } }) as const,
          ),
          { do: "move", id: invoice, by: "issue", with: { issued: "2026-11-27" } },
        ]);
        const prints = yield* SpacePrints.SpacePrints;
        yield* prints.print([rhea], {
          orgId,
          space: "invoices",
          record: invoice,
          variant: "invoice",
        });
        const { heading, totals, company, facts } = lastSheet!.data;
        assert.strictEqual(heading, one.heading);
        assert.deepStrictEqual(
          totals.map((line) => `${line.label} ${line.value}`),
          one.totals,
        );
        assert.includeMembers([...company.lines], [...one.company]);
        assert.deepStrictEqual(facts, []);
        // An invoice keeps its own currency; money kept in the home one holds the company to it.
        const moved = yield* save({ country: country === "US" ? "DE" : "US" });
        assert.notStrictEqual(moved.homeCurrency, chosen.homeCurrency);
        yield* prints.print([rhea], {
          orgId,
          space: "invoices",
          record: invoice,
          variant: "invoice",
        });
        assert.strictEqual(lastSheet!.data.heading, one.heading);
        yield* act(rhea, [
          {
            do: "add",
            kind: "payments",
            with: {
              invoice,
              how: "money received",
              amount: 100,
              arrived: 100,
              paid_on: "2026-11-28",
            },
          },
        ]);
        assert.strictEqual((yield* save({ country })).homeCurrency, moved.homeCurrency);
      }).pipe(Effect.provide(makeFullLayer())),
  );

  it.effect("enforces viewer sight and never leaks hidden records or fields", () =>
    Effect.gen(function* () {
      const seeded = yield* seedCompany();
      const prints = yield* SpacePrints.SpacePrints;

      // Zoya cannot open invoices: same not_found error as a nonexistent record.
      const hiddenErr = yield* prints
        .print([zoya], { orgId, space: "invoices", record: seeded.invoiceId })
        .pipe(Effect.flip);
      const missingErr = yield* prints
        .print([zoya], { orgId, space: "invoices", record: "invoices:nonexistent" })
        .pipe(Effect.flip);
      assert.strictEqual(hiddenErr.reason, "not_found");
      assert.strictEqual(hiddenErr.message, missingErr.message);

      // Wrong Space name returns the same not_found error without leaking record existence.
      const wrongSpaceErr = yield* prints
        .print([rhea], { orgId, space: "tasks", record: seeded.invoiceId })
        .pipe(Effect.flip);
      assert.strictEqual(wrongSpaceErr.reason, "not_found");
      assert.strictEqual(wrongSpaceErr.message, missingErr.message);

      // Zoya opens her project, which links to a client she cannot open: no client name or address leaks.
      const projPdf = yield* prints.print([zoya], {
        orgId,
        space: "projects",
        record: seeded.projectId,
      });
      const dumped = JSON.stringify(lastSheet!.data);
      assert.notInclude(dumped, "Kaveri Foods");
      assert.notInclude(dumped, "22 MG Road");
      assert.notInclude(dumped, "Bengaluru");
      assert.isUndefined(projPdf.mail?.to);

      // Non-owner cannot create an outgoing mail send card, even for an unopenable record,
      // and fails before invoking the renderer.
      lastSheet = undefined;
      const mailErr = yield* prints
        .mail([zoya], {
          orgId,
          space: "invoices",
          record: seeded.invoiceId,
          to: ["someone@example.com"],
          subject: "Invoice",
          body: "Attached.",
        })
        .pipe(Effect.flip);
      assert.strictEqual(mailErr.reason, "not_allowed");
      assert.isUndefined(lastSheet);
    }).pipe(Effect.provide(makeFullLayer())),
  );

  it.effect("attaches printed PDF to an outgoing mail through the existing send card", () =>
    Effect.gen(function* () {
      const seeded = yield* seedCompany();
      const prints = yield* SpacePrints.SpacePrints;
      const files = yield* AvalonFiles.AvalonFiles;
      const repo = yield* AvalonChatRepository;
      const sql = yield* SqlClient.SqlClient;

      /** Whether sending it is the next thing, for this person. */
      const next = (who: typeof rhea) =>
        prints.next([who], { orgId, space: "invoices", record: seeded.invoiceId });
      assert.deepStrictEqual(yield* next(rhea), {}, "a draft goes to nobody");
      yield* act(rhea, [
        { do: "move", id: seeded.invoiceId, by: "issue", with: { issued: "2026-11-27" } },
      ]);
      const { to } = yield* next(rhea);
      assert.isDefined(to);
      assert.deepStrictEqual(yield* next(zoya), {}, "only an owner sends");

      const sent = yield* prints.mail([rhea], {
        orgId,
        space: "invoices",
        record: seeded.invoiceId,
        variant: "invoice",
        to: ["billing@kaveri.example"],
        subject: "Invoice INV/26-27/001",
        body: "Please find your invoice attached.",
      });

      assert.strictEqual(sent.chatId, seeded.ownerChatId);
      assert.strictEqual(sent.fileName, "INV-26-27-001.pdf");
      // What waits goes to whom its own card says, not to whom the record names.
      assert.deepStrictEqual(yield* next(rhea), {
        to: "billing@kaveri.example",
        chatId: sent.chatId,
      });
      yield* sql`UPDATE avalon_connection_asks SET state = 'sent'`;
      assert.deepStrictEqual(yield* next(rhea), {}, "what went out isn't offered again");
      yield* sql`UPDATE avalon_connection_asks SET state = 'open'`;
      assert.strictEqual(sent.service, "Gmail");
      assert.strictEqual(sent.from, "accounts@tidewater.example");

      // The existing send card widget is in the owner's chat with the attachment shown.
      const widget = yield* repo.getWidget({
        orgId,
        widgetId: sent.widgetId,
      });
      assert.strictEqual(widget._tag, "Some");
      if (widget._tag !== "Some") throw new Error("missing send card widget");
      const card = decodeChoice(widget.value.state);
      assert.strictEqual(card.question, "Send this email from Gmail?");
      assert.deepStrictEqual(card.send?.to, ["billing@kaveri.example"]);
      assert.strictEqual(card.send?.attachments.length, 1);
      assert.strictEqual(card.send?.attachments[0]!.name, "INV-26-27-001.pdf");

      // The connection ask row stores a valid Prepared email whose Files item is owners-only.
      const [askRow] = yield* sql<{ payload: string }>`SELECT payload_json AS payload
          FROM avalon_connection_asks WHERE org_id = ${orgId} AND widget_id = ${sent.widgetId}`;
      assert.isDefined(askRow);
      const prepared = decodePrepared(askRow!.payload);
      assert.strictEqual(prepared._tag, "email");
      if (prepared._tag !== "email") throw new Error("expected email");
      const fileId = prepared.attachments[0]!.fileId!;
      assert.isString(fileId);

      // Owners can read the attached file and Confirm passes mailFilesBlocked + mailFileBytes; Zoya cannot see it.
      const ownerBlocked = yield* mailFilesBlocked(
        files,
        orgId,
        rhea.personId,
        prepared,
        "changed",
      );
      assert.isNull(ownerBlocked);
      const readBack = yield* mailFileBytes(files, orgId, rhea.personId)(fileId, 1024 * 1024);
      assert.isTrue("bytes" in readBack);
      if ("bytes" in readBack) assert.strictEqual(sha256Hex(readBack.bytes), sha256Hex(FAKE_PDF));
      const zoyaBlocked = yield* mailFilesBlocked(files, orgId, zoya.personId, prepared, "changed");
      assert.isNotNull(zoyaBlocked);

      // The card is about the invoice, so a Confirm after it is voided sends nothing.
      assert.isNull(yield* subjectClosed(orgId, prepared));
      const { entryRecordId } = prepared.attachments[0]!;
      assert.strictEqual(entryRecordId, seeded.invoiceId);
      assert.deepStrictEqual(
        yield* sql`SELECT entry_record_id AS entry FROM avalon_connection_asks
          WHERE org_id = ${orgId} AND widget_id = ${sent.widgetId}`,
        [{ entry: seeded.invoiceId }],
      );
      yield* act(rhea, [{ do: "move", id: seeded.invoiceId, by: "void" }]);
      assert.include(yield* subjectClosed(orgId, prepared), "is void now, so nothing was sent.");

      // A mistyped address on the record still makes the card, which asks who it goes to.
      const asking = yield* prints.mail([rhea], {
        orgId,
        space: "invoices",
        record: seeded.invoiceId,
        variant: "invoice",
        to: ["billing@kaveri.example", "accounts@kaveri"],
        subject: "Invoice INV/26-27/001",
        body: "Please find your invoice attached.",
      });
      const unsent = yield* repo.getWidget({ orgId, widgetId: asking.widgetId });
      if (unsent._tag !== "Some") throw new Error("missing send card widget");
      assert.deepStrictEqual(decodeChoice(unsent.value.state).send?.to, []);

      // Its look couldn't be drawn: the card says what the client would get, before it goes.
      yield* setPrintLook(orgId, rhea.personId, "invoices", { look: { accent: "#1d4ed8" } });
      const { wrote } = yield* act(rhea, [
        {
          do: "add",
          kind: "invoices",
          as: "new",
          with: { client: seeded.clientId, what: "Print" },
        },
      ]);
      unfit = "template.typ line 3: unknown variable";
      const plain = yield* prints.mail([rhea], {
        orgId,
        space: "invoices",
        record: wrote.find((one) => one.as === "new")!.id,
        to: ["billing@kaveri.example"],
        subject: "Invoice",
        body: "",
      });
      unfit = undefined;
      const told = yield* repo.getWidget({ orgId, widgetId: plain.widgetId });
      if (told._tag !== "Some") throw new Error("missing send card widget");
      assert.strictEqual(
        decodeChoice(told.value.state).question,
        "Send this email from Gmail? Your look couldn't be drawn, so the PDF is the plain page.",
      );
    }).pipe(Effect.provide(makeFullLayer())),
  );

  it.effect("has one mail waiting for a page, however often it is asked for", () =>
    Effect.gen(function* () {
      const seeded = yield* seedCompany();
      const prints = yield* SpacePrints.SpacePrints;
      const repo = yield* AvalonChatRepository;
      const sql = yield* SqlClient.SqlClient;
      const invoice = { orgId, space: "invoices", record: seeded.invoiceId };
      const next = prints.next([rhea], invoice);
      const mails = sql<{ state: string; n: number }>`SELECT state, COUNT(*) AS n
        FROM avalon_connection_asks GROUP BY state ORDER BY state`;
      yield* act(rhea, [
        { do: "move", id: seeded.invoiceId, by: "issue", with: { issued: "2026-11-27" } },
      ]);
      const { to } = yield* next;

      // Tapped by two owners at once, then again, and from the page's own preview.
      const taps = yield* Effect.all(
        Array.from({ length: 4 }, () => prints.mail([rhea], invoice)),
        { concurrency: "unbounded" },
      );
      yield* prints.print([rhea], invoice);
      const again = yield* prints.mail([rhea], {
        ...invoice,
        variant: "invoice",
        to: ["someone.else@kaveri.example"],
        subject: "Invoice",
        body: "",
      });
      assert.lengthOf(new Set([...taps, again].map((one) => one.widgetId)), 1);
      assert.deepStrictEqual(yield* mails, [{ state: "open", n: 1 }]);
      const [{ widgetId, chatId }] = taps as [(typeof taps)[number]];
      assert.deepStrictEqual(yield* next, { to: to!, chatId });

      // An owner changes whom it goes to on the card, then clears it.
      const edit = Effect.fnUntraced(function* (addresses: ReadonlyArray<string>) {
        const card = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId }));
        const state = decodeChoice(card.state);
        yield* sql`UPDATE avalon_widgets SET state_json = ${JSON.stringify({
          ...state,
          send: {
            ...state.send!,
            to: addresses,
            edited: { personId: rhea.personId, name: "Rhea" },
          },
        })} WHERE widget_id = ${widgetId}`;
      });
      yield* edit(["accounts@kaveri.example", "owner@kaveri.example"]);
      assert.deepStrictEqual(yield* next, {
        to: "accounts@kaveri.example, owner@kaveri.example",
        chatId,
      });
      yield* edit([]);
      assert.deepStrictEqual(yield* next, { chatId }, "it names nobody until the card does");

      // The record moved on, so the waiting PDF is no longer its page: a new mail takes its place.
      yield* act(rhea, [{ do: "move", id: seeded.invoiceId, by: "void" }]);
      const newer = yield* prints.mail([rhea], invoice);
      assert.notStrictEqual(newer.widgetId, widgetId);
      assert.deepStrictEqual(yield* mails, [
        { state: "open", n: 1 },
        { state: "stale", n: 1 },
      ]);
      const old = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId }));
      assert.isNotNull(old.closedAt);
    }).pipe(Effect.provide(makeFullLayer())),
  );

  it.effect("replaces a waiting mail whose balance a payment changed, and never sends it", () =>
    Effect.gen(function* () {
      const { invoiceId } = yield* seedCompany();
      const prints = yield* SpacePrints.SpacePrints;
      const store = yield* SpaceRecords.SpaceRecords;
      const sql = yield* SqlClient.SqlClient;
      const invoice = { orgId, space: "invoices", record: invoiceId };
      const owner = yield* store.who(orgId, { id: rhea.personId, owner: true });
      const rev = Effect.map(store.record(orgId, owner, invoiceId), (row) => row!.rev);
      const mailOn = (widgetId: string) =>
        sql<{ payload: string }>`SELECT payload_json AS payload FROM avalon_connection_asks
          WHERE widget_id = ${widgetId}`.pipe(Effect.map(([row]) => decodePrepared(row!.payload)));
      const pay = (amount: number) =>
        act(rhea, [
          {
            do: "add",
            kind: "payments",
            with: {
              invoice: invoiceId,
              how: "money received",
              amount,
              paid_on: "2026-11-28",
            },
          },
        ]);
      yield* act(rhea, [
        { do: "move", id: invoiceId, by: "issue", with: { issued: "2026-11-27" } },
      ]);

      const first = yield* prints.mail([rhea], invoice);
      const firstMail = yield* mailOn(first.widgetId);
      assert.strictEqual(lastSheet!.data.totals.at(-1)?.value, "₹1,18,000.00");
      assert.strictEqual((yield* prints.mail([rhea], invoice)).widgetId, first.widgetId);
      assert.isNull(yield* printedChanged(orgId, firstMail, rhea.personId));

      const before = yield* rev;
      yield* pay(1800000);
      assert.strictEqual(yield* rev, before);
      assert.include(
        yield* printedChanged(orgId, firstMail, rhea.personId),
        "is out of date: its record changed since this card was made, so nothing was sent.",
      );
      assert.deepStrictEqual(yield* prints.next([rhea], invoice), {
        to: "billing@kaveri.example",
      });
      drawn = pdfSaying("part paid");
      const second = yield* prints.mail([rhea], invoice);
      assert.notStrictEqual(second.widgetId, first.widgetId);
      assert.strictEqual(lastSheet!.data.totals.at(-1)?.value, "₹1,00,000.00");
      const secondMail = yield* mailOn(second.widgetId);
      if (secondMail._tag !== "email") throw new Error("expected email");
      assert.strictEqual(secondMail.attachments[0]!.sha256, sha256Hex(drawn));
      assert.isNull(yield* printedChanged(orgId, secondMail, rhea.personId));
      assert.deepStrictEqual(
        yield* sql`SELECT widget_id AS id, state FROM avalon_connection_asks ORDER BY rowid`,
        [
          { id: first.widgetId, state: "stale" },
          { id: second.widgetId, state: "open" },
        ],
      );

      // A card from before pages kept what they said is still held to the invoice's revision alone.
      yield* sql`UPDATE avalon_connection_asks
        SET payload_json = json_remove(payload_json, '$.attachments[0].printed')`;
      yield* pay(500000);
      assert.strictEqual((yield* prints.mail([rhea], invoice)).widgetId, second.widgetId);
      assert.isNull(yield* printedChanged(orgId, yield* mailOn(second.widgetId), rhea.personId));
      yield* act(rhea, [{ do: "move", id: invoiceId, by: "rename", with: { what: "Cartons" } }]);
      assert.notStrictEqual((yield* prints.mail([rhea], invoice)).widgetId, second.widgetId);
    }).pipe(Effect.provide(makeFullLayer())),
  );

  it.effect("keeps a waiting mail the next day, though its page says when it was printed", () =>
    Effect.gen(function* () {
      const { projectId } = yield* seedCompany();
      const prints = yield* SpacePrints.SpacePrints;
      const project = { orgId, space: "projects", record: projectId };
      const first = yield* prints.mail([rhea], project);
      const { printedOn } = lastSheet!.data;
      yield* TestClock.adjust("1 day");
      assert.strictEqual((yield* prints.mail([rhea], project)).widgetId, first.widgetId);
      yield* prints.print([rhea], project);
      assert.notStrictEqual(lastSheet!.data.printedOn, printedOn);
    }).pipe(Effect.provide(makeFullLayer())),
  );

  it.effect("neither shows, replaces nor counts a mail that isn't every owner's to answer", () =>
    Effect.gen(function* () {
      const seeded = yield* seedCompany();
      const prints = yield* SpacePrints.SpacePrints;
      const sql = yield* SqlClient.SqlClient;
      const invoice = { orgId, space: "invoices", record: seeded.invoiceId };
      yield* sql`INSERT INTO avalon_connections (org_id, connection_id, person_id, preset, label,
          kind, url_host, auth, reach, state, account_label, created_at, updated_at)
        VALUES (${orgId}, 'mail-own', ${meera.personId}, 'google', 'Gmail', 'builtin', '', 'oauth',
          'closed', 'active', 'meera@home.example', ${started}, ${started})`;
      yield* act(rhea, [
        { do: "move", id: seeded.invoiceId, by: "issue", with: { issued: "2026-11-27" } },
      ]);
      const fresh = yield* prints.next([rhea], invoice);
      assert.deepStrictEqual(fresh, { to: "billing@kaveri.example" });

      // One from a co-owner's own mailbox, and one on the company's asked of a teammate alone.
      const makePrivate = Effect.fnUntraced(function* (
        change: (widgetId: string) => Effect.Effect<unknown, SqlError.SqlError>,
      ) {
        const { widgetId } = yield* prints.mail([rhea], invoice);
        yield* change(widgetId);
        assert.deepStrictEqual(yield* prints.next([rhea], invoice), fresh);
        return widgetId;
      });
      const theirs = [
        yield* makePrivate(
          (id) => sql`UPDATE avalon_connection_asks SET connection_id = 'mail-own'
            WHERE widget_id = ${id}`,
        ),
        yield* makePrivate(
          (id) => sql`UPDATE avalon_asks SET recipient = 'person', person_id = ${zoya.personId}
            WHERE widget_id = ${id}`,
        ),
      ];
      const setState = (state: string, ids: ReadonlyArray<string>) =>
        sql`UPDATE avalon_connection_asks SET state = ${state} WHERE widget_id IN ${sql.in(ids)}`;
      for (const state of ["sending", "sent", "open"]) {
        yield* setState(state, theirs);
        assert.deepStrictEqual(yield* prints.next([rhea], invoice), fresh, state);
      }
      const ours = yield* prints.mail([rhea], invoice);
      assert.notInclude(theirs, ours.widgetId);
      assert.strictEqual(ours.from, "accounts@tidewater.example");
      // The company's own, once sent, ends the step for every owner.
      yield* setState("sent", [ours.widgetId]);
      for (const who of [rhea, meera])
        assert.deepStrictEqual(yield* prints.next([who], invoice), {});

      // Nor does another owner's Send close them once the invoice has changed.
      yield* act(rhea, [{ do: "move", id: seeded.invoiceId, by: "void" }]);
      yield* prints.mail([rhea], invoice);
      assert.deepStrictEqual(
        yield* sql`SELECT k.state, w.closed_at AS closed FROM avalon_connection_asks k
          JOIN avalon_widgets w ON w.org_id = k.org_id AND w.widget_id = k.widget_id
          WHERE k.widget_id IN ${sql.in(theirs)}`,
        [
          { state: "open", closed: null },
          { state: "open", closed: null },
        ],
      );
    }).pipe(Effect.provide(makeFullLayer())),
  );

  it.effect("sends an owner outside the card's chat to Home, where they can answer it", () =>
    Effect.gen(function* () {
      const seeded = yield* seedCompany();
      const prints = yield* SpacePrints.SpacePrints;
      const asks = yield* AvalonAsks;
      const invoice = { orgId, space: "invoices", record: seeded.invoiceId };
      yield* act(rhea, [
        { do: "move", id: seeded.invoiceId, by: "issue", with: { issued: "2026-11-27" } },
      ]);
      const made = yield* prints.mail([meera], invoice);
      assert.isTrue(made.onHome);
      assert.isTrue((yield* prints.next([meera], invoice)).onHome);
      const [waiting] = (yield* asks.waiting(meera)).filter(
        (one) => one.widgetId === made.widgetId,
      );
      const { widget } = yield* asks.read(waiting!.askId!, [meera]);
      assert.deepStrictEqual(decodeChoice(widget.state).send?.to, ["billing@kaveri.example"]);

      // It is in the owner's own chat, so that is where it opens for them.
      const same = yield* prints.mail([rhea], invoice);
      assert.strictEqual(same.widgetId, made.widgetId);
      assert.isUndefined(same.onHome);
      assert.isUndefined((yield* prints.next([rhea], invoice)).onHome);
    }).pipe(Effect.provide(makeFullLayer())),
  );

  it.effect("keeps the PDF in the record's own field, one file with a version for each print", () =>
    Effect.gen(function* () {
      const seeded = yield* seedCompany();
      const prints = yield* SpacePrints.SpacePrints;
      const files = yield* AvalonFiles.AvalonFiles;
      const store = yield* SpaceRecords.SpaceRecords;
      const owner = yield* store.who(orgId, { id: rhea.personId, owner: true });
      const actor = { _tag: "person", personId: rhea.personId, ownTap: true } as const;
      const input = { orgId, space: "invoices", record: seeded.invoiceId, variant: "invoice" };
      const held = Effect.map(
        store.record(orgId, owner, seeded.invoiceId),
        (row) => row!.cells["file"],
      );
      const versions = (id: string) =>
        Effect.map(files.activity(orgId, actor, { fileId: id }), (found) => found.changes.length);

      const first = yield* prints.print([rhea], input);
      assert.isTrue(first.saved);
      const id = String(yield* held);
      const at = yield* files.get(orgId, actor, { id });
      assert.strictEqual(at.item.name, first.name);
      assert.deepStrictEqual(
        at.path.map((folder) => folder.name),
        ["", "Spaces", "Invoices"],
      );
      const after = yield* versions(id);
      assert.isTrue((yield* prints.print([rhea], input)).saved);
      assert.strictEqual(yield* versions(id), after);

      // Issued, so locked: the print still lands, as the same file under its new number.
      yield* act(rhea, [
        { do: "move", id: seeded.invoiceId, by: "issue", with: { issued: "2026-11-27" } },
      ]);
      yield* files.trash(orgId, actor, [id]);
      drawn = pdfSaying("issued");
      assert.isTrue((yield* prints.print([rhea], input)).saved);
      assert.strictEqual(yield* held, id);
      const issued = yield* files.get(orgId, actor, { id });
      assert.strictEqual(issued.item.name, "INV-26-27-001.pdf");
      const read = yield* mailFileBytes(files, orgId, rhea.personId)(id, 1024 * 1024);
      assert.isTrue("bytes" in read && sha256Hex(read.bytes) === sha256Hex(drawn));
    }).pipe(Effect.provide(makeFullLayer())),
  );

  it.effect("saves only an owner's print, and never over a file someone put there", () =>
    Effect.gen(function* () {
      const seeded = yield* seedCompany();
      const prints = yield* SpacePrints.SpacePrints;
      const files = yield* AvalonFiles.AvalonFiles;
      const actor = { _tag: "person", personId: rhea.personId, ownTap: true } as const;
      const store = yield* SpaceRecords.SpaceRecords;
      const owner = yield* store.who(orgId, { id: rhea.personId, owner: true });
      const input = { orgId, space: "invoices", record: seeded.invoiceId, variant: "invoice" };
      const held = Effect.map(
        store.record(orgId, owner, seeded.invoiceId),
        (row) => row!.cells["file"],
      );
      const role = (space: string, roles: ReadonlyArray<string>) =>
        store.setRoles(orgId, { space, person: zoya.personId, roles, by: rhea.personId });

      // She may fill the field, but a page that says what it holds is never made with a part missing.
      yield* role("invoices", ["drafter"]);
      const engine = yield* SpaceEngine.SpaceEngine;
      const page = yield* engine.page([zoya], {
        orgId,
        space: "invoices",
        record: seeded.invoiceId,
      });
      assert.isUndefined(page.about?.prints);
      const partly = yield* prints.print([zoya], input).pipe(Effect.flip);
      assert.include(partly.message, "holds things you can't open");
      assert.isNull(yield* held);

      yield* role("invoices", ["biller"]);
      yield* role("projects", ["all_read"]);
      // The same answer whether or not her page lacks something, or it would tell her there is more.
      yield* role("clients", ["other_read"]);
      assert.isFalse((yield* prints.print([zoya], input)).saved);
      yield* role("clients", ["all_read"]);
      assert.isFalse((yield* prints.print([zoya], input)).saved);
      assert.isNull(yield* held);
      assert.isTrue((yield* prints.print([rhea], input)).saved);
      const printed = String(yield* held);

      const other = yield* prints.print([rhea], {
        orgId,
        space: "tasks",
        record: seeded.taskId,
      });
      assert.isUndefined(other.saved);
      const folder = (yield* files.get(orgId, actor, { id: printed })).path.at(-1);
      const copied = yield* files.copy(orgId, actor, [printed], folder!.id);
      assert(copied._tag === "changed");
      const signed = copied.items[0]!.id;
      yield* act(rhea, [{ do: "edit", id: seeded.invoiceId, with: { file: signed } }]);
      drawn = pdfSaying("again");
      assert.isFalse((yield* prints.print([rhea], input)).saved);
      assert.strictEqual(yield* held, signed);
    }).pipe(Effect.provide(makeFullLayer())),
  );

  it.effect("prints a part paid invoice a client can pay, and its credit note and receipt", () =>
    Effect.gen(function* () {
      const { invoiceId } = yield* seedCompany();
      yield* setProfile(
        orgId,
        { _tag: "person", personId: rhea.personId },
        {
          legalName: "Tidewater Freight Pvt Ltd",
          address: "14 Dockyard Road\nKochi",
          gstin: "29AABCT1234F1Z5",
          country: "IN",
          bank: { accountNumber: "000111222333", ifsc: "SMPL0000001", upi: "tidewater@sample" },
        },
        undefined,
      );
      const prints = yield* SpacePrints.SpacePrints;
      const made = Effect.fn("test.made")(function* (record: string) {
        yield* prints.print([rhea], { orgId, space: "invoices", record });
        return lastSheet!.data;
      });
      const said = (lines: ReadonlyArray<{ readonly label: string; readonly value: string }>) =>
        lines.map((one) => `${one.label}: ${one.value}`);
      const odd = { invoice: invoiceId, what: "Labels", qty: 12, rate: 85035 };
      yield* act(rhea, [
        { do: "add", kind: "lines", with: odd },
        { do: "move", id: invoiceId, by: "issue", with: { issued: "2026-11-20" } },
      ]);
      const { wrote } = yield* act(rhea, [
        {
          do: "add",
          kind: "payments",
          as: "pay",
          with: {
            invoice: invoiceId,
            how: "money received",
            amount: 3004096,
            paid_on: "2026-11-25",
            mode: "payment app",
          },
        },
        {
          do: "add",
          kind: "credit_notes",
          as: "credit",
          with: { invoice: invoiceId, amount: 1180000, reason: "One size dropped" },
        },
        { do: "add", kind: "receipts", as: "receipt", with: { payment: "$pay" } },
      ]);
      const id = (as: string) => wrote.find((one) => one.as === as)!.id;

      const invoice = yield* made(invoiceId);
      assert.deepStrictEqual(said(invoice.totals), [
        "Taxable value: ₹1,10,204.20",
        "CGST at 9%: ₹9,918.38",
        "SGST at 9%: ₹9,918.38",
        "Total: ₹1,30,040.96",
        "Less received: −₹30,040.96",
        "Balance due: ₹1,00,000.00",
      ]);
      assert.deepStrictEqual(said(invoice.dates), ["Date: 20 Nov 2026", "Due: 16 Dec 2026"]);
      assert.include(invoice.pay.join("\n"), "000111222333");
      assert.include(invoice.pay.join("\n"), "UPI tidewater@sample");
      assert.isNull(invoice.stamp);
      assert.notInclude(JSON.stringify(invoice), "Part paid");

      const credit = yield* made(id("credit"));
      assert.deepStrictEqual(said(credit.totals), [
        "Taxable value: ₹10,000.00",
        "CGST at 9%: ₹900.00",
        "SGST at 9%: ₹900.00",
        "Total credited: ₹11,800.00",
      ]);
      assert.deepStrictEqual(credit.pay, []);

      const receipt = yield* made(id("receipt"));
      assert.strictEqual(receipt.party?.name, "Kaveri Foods");
      assert.deepStrictEqual(said(receipt.totals), ["Amount received: ₹30,040.96"]);
      assert.include(said(receipt.facts), "Towards: INV/26-27/001");
    }).pipe(Effect.provide(makeFullLayer())),
  );

  const mailedFiles = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql`SELECT f.file_id FROM avalon_files f JOIN avalon_files folder
      ON folder.org_id = f.org_id AND folder.file_id = f.parent_id
      WHERE f.org_id = ${orgId} AND folder.role = 'space_prints'`;
  });

  it.effect("rolls back the owners' PDF when posting its send card fails", () =>
    Effect.gen(function* () {
      const { invoiceId } = yield* seedCompany();
      const prints = yield* SpacePrints.SpacePrints;
      const invoice = { orgId, space: "invoices", record: invoiceId };
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TEMP TRIGGER refuse_send_card BEFORE INSERT ON avalon_asks
        BEGIN SELECT RAISE(ABORT, 'card unavailable'); END`;
      yield* Effect.flip(prints.mail([rhea], invoice));
      assert.isEmpty(yield* mailedFiles);
      assert.isEmpty(yield* sql`SELECT 1 FROM avalon_connection_asks WHERE org_id = ${orgId}`);
      yield* sql`DROP TRIGGER refuse_send_card`;
      yield* prints.mail([rhea], invoice);
      assert.lengthOf(yield* mailedFiles, 1);
    }).pipe(Effect.provide(makeFullLayer())),
  );

  it.effect.each(["record", "letterhead"])(
    "does not file or offer an old invoice when its %s changes during rendering",
    (changed) =>
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const resume = yield* Deferred.make<void>();
        const wait = Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(resume));
        yield* Effect.gen(function* () {
          const { invoiceId } = yield* seedCompany();
          const prints = yield* SpacePrints.SpacePrints;
          const invoice = { orgId, space: "invoices", record: invoiceId };
          const mailing = yield* prints.mail([rhea], invoice).pipe(Effect.flip, Effect.forkChild);
          yield* Deferred.await(started);
          if (changed === "record")
            yield* act(rhea, [{ do: "edit", id: invoiceId, with: { what: "New design" } }]);
          else
            yield* setProfile(
              orgId,
              { _tag: "person", personId: rhea.personId },
              { legalName: "New company name" },
              undefined,
            );
          yield* Deferred.succeed(resume, undefined);
          assert.include((yield* Fiber.join(mailing)).message, "changed");
          assert.isEmpty(yield* mailedFiles);
          const sql = yield* SqlClient.SqlClient;
          assert.deepStrictEqual(
            yield* sql`SELECT 1 FROM avalon_connection_asks WHERE org_id = ${orgId}`,
            [],
          );
          const store = yield* SpaceRecords.SpaceRecords;
          const owner = yield* store.who(orgId, { id: rhea.personId, owner: true });
          assert.isNull((yield* store.record(orgId, owner, invoiceId))?.cells.file);
          assert.isString((yield* prints.mail([rhea], invoice)).widgetId);
        }).pipe(Effect.provide(makeFullLayer(wait)));
      }),
  );

  it.effect("prints what went out with the company as it was then, whatever it is now", () =>
    Effect.gen(function* () {
      const { invoiceId, clientId } = yield* seedCompany();
      const sql = yield* SqlClient.SqlClient;
      const company = (patch: ProfilePatch) =>
        setProfile(orgId, { _tag: "person", personId: rhea.personId }, patch, undefined);
      yield* company({
        gstin: "29AABCT1234F1Z5",
        bank: { accountNumber: "000111222333", ifsc: "SMPL0000001" },
      });
      const prints = yield* SpacePrints.SpacePrints;
      const page = Effect.fn("test.page")(function* (record: string) {
        yield* prints.print([rhea], { orgId, space: "invoices", record });
        return lastSheet!.data;
      });
      const bill = { kind: "invoices", with: { client: clientId, what: "Print", tax_percent: 18 } };
      const { wrote } = yield* act(rhea, [
        { do: "move", id: invoiceId, by: "issue", with: { issued: "2026-11-20" } },
        {
          do: "add",
          kind: "payments",
          as: "pay",
          with: {
            invoice: invoiceId,
            how: "money received",
            amount: 100000,
            paid_on: "2026-11-25",
          },
        },
        { do: "add", kind: "receipts", as: "receipt", with: { payment: "$pay" } },
        {
          do: "add",
          kind: "credit_notes",
          as: "credit",
          with: { invoice: invoiceId, amount: 11800 },
        },
        {
          do: "add",
          kind: "credit_notes",
          as: "later",
          with: { invoice: invoiceId, amount: 11800 },
        },
        { do: "add", kind: "quotes", as: "quote", with: { ...bill.with, typed_total: 118000 } },
        { do: "add", ...bill, as: "draft", with: { ...bill.with, typed_total: 118000 } },
      ]);
      const id = (as: string) => wrote.find((one) => one.as === as)!.id;
      yield* act(rhea, [
        { do: "move", id: id("receipt"), by: "issue" },
        { do: "move", id: id("credit"), by: "issue", with: { issued: "2026-11-26" } },
        {
          do: "move",
          id: id("quote"),
          by: "send",
          with: { dated: "2026-11-20", valid_until: "2026-12-20" },
        },
      ]);
      const out = [invoiceId, id("receipt"), id("credit"), id("quote")];
      const before = yield* Effect.forEach(out, page);
      assert.include(JSON.stringify(before[0]), "State: Karnataka (29)");
      const draft = yield* page(id("draft"));

      // Nothing was kept of these when they went out: they came before this was kept, or from the old app.
      assert.isEmpty(
        yield* sql`SELECT 1 FROM avalon_company_profile_past WHERE until_seq >=
        (SELECT MAX(seq) FROM avalon_engine_changes)`,
      );
      yield* company({ legalName: "Tidewater Kerala LLP", address: "1 Hill Road, Kochi" });
      yield* company({ gstin: "32AABCT1234F1Z5", bank: { accountNumber: "999888777" } });
      assert.deepStrictEqual(yield* Effect.forEach(out, page), before);
      yield* company({ country: "US", gstin: null, placeOfSupply: "Texas", address: "1 Main St" });
      assert.deepStrictEqual(yield* Effect.forEach(out, page), before);
      // What is changed on it since is on its page. The company still isn't.
      yield* act(rhea, [
        { do: "move", id: invoiceId, by: "change_due", with: { due: "2027-01-15" } },
        { do: "move", id: invoiceId, by: "rename", with: { what: "Cartons" } },
        {
          do: "add",
          kind: "payments",
          with: { invoice: invoiceId, how: "money received", amount: 50000, paid_on: "2026-12-26" },
        },
      ]);
      const changed = yield* page(invoiceId);
      const of = ({ company, pay, facts, totals, inWords, heading }: PrintDocumentData) => ({
        company,
        pay,
        facts,
        inWords,
        heading,
        taxes: totals.slice(0, 4),
      });
      assert.deepStrictEqual(of(changed), of(before[0]!));
      assert.include(JSON.stringify(changed.dates), "15 Jan 2027");
      // Nothing may be saved while the company is read as it was.
      const now = (yield* readProfile(orgId)).address;
      const inside = yield* company({ tradeName: "Then" }).pipe(
        Effect.provideService(CompanyAsOf, 1),
        Effect.exit,
      );
      assert.isTrue(Exit.isFailure(inside));
      assert.strictEqual((yield* readProfile(orgId)).address, now);

      // What hasn't gone out follows the company, and one sent again is what it was sent as last.
      assert.notDeepEqual(yield* page(id("draft")), draft);
      yield* act(rhea, [
        { do: "move", id: id("later"), by: "issue", with: { issued: "2026-12-01" } },
      ]);
      const later = yield* page(id("later"));
      assert.deepStrictEqual(later.company.address, ["1 Main St"]);
      assert.deepStrictEqual(
        later.totals.slice(1, 3).map((one) => one.label),
        ["CGST at 9%", "SGST at 9%"],
      );
      yield* act(rhea, [{ do: "move", id: id("quote"), by: "void" }]);
      yield* act(rhea, [{ do: "move", id: id("quote"), by: "restore" }]);
      assert.deepStrictEqual((yield* page(id("quote"))).company.address, ["1 Main St"]);
      yield* act(rhea, [{ do: "move", id: id("quote"), by: "send" }]);
      yield* company({ address: "2 Main St" });
      assert.deepStrictEqual((yield* page(id("quote"))).company.address, ["1 Main St"]);
    }).pipe(Effect.provide(makeFullLayer())),
  );

  it.effect("a page given out before the company had a name carries the one it has since", () =>
    Effect.gen(function* () {
      const { invoiceId } = yield* seedCompany();
      yield* (yield* SqlClient.SqlClient)`UPDATE avalon_orgs SET name = ${UNNAMED_ORG}`;
      const company = (patch: ProfilePatch) =>
        setProfile(orgId, { _tag: "person", personId: rhea.personId }, patch, undefined);
      const bank = { accountName: null, accountNumber: null, ifsc: null, upi: null };
      yield* company({ legalName: null, tradeName: null, address: null, bank });
      yield* act(rhea, [
        { do: "move", id: invoiceId, by: "issue", with: { issued: "2026-11-20" } },
      ]);
      const prints = yield* SpacePrints.SpacePrints;
      const page = Effect.gen(function* () {
        const { lacks } = yield* prints.print([rhea], {
          orgId,
          space: "invoices",
          record: invoiceId,
        });
        const { company: from, pay } = lastSheet!.data;
        return { name: from.name, address: from.address, pay, lacks };
      });
      const bare = yield* page;
      assert.deepStrictEqual([bare.address, bare.pay], [[], []]);
      assert.deepStrictEqual(bare.lacks, ["name", "address", "account"]);

      const account = { accountName: "Harbour LLP", accountNumber: "111222" };
      yield* company({ legalName: "Harbour LLP", address: "1 Hill Road", bank: account });
      const filled = yield* page;
      assert.deepStrictEqual([filled.name, filled.address], ["Harbour LLP", ["1 Hill Road"]]);
      assert.include(filled.pay.join(), "111222");
      assert.isUndefined(filled.lacks);
    }).pipe(Effect.provide(makeFullLayer())),
  );

  it("prints a time as the company wrote it, and turns only a moment that names its zone", () => {
    const { c } = compileSources([
      {
        space: "visits",
        body: "space: visits\nname: Visits\nkinds:\n  visits:\n    title: at\n    fields: {at: {type: date, time: true}}\n",
      },
    ]);
    const lookup = { titles: new Map(), people: new Map(), files: new Map(), home: "INR" };
    const says = (at: string) =>
      formatPrintValue(c.kinds.visits!, "at", at, null, lookup, "en-IN", "Asia/Kolkata");
    assert.include(says("2026-12-24T10:00"), "10:00");
    assert.include(says("2026-12-24T10:00:00Z"), "3:30");
  });

  it("prints regional decimal and grouping marks for Brazil and comma-decimal EU countries while keeping English dates", () => {
    const { c } = compileSources([
      {
        space: "quotes",
        body: `space: quotes
name: Quotes
kinds:
  quotes:
    title: name
    fields:
      name: {type: text}
      issued: {type: date}
      qty: {type: number, places: 1}
      total: {type: money}
`,
      },
    ]);
    const lookup = { titles: new Map(), people: new Map(), files: new Map(), home: "BRL" };
    const rights = rightsOf(c, { id: "owner", roles: ["owner"], owner: true });
    const doc = buildPrintDocument({
      c,
      outlines: [],
      rights,
      row: {
        id: "q1",
        kind: "quotes",
        rev: 1,
        stage: null,
        currency: "BRL",
        cells: { name: "Website", issued: "2026-12-28", qty: 1234.5, total: 400000 },
      },
      variant: { id: "quote", label: "Quote" },
      lists: [],
      linkedRows: new Map(),
      lookup,
      company: {
        name: "Sertao Studio",
        profile: { country: "BR", bank: {}, brand: {} } as never,
        details: {
          country: "BR",
          state: null,
          tax_registered: "no",
          tax_rate: null,
          prices_include_tax: "no",
        } as never,
        logoFileName: null,
      },
      today: "2026-12-28",
      locale: localeOf("BR")!,
      zone: "America/Sao_Paulo",
      whole: false,
    });
    const values = [...doc.data.dates, ...doc.data.facts, ...doc.data.totals].map(
      (item) => item.value,
    );
    assert.include(values, "28 Dec 2026");
    assert.include(values, "R$4.000,00");
    assert.include(values, "1.234,5");
    // Whole-amount print look still uses Brazil's thousands separator so R$1.250 is not misread as 1.25.
    const wholeDoc = buildPrintDocument({
      c,
      outlines: [],
      rights,
      row: {
        id: "q2",
        kind: "quotes",
        rev: 1,
        stage: null,
        currency: "BRL",
        cells: { name: "Website", issued: "2026-12-28", qty: 1234.5, total: 125000 },
      },
      variant: { id: "quote", label: "Quote" },
      lists: [],
      linkedRows: new Map(),
      lookup,
      company: {
        name: "Sertao Studio",
        profile: { country: "BR", bank: {}, brand: {} } as never,
        details: {
          country: "BR",
          state: null,
          tax_registered: "no",
          tax_rate: null,
          prices_include_tax: "no",
        } as never,
        logoFileName: null,
      },
      today: "2026-12-28",
      locale: localeOf("BR")!,
      zone: "America/Sao_Paulo",
      whole: true,
    });
    assert.include(
      [...wholeDoc.data.facts, ...wholeDoc.data.totals].map((item) => item.value),
      "R$1.250",
    );
    // Comma-decimal EU countries, Switzerland apostrophe, and Latin digits for Arabic-script countries.
    for (const country of ["BR", "BG", "GR", "HR", "LU", "CY"]) {
      assert.include(
        formatAvalonMoney(123456, "EUR", { cents: "always", locale: numberLocaleOf(country)! }),
        ",56",
        country,
      );
    }
    assert.strictEqual(
      formatAvalonMoney(1234550, "CHF", { cents: "always", locale: numberLocaleOf("CH")! }),
      "CHF\u00a012'345.50",
    );
    assert.strictEqual(
      formatAvalonMoney(1234500, "KWD", { cents: "always", locale: numberLocaleOf("KW")! }),
      "KWD\u00a01,234.500",
    );
  });

  it("checks what a print says it holds", () => {
    const say = (print: string) =>
      compileSources([
        {
          space: "notices",
          body: `space: notices
name: Notices
kinds:
  notices:
    title: name
    fields:
      name: {type: text}
      day: {type: date}
      fee: {type: money}
      place: {type: text}
    stages: {open: {}, shut: {}}
    prints:
      letter: ${print}
  parts:
    title: what
    fields:
      what: {type: text}
      notice: {type: link, to: notices}
  others:
    title: what
    fields: {what: {type: text}}
`,
        },
      ]).problems.map((one) => one.message);
    assert.deepStrictEqual(
      say(
        "{heading: place, to: {name: name}, dates: [day], totals: [{show: fee, called: company.tax_name, big: true}], in_words: [fee], stamps: {shut: Closed}, lists: {rows: {list: parts, show: [what], none: {what: name}}}, company: [address, bank]}",
      ),
      [],
    );
    const wrong = {
      "{heading: plase}": 'notices has no "plase".',
      "{dates: [name]}": `This needs a date, and "name" isn't.`,
      "{totals: [name]}": `This needs a number or money, and "name" isn't.`,
      "{totals: [{show: fee, called: company.tax_nam}]}":
        'Company has no name in words called "tax_nam".',
      "{stamps: {closed: Closed}}": 'There is no stage "closed".',
      "{company: [bank_login]}": `A page can't carry the company's "bank_login".`,
      "{lists: {rows: {list: others, show: [what]}}}":
        "A page lists what belongs to its record, and others doesn't link to notices in one way.",
      "{lists: {rows: {list: parts, show: [what], none: {who: name}}}}": `"who" isn't in this list's \`show\`.`,
    };
    for (const [print, message] of Object.entries(wrong))
      assert.deepStrictEqual(say(print), [message], print);
  });

  it("says which fields can keep a print", () => {
    const say = (kind: string) =>
      compileSources([
        {
          space: "notices",
          body: `space: notices\nname: Notices\nkinds:\n  notices:\n    title: name\n${kind}`,
        },
      ]).problems.map((one) => one.message);
    const fields = (rest: string) => `    fields:\n      name: {type: text}\n${rest}`;
    const one = "      pdf: {type: file, print: letter}\n";
    const prints = "    prints: [letter]\n";
    assert.deepStrictEqual(say(prints + fields(one)), []);
    assert.deepStrictEqual(say(prints + fields("      pdf: {type: file, print: leter}\n")), [
      'notices has no print called "leter".',
    ]);
    assert.deepStrictEqual(
      say(prints + fields("      pdf: {type: file, many: true, print: letter}\n")),
      ["Only a field for one file can keep a print."],
    );
    assert.deepStrictEqual(
      say(prints + fields(`${one}      again: {type: file, print: letter}\n`)),
      ['Another field already keeps "letter".'],
    );
    assert.deepStrictEqual(say(`    posted: true\n${prints}${fields(one)}`), [
      "A posted record never changes, so it can't keep its print.",
    ]);
  });

  describe("charges what today's documents charge", () => {
    type Line = readonly [rate: number, qty?: number, percent?: number];
    type Case = {
      readonly company?:
        | "registered"
        | "unregistered"
        | "vat"
        | "vat in prices"
        | "union territory";
      readonly client?: { readonly gstin?: string; readonly place?: string; readonly own?: true };
      readonly rate?: number;
      readonly lines?: ReadonlyArray<Line>;
      readonly total?: number;
      readonly typedTax?: number;
      readonly exportTaxed?: true;
    };
    const HERE = { place: "Karnataka" };
    const AWAY = { place: "Maharashtra" };
    const ABROAD = { place: "Japan" };
    const ONE: ReadonlyArray<Line> = [[33333, 3]];
    const cases: Readonly<Record<string, Case>> = {
      "same state": { client: HERE, lines: ONE },
      "other state": { client: AWAY, lines: ONE },
      "a state known from the number alone": {
        client: { gstin: "29BBBBB2222B1Z5" },
        lines: ONE,
      },
      "a number from another state than the place typed": {
        client: { gstin: "27BBBBB2222B1Z5", place: "Karnataka" },
        lines: ONE,
      },
      "a union territory": {
        company: "union territory",
        client: { place: "Chandigarh" },
        lines: ONE,
      },
      "export without tax": { client: ABROAD, rate: 0, lines: ONE },
      "export with tax": { client: ABROAD, lines: ONE, exportTaxed: true },
      "unregistered seller": { company: "unregistered", client: HERE, rate: 0, lines: ONE },
      "client who pays it themselves": { client: { ...HERE, own: true }, rate: 0, lines: ONE },
      "a 0 rate": { client: HERE, rate: 0, lines: ONE },
      "mixed rates here": {
        client: HERE,
        lines: [[33333, 3, 5], [99999], [101, 1, 5], [77777, 1, 0]],
      },
      "mixed rates away": {
        client: AWAY,
        lines: [[33333, 3, 5], [99999], [101, 1, 12], [77777, 1, 0]],
      },
      "a paisa of rounding in each half": { client: HERE, lines: [[105]] },
      "a rate with half a percent": { client: HERE, rate: 0.25, lines: [[1234567, 1.5]] },
      "a total typed here": { client: HERE, total: 10000 },
      "another total typed here": { client: HERE, total: 11801 },
      "a total typed for elsewhere": { client: AWAY, total: 10001 },
      "a total and its tax typed": { client: HERE, total: 10000, typedTax: 1501 },
      "one tax on top": {
        company: "vat",
        rate: 20,
        lines: [
          [12505, 3],
          [999, 1, 5],
        ],
      },
      "one tax in the prices": { company: "vat in prices", rate: 20, lines: [[12505, 3]] },
      "one tax in the prices, mixed": {
        company: "vat in prices",
        rate: 20,
        lines: [
          [12505, 3],
          [999, 1, 5],
          [101, 7],
          [450, 1, 0],
        ],
      },
      "one tax in a typed total": { company: "vat in prices", rate: 20, total: 9999 },
    };
    const india = { country: "IN", tax: null };
    const companies = {
      registered: { state: "Karnataka", gstin: "29AAAAA1111A1Z5", half: "SGST", ...india },
      "union territory": { state: "Chandigarh", gstin: "04AAAAA1111A1Z5", half: "UTGST", ...india },
      unregistered: { state: "Karnataka", gstin: null, half: "SGST", ...india },
      vat: {
        country: "GB",
        state: null,
        gstin: null,
        half: null,
        tax: { name: "VAT", rate: "20", pricesInclude: false },
      },
      "vat in prices": {
        country: "GB",
        state: null,
        gstin: null,
        half: null,
        tax: { name: "VAT", rate: "20", pricesInclude: true },
      },
    } as const;
    const { c, problems } = compileSources(starterSources());
    const paise = (minor: number) => ({ minor, currency: "INR" });

    /** The amounts and tax lines of today's invoice. */
    const today = (one: Case) => {
      const company = companies[one.company ?? "registered"];
      const given: Record<string, unknown> = {
        total: one.total === undefined ? null : paise(one.total),
        taxRecorded: one.typedTax === undefined ? null : paise(one.typedTax),
        clientGstin: one.client?.gstin ?? null,
        clientPlace: one.client?.place ?? null,
        supplierGstin: company.gstin,
        supplierPlace: company.state,
        lines:
          one.lines?.map(([rate, qty = 1, percent]) => ({
            description: "x",
            quantity: String(qty),
            rate: paise(rate),
            taxRate: percent === undefined ? null : String(percent),
          })) ?? null,
        gstRate: String(one.rate ?? 18),
        exportUnderLut: one.exportTaxed ? false : null,
        issuedOn: "2026-11-02",
        today: "2026-11-02",
      };
      const inputs = Object.fromEntries(
        billedRecipe.inputs.map(({ name }) => [name, given[name] ?? null]),
      );
      const made = computeData(inputs as never, billedRecipe.computed, {
        ...taxRegimeOf({
          ...company,
          ...(one.company === "unregistered" ? { taxRegistered: false as const } : {}),
        }),
        ...(one.client?.own
          ? { customerAccounts: { line: "x", taxIdLabel: "GSTIN", taxNumber: null } }
          : {}),
      });
      if ("error" in made) throw new Error(made.error);
      type Amount = { readonly minor: number };
      const { tax } = made.data as {
        readonly tax: Record<"taxable" | "tax" | "total", Amount> & {
          readonly taxes: ReadonlyArray<{
            readonly name: string;
            readonly rate: string;
            readonly amount: Amount;
          }>;
        };
      };
      return {
        taxable: tax.taxable.minor,
        tax: tax.tax.minor,
        total: tax.total.minor,
        taxes: tax.taxes.flatMap(({ name, rate, amount }) =>
          amount.minor === 0 ? [] : [`${name} ${Number(rate)}%: ${amount.minor}`],
        ),
      };
    };

    /** The same from the Space, once it is issued. */
    const space = (one: Case) => {
      const company = companies[one.company ?? "registered"];
      const details: CompanyDetails = {
        country: company.country,
        state: company.state,
        state_tax_name: company.half,
        tax_number: company.gstin,
        tax_name: company.tax?.name ?? "GST",
        tax_registered: one.company === "unregistered" ? "no" : "yes",
        tax_rate: 18,
        prices_include_tax: company.tax?.pricesInclude ? "yes" : "no",
      };
      const { gstin, place, own } = one.client ?? {};
      const commands: ReadonlyArray<Cmd> = [
        {
          do: "add",
          kind: "clients",
          as: "client",
          with: {
            name: "Kaveri",
            ...(gstin ? { gstin } : {}),
            ...(place ? { place_of_supply: place } : {}),
            ...(own ? { accounts_for_tax: "yes" } : {}),
          },
        },
        {
          do: "add",
          kind: "invoices",
          as: "inv",
          with: {
            what: "Labels",
            client: "$client",
            tax_percent: one.rate ?? 18,
            ...(one.total === undefined ? {} : { typed_total: one.total }),
            ...(one.typedTax === undefined ? {} : { typed_tax: one.typedTax }),
            ...(one.exportTaxed ? { export_taxed: "yes" } : {}),
          },
        },
        ...(one.lines ?? []).map(([rate, qty = 1, percent], at): Cmd => ({
          do: "add",
          kind: "lines",
          as: `line${at}`,
          with: {
            invoice: "$inv",
            what: "x",
            rate,
            qty,
            ...(percent === undefined ? {} : { tax_percent: percent }),
          },
        })),
      ];
      const who = { id: "rhea", owner: true, roles: [] };
      const start = { ...empty(c, "2026-11-02"), company: details };
      const added = decide(c, start, who, commands);
      if (!("ok" in added)) throw new Error(JSON.stringify(added));
      const id = added.names.inv!;
      const issued = decide(c, added.state, who, [
        { do: "move", id, by: "issue", with: { issued: "2026-11-02" } },
      ]);
      if (!("ok" in issued)) throw new Error(JSON.stringify(issued));
      const read = (kind: string, record: string, name: string) => {
        const row = issued.state.by[kind]!.find((r) => r.id === record)!;
        return run(cx(c, issued.state, "rhea"), c.kinds[kind]!.values[name]!.node, row);
      };
      const taxes = (kind: string, record: string, names: ReadonlyArray<string>) => {
        const [first, second, rate, half] = names.map((name) => read(kind, record, name));
        return [
          [read("invoices", id, "first_tax_name"), rate, first],
          [company.half, half, second],
        ].flatMap(([name, rate, amount]) =>
          amount === 0 ? [] : [`${name} ${rate}%: ${String(amount)}`],
        );
      };
      const perLine = ["rate_first", "rate_half", "first_rate", "half_rate"];
      const met = new Set<unknown>();
      const lines = (one.lines ?? []).flatMap((_, at) => {
        const line = added.names[`line${at}`]!;
        const rate = read("lines", line, "taxed_at");
        if (met.has(rate)) return [];
        met.add(rate);
        return taxes("lines", line, perLine);
      });
      return {
        taxable: read("invoices", id, "taxable"),
        tax: read("invoices", id, "tax"),
        total: read("invoices", id, "total"),
        taxes:
          one.lines !== undefined
            ? lines
            : one.typedTax === undefined
              ? taxes("invoices", id, ["first_tax", "half_tax", "first_rate", "half_rate"])
              : [
                  `CGST 9%: ${String(read("invoices", id, "first_tax"))}`,
                  `SGST 9%: ${String(read("invoices", id, "half_tax"))}`,
                ],
      };
    };

    it("compiles", () => assert.deepStrictEqual(problems, []));
    it.each(Object.entries(cases))("%s", (_, one) => {
      assert.deepStrictEqual(space(one), today(one));
    });
  });
});
