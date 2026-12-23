import { assert, it } from "@effect/vitest";
import {
  AuthAdministrativeClientScopes,
  AuthDiagnosticsReadScope,
  AuthAvalonChatScope,
  AuthAvalonTasksScope,
  AuthOrchestrationOperateScope,
  AuthSessionId,
  CLIENT_GUARDED_RPC_SCOPES,
  AVALON_RPC_AGGREGATES,
  AvalonChatError,
  AvalonOrgId,
  AvalonRpcs,
  RpcScopeAuthorization,
  avalonRpcAccess,
  WsRpcGroup,
  STORED_ID,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { RpcGroup, RpcMessage, RpcServer } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";

import type { AuthenticatedSession } from "../auth/EnvironmentAuth.ts";
import {
  authorizeRpc,
  layer as rpcAuthorizationLayer,
  rpcAuthorizationError,
} from "../auth/RpcAuthorization.ts";
import {
  RpcInstrumentation,
  makeRpcInstrumentationLayer,
} from "../observability/RpcInstrumentation.ts";
import { layerAvalonAuthTest, pairSession } from "./auth/ProofKeySessions.testkit.ts";
import { AvalonIdentity, AvalonIdentityConfig } from "./chat/AvalonIdentity.ts";
import * as Repository from "./chat/AvalonChatRepository.ts";
import type { Services } from "./AvalonServer.ts";
import { AVALON_READ_RPCS } from "./readRpcs.ts";
import { admits, forPerson, servedWsRpcGroup } from "./rpcHandlers.ts";
import { countryFirstMessage } from "./work/companyProfile.ts";

it.effect("decodes mail rule limits only from 1 through 1000", () =>
  Effect.sync(() => {
    const method = AvalonRpcs.find((rpc) => rpc._tag === "avalon.mailRules.setLimit");
    assert.isDefined(method);
    // The socket decodes Avalon payloads with the JSON codec, after the access check.
    const decode = Schema.decodeUnknownExit(
      Schema.toCodecJson(method!.payloadSchema as Schema.Codec<unknown, unknown>),
    );
    const accepts = (payload: unknown) => decode(payload)._tag === "Success";
    const input = { orgId, ruleId: "juniper-invoices" };
    for (const monthlyCap of [1, 1000]) assert.isTrue(accepts({ ...input, monthlyCap }));
    for (const monthlyCap of [0, 1001, 1.5, "5", -1, Number.MAX_SAFE_INTEGER, "Infinity", null])
      assert.isFalse(accepts({ ...input, monthlyCap }), String(monthlyCap));
  }),
);

const orgId = AvalonOrgId.make(STORED_ID.defaultOrg);
const session = (person: string): AuthenticatedSession => ({
  sessionId: AuthSessionId.make(person),
  subject: person,
  method: "browser-session-cookie",
  scopes:
    person === STORED_ID.defaultOwner ? AuthAdministrativeClientScopes : [AuthAvalonChatScope],
});

// What a member reaches: their own chats and one with any teammate, Work shared with them and what needs them in it, their
// phone and their GitHub login, and the Clients, Docs and Money reads, where the service shows
// them only their places.
const MEMBER = [
  "avalon.access.me",
  // Get help: the host's support contact and build, for anyone who hits a problem.
  "avalon.app.help",
  // Whether this phone app is new enough: never refused, or an old phone couldn't learn it must update.
  "avalon.app.requirement",
  "avalon.asks.dismissAll",
  "avalon.asks.get",
  // Their own briefs; the service shows and changes only the ones they receive.
  "avalon.briefs.list",
  "avalon.briefs.save",
  "avalon.chat.history",
  "avalon.chat.members",
  "avalon.chat.pin",
  "avalon.chat.pins",
  "avalon.chat.stopAll",
  "avalon.chat.subscribe",
  "avalon.chat.typing",
  "avalon.chat.unpin",
  "avalon.chat.working",
  "avalon.chats.clear",
  "avalon.chats.createDirect",
  "avalon.chats.markUnread",
  "avalon.chats.mute",
  "avalon.chats.pin",
  "avalon.chats.subscribe",
  "avalon.chats.withPerson",
  // Their own mailboxes and key connections only: `AvalonConnections.mine*` finds the caller's own
  // row and no one else's (`MailEndToEnd.test.ts` pins that the owner level can't reach it).
  "avalon.connections.mine",
  "avalon.connections.mineAdd",
  "avalon.connections.mineCalendar",
  "avalon.connections.mineRemove",
  "avalon.connections.mineSetKey",
  "avalon.connections.mineSignInFinish",
  "avalon.connections.mineSignInStart",
  "avalon.docs.diff",
  // A hand edit: `Docs.editSectionByHand` refuses all but the owner level and the doc's project
  // lead, and keeps playbooks and What we sell to the owner level.
  "avalon.docs.editSection",
  "avalon.docs.get",
  "avalon.docs.history",
  // `setReaders` checks the draft's writer and the owner level against stored rows.
  "avalon.docs.readers",
  "avalon.docs.restore",
  // A teammate's own draft card: `sendUp` checks the card, the chat and the doc from stored rows.
  "avalon.docs.sendUp",
  // Files: the gate lets a person through, and `AvalonFiles` decides every item from stored rows:
  // what their folders' audiences don't give them reads as not found (`files/AvalonFiles.test.ts`).
  // A definition's own roles decide what each person reads and does there.
  "avalon.engine.act",
  "avalon.engine.history",
  "avalon.engine.list",
  "avalon.engine.live",
  "avalon.engine.look",
  "avalon.engine.notes.add",
  "avalon.engine.notes.list",
  "avalon.engine.notes.remove",
  "avalon.engine.notes.talk",
  "avalon.engine.page",
  "avalon.engine.print",
  "avalon.engine.quickAdd",
  "avalon.engine.resolveKey",
  "avalon.engine.search",
  "avalon.engine.sight",
  "avalon.engine.sightChange",
  "avalon.engine.sinceLooked",
  "avalon.engine.spaces",
  "avalon.engine.statementTable",
  "avalon.engine.transfer.apply",
  "avalon.engine.transfer.check",
  "avalon.engine.transfer.export",
  "avalon.engine.transfer.runs",
  "avalon.engine.transfer.undo",
  "avalon.engine.undo",
  "avalon.engine.unseen",
  "avalon.engine.views.delete",
  "avalon.engine.views.keep",
  "avalon.engine.views.list",
  "avalon.engine.views.query",
  "avalon.engine.views.save",
  "avalon.engine.waits",
  "avalon.files.activity",
  "avalon.files.bringBack",
  "avalon.files.chips",
  "avalon.files.copy",
  "avalon.files.get",
  "avalon.files.list",
  "avalon.files.makeFolder",
  "avalon.files.move",
  "avalon.files.reach",
  "avalon.files.rename",
  "avalon.files.restore",
  "avalon.files.search",
  "avalon.files.subscribe",
  "avalon.files.trash",
  "avalon.files.undo",
  "avalon.files.upload",
  "avalon.goals.list",
  "avalon.groups.addMember",
  "avalon.groups.create",
  "avalon.groups.delete",
  "avalon.groups.removeMember",
  "avalon.groups.rename",
  "avalon.groups.setLead",
  "avalon.lead.instructions",
  "avalon.lead.instructions.appendLine",
  "avalon.lead.instructions.set",
  "avalon.lead.interrupt",
  "avalon.leads.list",
  // The rules they made, mailbox or not: the service lists and turns off only those.
  "avalon.mailRules.list",
  "avalon.mailRules.pause",
  "avalon.mailRules.remove",
  "avalon.media.issueUrl",
  "avalon.messages.markRead",
  "avalon.messages.react",
  "avalon.messages.retry",
  "avalon.messages.send",
  "avalon.open.subscribe",
  "avalon.org.get",
  "avalon.orgs.list",
  "avalon.people.linkDevice",
  "avalon.people.list",
  "avalon.people.listDevices",
  "avalon.people.profiles",
  "avalon.people.revokeDevice",
  "avalon.people.setGithubLogin",
  "avalon.people.updateProfile",
  // Set aside: the service makes a member's hold their own, seen and lifted by them alone.
  "avalon.pulse.aside",
  "avalon.pulse.handle",
  "avalon.pulse.read",
  "avalon.pulse.subscribe",
  // Only their own topics: `AvalonPushTopics.settledOf` reads the caller's rows and no one else's.
  "avalon.push.desktopNotices",
  "avalon.push.reconcile",
  "avalon.push.registerDevice",
  "avalon.push.unregisterDevice",
  "avalon.push.watch",
  "avalon.refreshes.subscribe",
  "avalon.scheduled.delete",
  "avalon.scheduled.edit",
  "avalon.scheduled.get",
  "avalon.scheduled.list",
  "avalon.scheduled.pause",
  "avalon.scheduled.resume",
  "avalon.scheduled.runNow",
  // Whoever runs a chat's scope moves it; the service refuses anyone else.
  "avalon.scopes.transfer",
  "avalon.search",
  // Each person shapes only their own space; what it reads is refused at its lists.
  "avalon.spaces.cancelAction",
  "avalon.spaces.change",
  "avalon.spaces.childMutate",
  "avalon.spaces.childRows",
  "avalon.spaces.confirmAction",
  "avalon.spaces.list",
  "avalon.spaces.proposeAction",
  "avalon.spaces.rows",
  "avalon.spaces.setBar",
  "avalon.spaces.shape",
  "avalon.spaces.subscribe",
  "avalon.tasksKeys.issue",
  "avalon.tasksKeys.list",
  "avalon.tasksKeys.revoke",
  "avalon.triggers.getTimeZone",
  // A figure in a chat the member reads; edits run only on their own Confirm of what they saw.
  "avalon.ui.cancel",
  "avalon.ui.confirm",
  "avalon.ui.propose",
  "avalon.ui.subscribe",
  // A tap on a page the member sees; the server checks they may see it.
  "avalon.visuals.outside.load",
  "avalon.widgets.act",
  "avalon.work.assign",
  "avalon.work.changeChatPromise",
  "avalon.work.chatPromises",
  "avalon.work.create",
  // The light CRM's: the gate lets a person through, and `ownerClients.ts` decides the rest.
  "avalon.work.createContact",
  // Deals': the gate lets a person through, and `deals.ts` decides the rest (Clients on, `crmSees`).
  "avalon.work.createDeal",
  "avalon.work.createParty",
  // Both writes of `ownerClients.createParty` and `deals.createIn`, each deciding as alone.
  "avalon.work.createPartyWithDeal",
  "avalon.work.createProject",
  "avalon.work.dates",
  "avalon.work.deal",
  "avalon.work.dealStages",
  "avalon.work.dealStep",
  "avalon.work.deals",
  "avalon.work.defineList",
  "avalon.work.discuss",
  "avalon.work.get",
  "avalon.work.handBack",
  "avalon.work.handOver",
  "avalon.work.history",
  "avalon.work.linkAdd",
  "avalon.work.linkRemove",
  "avalon.work.list",
  "avalon.work.lists",
  "avalon.work.logTouch",
  "avalon.work.looked",
  "avalon.work.money",
  "avalon.work.moveDeal",
  "avalon.work.nudge",
  "avalon.work.parties",
  "avalon.work.party",
  "avalon.work.project",
  "avalon.work.projectNote",
  "avalon.work.projectPeople",
  "avalon.work.projects",
  "avalon.work.removeTouch",
  "avalon.work.setDealStages",
  "avalon.work.subscribe",
  "avalon.work.summary",
  "avalon.work.tickStep",
  "avalon.work.update",
  "avalon.work.updateContact",
  "avalon.work.updateDeal",
  "avalon.work.updateList",
  "avalon.work.updateParty",
  "avalon.work.updateProject",
  "kin.app.requirement",
  "kin.orgs.list",
];

const accessLayer = AvalonIdentity.layer.pipe(
  Layer.provide(
    Layer.succeed(AvalonIdentityConfig, {
      orgName: "Tidewater Freight",
      ownerHandle: "rhea",
      ownerDisplayName: "Rhea",
    }),
  ),
  Layer.provide(Repository.layer),
  Layer.provideMerge(layerAvalonAuthTest("avalon-rpc-access-")),
);
it.layer(accessLayer)("AVALON_RPC_ACCESS", (it) => {
  it.effect(
    "checks the current level per call: both owners can use every method and teammates only their own",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const identity = yield* AvalonIdentity;
        yield* pairSession(session(STORED_ID.defaultOwner).sessionId);
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('ravi', ${orgId}, 'ravi', 'Ravi', '2026-11-15T00:00:00.000Z', 'co_owner'),
            ('meera', ${orgId}, 'meera', 'Meera', '2026-11-15T00:00:00.000Z', 'member')`;
        yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
          VALUES ('ravi', ${orgId}, 'ravi', 0), ('meera', ${orgId}, 'meera', 0)`;
        const devSessions = ["reusable-dev-token", "reusable-dev-token-child"].map((subject) => ({
          ...session(subject),
          scopes: AuthAdministrativeClientScopes,
        }));
        for (const dev of devSessions) {
          yield* sql`INSERT INTO avalon_auth_paired_sessions (session_id, via, created_at)
            VALUES (${dev.sessionId}, 'reusable-dev-token', 0)`;
          assert.deepStrictEqual(yield* identity.resolve(dev), [identity.owner]);
        }
        // The gate reads only the identity and the database.
        const services = Option.some(
          Context.make(AvalonIdentity, identity).pipe(
            Context.add(SqlClient.SqlClient, sql),
          ) as unknown as Context.Context<Services>,
        );
        const allowed = (person: string, method: string) =>
          admits(session(person), services, avalonRpcAccess(method)).pipe(
            Effect.as(true),
            Effect.catchTags({ EnvironmentAuthorizationError: () => Effect.succeed(false) }),
          );
        const methods = AvalonRpcs.map((rpc) => rpc._tag).toSorted();
        const table = { owner: [] as string[], coOwner: [] as string[], member: [] as string[] };
        for (const method of methods) {
          if (yield* allowed(STORED_ID.defaultOwner, method)) table.owner.push(method);
          if (yield* allowed("ravi", method)) table.coOwner.push(method);
          if (yield* allowed("meera", method)) table.member.push(method);
        }
        assert.deepStrictEqual(table.owner, methods);
        // A method that names a handover: the owner level always, a teammate once handed it.
        const defaults = "avalon.agents.defaults";
        assert.strictEqual(avalonRpcAccess(defaults), "handover:agents");
        assert.isTrue(yield* allowed("ravi", defaults));
        assert.isFalse(yield* allowed("meera", defaults));
        yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, given_by, given_at)
          VALUES (${orgId}, 'meera', 'agents', ${STORED_ID.defaultOwner}, 0)`;
        assert.isTrue(yield* allowed("meera", defaults));
        yield* sql`DELETE FROM avalon_handovers WHERE person_id = 'meera'`;
        // Recording money in takes the books: seeing Money alone records nothing.
        for (const method of ["avalon.work.recordPayment", "avalon.work.voidPayment"]) {
          assert.strictEqual(avalonRpcAccess(method), "handover:books", method);
          assert.isFalse(yield* allowed("meera", method), method);
        }
        yield* sql`UPDATE avalon_people SET sees_money = 1 WHERE person_id = 'meera'`;
        assert.isFalse(yield* allowed("meera", "avalon.work.recordPayment"));
        yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, given_by, given_at)
          VALUES (${orgId}, 'meera', 'books', ${STORED_ID.defaultOwner}, 0)`;
        for (const method of ["avalon.work.recordPayment", "avalon.work.voidPayment"])
          assert.isTrue(yield* allowed("meera", method), method);
        assert.isFalse(yield* allowed("meera", "avalon.work.issue"));
        yield* sql`DELETE FROM avalon_handovers WHERE person_id = 'meera'`;
        yield* sql`UPDATE avalon_people SET sees_money = 0 WHERE person_id = 'meera'`;
        {
          const daily = "avalon.host.cacheDaily";
          assert.include(table.owner, daily);
          assert.notInclude(table.member, daily);
          assert.strictEqual(yield* allowed("stranger", daily), false);
          assert.strictEqual(
            Reflect.get(CLIENT_GUARDED_RPC_SCOPES, daily),
            AuthDiagnosticsReadScope,
          );
          for (const scope of [AuthAvalonTasksScope, AuthAvalonChatScope]) {
            assert.strictEqual(
              (yield* authorizeRpc([scope], daily, {}).pipe(Effect.exit))._tag,
              "Failure",
            );
          }
          yield* authorizeRpc([AuthDiagnosticsReadScope], daily, {});
        }
        const companyRows = [
          "avalon.app.builds",
          "avalon.work.setCompanyProfile",
          "avalon.goals.save",
          "avalon.host.status",
        ] as const;
        const ownerLevelRows = [
          "avalon.taskCard.cancel",
          "avalon.taskCard.steer",
          "avalon.memory.readRules",
          "avalon.memory.saveRules",
          "avalon.work.exportLink",
          "avalon.host.cacheDaily",
          "avalon.refreshes.announce",
          "avalon.work.statementApply",
          "avalon.work.statementUndo",
          "avalon.work.statementSelect",
          "avalon.work.statementRows",
        ] as const;
        const unpairedApiSession = {
          ...session("unpaired-api"),
          method: "bearer-access-token" as const,
          scopes: AuthAdministrativeClientScopes,
        };
        for (const method of [...ownerLevelRows, ...companyRows]) {
          yield* authorizeRpc(unpairedApiSession.scopes, method, {});
          assert.isTrue(
            yield* Effect.isFailure(admits(unpairedApiSession, services, avalonRpcAccess(method))),
            method,
          );
          for (const dev of devSessions) {
            // The paired development credential already reaches the base role gate as the owner.
            // Standing rules still have a separate service-layer provenance check.
            yield* authorizeRpc(dev.scopes, method, {});
            yield* admits(dev, services, "org_owner");
            yield* admits(dev, services, avalonRpcAccess(method));
          }
          for (const scopes of [[], [AuthAvalonTasksScope]]) {
            assert.strictEqual(
              (yield* authorizeRpc(scopes, method, {}).pipe(Effect.exit))._tag,
              "Failure",
              method,
            );
          }
        }
        assert.deepStrictEqual(
          ownerLevelRows.filter(
            (method) =>
              avalonRpcAccess(method) !==
                (method.startsWith("avalon.memory.") ? "handover:agents" : "owner_level") ||
              !table.coOwner.includes(method) ||
              table.member.includes(method),
          ),
          [],
        );
        assert.deepStrictEqual(
          methods.filter((method) => !table.coOwner.includes(method)),
          [],
        );
        assert.deepStrictEqual(table.member, MEMBER);
        assert.isFalse(
          AVALON_READ_RPCS.has("avalon.connections.mineCalendar"),
          "Calendar token rotation needs the existing writer transaction.",
        );
        for (const method of [
          "avalon.work.undoCreditPayment",
          "avalon.work.unapplyCredit",
          "avalon.work.draftCreditNote",
        ] as const) {
          assert.strictEqual(avalonRpcAccess(method), "owner_level");
          assert.strictEqual(CLIENT_GUARDED_RPC_SCOPES[method], AuthAvalonChatScope);
        }
        for (const method of [
          "avalon.bankSenders.list",
          "avalon.bankSenders.add",
          "avalon.bankSenders.remove",
          "avalon.bankSenders.approve",
          "avalon.bankSenders.decline",
          "avalon.billSenders.list",
          "avalon.billSenders.approve",
          "avalon.billSenders.decline",
          "avalon.billSenders.remove",
          "avalon.billSenders.add",
          "avalon.billSenders.readSince",
        ]) {
          assert.include(table.owner, method);
          assert.include(table.coOwner, method);
          assert.notInclude(table.member, method);
          assert.isFalse(yield* allowed("agent:finance", method));
          assert.strictEqual(Reflect.get(CLIENT_GUARDED_RPC_SCOPES, method), AuthAvalonChatScope);
        }
        for (const method of [
          "avalon.mailRules.create",
          "avalon.mailRules.setLimit",
          "avalon.mailRules.update",
          "avalon.mailRules.preview",
          "avalon.mailRules.runNow",
        ] as const) {
          assert.include(table.coOwner, method);
          assert.notInclude(table.member, method);
          assert.strictEqual(avalonRpcAccess(method), "owner_level");
          assert.strictEqual(CLIENT_GUARDED_RPC_SCOPES[method], AuthAvalonChatScope);
        }
        // Anyone lists, pauses and removes the rules they made, even after losing the mailbox;
        // resuming one or reading its mail needs a mailbox. The service keeps each to their own.
        const ownRules = [
          "avalon.mailRules.list",
          "avalon.mailRules.pause",
          "avalon.mailRules.remove",
        ] as const;
        const mailboxRules = ["avalon.mailRules.resume", "avalon.mailRules.history"] as const;
        for (const method of ownRules) {
          assert.include(table.member, method);
          assert.strictEqual(avalonRpcAccess(method), "person");
          assert.strictEqual(CLIENT_GUARDED_RPC_SCOPES[method], AuthAvalonChatScope);
        }
        for (const method of mailboxRules) {
          assert.include(table.coOwner, method);
          assert.notInclude(table.member, method);
          assert.strictEqual(avalonRpcAccess(method), "handover:mailbox");
          assert.strictEqual(CLIENT_GUARDED_RPC_SCOPES[method], AuthAvalonChatScope);
        }
        yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
          VALUES (${orgId}, 'meera', 'mailbox', 'any-mailbox', ${STORED_ID.defaultOwner}, 0)`;
        for (const method of [...ownRules, ...mailboxRules])
          assert.isTrue(yield* allowed("meera", method), method);
        assert.isFalse(yield* allowed("meera", "avalon.mailRules.setLimit"));
        yield* sql`DELETE FROM avalon_handovers WHERE person_id = 'meera'`;
        for (const method of ownRules) assert.isTrue(yield* allowed("meera", method), method);
        for (const method of mailboxRules) assert.isFalse(yield* allowed("meera", method), method);
        for (const method of [
          "avalon.chat.pins",
          "avalon.chat.pin",
          "avalon.chat.unpin",
          "avalon.messages.retry",
        ] as const) {
          assert.strictEqual(avalonRpcAccess(method), "person");
          assert.strictEqual(CLIENT_GUARDED_RPC_SCOPES[method], AuthAvalonChatScope);
        }
        assert.strictEqual(
          AVALON_RPC_AGGREGATES["avalon.mailRules.setLimit"],
          "avalon-connections",
        );
        // Files and doc labels: owner level or a Files holder; no API key without a person,
        // no tasks key, no plain teammate reaches them. Document templates stay owner level.
        const filesHandover = [
          "avalon.files.emptyTrash",
          "avalon.files.setAudience",
          "avalon.files.label",
          "avalon.files.check",
        ] as const;
        const docsHandover = ["avalon.docs.label"] as const;
        const docsOwnerOnly = [
          "avalon.docs.recipes",
          "avalon.docs.render",
          "avalon.docs.undoRecipe",
          "avalon.docs.clearRecipeLabel",
          "avalon.docs.labelRecipe",
          "avalon.docs.setDefaultRecipe",
          "avalon.docs.startWhatWeSell",
        ] as const;
        for (const method of [...filesHandover, ...docsHandover]) {
          assert.strictEqual(avalonRpcAccess(method), "handover:files");
          assert.strictEqual(CLIENT_GUARDED_RPC_SCOPES[method], AuthAvalonChatScope);
          assert.include(table.owner, method);
          assert.include(table.coOwner, method);
          assert.notInclude(table.member, method);
          assert.isFalse(yield* allowed("stranger", method));
          assert.isFalse(yield* allowed("agent:finance", method));
          assert.isTrue(
            yield* Effect.isFailure(admits(unpairedApiSession, services, avalonRpcAccess(method))),
            method,
          );
          for (const scopes of [[], [AuthAvalonTasksScope]])
            assert.strictEqual(
              (yield* authorizeRpc(scopes, method, {}).pipe(Effect.exit))._tag,
              "Failure",
              method,
            );
        }
        yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, given_by, given_at)
          VALUES (${orgId}, 'meera', 'files', ${STORED_ID.defaultOwner}, 0)`;
        for (const method of [...filesHandover, ...docsHandover])
          assert.isTrue(yield* allowed("meera", method), method);
        for (const method of docsOwnerOnly) {
          assert.strictEqual(avalonRpcAccess(method), "owner_level");
          assert.isFalse(yield* allowed("meera", method), method);
        }
        assert.isFalse(yield* allowed("meera", "avalon.work.cash"));
        yield* sql`DELETE FROM avalon_handovers WHERE person_id = 'meera'`;
        const filesMethods = methods.filter((method) => method.startsWith("avalon.files."));
        assert.lengthOf(filesMethods, 20);
        for (const method of filesMethods) {
          assert.strictEqual(Reflect.get(CLIENT_GUARDED_RPC_SCOPES, method), AuthAvalonChatScope);
          assert.strictEqual(
            AVALON_RPC_AGGREGATES[method as keyof typeof AVALON_RPC_AGGREGATES],
            "avalon-files",
          );
          assert.strictEqual(
            (yield* authorizeRpc([AuthAvalonTasksScope], method, {}).pipe(Effect.exit))._tag,
            "Failure",
            method,
          );
        }
        assert.deepStrictEqual(
          filesMethods.filter((method) => !filesHandover.includes(method as never)),
          MEMBER.filter((method) => method.startsWith("avalon.files.")),
        );
        // Bills become the company's expenses: the owner level's, never a member's.
        const bills = methods.filter((method) => method.startsWith("avalon.bills."));
        assert.lengthOf(bills, 7);
        assert.include(bills, "avalon.bills.keepEntered");
        assert.propertyVal(
          CLIENT_GUARDED_RPC_SCOPES,
          "avalon.bills.keepEntered",
          AuthAvalonChatScope,
        );
        assert.deepStrictEqual(
          bills.filter((method) => !table.coOwner.includes(method) || MEMBER.includes(method)),
          [],
        );
        assert.strictEqual(avalonRpcAccess("avalon.app.requirement"), "person");
        yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, given_by, given_at)
          VALUES (${orgId}, 'meera', 'company', ${STORED_ID.defaultOwner}, 0)`;
        for (const method of companyRows) {
          assert.isTrue(yield* allowed("meera", method), method);
          assert.notInclude(table.member, method);
        }
        for (const method of [
          "avalon.work.cash",
          "avalon.work.exportLink",
          "avalon.shell.set",
          "avalon.host.backUpNow",
          "avalon.handovers.give",
        ]) {
          assert.isFalse(yield* allowed("meera", method), method);
        }
        yield* sql`DELETE FROM avalon_handovers WHERE person_id = 'meera'`;
        assert.include(table.coOwner, "avalon.app.builds");
        assert.notInclude(table.member, "avalon.app.builds");
        assert.isFalse(yield* allowed("meera", "avalon.app.builds"));
        assert.include(table.coOwner, "avalon.work.answerCountryCard");
        assert.notInclude(table.member, "avalon.work.answerCountryCard");
        // Every method is in the table, so a new one can't slip past the gate unlisted.
        assert.deepStrictEqual(
          methods.filter((method) => avalonRpcAccess(method) === undefined),
          [],
        );

        // Kinds are stored data: a demotion holds from the very next call, a promotion likewise.
        yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = 'ravi'`;
        assert.isFalse(yield* allowed("ravi", "avalon.work.recordPayment"));
        // Sending a mail with one's own edits is a Confirm: whoever may confirm, as they stand now.
        // Keeping them on the card unsent is for the same people.
        assert.isFalse(yield* allowed("ravi", "avalon.connections.sendEdited"));
        assert.isFalse(yield* allowed("ravi", "avalon.connections.saveEdited"));
        // The service checks the direction of a mailbox move.
        assert.isFalse(yield* allowed("ravi", "avalon.connections.moveMailbox"));
        yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = 'meera'`;
        assert.isTrue(yield* allowed("meera", "avalon.work.recordPayment"));
        assert.isTrue(yield* allowed("meera", "avalon.connections.sendEdited"));
        assert.isTrue(yield* allowed("meera", "avalon.connections.saveEdited"));
        assert.isTrue(yield* allowed("meera", "avalon.connections.moveMailbox"));
        yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, given_by, given_at)
          VALUES (${orgId}, 'ravi', 'connections', ${STORED_ID.defaultOwner}, 1)`;
        for (const method of [
          "avalon.connections.list",
          "avalon.connections.update",
          "avalon.connections.moveMailbox",
          "avalon.github.repos.set",
        ])
          assert.isTrue(yield* allowed("ravi", method), method);
        for (const method of [
          "avalon.connections.calls",
          "avalon.mailRules.create",
          "avalon.mailRules.preview",
          "avalon.connections.setKey",
          "avalon.connections.setSignInClient",
          "avalon.connections.sendEdited",
          "avalon.github.connect.start",
        ])
          assert.isFalse(yield* allowed("ravi", method), method);
        yield* sql`DELETE FROM avalon_handovers WHERE org_id = ${orgId} AND person_id = 'ravi' AND thing = 'connections'`;
        // Someone the org doesn't know is refused, not admitted as a member of nothing.
        assert.isFalse(yield* allowed("stranger", "avalon.work.recordPayment"));
        // Team memory is the owner's call: a co-owner (now Meera) may set it, a member never.
        assert.isTrue(yield* allowed("meera", "avalon.memory.setTeamMemory"));
        assert.isFalse(yield* allowed("ravi", "avalon.memory.setTeamMemory"));
        // Who may not message whom is set by owners and co-owners alone.
        for (const method of ["avalon.reach.list", "avalon.reach.set"]) {
          assert.isTrue(yield* allowed("meera", method));
          assert.isFalse(yield* allowed("ravi", method));
          assert.isFalse(yield* allowed("stranger", method));
        }
        // Letting Avalon set the webhook of an App it didn't make, and Check again, go as Disconnect does.
        for (const method of [
          "avalon.github.app.disconnect",
          "avalon.github.app.hook.allow",
          "avalon.github.app.look",
        ]) {
          assert.isTrue(yield* allowed(STORED_ID.defaultOwner, method));
          assert.isTrue(yield* allowed("meera", method));
          assert.isFalse(yield* allowed("ravi", method));
          assert.isFalse(yield* allowed("stranger", method));
        }

        // Avalon's computer: owners can read and act, plain teammates can do neither.
        for (const method of [
          "avalon.host.status",
          "avalon.host.freeSpace",
          "avalon.host.backUpNow",
          "avalon.host.retry",
          "avalon.host.restartHandled",
        ]) {
          assert.isTrue(yield* allowed(STORED_ID.defaultOwner, method));
          assert.isTrue(yield* allowed("meera", method));
          assert.isFalse(yield* allowed("ravi", method));
          assert.isFalse(yield* allowed("stranger", method));
        }

        // The country refusal reaches a person with no name in it (an older phone hides names),
        // worded for who may choose the country now; any other refusal is as it was.
        const said = (person: string, message: string) =>
          forPerson(
            session(person),
            services,
          )(new AvalonChatError({ reason: "invalid_state", message })).pipe(
            Effect.flip,
            Effect.map((error) => error.message),
          );
        const named = countryFirstMessage("Jamie McKay");
        assert.deepStrictEqual(
          [
            yield* said(STORED_ID.defaultOwner, named),
            yield* said("meera", named),
            yield* said("ravi", named),
          ],
          [
            "Nothing was saved: choose your company's country first, in Settings, Company details.",
            "Nothing was saved: choose your company's country first, in Settings, Company details.",
            "Nothing was saved: an owner needs to choose the company's country first.",
          ],
        );
        assert.strictEqual(
          yield* said("ravi", "No entry INV-9 in Work."),
          "No entry INV-9 in Work.",
        );
      }),
  );
});

it.effect("a coding agent key reaches no RPC: every method T3 and Avalon serve refuses it", () =>
  Effect.gen(function* () {
    const admitted: Array<string> = [];
    for (const method of WsRpcGroup.requests.keys()) {
      // A payload that doesn't decode is refused too: only a clean pass counts as reached.
      const result = yield* Effect.suspend(() =>
        authorizeRpc([AuthAvalonTasksScope], method, {}),
      ).pipe(Effect.exit);
      if (result._tag === "Success") admitted.push(method);
    }
    const entered = {
      orgId,
      sha256: "a".repeat(64),
      clientRequestId: "fix",
      entered: { vendor: "Harbor Cafe", date: "2026-11-20", amount: "12", currency: "EUR" },
    };
    assert.strictEqual(
      (yield* authorizeRpc([AuthAvalonTasksScope], "avalon.bills.keepEntered", entered).pipe(
        Effect.exit,
      ))._tag,
      "Failure",
    );
    const action = {
      orgId,
      space: "sales",
      list: "list:orders",
      key: "O-1",
      rev: 4,
      actionId: "ship",
    };
    for (const [method, payload] of [
      ["avalon.spaces.proposeAction", action],
      ["avalon.spaces.confirmAction", { ...action, opId: "ship-1", expectedPayloadHash: "seal" }],
      ["avalon.spaces.cancelAction", { orgId, opId: "ship-1" }],
    ] as const) {
      yield* authorizeRpc([AuthAvalonChatScope], method, payload);
      assert.strictEqual(
        (yield* authorizeRpc([AuthAvalonTasksScope], method, payload).pipe(Effect.exit))._tag,
        "Failure",
      );
    }
    assert.isAbove(WsRpcGroup.requests.size, AvalonRpcs.length);
    assert.deepStrictEqual(admitted, []);
  }),
);

it.effect(
  `a search for chat messages needs ${STORED_ID.prefix}chat: a key or a session without it is refused`,
  () =>
    Effect.gen(function* () {
      const input = { orgId, text: "zebra budget", messages: true };
      const reached = (scopes: Parameters<typeof authorizeRpc>[0]) =>
        authorizeRpc(scopes, "avalon.search", input).pipe(
          Effect.exit,
          Effect.map((exit) => exit._tag),
        );
      assert.strictEqual(yield* reached([AuthAvalonTasksScope]), "Failure");
      assert.strictEqual(yield* reached([AuthOrchestrationOperateScope]), "Failure");
      assert.strictEqual(yield* reached([AuthAvalonChatScope]), "Success");
    }),
);

const socketGroupWithFiles = servedWsRpcGroup;

it.effect(
  "the served socket preserves scope middleware and defers only Avalon payload decoding",
  () =>
    Effect.gen(function* () {
      const wire = yield* socketGroupWithFiles;
      const raw = [...wire.requests.values()]
        .filter((rpc) => (rpc.payloadSchema as Schema.Top) === Schema.Unknown)
        .map((rpc) => rpc._tag);
      assert.deepStrictEqual(raw.toSorted(), AvalonRpcs.map((rpc) => rpc._tag).toSorted());
      const missingScope = raw.filter(
        (tag) => !wire.requests.get(tag)?.middlewares.has(RpcScopeAuthorization),
      );
      assert.strictEqual(
        missingScope.length,
        0,
        `served Avalon RPCs missing scope authorization (first: ${missingScope[0]})`,
      );
      const expected = WsRpcGroup.middleware(RpcInstrumentation);
      assert.strictEqual(wire.requests.size, expected.requests.size);
      for (const [tag, rpc] of wire.requests) {
        const was = expected.requests.get(tag)!;
        assert.deepStrictEqual([...rpc.middlewares], [...was.middlewares], tag);
        if (!raw.includes(rpc._tag)) assert.strictEqual(rpc.payloadSchema, was.payloadSchema);
      }
    }),
);

it.effect("the served socket refuses host-only RPCs for a chat-only teammate", () =>
  Effect.gen(function* () {
    const wire = yield* socketGroupWithFiles;
    const restricted = RpcGroup.make(
      ...[...wire.requests.values()].filter(
        (rpc) => rpc._tag === "avalon.host.cacheDaily" || rpc._tag === "avalon.refreshes.announce",
      ),
    );
    const exits = yield* Queue.unbounded<Exit.Exit<unknown, unknown>>();
    const reached = Effect.fail(
      new AvalonChatError({ reason: "invalid_state", message: "Handler reached" }),
    );
    const server = yield* RpcServer.makeNoSerialization(restricted, {
      onFromServer: (response) =>
        response._tag === "Exit" ? Queue.offer(exits, response.exit) : Effect.void,
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          restricted.toLayer({
            "avalon.host.cacheDaily": () => reached,
            "avalon.refreshes.announce": () => reached,
          }),
          rpcAuthorizationLayer(session("ravi").scopes),
          makeRpcInstrumentationLayer({ userAgent: undefined, surface: undefined }),
        ),
      ),
    );

    const failures: Record<string, unknown> = {};
    const methods = ["avalon.host.cacheDaily", "avalon.refreshes.announce"] as const;
    for (const [index, tag] of methods.entries()) {
      yield* server.write(0, {
        _tag: "Request",
        id: RpcMessage.RequestId(String(index + 1)),
        tag,
        // The socket accepts raw payloads even though the client type is specific.
        payload: null as never,
        headers: Headers.empty,
      });
      const exit = yield* Queue.take(exits);
      failures[tag] = Exit.isFailure(exit) ? Cause.squash(exit.cause) : exit;
    }
    assert.deepStrictEqual(failures, {
      "avalon.host.cacheDaily": rpcAuthorizationError(AuthDiagnosticsReadScope),
      "avalon.refreshes.announce": rpcAuthorizationError(AuthOrchestrationOperateScope),
    });
  }),
);
