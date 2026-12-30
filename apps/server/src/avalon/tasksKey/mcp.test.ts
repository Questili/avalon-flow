import { assert, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonWaitingId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { SessionStore } from "../../auth/SessionStore.ts";
import { ServerEnvironment } from "../../environment/ServerEnvironment.ts";
import { McpSessionRegistry } from "../../mcp/McpSessionRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as ChatService from "../chat/AvalonChatService.ts";
import * as AvalonStop from "../lead/AvalonStop.ts";
import * as People from "../people/AvalonPeople.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer, type Services } from "../AvalonServer.ts";
import { SpaceBuildHost } from "../spaceEngine/build/build.ts";
import { SpaceRecords } from "../spaceEngine/service/SpaceRecords.ts";
import { sealPlans } from "../widgets/cardPlans.ts";
import * as AvalonTasksKeyMcp from "./mcp.ts";
import { spaceDo } from "./spaces.ts";
import { admitted, layer, team } from "./tasksKey.testkit.ts";
import * as TasksKeys from "./TasksKeys.ts";

const decodeTools = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      result: Schema.Struct({
        tools: Schema.Array(
          Schema.Struct({
            name: Schema.String,
            annotations: Schema.Struct({
              readOnlyHint: Schema.Boolean,
              destructiveHint: Schema.Boolean,
              idempotentHint: Schema.Boolean,
              openWorldHint: Schema.Boolean,
            }),
          }),
        ),
      }),
    }),
  ),
);

const decodeToolResult = (raw: string) => {
  const parsed = JSON.parse(raw) as {
    readonly error?: { readonly code: number; readonly message: string };
    readonly result?: {
      readonly isError?: boolean;
      readonly content?: ReadonlyArray<{ readonly type: string; readonly text?: string }>;
    };
  };
  if (parsed.error !== undefined) return { protocolError: parsed.error };
  const text = parsed.result?.content?.[0]?.text ?? "";
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Plain text error body.
  }
  return { isError: parsed.result?.isError === true, text, body };
};

const initialize = {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "invented-agent", version: "1" },
};

const endpoint = Effect.fn("test.keyEndpoint")(function* (
  services: Context.Context<Services>,
  store: SessionStore["Service"],
) {
  const routes = AvalonTasksKeyMcp.layer.pipe(
    Layer.provide(
      Layer.succeed(AvalonServer, {
        taskCardUpdater: Layer.empty,
        services: Option.some(services),
        subscribeForViewer: Option.none(),
      }),
    ),
    Layer.provide(Layer.succeed(SessionStore, store)),
    Layer.provide(
      Layer.mock(ServerEnvironment)({
        getEnvironmentId: Effect.succeed(EnvironmentId.make("environment")),
      }),
    ),
    Layer.provide(Layer.mock(McpSessionRegistry)({})),
    Layer.provide(ServerSettings.layerTest()),
  );
  const http = yield* HttpRouter.toHttpEffect(routes);
  const call = Effect.fn("test.call")(function* (input: {
    readonly token?: string;
    readonly method: string;
    readonly params: unknown;
    readonly session?: string;
  }) {
    const sent = yield* Deferred.make<HttpServerResponse.HttpServerResponse>();
    yield* HttpEffect.toHandled(http, (_request, response) =>
      Deferred.succeed(sent, response),
    ).pipe(
      Effect.provideService(
        HttpServerRequest.HttpServerRequest,
        HttpServerRequest.fromWeb(
          new Request("http://localhost/avalon/you/mcp", {
            method: "POST",
            headers: {
              ...(input.token === undefined ? {} : { authorization: `Bearer ${input.token}` }),
              "content-type": "application/json",
              accept: "application/json, text/event-stream",
              ...(input.session === undefined ? {} : { "mcp-session-id": input.session }),
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: input.method,
              params: input.params,
            }),
          }),
        ),
      ),
      Effect.exit,
    );
    return yield* Deferred.await(sent);
  });
  const text = (response: HttpServerResponse.HttpServerResponse) =>
    Effect.promise(() => HttpServerResponse.toWeb(response).text());
  return { call, text };
});

const reachEndpoint = Effect.gen(function* () {
  const services = yield* Effect.context<
    SqlClient.SqlClient | AvalonIdentity | SpaceRecords | ChatService.AvalonChatService
  >();
  const { call, text } = yield* endpoint(
    services as unknown as Context.Context<Services>,
    yield* SessionStore,
  );
  return Effect.fnUntraced(function* (token: string) {
    const opened = yield* call({ token, method: "initialize", params: initialize });
    assert.strictEqual(opened.status, 200);
    const session = opened.headers["mcp-session-id"];
    if (session === undefined) return yield* Effect.die("MCP initialize returned no session id");
    return {
      opened: yield* text(opened),
      raw: Effect.fnUntraced(function* (method: string, params: unknown) {
        return yield* call({ token, method, params, session });
      }),
      request: Effect.fnUntraced(function* (method: string, params: unknown) {
        return yield* text(yield* call({ token, method, params, session }));
      }),
    };
  });
});

// Two invented Spaces: owner-only `vault`, and `worklog` where `member` sees only own items,
// subset of fields, and non-secret child notes.
const VAULT_YAML = `space: vault
name: Vault
kinds:
  secrets:
    title: name
    words: {one: Secret, many: Secrets}
    fields:
      name: {type: text, need: true}
      amount: {type: money, need: true}
figures:
  total: "sum(secrets.amount)"
`;

const WORKLOG_YAML = `space: worklog
name: Worklog
uses: {secrets: {}}
kinds:
  items:
    title: title
    words: {one: Item, many: Items}
    fields:
      title: {type: text, need: true}
      holder: {type: person, need: true, start: "me"}
      secret_ref: {type: link, to: secrets}
      internal_note: {type: text}
      margin: {type: money}
    stages: {open: {}, approved: {locks: true}}
    moves:
      approve: {from: [open], to: approved, tap: true}
  item_notes:
    title: body
    words: {one: Note, many: Notes}
    fields:
      item: {type: link, to: items, need: true, part: true}
      body: {type: text, need: true}
roles:
  member:
    items:
      see: "holder = me"
      show: [title, holder, secret_ref, stage]
      do: [add, edit, approve]
figures:
  open_count: "count(items where stage = 'open')"
  total_margin: "sum(items.margin)"
`;

const DRAFT_YAML = `space: loans
name: Loans
kinds:
  loans:
    title: item
    words: {one: Loan, many: Loans}
    fields:
      item: {type: text, need: true}
      borrower: {type: person, need: true, start: "me"}
    stages: {out: {}, back: {locks: true}}
    moves:
      return_it: {from: [out], to: back}
    done: "stage = 'back'"
screens:
  home:
    do: {buttons: [add loans]}
    out: {list: loans, where: "stage = 'out'", show: [item, borrower]}
    back: {list: loans, where: "stage = 'back'", show: [item, borrower]}
examples:
  - say: Borrow an item and return it
    today: 2026-12-22
    me: rhea
    steps:
      - {add: loans, as: one, with: {item: Tripod}}
      - {expect: {one.done: false}}
      - {move: one, by: return_it}
      - {expect: {one.done: true}}
`;

const publishSpaces = Effect.fn("test.publishSpaces")(function* (orgId: AvalonOrgId, by: string) {
  const store = yield* SpaceRecords;
  const published = yield* store.publish(orgId, {
    over: 0,
    checkId: "test-check",
    by,
    sources: [
      { space: "vault", version: 1, body: VAULT_YAML },
      { space: "worklog", version: 1, body: WORKLOG_YAML },
    ],
  });
  assert.isTrue(published.ok);
});

const readCounts = (sql: SqlClient.SqlClient, orgId: AvalonOrgId) =>
  sql<{ writes: number; calls: number }>`SELECT total_changes() AS writes, COUNT(*) AS calls
    FROM avalon_quality_events WHERE org_id = ${orgId} AND kind = 'coding_key_tool'`.pipe(
    Effect.map((rows) => rows[0]!),
  );

it.effect(
  "default spaces key lists only Space & people tools; everything key adds chats and owner-only building",
  () =>
    Effect.gen(function* () {
      const { orgId, rhea, zoya } = yield* team;
      const rheaSpaces = yield* TasksKeys.issue(rhea.app, { orgId });
      const rheaWide = yield* TasksKeys.issue(rhea.app, { orgId, reach: "everything" });
      const rheaCards = yield* TasksKeys.issue(rhea.app, {
        orgId,
        reach: "everything",
        answerCards: true,
      });
      const zoyaWide = yield* TasksKeys.issue(zoya.app, { orgId, reach: "everything" });

      const connect = yield* reachEndpoint;
      const spacesClient = yield* connect(rheaSpaces.secret);
      assert.include(spacesClient.opened, '"serverInfo":{"name":"Avalon Flow"');
      assert.include(
        spacesClient.opened,
        JSON.stringify(AvalonTasksKeyMcp.SPACES_ONLY_INSTRUCTIONS),
      );
      assert.notInclude(spacesClient.opened, "ask_agent");
      const spacesTools = decodeTools(yield* spacesClient.request("tools/list", {})).result.tools;
      assert.sameMembers(
        spacesTools.map((t) => t.name),
        ["list_people", "space_do", "space_find", "space_map"],
      );
      // Calling chat or building tools on a spaces-only key sees them as unknown.
      const missing = yield* spacesClient.request("tools/call", {
        name: "no_such_tool",
        arguments: {},
      });
      for (const name of ["list_chats", "ask_agent", "space_guide", "space_draft", "space_check"]) {
        assert.strictEqual(
          yield* spacesClient.request("tools/call", { name, arguments: {} }),
          missing.replace("no_such_tool", name),
        );
      }

      // Owner on everything key gets Space tools + chat tools + owner building tools.
      const ownerWide = yield* connect(rheaWide.secret);
      assert.include(
        ownerWide.opened,
        JSON.stringify(AvalonTasksKeyMcp.EVERYTHING_KEY_INSTRUCTIONS),
      );
      const ownerWideNames = decodeTools(
        yield* ownerWide.request("tools/list", {}),
      ).result.tools.map((t) => t.name);
      assert.sameMembers(
        ownerWideNames,
        AvalonTasksKeyMcp.TASKS_KEY_TOOLS.filter((name) => name !== "answer_card"),
      );

      // Owner with answerCards gets all 15 tools.
      const ownerCards = yield* connect(rheaCards.secret);
      const ownerCardNames = decodeTools(
        yield* ownerCards.request("tools/list", {}),
      ).result.tools.map((t) => t.name);
      assert.sameMembers(ownerCardNames, AvalonTasksKeyMcp.TASKS_KEY_TOOLS);

      // Teammate on everything key NEVER gets space_guide, space_draft, or space_check.
      const memberWide = yield* connect(zoyaWide.secret);
      const memberWideNames = decodeTools(
        yield* memberWide.request("tools/list", {}),
      ).result.tools.map((t) => t.name);
      assert.sameMembers(
        memberWideNames,
        AvalonTasksKeyMcp.TASKS_KEY_TOOLS.filter(
          (name) =>
            name !== "answer_card" &&
            name !== "space_guide" &&
            name !== "space_draft" &&
            name !== "space_check",
        ),
      );
      const memberMissing = yield* memberWide.request("tools/call", {
        name: "no_such_tool",
        arguments: {},
      });
      for (const name of ["space_guide", "space_draft", "space_check"]) {
        assert.strictEqual(
          yield* memberWide.request("tools/call", { name, arguments: {} }),
          memberMissing.replace("no_such_tool", name),
        );
      }
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "real MCP entry: owner vs teammate keys leak nothing hidden — not records, counts, fields, figures, search, links, or child parts",
  () =>
    Effect.gen(function* () {
      const { orgId, rhea, zoya, arjun } = yield* team;
      const store = yield* SpaceRecords;
      const sql = yield* SqlClient.SqlClient;
      yield* publishSpaces(orgId, rhea.personId);
      assert.isTrue(
        yield* store.setRoles(orgId, {
          space: "worklog",
          person: zoya.personId,
          roles: ["member"],
          by: rhea.personId,
        }),
      );

      const ownerWho = { id: rhea.personId, owner: true, roles: [] };
      const seedVault = yield* store.act(orgId, ownerWho, {
        requestId: "seed-vault",
        via: "app",
        commands: [
          {
            do: "add",
            kind: "secrets",
            as: "v1",
            with: { name: "Board Reserve", amount: 900_000 },
          },
          { do: "add", kind: "secrets", as: "v2", with: { name: "Founder Note", amount: 100_000 } },
        ],
      });
      if (!("ok" in seedVault)) return yield* Effect.die("seedVault failed");
      const vaultId = seedVault.wrote[0]!.id;

      const seedWork = yield* store.act(orgId, ownerWho, {
        requestId: "seed-work",
        via: "app",
        commands: [
          {
            do: "add",
            kind: "items",
            as: "z1",
            with: {
              title: "Zoya Alpha",
              holder: zoya.personId,
              secret_ref: vaultId,
              internal_note: "classified-alpha",
              margin: 50_000,
            },
          },
          {
            do: "add",
            kind: "items",
            as: "z2",
            with: {
              title: "Zoya Beta",
              holder: zoya.personId,
              internal_note: "classified-beta",
              margin: 25_000,
            },
          },
          {
            do: "add",
            kind: "items",
            as: "r1",
            with: {
              title: "Secret Board Memo",
              holder: rhea.personId,
              internal_note: "owner-only",
              margin: 80_000,
            },
          },
          {
            do: "add",
            kind: "items",
            as: "a1",
            with: {
              title: "Arjun Quiet Task",
              holder: arjun.personId,
              margin: 15_000,
            },
          },
          {
            do: "add",
            kind: "item_notes",
            with: { item: "$z1", body: "Public note on alpha" },
          },
          {
            do: "add",
            kind: "item_notes",
            with: { item: "$r1", body: "Hidden executive note" },
          },
        ],
      });
      if (!("ok" in seedWork)) return yield* Effect.die("seedWork failed");
      const zoyaItemId = seedWork.wrote.find((w) => w.as === "z1")!.id;
      const rheaItemId = seedWork.wrote.find((w) => w.as === "r1")!.id;

      const rheaKey = yield* TasksKeys.issue(rhea.app, { orgId, reach: "everything" });
      const zoyaKey = yield* TasksKeys.issue(zoya.app, { orgId, reach: "everything" });
      const connect = yield* reachEndpoint;
      const owner = yield* connect(rheaKey.secret);
      const teammate = yield* connect(zoyaKey.secret);

      // 1. Owner sees both Spaces, all 4 items (count: 4), all fields, all 2 notes, hidden link title, and both figures.
      const ownerMap = decodeToolResult(
        yield* owner.request("tools/call", { name: "space_map", arguments: {} }),
      ).body as { spaces: Array<{ space: string; figures: string[] }> };
      assert.sameMembers(
        ownerMap.spaces.map((s) => s.space),
        ["vault", "worklog"],
      );

      const ownerItems = decodeToolResult(
        yield* owner.request("tools/call", { name: "space_find", arguments: { kind: "items" } }),
      ).body as { rows: Array<{ id: string; fields: Record<string, string> }>; count: number };
      assert.strictEqual(ownerItems.count, 4);
      assert.lengthOf(ownerItems.rows, 4);
      const ownerZ1 = ownerItems.rows.find((r) => r.id === zoyaItemId)!;
      assert.strictEqual(ownerZ1.fields.internal_note, "classified-alpha");
      assert.isDefined(ownerZ1.fields.margin);

      const ownerRead = decodeToolResult(
        yield* owner.request("tools/call", { name: "space_find", arguments: { id: zoyaItemId } }),
      ).body as {
        rows: Array<{ fields: Record<string, string> }>;
        parts: Array<{ title: string }>;
      };
      assert.include(ownerRead.rows[0]!.fields.secret_ref, "Board Reserve");
      assert.lengthOf(ownerRead.parts, 1);

      const ownerNotes = decodeToolResult(
        yield* owner.request("tools/call", {
          name: "space_find",
          arguments: { kind: "item_notes" },
        }),
      ).body as { rows: Array<{ title: string }>; count: number };
      assert.strictEqual(ownerNotes.count, 2);

      const ownerCountFig = decodeToolResult(
        yield* owner.request("tools/call", {
          name: "space_find",
          arguments: { figure: "worklog.open_count" },
        }),
      ).body as { value: string };
      assert.strictEqual(ownerCountFig.value, "4");

      // 2. Teammate sees ONLY worklog (no vault, no internal_note, no margin, no total_margin, no drafts/versions).
      const beforeReads = yield* readCounts(sql, orgId);
      const memberMap = decodeToolResult(
        yield* teammate.request("tools/call", { name: "space_map", arguments: {} }),
      ).body as {
        spaces: Array<{
          space: string;
          kinds: Array<{ kind: string; fields: string[] }>;
          figures: string[];
        }>;
        drafts?: unknown;
      };
      assert.deepStrictEqual(
        memberMap.spaces.map((s) => s.space),
        ["worklog"],
      );
      assert.isUndefined(memberMap.drafts);
      const itemsSchema = memberMap.spaces[0]!.kinds.find((k) => k.kind === "items")!;
      assert.notInclude(itemsSchema.fields.join(","), "internal_note");
      assert.notInclude(itemsSchema.fields.join(","), "margin");
      assert.notInclude(memberMap.spaces[0]!.figures, "worklog.total_margin");

      // Hidden Space vs nonexistent Space produce identical error.
      const hiddenSpaceErr = decodeToolResult(
        yield* teammate.request("tools/call", {
          name: "space_map",
          arguments: { space: "vault" },
        }),
      );
      const fakeSpaceErr = decodeToolResult(
        yield* teammate.request("tools/call", {
          name: "space_map",
          arguments: { space: "nonexistent" },
        }),
      );
      assert.isTrue(hiddenSpaceErr.isError);
      assert.isTrue(fakeSpaceErr.isError);
      assert.strictEqual(
        (hiddenSpaceErr.text ?? "").replace("vault", "X"),
        (fakeSpaceErr.text ?? "").replace("nonexistent", "X"),
      );

      // List returns ONLY Zoya's 2 items AND count === 2 (NOT 4), with hidden fields stripped!
      const memberItems = decodeToolResult(
        yield* teammate.request("tools/call", { name: "space_find", arguments: { kind: "items" } }),
      ).body as { rows: Array<{ id: string; fields: Record<string, string> }>; count: number };
      assert.strictEqual(memberItems.count, 2);
      assert.lengthOf(memberItems.rows, 2);
      for (const row of memberItems.rows) {
        assert.isUndefined(row.fields.internal_note);
        assert.isUndefined(row.fields.margin);
      }

      // Search cannot find hidden records OR hidden fields on visible records!
      const searchHiddenRec = decodeToolResult(
        yield* teammate.request("tools/call", {
          name: "space_find",
          arguments: { kind: "items", search: "Board Memo" },
        }),
      ).body as { rows: unknown[]; count: number };
      assert.strictEqual(searchHiddenRec.count, 0);
      assert.lengthOf(searchHiddenRec.rows, 0);

      const searchHiddenField = decodeToolResult(
        yield* teammate.request("tools/call", {
          name: "space_find",
          arguments: { kind: "items", search: "classified-alpha" },
        }),
      ).body as { rows: unknown[]; count: number };
      assert.strictEqual(searchHiddenField.count, 0);
      assert.lengthOf(searchHiddenField.rows, 0);

      // Filtering or sorting by a hidden field is refused!
      const filterHidden = decodeToolResult(
        yield* teammate.request("tools/call", {
          name: "space_find",
          arguments: { kind: "items", is: { internal_note: "classified-alpha" } },
        }),
      );
      assert.isTrue(filterHidden.isError);
      assert.notInclude(filterHidden.text, "margin");

      const sortHidden = decodeToolResult(
        yield* teammate.request("tools/call", {
          name: "space_find",
          arguments: { kind: "items", sort: "-margin" },
        }),
      );
      assert.isTrue(sortHidden.isError);

      // Direct read by hidden record id matches nonexistent id identically!
      const readHidden = decodeToolResult(
        yield* teammate.request("tools/call", {
          name: "space_find",
          arguments: { id: rheaItemId },
        }),
      );
      const readMissing = decodeToolResult(
        yield* teammate.request("tools/call", {
          name: "space_find",
          arguments: { id: "items_doesnotexist" },
        }),
      );
      assert.isTrue(readHidden.isError);
      assert.strictEqual(
        (readHidden.text ?? "").replace(rheaItemId, "X"),
        (readMissing.text ?? "").replace("items_doesnotexist", "X"),
      );

      // Reading her own record hides the vault link title, strips hidden fields, and lists her part!
      const memberRead = decodeToolResult(
        yield* teammate.request("tools/call", {
          name: "space_find",
          arguments: { id: zoyaItemId },
        }),
      ).body as {
        rows: Array<{ fields: Record<string, string> }>;
        parts: Array<{ title: string }>;
      };
      assert.strictEqual(memberRead.rows[0]!.fields.secret_ref, "one you can't open");
      assert.notInclude(JSON.stringify(memberRead), "Board Reserve");
      assert.notInclude(JSON.stringify(memberRead), "classified-alpha");
      assert.notInclude(JSON.stringify(memberRead), "Hidden executive note");
      assert.deepStrictEqual(
        memberRead.parts.map((r) => r.title),
        ["Public note on alpha"],
      );

      // Searching child parts counts ONLY notes on visible parents (count: 1, NOT 2)!
      const memberNotes = decodeToolResult(
        yield* teammate.request("tools/call", {
          name: "space_find",
          arguments: { kind: "item_notes" },
        }),
      ).body as { rows: Array<{ title: string }>; count: number };
      assert.strictEqual(memberNotes.count, 1);
      assert.deepStrictEqual(
        memberNotes.rows.map((r) => r.title),
        ["Public note on alpha"],
      );

      // Figure count returns ONLY 2 (not 4), and owner-only figures are refused without leaking their names!
      const memberCountFig = decodeToolResult(
        yield* teammate.request("tools/call", {
          name: "space_find",
          arguments: { figure: "worklog.open_count" },
        }),
      ).body as { value: string };
      assert.strictEqual(memberCountFig.value, "2");

      const memberVaultFig = decodeToolResult(
        yield* teammate.request("tools/call", {
          name: "space_find",
          arguments: { figure: "vault.total" },
        }),
      );
      assert.isTrue(memberVaultFig.isError);
      assert.notInclude(memberVaultFig.text, "total_margin");

      // Read calls wrote zero business rows (only 1 quality event per call).
      const afterReads = yield* readCounts(sql, orgId);
      assert.strictEqual(
        afterReads.writes - beforeReads.writes,
        afterReads.calls - beforeReads.calls,
      );

      // 3. Writes via space_do: teammate can edit her own record (idempotent with requestId),
      //    cannot edit hidden record, and cannot bypass tap:true moves.
      const editOwn = decodeToolResult(
        yield* teammate.request("tools/call", {
          name: "space_do",
          arguments: {
            requestId: "edit-z1",
            commands: [{ do: "edit", id: zoyaItemId, with: { title: "Zoya Alpha Updated" } }],
          },
        }),
      ).body as { ok: true; saved: Array<{ title: string }>; already?: true };
      assert.isTrue(editOwn.ok);
      assert.strictEqual(editOwn.saved[0]?.title, "Zoya Alpha Updated");
      assert.isUndefined(editOwn.already);

      const editOwnRetry = decodeToolResult(
        yield* teammate.request("tools/call", {
          name: "space_do",
          arguments: {
            requestId: "edit-z1",
            commands: [{ do: "edit", id: zoyaItemId, with: { title: "Zoya Alpha Updated" } }],
          },
        }),
      ).body as { ok: true; already?: true };
      assert.isTrue(editOwnRetry.ok);
      assert.isTrue(editOwnRetry.already);

      // History stamps `via: key:<sessionId>`.
      const [change] = yield* sql<{ via: string }>`SELECT via FROM avalon_engine_changes
        WHERE org_id = ${orgId} AND via = ${`key:${zoyaKey.key.sessionId}`}`;
      assert.isDefined(change);

      // Cannot edit Rhea's hidden record.
      const editHidden = decodeToolResult(
        yield* teammate.request("tools/call", {
          name: "space_do",
          arguments: {
            commands: [{ do: "edit", id: rheaItemId, with: { title: "Hijacked" } }],
          },
        }),
      );
      assert.isTrue(editHidden.isError);

      // Cannot run tap:true move via coding-agent key.
      const tapRefused = decodeToolResult(
        yield* teammate.request("tools/call", {
          name: "space_do",
          arguments: {
            commands: [{ do: "move", id: zoyaItemId, by: "approve" }],
          },
        }),
      ).body as { ok: false; say: string };
      assert.isFalse(tapRefused.ok);
      assert.include(tapRefused.say, "waits for a person's tap");
      assert.include(tapRefused.say, "Nothing was saved");

      // Revoking Zoya's Space role takes effect immediately on her existing key.
      assert.isTrue(
        yield* store.setRoles(orgId, {
          space: "worklog",
          person: zoya.personId,
          roles: [],
          by: rhea.personId,
        }),
      );
      const afterRoleRevoke = decodeToolResult(
        yield* teammate.request("tools/call", { name: "space_map", arguments: {} }),
      ).body as { spaces: unknown[] };
      assert.deepStrictEqual(afterRoleRevoke.spaces, []);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "owner on everything key can draft and check a Space via MCP, and answer_card answers plain questions only",
  () =>
    Effect.gen(function* () {
      const { orgId, rhea } = yield* team;
      const sql = yield* SqlClient.SqlClient;
      const chats = yield* ChatService.AvalonChatService;
      const build = yield* SpaceBuildHost;
      assert.isDefined(build);

      const ownerKey = yield* TasksKeys.issue(rhea.app, {
        orgId,
        reach: "everything",
        answerCards: true,
      });
      const connect = yield* reachEndpoint;
      const owner = yield* connect(ownerKey.secret);

      const guide = decodeToolResult(
        yield* owner.request("tools/call", { name: "space_guide", arguments: {} }),
      ).body as { guide: string; example: string };
      assert.isNotEmpty(guide.guide);
      assert.isNotEmpty(guide.example);

      const drafted = decodeToolResult(
        yield* owner.request("tools/call", {
          name: "space_draft",
          arguments: { space: "loans", body: DRAFT_YAML },
        }),
      ).body as { ok: boolean; rev: number; space: string };
      assert.isTrue(drafted.ok);
      assert.strictEqual(drafted.space, "loans");

      const checked = decodeToolResult(
        yield* owner.request("tools/call", {
          name: "space_check",
          arguments: { space: "loans" },
        }),
      ).body as { result: string; next: string };
      assert.strictEqual(checked.result, "passed", JSON.stringify(checked));
      assert.include(checked.next, "tap");

      // Nothing went live yet: publishing stays in Avalon Flow.
      const company = yield* (yield* SpaceRecords).company(orgId);
      assert.deepStrictEqual(company.sources, []);

      // Even with answerCards: true, answer_card refuses a space_publish card.
      const agentId = AvalonAgentId.make("chief");
      const at = "2026-12-22T00:00:00.000Z";
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${agentId}, ${orgId}, 'Chief', 'lead', ${rhea.personId}, ${at})`;
      yield* sql`INSERT INTO avalon_agent_threads (org_id, thread_id, agent_id, started_at)
        VALUES (${orgId}, 'chief-thread', ${agentId}, ${at})`;
      const direct = yield* chats.createDirect(
        { _tag: "person", orgId, personId: rhea.personId },
        { orgId, agentId },
      );
      const widgetId = AvalonWidgetId.make("w-space-pub");
      const messageId = AvalonMessageId.make("m-space-pub");
      yield* sql`INSERT INTO avalon_messages (org_id, chat_id, message_id, seq, author_kind, author_agent_id, author_owner_person_id, author_thread_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
        VALUES (${orgId}, ${direct.chatId}, ${messageId}, 1, 'agent', ${agentId}, ${rhea.personId}, 'chief-thread',
          (SELECT member_id FROM avalon_chat_members WHERE chat_id = ${direct.chatId} AND agent_id = ${agentId}),
          'member', 'text', 'Publish Loans?', '[]', 'posted', ${at})`;
      yield* sql`UPDATE avalon_chats SET last_seq = 1 WHERE chat_id = ${direct.chatId}`;
      yield* sql`INSERT INTO avalon_widgets (org_id, chat_id, widget_id, message_id, widget_class, type, state_json, revision, awaiting_json, updated_at)
        VALUES (${orgId}, ${direct.chatId}, ${widgetId}, ${messageId}, 'native', 'choice',
          ${JSON.stringify({
            question: "Publish Loans?",
            detail: null,
            options: [
              { optionId: "option-1", label: "Publish" },
              { optionId: "option-2", label: "Not yet" },
            ],
            answer: null,
          })},
          1, ${JSON.stringify([rhea.personId])}, ${at})`;
      yield* sql`INSERT INTO avalon_waiting (org_id, waiting_id, person_id, chat_id, message_id, widget_id, reason, created_at)
        VALUES (${orgId}, ${AvalonWaitingId.make("wait-1")}, ${rhea.personId}, ${direct.chatId}, ${messageId}, ${widgetId}, 'decision', ${at})`;
      yield* sealPlans({
        orgId,
        chatId: AvalonChatId.make(direct.chatId),
        widgetId,
        now: Date.parse(at),
        plans: [
          {
            optionId: "option-1",
            plan: { kind: "space_publish", draftId: "loans", checkId: "c1" },
          },
        ],
      });

      const cards = decodeToolResult(
        yield* owner.request("tools/call", { name: "list_needs_you", arguments: {} }),
      ).body as { cards: Array<{ card?: string }> };
      assert.lengthOf(cards.cards, 1);
      // Not marked answerable on list_needs_you.
      assert.isUndefined(cards.cards[0]?.card);
      // And calling answer_card directly is refused!
      const refused = decodeToolResult(
        yield* owner.request("tools/call", {
          name: "answer_card",
          arguments: { card: widgetId, revision: 1, option: 1 },
        }),
      );
      assert.isTrue(refused.isError);

      // Any other sealed button, one from a later version included, and a card nobody put as a question.
      const listed = Effect.gen(function* () {
        const { cards } = decodeToolResult(
          yield* owner.request("tools/call", { name: "list_needs_you", arguments: {} }),
        ).body as { cards: Array<{ card?: string }> };
        return cards.map((one) => one.card);
      });
      const answer = Effect.gen(function* () {
        const { isError } = decodeToolResult(
          yield* owner.request("tools/call", {
            name: "answer_card",
            arguments: { card: widgetId, revision: 1, option: 1 },
          }),
        );
        return isError === true;
      });
      const question = sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id,
          chat_id, widget_id, kind, question, safe, asked_at, due_at, act_at, state)
        VALUES ('q-pub', ${orgId}, ${agentId}, ${rhea.personId}, ${direct.chatId}, ${widgetId},
          'card', 'Which colour?', 0, 0, 0, 0, 'open')`;
      yield* question;
      for (const plan of [
        {
          kind: "agent_create",
          request: "r",
          name: "Ops",
          domain: "ops",
          charter: "c",
          create: true,
        },
        { kind: "mail_send", connectionAskId: "a1" },
        { kind: "quiet_stop", wakeupId: "w", agentId, askers: [], ask: 1 },
        { kind: "from_a_later_version" },
      ]) {
        yield* sql`UPDATE avalon_card_plans SET plan_json = ${JSON.stringify(plan)}
          WHERE widget_id = ${widgetId}`;
        assert.deepStrictEqual(yield* listed, [undefined], plan.kind);
        assert.isTrue(yield* answer, plan.kind);
      }
      yield* sql`DELETE FROM avalon_card_plans WHERE widget_id = ${widgetId}`;
      yield* sql`DELETE FROM avalon_questions WHERE question_id = 'q-pub'`;
      assert.deepStrictEqual(yield* listed, [undefined]);
      assert.isTrue(yield* answer);

      // An agent's plain question is what the box in Settings lets it answer.
      yield* question;
      assert.deepStrictEqual(yield* listed, [widgetId]);
      assert.isFalse(yield* answer);
      const [closed] = yield* sql<{ closed: number }>`SELECT closed_at IS NOT NULL AS closed
        FROM avalon_widgets WHERE widget_id = ${widgetId}`;
      assert.strictEqual(closed?.closed, 1);
    }).pipe(Effect.provide(layer)),
);

it.effect("a key revoked while its write is under way leaves nothing behind", () =>
  Effect.gen(function* () {
    const { orgId, rhea } = yield* team;
    yield* publishSpaces(orgId, rhea.personId);
    const store = yield* SpaceRecords;
    const build = yield* SpaceBuildHost;
    if (build === undefined) return yield* Effect.die("no Space tools");
    const { key, secret } = yield* TasksKeys.issue(rhea.app, { orgId, reach: "everything" });
    const holder = yield* admitted(secret);
    const add = [{ do: "add" as const, kind: "items", with: { title: "Late entry" } }];
    let inside = false;
    const watched = {
      ...build,
      store: {
        ...store,
        act: (...args: Parameters<typeof store.act>) =>
          store.act(...args).pipe(
            Effect.tap((done) =>
              Effect.sync(() => {
                inside = "ok" in done;
              }),
            ),
            Effect.andThen(Effect.die("the server stopped after the write")),
          ),
      },
    } as unknown as typeof build;
    yield* spaceDo(holder, { commands: add }).pipe(
      Effect.provideService(SpaceBuildHost, watched),
      Effect.exit,
    );
    assert.isTrue(inside);
    const who = { id: rhea.personId, owner: true, roles: [] };
    assert.strictEqual((yield* store.list(orgId, who, { kind: "items" }))?.count, 0);

    yield* TasksKeys.revoke(rhea.app, { orgId, sessionId: key.sessionId });
    assert.strictEqual(
      (yield* Effect.flip(spaceDo(holder, { commands: add }))).reason,
      "not_allowed",
    );
    assert.strictEqual((yield* store.list(orgId, who, { kind: "items" }))?.count, 0);
  }).pipe(Effect.provide(layer)),
);

const LEDGER_YAML = `space: ledger
name: Ledger
kinds:
  accounts:
    title: name
    fields:
      name: { type: text, need: true }
      keeper: { type: person }
      private: { words: Owners only, type: choice, of: ["yes", "no"], start: "'no'" }
  jobs:
    title: name
    fields:
      name: { type: text, need: true }
      account: { type: link, to: accounts }
      hours: { type: number, places: 0 }
    stages: { open: {}, shut: {} }
    moves: { close: { from: [open], to: shut } }
    values:
      hidden: "if(blank(account), 'no', account.private)"
      mine: "if(account.keeper = me, 'yes', 'no')"
  notes:
    title: name
    fields:
      name: { type: text, need: true }
      private: { words: Owners only, type: choice, of: ["yes", "no"], start: "'no'" }
  errands:
    title: name
    fields:
      name: { type: text, need: true }
      holder: { type: person, start: "me" }
      asker: { type: person, start: "me" }
      private: { type: choice, of: ["yes", "no"], start: "'no'" }
      shared: { type: choice, of: ["yes", "no"], start: "'no'" }
    values:
      hidden: "if(private = 'yes', 'yes', 'no')"
  diaries:
    title: name
    fields:
      name: { type: text, need: true }
      holder: { type: person, start: "me" }
      shared: { type: choice, of: ["yes", "no"], start: "'no'" }
figures: { all_hours: "sum(jobs.hours)" }
roles:
  rep:
    accounts: { see: "private = 'no' and keeper = me", show: all, do: [] }
    jobs: { see: "hidden = 'no' and mine = 'yes' and stage = 'open'", show: all, do: [add] }
    errands: { see: "holder = me or (hidden = 'no' and (asker = me or shared = 'yes'))", do: [] }
    diaries: { see: "holder = me or shared = 'yes'", do: [] }
`;

it.effect("an owner's key gets nothing kept to owners, and can't change it either", () =>
  Effect.gen(function* () {
    const { orgId, rhea, zoya } = yield* team;
    const store = yield* SpaceRecords;
    const put = yield* store.publish(orgId, {
      over: 0,
      checkId: "check",
      by: rhea.personId,
      sources: [{ space: "ledger", version: 1, body: LEDGER_YAML }],
    });
    assert.isTrue(put.ok);
    const who = { id: rhea.personId, owner: true, roles: [] };
    const seeded = yield* store.act(orgId, who, {
      requestId: "seed",
      via: "app",
      commands: [
        {
          do: "add",
          kind: "accounts",
          as: "orbit",
          with: { name: "Orbit", keeper: zoya.personId },
        },
        { do: "add", kind: "accounts", as: "quiet", with: { name: "Quiet", private: "yes" } },
        { do: "add", kind: "jobs", as: "a", with: { name: "Sign", account: "$orbit", hours: 2 } },
        { do: "add", kind: "jobs", as: "b", with: { name: "Buyout", account: "$quiet", hours: 5 } },
        { do: "move", id: "$a", by: "close" },
        { do: "add", kind: "notes", with: { name: "Draft", private: "yes" } },
        { do: "add", kind: "errands", with: { name: "Post it", holder: zoya.personId } },
        { do: "add", kind: "errands", as: "gift", with: { name: "Gift", private: "yes" } },
        { do: "add", kind: "diaries", with: { name: "Mine" } },
        { do: "add", kind: "diaries", with: { name: "Ours", shared: "yes" } },
      ],
    });
    if (!("ok" in seeded)) return yield* Effect.die(JSON.stringify(seeded));
    const id = (as: string) => seeded.wrote.find((one) => one.as === as)!.id;

    const key = yield* TasksKeys.issue(rhea.app, { orgId, reach: "everything" });
    const client = yield* (yield* reachEndpoint)(key.secret);
    const call = (name: string, args: object) =>
      Effect.map(client.request("tools/call", { name, arguments: args }), decodeToolResult);
    const titles = (found: unknown) =>
      (found as { rows: Array<{ title: string }> }).rows.map((row) => row.title);

    // Whoever keeps it and however far it is, all but what is marked, or under one that is.
    assert.deepStrictEqual(titles((yield* call("space_find", { kind: "accounts" })).body), [
      "Orbit",
    ]);
    const jobs = (yield* call("space_find", { kind: "jobs" })).body as { leftOut?: string[] };
    assert.deepStrictEqual(titles(jobs), ["Sign"]);
    assert.include(jobs.leftOut?.join(" "), "only what this person can open");
    assert.include((yield* call("space_find", { figure: "ledger.all_hours" })).body as object, {
      value: "2",
    });
    for (const args of [{ id: id("quiet") }, { id: id("b"), history: true }])
      assert.include((yield* call("space_find", args)).text, "There is no record");
    assert.notInclude((yield* call("space_find", { search: "Quiet" })).text, "Quiet");
    // No role opens notes, so a mark on one keeps it from nobody and the key works with them all.
    assert.deepStrictEqual(titles((yield* call("space_find", { kind: "notes" })).body), ["Draft"]);

    // Someone's own record stays theirs: while it is marked private, or until it is shared.
    assert.deepStrictEqual(titles((yield* call("space_find", { kind: "errands" })).body), [
      "Post it",
    ]);
    assert.include((yield* call("space_find", { id: id("gift") })).text, "There is no record");
    assert.deepStrictEqual(titles((yield* call("space_find", { kind: "diaries" })).body), ["Ours"]);

    for (const command of [
      { do: "edit", id: id("quiet"), with: { private: "no" } },
      { do: "move", id: id("b"), by: "close" },
      { do: "add", kind: "jobs", with: { name: "Next", account: id("quiet") } },
    ]) {
      const refused = yield* call("space_do", { commands: [command] });
      assert.include(refused.text, "no record", JSON.stringify(command));
      assert.notInclude(refused.text, "Buyout");
    }
    const added = (yield* call("space_do", {
      commands: [{ do: "add", kind: "accounts", with: { name: "Hush", private: "yes" } }],
    })).body as { ok: boolean; saved: unknown[]; note: string };
    assert.isTrue(added.ok);
    assert.lengthOf(added.saved, 0);
    assert.include(added.note, "kept to owners");
    assert.strictEqual((yield* store.list(orgId, who, { kind: "accounts" }))?.count, 3);
    assert.isFalse(
      Object.keys((yield* store.company(orgId)).c.roles).some((one) => one.includes("key")),
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("company stop switch and key revocation refuse an open MCP session at once", () =>
  Effect.gen(function* () {
    const { orgId, rhea, zoya } = yield* team;
    const issued = yield* TasksKeys.issue(zoya.app, { orgId });
    const connect = yield* reachEndpoint;
    const client = yield* connect(issued.secret);

    assert.strictEqual(
      (yield* client.raw("tools/call", { name: "space_map", arguments: {} })).status,
      200,
    );

    const stop = yield* AvalonStop.AvalonStop;
    const owner = [{ _tag: "person" as const, orgId, personId: rhea.personId }];
    yield* stop.pause(owner, { orgId });
    const paused = yield* client.raw("tools/call", { name: "space_map", arguments: {} });
    assert.strictEqual(paused.status, 401);
    assert.strictEqual(paused.headers["www-authenticate"], "Bearer");

    yield* stop.resume(owner, { orgId });
    assert.strictEqual(
      (yield* client.raw("tools/call", { name: "space_map", arguments: {} })).status,
      200,
    );

    // Revoking immediately rejects the same open session.
    yield* TasksKeys.revoke(zoya.app, { orgId, sessionId: issued.key.sessionId });
    const revoked = yield* client.raw("tools/call", { name: "space_map", arguments: {} });
    assert.strictEqual(revoked.status, 401);

    // Removing a person also immediately rejects their live key.
    const second = yield* TasksKeys.issue(zoya.app, { orgId });
    const secondClient = yield* connect(second.secret);
    assert.strictEqual(
      (yield* secondClient.raw("tools/call", { name: "space_map", arguments: {} })).status,
      200,
    );
    const people = yield* People.AvalonPeople;
    yield* people.removeAccess(rhea.app, { orgId, personId: zoya.personId });
    assert.strictEqual(
      (yield* secondClient.raw("tools/call", { name: "space_map", arguments: {} })).status,
      401,
    );
  }).pipe(Effect.provide(AvalonStop.layer.pipe(Layer.provideMerge(layer)))),
);
