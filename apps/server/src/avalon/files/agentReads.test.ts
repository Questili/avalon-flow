// oxlint-disable effecttsgo/node-builtin-import -- create document fixtures in the test's isolated Files tree.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert } from "@effect/vitest";
import { AvalonChatError, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Tracer from "effect/Tracer";
import * as TestClock from "effect/testing/TestClock";

import { addRecord, openStudio } from "../access/studio.testkit.ts";
import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import { toXlsx } from "../gendocs/tables.ts";
import { rels, relationship, types, zip } from "../gendocs/zip.testkit.ts";
import { docxFixture, docxParagraph } from "../../../testkit/docxFixture.ts";

import { AvalonFiles, make } from "./AvalonFiles.ts";
import { list, read } from "./agentReads.ts";
import { makeDocumentReader, readContents } from "./readContents.ts";
import { flowTest, seedFlow } from "./docFlows.testkit.ts";
import { seedFilesTurn } from "./agentTurn.testkit.ts";
import { pdf } from "../work/statements/statementPdf.testkit.ts";
import type { FilesActor } from "./visibility.ts";
import {
  failure,
  filesTest,
  makeFilesTestLayer,
  itemOf,
  meera,
  orgId,
  owner,
  ravi,
  rhea,
  setup,
  system,
} from "./files.testkit.ts";

const test = filesTest(makeFilesTestLayer("file"));
const isAvalonChatError = Schema.is(AvalonChatError);
const folders = [
  "company",
  "unfiled",
  "clients",
  "client:clients:1",
  "project:projects:1",
  "client:clients:2",
  "project:projects:2",
  "money",
  "money.invoices",
  "money.quotes",
  "money.bills",
  "mail",
] as const;
const everyone = folders.map(() => true);
// Every client and project but the one labelled private (Granite, and its project with it).
const team = [true, true, true, true, true, false, false, false, false, false, false, false];
const nobody = folders.map(() => false);
const agent = (
  ...people: ReadonlyArray<AvalonPersonId>
): Extract<FilesActor, { _tag: "agent" }> => ({
  _tag: "agent",
  agentId: "finance",
  wakeupId: "turn-1",
  people,
});

test("agent list, search and read honor each role and every folder gate", () =>
  Effect.gen(function* () {
    const { sql, files, upload } = yield* setup;
    const lead = AvalonPersonId.make("project-lead");
    const removed = AvalonPersonId.make("former-member");
    const noFiles = AvalonPersonId.make("kai");
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, sees_docs, removed_at)
      VALUES (${lead}, ${orgId}, 'project-lead', 'Project lead', '2026-11-01T00:00:00Z', 'member', 1, NULL),
        (${removed}, ${orgId}, 'former', 'Former member', '2026-11-01T00:00:00Z', 'member', 1, '2026-11-02T00:00:00Z')`;
    yield* openStudio(orgId, "team");
    yield* addRecord(orgId, "clients", { name: "Copper" });
    yield* addRecord(orgId, "projects", { name: "North", client: "clients:1" });
    yield* addRecord(orgId, "clients", { name: "Granite", kept: "yes" });
    yield* addRecord(orgId, "projects", { name: "South", client: "clients:2", kept: "yes" });
    const entries = yield* Effect.forEach(folders, (role) =>
      Effect.gen(function* () {
        const folderId = yield* files.folderFor(orgId, role);
        const filename = `Probe ${role.replaceAll(/[.:]/g, " ")}.txt`;
        const file = yield* upload(owner, folderId, filename, `Invented ${role}`);
        return { role, folderId, file };
      }),
    );
    for (const [who, actor, grants] of [
      ["owner", agent(rhea), everyone],
      ["co-owner", agent(ravi), everyone],
      ["project lead", agent(lead), team],
      ["member", agent(meera), team],
      ["member who left", agent(noFiles), nobody],
      ["owner and member", agent(rhea, meera), team],
      ["removed", agent(removed), nobody],
      ["unknown with owner", agent(rhea, AvalonPersonId.make("unknown")), nobody],
      ["no people", agent(), nobody],
    ] as const) {
      const searchable = yield* files.search(orgId, actor, "Probe", 100);
      for (const [i, { role, folderId, file }] of entries.entries()) {
        const context = `${who} / ${role}`;
        assert.strictEqual(
          searchable.hits.some((hit) => hit.item.id === file.id),
          grants[i],
          context,
        );
        const list = yield* Effect.result(files.list(orgId, actor, { folderId }));
        const read = yield* Effect.result(files.readForAgent(orgId, actor, { id: file.id }, 0));
        if (grants[i]) {
          assert.strictEqual(
            list._tag === "Success" && list.success.items.some((item) => item.id === file.id),
            true,
            context,
          );
          assert.strictEqual(
            read._tag === "Success" && read.success.text,
            `Invented ${role}`,
            context,
          );
        } else {
          assert.strictEqual(list._tag === "Failure" && list.failure.reason, "not_found", context);
          assert.strictEqual(read._tag === "Failure" && read.failure.reason, "not_found", context);
        }
      }
    }
    const ownerClient = yield* files.readForAgent(
      orgId,
      agent(rhea),
      { id: entries[3]!.file.id },
      0,
    );
    assert.isUndefined(ownerClient.sensitive);
    const ownerMoney = yield* files.readForAgent(
      orgId,
      agent(rhea),
      { id: entries[7]!.file.id },
      0,
    );
    assert.isTrue(ownerMoney.sensitive);
    const byPath = yield* files.readForAgent(
      orgId,
      agent(meera),
      { path: "Company/Probe company.txt" },
      0,
    );
    assert.strictEqual(byPath.text, "Invented company");
    const outside = yield* Effect.result(
      files.readForAgent(
        AvalonOrgId.make("another-company"),
        agent(rhea),
        { id: entries[0]!.file.id },
        0,
      ),
    );
    assert.strictEqual(outside._tag === "Failure" && outside.failure.reason, "not_found");
  }));

test("reads bounded text and PDF pages, never bytes of a restricted or trashed file", () =>
  Effect.gen(function* () {
    const { files, stateDir, roleOf, upload } = yield* setup;
    const folderId = yield* roleOf("company");
    const body = "a".repeat(15_999) + "🪁continued";
    const long = yield* upload(owner, folderId, "Long.txt", body);
    const first = yield* files.readForAgent(orgId, agent(meera), { id: long.id }, 0);
    assert.strictEqual(first.text.length, 15_999);
    assert.strictEqual(first.nextOffset, 15_999);
    const rest = yield* files.readForAgent(orgId, agent(meera), { id: long.id }, first.nextOffset!);
    assert.strictEqual(first.text + rest.text, body);
    assert.isUndefined(rest.nextOffset);

    const source = NodePath.join(stateDir, "invented.pdf");
    yield* Effect.promise(() =>
      NodeFS.promises.writeFile(
        source,
        pdf([[[{ x: 72, text: "Use the West Gate for deliveries" }]]]),
      ),
    );
    const parent = yield* files.own.chainOf(orgId, folderId);
    const id = yield* files.own.lockedChange(
      orgId,
      files.own.addFile(
        orgId,
        system,
        files.own.newBatch(),
        parent,
        "Map.pdf",
        yield* files.own.keepStoreFile(orgId, source),
        { mimeType: "application/pdf" },
      ),
    );
    const read = (actor: ReturnType<typeof agent>) => files.readForAgent(orgId, actor, { id }, 0);
    assert.include((yield* read(agent(meera))).text, "Use the West Gate for deliveries");
    yield* files.label(orgId, owner, id, "owners");
    assert.strictEqual((yield* Effect.flip(read(agent(meera)))).reason, "not_found");
    assert.isTrue((yield* read(agent(ravi))).sensitive);
    yield* files.trash(orgId, owner, [id]);
    assert.strictEqual((yield* Effect.flip(read(agent(rhea)))).reason, "not_found");
  }));

flowTest("files_read distinguishes a team doc from an owner-private doc in the same turn", () =>
  Effect.gen(function* () {
    const { files } = yield* seedFlow;
    yield* files.syncDocs(orgId);
    const turn = yield* seedFilesTurn(false);
    const doc = Effect.fnUntraced(function* (title: string) {
      const { hits } = yield* files.search(orgId, owner, title, 1);
      return yield* read(turn.scope, { id: hits[0]!.item.id }).pipe(Effect.provide(turn.identity));
    });
    assert.isUndefined((yield* doc("Refit plan")).sensitive);
    assert.isTrue((yield* doc("Pay review")).sensitive);
  }),
);

test("an owner's ask in a teammate-readable chat uses both people's file reach", () =>
  Effect.gen(function* () {
    const { files, roleOf, upload } = yield* setup;
    const turn = yield* seedFilesTurn(true);
    const shared = yield* upload(owner, yield* roleOf("company"), "Brief.txt", "For the team");
    const privateFile = yield* upload(owner, yield* roleOf("money"), "Totals.txt", "For owners");
    const readInTurn = (id: string) =>
      read(turn.scope, { id }).pipe(
        Effect.provideService(AvalonFiles, files),
        Effect.provide(turn.identity),
      );
    assert.strictEqual((yield* readInTurn(shared.id)).text, "For the team");
    const error = yield* Effect.flip(readInTurn(privateFile.id));
    assert.strictEqual(isAvalonChatError(error) && error.reason, "not_found");
  }));

test("a search by name pages past fifty files, and files_read says which one selector to pass", () =>
  Effect.gen(function* () {
    const { files, sql, roleOf, upload } = yield* setup;
    const turn = yield* seedFilesTurn(true);
    const inTurn = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(AvalonFiles, files), Effect.provide(turn.identity));
    const company = yield* roleOf("company");
    const money = yield* roleOf("money");
    const named = Effect.fnUntraced(function* (name: string, total: number) {
      const { id } = yield* upload(owner, company, `${name}.txt`, "Shared");
      yield* sql`INSERT INTO avalon_files (org_id, file_id, serial, kind, parent_id, name,
          name_key, disk_name, disk_key, sha256, bytes, mime_type, created_at, changed_at,
          changed_by_kind)
        WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${total - 1})
        SELECT org_id, file_id || '-' || i, (SELECT MAX(serial) FROM avalon_files) + i, kind,
          parent_id, i || name, i || name_key, i || disk_name, i || disk_key, sha256, bytes,
          mime_type, created_at, changed_at, changed_by_kind
        FROM avalon_files, n WHERE file_id = ${id}`;
      // One only owners open sorts among them: neither shown, counted nor hinted at to the team.
      yield* upload(owner, money, `${name} private.txt`, "Owners");
      return id;
    });
    const loaded: Array<number> = [];
    const counted = AvalonFiles.of({
      ...files,
      search: (...args) =>
        files
          .search(...args)
          .pipe(Effect.tap(({ hits }) => Effect.sync(() => loaded.push(hits.length)))),
    });
    const search = (query: string, offset?: number) =>
      list(turn.scope, { query, ...(offset === undefined ? {} : { offset }) }).pipe(
        Effect.provideService(AvalonFiles, counted),
        Effect.provide(turn.identity),
      );
    const id = yield* named("Rate", 120);
    yield* named("Toll", 100);
    yield* named("Fare", 50);
    for (const [query, sizes] of [
      ["rate", [50, 50, 20]],
      ["toll", [50, 50]],
      ["fare", [50]],
    ] as const) {
      const seen: Array<string> = [];
      const got: Array<number> = [];
      let offset: number | undefined;
      do {
        const page = yield* search(query, offset);
        assert.strictEqual(page.more, page.nextOffset !== undefined);
        seen.push(...page.items.map((item) => item.name));
        got.push(page.items.length);
        offset = page.nextOffset;
      } while (offset !== undefined);
      assert.deepStrictEqual(got, [...sizes]);
      assert.strictEqual(new Set(seen).size, seen.length);
      assert.isFalse(seen.some((name) => name.includes("private")));
    }
    // A later page loads itself and the one that says there are more, never the pages before it.
    assert.deepStrictEqual(loaded, [51, 51, 20, 51, 50, 50]);
    assert.lengthOf((yield* search("rate", 119)).items, 1);
    assert.deepStrictEqual(yield* search("rate", 120), { items: [], more: false });

    const spans: Array<string> = [];
    const tracer = Tracer.make({
      span: (options) => {
        spans.push(options.name);
        return new Tracer.NativeSpan(options);
      },
    });
    const past = yield* search("rate", Number.MAX_SAFE_INTEGER).pipe(Effect.withTracer(tracer));
    assert.deepStrictEqual(past, { items: [], more: false });
    assert.include(spans, "AvalonFiles.firstVisible");
    assert.notInclude(spans, "AvalonFiles.visible");

    const refusal = (input: Parameters<typeof read>[1]) =>
      inTurn(read(turn.scope, input)).pipe(
        Effect.flip,
        Effect.map((error) => (isAvalonChatError(error) ? error.message : String(error))),
      );
    assert.include(yield* refusal({}), "Pass id from files_list, or path");
    assert.include(yield* refusal({ id, path: "/Company/Rate.txt" }), "Pass id alone");
  }));

test("a file sent in this chat is read by its name, and one sent elsewhere isn't", () =>
  Effect.gen(function* () {
    const { sql, files, stateDir } = yield* setup;
    const attachmentsDir = NodePath.join(stateDir, "attachments");
    const turn = yield* seedFilesTurn(true);
    const send = Effect.fn("test.send")(function* (chatId: string, id: string, name: string) {
      const text = `Invented words of ${name}`;
      yield* Effect.promise(() => NodeFS.promises.mkdir(attachmentsDir, { recursive: true }));
      yield* Effect.promise(() =>
        NodeFS.promises.writeFile(NodePath.join(attachmentsDir, `${id}.txt`), text),
      );
      const sent = JSON.stringify([
        { type: "file", id, name, mimeType: "text/plain", sizeBytes: text.length },
      ]);
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_person_id, author_member_id, author_role, kind, body, mentions_json, attachments_json, status, created_at)
        VALUES (${id}, ${orgId}, ${chatId}, 2, 'human', ${rhea},
          ${chatId === "files-team-chat" ? "owner-seat" : "private-owner-seat"}, 'owner', 'text', '', '[]', ${sent},
          'posted', '2026-11-03T00:01:00Z')`;
      yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
        VALUES (${id}, ${orgId}, ${chatId}, ${id})`;
    });
    yield* send(
      "files-team-chat",
      "kin-chat-00000000-0000-4000-8000-000000000001-txt",
      "register.txt",
    );
    yield* send(
      "files-owner-chat",
      "kin-chat-00000000-0000-4000-8000-000000000002-txt",
      "salaries.txt",
    );
    const readInTurn = (path: string) =>
      read(turn.scope, { path }).pipe(
        Effect.provideService(AvalonFiles, files),
        Effect.provide(turn.identity),
      );
    const found = yield* readInTurn("register.txt");
    assert.strictEqual(found.text, "Invented words of register.txt");
    assert.isTrue(found.untrusted);
    yield* sql`UPDATE avalon_chats SET shared_from_seq = 5 WHERE chat_id = 'files-team-chat'`;
    yield* sql`UPDATE avalon_chat_members SET joined_seq = 5 WHERE member_id = 'member-seat'`;
    yield* sql`UPDATE avalon_messages SET seq = 6 WHERE message_id = 'files-ask'`;
    assert.include((yield* failure(readInTurn("register"))).message, "in Files or this chat");
    assert.include((yield* failure(readInTurn("salaries.txt"))).message, "in Files or this chat");
  }));

test("a shared turn reads paged Office files and ebooks from Files, not hidden, trashed or foreign copies", () =>
  Effect.gen(function* () {
    const { files, roleOf, stateDir } = yield* setup;
    const turn = yield* seedFilesTurn(true);
    const parent = yield* files.own.chainOf(orgId, yield* roleOf("company"));
    const store = Effect.fn("test.storeDocument")(function* (
      name: string,
      mimeType: string,
      data: Uint8Array,
    ) {
      const source = NodePath.join(stateDir, name);
      yield* Effect.promise(() => NodeFS.promises.writeFile(source, data));
      return yield* files.own.lockedChange(
        orgId,
        files.own.addFile(
          orgId,
          system,
          files.own.newBatch(),
          parent,
          name,
          yield* files.own.keepStoreFile(orgId, source),
          { mimeType },
        ),
      );
    });
    const readInTurn = (id: string, offset = 0) =>
      read(turn.scope, { id, offset }).pipe(
        Effect.provideService(AvalonFiles, files),
        Effect.provide(turn.identity),
      );
    const body = "A".repeat(15_999) + "🪁delivery";
    const id = yield* store(
      "Brief.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      docxFixture(docxParagraph(body)),
    );
    const first = yield* readInTurn(id);
    assert.strictEqual(first.nextOffset, 15_999);
    const rest = yield* readInTurn(id, first.nextOffset);
    assert.strictEqual(first.text + rest.text, body);
    assert.isUndefined(rest.nextOffset);
    const sheet = yield* store(
      "Cargo.XLSX",
      "application/octet-stream",
      toXlsx([{ name: "Cargo", cells: [[{ text: "Pallets" }], [{ text: "Ten" }]] }]),
    );
    assert.include((yield* readInTurn(sheet)).text, "Pallets");
    const book = yield* store(
      "Guide.epub",
      "application/epub+zip",
      zip([
        [
          "META-INF/container.xml",
          '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>',
        ],
        [
          "book.opf",
          '<package><manifest><item id="c" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/><itemref idref="c"/></spine></package>',
        ],
        [
          "chapter.xhtml",
          '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>Loading bay</p></body></html>',
        ],
      ]),
    );
    assert.strictEqual((yield* readInTurn(book)).text, "Loading bay");
    const renamed = yield* store(
      "Renamed.docx",
      "text/plain",
      new TextEncoder().encode("Plain words"),
    );
    assert.strictEqual((yield* readInTurn(renamed)).text, "Plain words");
    const broken = yield* store("Broken.epub", "application/epub+zip", new Uint8Array([1, 2, 3]));
    assert.strictEqual((yield* failure(readInTurn(broken))).reason, "invalid_state");
    const huge = yield* store("Huge.rtf", "application/rtf", new Uint8Array(1024 * 1024 + 1));
    assert.include((yield* failure(readInTurn(huge))).message, "too large");
    yield* files.label(orgId, owner, sheet, "owners");
    assert.strictEqual((yield* failure(readInTurn(sheet))).reason, "not_found");
    assert.strictEqual(
      (yield* failure(files.readForAgent(AvalonOrgId.make("elsewhere"), agent(rhea), { id }, 0)))
        .reason,
      "not_found",
    );
    yield* files.trash(orgId, owner, [id]);
    assert.strictEqual((yield* failure(readInTurn(id))).reason, "not_found");
    yield* files.restore(orgId, owner, [id]);
    assert.strictEqual((yield* readInTurn(id)).revision, first.revision);
  }).pipe(Effect.provide(DocumentText.layer.pipe(Layer.provideMerge(NodeServices.layer)))));

const officeLimit = 16 * 1024 * 1024;
const documentParts = [
  [
    "[Content_Types].xml",
    types(
      "word/document.xml",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
      '<Default Extension="png" ContentType="image/png"/>',
    ),
  ],
  ["_rels/.rels", rels(relationship("officeDocument", "word/document.xml"))],
  [
    "word/document.xml",
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${docxParagraph(`Delivery ${"a".repeat(16_000)}`)}</w:body></w:document>`,
  ],
] as const;
const illustrated = (size: number) => {
  const make = (padding: number) =>
    zip([...documentParts, ["word/media/image1.png", "x".repeat(padding)]], { stored: true });
  return make(size - make(0).length);
};

const readOffice = Effect.fn("test.readOffice")(
  function* (data: Uint8Array) {
    return yield* readContents(
      { name: "Delivery.docx", mimeType: null, bytes: data.byteLength, data },
      0,
      yield* makeDocumentReader,
    );
  },
  Effect.provide(DocumentText.layer.pipe(Layer.provideMerge(NodeServices.layer))),
);

test("reads one page of a Word file one byte under 16 MiB", () =>
  Effect.gen(function* () {
    const page = yield* readOffice(illustrated(officeLimit - 1));
    assert.isTrue(page.text.startsWith("Delivery "));
    assert.strictEqual(page.text.length, 16_000);
    assert.strictEqual(page.nextOffset, 16_000);
  }));

test("names the Office limit one byte over 16 MiB", () =>
  Effect.gen(function* () {
    const error = yield* failure(readOffice(illustrated(officeLimit + 1)));
    assert.include(error.message, "16 MiB");
  }));

test("refuses a small Office archive that expands past the reader's limit", () =>
  Effect.gen(function* () {
    const block = Array.from({ length: 2000 }, (_, i) => String(i).padStart(4, "0")).join("");
    const data = zip([...documentParts, ["word/unused.xml", `<x>${block.repeat(8400)}</x>`]]);
    assert.isBelow(data.length, 1024 * 1024);
    assert.strictEqual((yield* failure(readOffice(data))).reason, "invalid_state");
  }));

const rtf = String.raw`{\rtf1\ansi\ansicpg1252{\fonttbl{\f0 Arial;}}{\*\generator Word}Caf\'e9 \u8364?90\tab due{\v unseen}\par Second \{line\}\
}`;
const bytesOf = (text: string) => new TextEncoder().encode(text);
const content = (body: string) =>
  zip([
    [
      "content.xml",
      `<?xml version="1.0"?><office:document-content><office:body>${body}</office:body></office:document-content>`,
    ],
  ]);
const others = [
  [
    "Notes.odt",
    content(
      '<text:tracked-changes><text:p>Old price</text:p></text:tracked-changes><text:h text:outline-level="1">Terms</text:h><text:p/><text:p>Pay<text:s/>in <text:span>10</text:span> days &amp; no later</text:p>',
    ),
    "Terms\n\nPay in 10 days & no later",
  ],
  [
    "Stock.ods",
    content(
      '<table:table table:name="Stock"><table:table-row><table:table-cell><text:p>Item</text:p></table:table-cell><table:table-cell><text:p>Out</text:p></table:table-cell><table:table-cell table:number-columns-repeated="2"><text:p>In</text:p></table:table-cell><table:table-cell table:number-columns-repeated="16380"/></table:table-row><table:table-row><table:table-cell>\n<text:p>Pallets</text:p></table:table-cell><table:table-cell/><table:table-cell><office:annotation><dc:creator>Asha</dc:creator><text:p>Check</text:p></office:annotation><text:p>10</text:p></table:table-cell></table:table-row><table:table-row><table:table-cell><text:p>Crates</text:p></table:table-cell></table:table-row></table:table>',
    ),
    "Item | Out | In | In\nPallets | | [Comment: Asha Check] 10\nCrates",
  ],
  // Neither the thousands of empty cells that end each row nor wide gaps crowd out a later blank.
  [
    "Ledger.ods",
    content(
      `<table:table>${'<table:table-row><table:table-cell table:number-columns-repeated="60"/><table:table-cell table:number-columns-repeated="16380"/></table:table-row>'.repeat(2_500)}<table:table-row><table:table-cell><text:p>Rent</text:p></table:table-cell><table:table-cell table:number-columns-repeated="3"/><table:table-cell><text:p>10</text:p></table:table-cell></table:table-row></table:table>`,
    ),
    `${"\n".repeat(2_500)}Rent | | | | 10`,
  ],
  ["Letter.rtf", bytesOf(rtf), "Café €90\tdue\nSecond {line}\n"],
  [
    "Sums.ipynb",
    bytesOf(
      JSON.stringify({
        cells: [
          { cell_type: "markdown", source: ["# Totals\n", "By month"] },
          {
            cell_type: "code",
            source: "print(total)",
            outputs: [
              { output_type: "stream", name: "stdout", text: ["42\n"] },
              {
                output_type: "display_data",
                data: { "image/png": "iVBORw0K", "text/plain": "<Figure>" },
              },
            ],
          },
        ],
      }),
    ),
    "# Totals\nBy month\n\nprint(total)\n\n42\n\n\n<Figure>",
  ],
] as const;
test("reads the words of the documents T3's reader leaves out", () =>
  Effect.gen(function* () {
    const extract = yield* makeDocumentReader;
    for (const [name, data, expected] of others) {
      const page = yield* readContents(
        { name, mimeType: null, bytes: data.byteLength, data },
        0,
        extract,
      );
      assert.strictEqual(page.text, expected, name);
    }
  }));

/** Files as a host with a document reader runs it, over what `setup` made. */
const filesReading = Effect.fn("test.filesReading")(function* (
  { stateDir, attachments, blobs }: Effect.Success<typeof setup>,
  documents: Layer.Layer<DocumentText.DocumentText, never, NodeServices.NodeServices>,
) {
  return yield* make({ stateDir, attachmentsDir: NodePath.join(stateDir, "attachments") }).pipe(
    Effect.provide(
      Layer.mergeAll(blobs, documents, Layer.succeed(AvalonAttachmentStore, attachments)).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  );
});
const uploadBytes = Effect.fn("test.uploadBytes")(function* (
  { files, pending, pendingDir }: Effect.Success<typeof setup>,
  parentId: string,
  name: string,
  data: Uint8Array,
) {
  const file = { ...pending(name, ""), sizeBytes: data.byteLength };
  NodeFS.writeFileSync(NodePath.join(pendingDir, file.id), data);
  return itemOf(yield* files.upload(orgId, owner, parentId, [file], "session:test"));
});

test("a search of what files say reads Word files too", () =>
  Effect.gen(function* () {
    const studio = yield* setup;
    const company = yield* studio.roleOf("company");
    const word = docxFixture(docxParagraph("Pallets leave the Harwick depot on Tuesday"));
    const saved = yield* uploadBytes(studio, company, "Delivery.docx", word);
    // Read with time stopped: the reader is a real process, however long it takes here.
    const files = yield* filesReading(studio, DocumentText.layer);
    assert.deepStrictEqual(yield* files.searchText(orgId, agent(rhea), ["harwick", "pallets"], 5), {
      found: [{ id: saved.id, name: "Delivery.docx" }],
      partial: false,
    });
    assert.deepStrictEqual(yield* files.searchText(orgId, agent(rhea), ["granite"], 5), {
      found: [],
      partial: false,
    });
  }));

test("a Word file too slow to read holds up no other, and the search says it is partial", () =>
  Effect.gen(function* () {
    const studio = yield* setup;
    const company = yield* studio.roleOf("company");
    const note = yield* studio.upload(owner, company, "Note.txt", "Harwick opens at nine");
    yield* uploadBytes(studio, company, "Slow.docx", docxFixture(docxParagraph("Harwick")));
    const reading = yield* Deferred.make<void>();
    const files = yield* filesReading(
      studio,
      Layer.succeed(DocumentText.DocumentText, {
        ensure: () => Deferred.succeed(reading, undefined).pipe(Effect.andThen(Effect.never)),
      }),
    );
    const search = yield* Effect.forkChild(files.searchText(orgId, agent(rhea), ["harwick"], 5));
    yield* Deferred.await(reading);
    yield* TestClock.adjust("3 seconds");
    assert.deepStrictEqual(yield* Fiber.join(search), {
      found: [{ id: note.id, name: "Note.txt" }],
      partial: true,
    });
  }));

test("a file that wouldn't read makes the search partial, and is read again by the next", () =>
  Effect.gen(function* () {
    const studio = yield* setup;
    const company = yield* studio.roleOf("company");
    const word = docxFixture(docxParagraph("Harwick opens at nine"));
    const saved = yield* uploadBytes(studio, company, "Hours.docx", word);
    let tries = 0;
    const files = yield* filesReading(
      studio,
      Layer.effect(
        DocumentText.DocumentText,
        Effect.map(DocumentText.DocumentText, ({ ensure }) => ({
          ensure: (path: string) => ((tries += 1) === 1 ? Effect.undefined : ensure(path)),
        })),
      ).pipe(Layer.provide(DocumentText.layer)),
    );
    const search = files.searchText(orgId, agent(rhea), ["harwick"], 5);
    const said = { found: [{ id: saved.id, name: "Hours.docx" }], partial: false };
    assert.deepStrictEqual(yield* search, { found: [], partial: true });
    assert.deepStrictEqual(yield* search, said);
    // One whose kept bytes are gone can't be read either.
    const lost = yield* studio.upload(owner, company, "Lost.txt", "Granite");
    yield* studio.sql`DELETE FROM avalon_file_copies WHERE sha256 = (SELECT sha256 FROM avalon_files
      WHERE file_id = ${lost.id})`;
    assert.deepStrictEqual(yield* search, { ...said, partial: true });
  }));

test("a newer Word file comes before the older text files that say the same", () =>
  Effect.gen(function* () {
    const studio = yield* setup;
    const company = yield* studio.roleOf("company");
    const upload = (name: string) =>
      studio.upload(owner, company, name, `Harwick ${name}`).pipe(Effect.map(({ id }) => id));
    const notes = yield* Effect.forEach([1, 2, 3, 4, 5], (n) => upload(`Note ${n}.txt`));
    const word = docxFixture(docxParagraph("Harwick opens at nine"));
    const hours = yield* uploadBytes(studio, company, "Hours.docx", word);
    const newest = yield* upload("Newest.txt");
    const files = yield* filesReading(studio, DocumentText.layer);
    const { found, partial } = yield* files.searchText(orgId, agent(rhea), ["harwick"], 5);
    assert.deepStrictEqual(
      found.map(({ id }) => id),
      [newest, hours.id, notes[4], notes[3], notes[2]],
    );
    assert.isTrue(partial);
  }));

test("a search that leaves older files out says so, but never of files the turn can't open", () =>
  Effect.gen(function* () {
    const { files, sql, upload, roleOf } = yield* setup;
    const company = yield* roleOf("company");
    const old = yield* upload(owner, company, "Old.txt", "Harwick opens at nine");
    const copies = (from: string, parentId: string) =>
      upload(owner, parentId, from, "Nothing of note").pipe(
        Effect.flatMap(
          ({ id }) => sql`INSERT INTO avalon_files (org_id, file_id, serial, kind, parent_id, name,
              name_key, disk_name, disk_key, sha256, bytes, mime_type, created_at, changed_at,
              changed_by_kind)
            WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200)
            SELECT org_id, file_id || '-' || i, (SELECT MAX(serial) FROM avalon_files) + i, kind,
              parent_id, i || name, i || name_key, i || disk_name, i || disk_key, sha256, bytes,
              mime_type, created_at, changed_at + 1, changed_by_kind
            FROM avalon_files, n WHERE file_id = ${id}`,
        ),
      );
    const search = (who: AvalonPersonId) => files.searchText(orgId, agent(who), ["harwick"], 5);
    const said = { found: [{ id: old.id, name: "Old.txt" }], partial: false };
    yield* copies("Private.txt", yield* roleOf("money"));
    assert.deepStrictEqual(yield* search(meera), said);
    assert.deepStrictEqual(yield* search(rhea), { found: [], partial: true });
    yield* copies("Shared.txt", company);
    assert.deepStrictEqual(yield* search(meera), { found: [], partial: true });
  }));
