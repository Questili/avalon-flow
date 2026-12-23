import { assert, it } from "@effect/vitest";
import {
  AuthAdministrativeClientScopes,
  AuthDiagnosticsReadScope,
  AuthKinChatScope,
  AuthKinTasksScope,
  AuthOrchestrationOperateScope,
  AuthSessionId,
  CLIENT_GUARDED_RPC_SCOPES,
  KIN_RPC_AGGREGATES,
  KinChatError,
  KinOrgId,
  KinRpcs,
  RpcScopeAuthorization,
  kinRpcAccess,
  WsRpcGroup,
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
import { layerKinAuthTest, pairSession } from "./auth/ProofKeySessions.testkit.ts";
import { KinIdentity, KinIdentityConfig } from "./chat/KinIdentity.ts";
import * as Repository from "./chat/KinChatRepository.ts";
import type { Services } from "./KinServer.ts";
import { KIN_READ_RPCS } from "./readRpcs.ts";
import { admits, forPerson, servedWsRpcGroup } from "./rpcHandlers.ts";
import { countryFirstMessage } from "./work/companyProfile.ts";

it.effect("decodes mail rule limits only from 1 through 1000", () =>
  Effect.sync(() => {
    const method = KinRpcs.find((rpc) => rpc._tag === "kin.mailRules.setLimit");
    assert.isDefined(method);
    // The socket decodes Kin payloads with the JSON codec, after the access check.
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

const orgId = KinOrgId.make("kin-default");
const session = (person: string): AuthenticatedSession => ({
  sessionId: AuthSessionId.make(person),
  subject: person,
  method: "browser-session-cookie",
  scopes: person === "kin-default-owner" ? AuthAdministrativeClientScopes : [AuthKinChatScope],
});

// What a member reaches: their own chats and one with any teammate, Work shared with them and what needs them in it, their
// phone and their GitHub login, and the Clients, Docs and Money reads, where the service shows
// them only their places.
const MEMBER = [
  "kin.access.me",
  // Get help: the host's support contact and build, for anyone who hits a problem.
  "kin.app.help",
  // Whether this phone app is new enough: never refused, or an old phone couldn't learn it must update.
  "kin.app.requirement",
  "kin.asks.dismissAll",
  "kin.asks.get",
  // Their own briefs; the service shows and changes only the ones they receive.
  "kin.briefs.list",
  "kin.briefs.save",
  "kin.chat.history",
  "kin.chat.members",
  "kin.chat.pin",
  "kin.chat.pins",
  "kin.chat.stopAll",
  "kin.chat.subscribe",
  "kin.chat.typing",
  "kin.chat.unpin",
  "kin.chat.working",
  "kin.chats.clear",
  "kin.chats.createDirect",
  "kin.chats.markUnread",
  "kin.chats.mute",
  "kin.chats.pin",
  "kin.chats.subscribe",
  "kin.chats.withPerson",
  // Their own mailboxes and key connections only: `KinConnections.mine*` finds the caller's own
  // row and no one else's (`MailEndToEnd.test.ts` pins that the owner level can't reach it).
  "kin.connections.mine",
  "kin.connections.mineAdd",
  "kin.connections.mineCalendar",
  "kin.connections.mineRemove",
  "kin.connections.mineSetKey",
  "kin.connections.mineSignInFinish",
  "kin.connections.mineSignInStart",
  "kin.docs.diff",
  // A hand edit: `Docs.editSectionByHand` refuses all but the owner level and the doc's project
  // lead, and keeps playbooks and What we sell to the owner level.
  "kin.docs.editSection",
  "kin.docs.get",
  "kin.docs.history",
  // `setReaders` checks the draft's writer and the owner level against stored rows.
  "kin.docs.readers",
  "kin.docs.restore",
  // A teammate's own draft card: `sendUp` checks the card, the chat and the doc from stored rows.
  "kin.docs.sendUp",
  // Files: the gate lets a person through, and `KinFiles` decides every item from stored rows:
  // what their folders' audiences don't give them reads as not found (`files/KinFiles.test.ts`).
  // A definition's own roles decide what each person reads and does there.
  "kin.engine.act",
  "kin.engine.history",
  "kin.engine.list",
  "kin.engine.live",
  "kin.engine.look",
  "kin.engine.notes.add",
  "kin.engine.notes.list",
  "kin.engine.notes.remove",
  "kin.engine.notes.talk",
  "kin.engine.page",
  "kin.engine.print",
  "kin.engine.quickAdd",
  "kin.engine.resolveKey",
  "kin.engine.search",
  "kin.engine.sight",
  "kin.engine.sightChange",
  "kin.engine.sinceLooked",
  "kin.engine.spaces",
  "kin.engine.statementTable",
  "kin.engine.transfer.apply",
  "kin.engine.transfer.check",
  "kin.engine.transfer.export",
  "kin.engine.transfer.runs",
  "kin.engine.transfer.undo",
  "kin.engine.undo",
  "kin.engine.unseen",
  "kin.engine.views.delete",
  "kin.engine.views.keep",
  "kin.engine.views.list",
  "kin.engine.views.query",
  "kin.engine.views.save",
  "kin.engine.waits",
  "kin.files.activity",
  "kin.files.bringBack",
  "kin.files.chips",
  "kin.files.copy",
  "kin.files.get",
  "kin.files.list",
  "kin.files.makeFolder",
  "kin.files.move",
  "kin.files.reach",
  "kin.files.rename",
  "kin.files.restore",
  "kin.files.search",
  "kin.files.subscribe",
  "kin.files.trash",
  "kin.files.undo",
  "kin.files.upload",
  "kin.goals.list",
  "kin.groups.addMember",
  "kin.groups.create",
  "kin.groups.delete",
  "kin.groups.removeMember",
  "kin.groups.rename",
  "kin.groups.setLead",
  "kin.lead.instructions",
  "kin.lead.instructions.appendLine",
  "kin.lead.instructions.set",
  "kin.lead.interrupt",
  "kin.leads.list",
  // The rules they made, mailbox or not: the service lists and turns off only those.
  "kin.mailRules.list",
  "kin.mailRules.pause",
  "kin.mailRules.remove",
  "kin.media.issueUrl",
  "kin.messages.markRead",
  "kin.messages.react",
  "kin.messages.retry",
  "kin.messages.send",
  "kin.open.subscribe",
  "kin.org.get",
  "kin.orgs.list",
  "kin.people.linkDevice",
  "kin.people.list",
  "kin.people.listDevices",
  "kin.people.profiles",
  "kin.people.revokeDevice",
  "kin.people.setGithubLogin",
  "kin.people.updateProfile",
  // Set aside: the service makes a member's hold their own, seen and lifted by them alone.
  "kin.pulse.aside",
  "kin.pulse.handle",
  "kin.pulse.read",
  "kin.pulse.subscribe",
  // Only their own topics: `KinPushTopics.settledOf` reads the caller's rows and no one else's.
  "kin.push.desktopNotices",
  "kin.push.reconcile",
  "kin.push.registerDevice",
  "kin.push.unregisterDevice",
  "kin.push.watch",
  "kin.refreshes.subscribe",
  "kin.scheduled.delete",
  "kin.scheduled.edit",
  "kin.scheduled.get",
  "kin.scheduled.list",
  "kin.scheduled.pause",
  "kin.scheduled.resume",
  "kin.scheduled.runNow",
  // Whoever runs a chat's scope moves it; the service refuses anyone else.
  "kin.scopes.transfer",
  "kin.search",
  // Each person shapes only their own space; what it reads is refused at its lists.
  "kin.spaces.cancelAction",
  "kin.spaces.change",
  "kin.spaces.childMutate",
  "kin.spaces.childRows",
  "kin.spaces.confirmAction",
  "kin.spaces.list",
  "kin.spaces.proposeAction",
  "kin.spaces.rows",
  "kin.spaces.setBar",
  "kin.spaces.shape",
  "kin.spaces.subscribe",
  "kin.tasksKeys.issue",
  "kin.tasksKeys.list",
  "kin.tasksKeys.revoke",
  "kin.triggers.getTimeZone",
  // A figure in a chat the member reads; edits run only on their own Confirm of what they saw.
  "kin.ui.cancel",
  "kin.ui.confirm",
  "kin.ui.propose",
  "kin.ui.subscribe",
  // A tap on a page the member sees; the server checks they may see it.
  "kin.visuals.outside.load",
  "kin.widgets.act",
  "kin.work.assign",
  "kin.work.changeChatPromise",
  "kin.work.chatPromises",
  "kin.work.create",
  // The light CRM's: the gate lets a person through, and `ownerClients.ts` decides the rest.
  "kin.work.createContact",
  // Deals': the gate lets a person through, and `deals.ts` decides the rest (Clients on, `crmSees`).
  "kin.work.createDeal",
  "kin.work.createParty",
  // Both writes of `ownerClients.createParty` and `deals.createIn`, each deciding as alone.
  "kin.work.createPartyWithDeal",
  "kin.work.createProject",
  "kin.work.dates",
  "kin.work.deal",
  "kin.work.dealStages",
  "kin.work.dealStep",
  "kin.work.deals",
  "kin.work.defineList",
  "kin.work.discuss",
  "kin.work.get",
  "kin.work.handBack",
  "kin.work.handOver",
  "kin.work.history",
  "kin.work.linkAdd",
  "kin.work.linkRemove",
  "kin.work.list",
  "kin.work.lists",
  "kin.work.logTouch",
  "kin.work.looked",
  "kin.work.money",
  "kin.work.moveDeal",
  "kin.work.nudge",
  "kin.work.parties",
  "kin.work.party",
  "kin.work.project",
  "kin.work.projectNote",
  "kin.work.projectPeople",
  "kin.work.projects",
  "kin.work.removeTouch",
  "kin.work.setDealStages",
  "kin.work.subscribe",
  "kin.work.summary",
  "kin.work.tickStep",
  "kin.work.update",
  "kin.work.updateContact",
  "kin.work.updateDeal",
  "kin.work.updateList",
  "kin.work.updateParty",
  "kin.work.updateProject",
];

const accessLayer = KinIdentity.layer.pipe(
  Layer.provide(
    Layer.succeed(KinIdentityConfig, {
      orgName: "Tidewater Freight",
      ownerHandle: "rhea",
      ownerDisplayName: "Rhea",
    }),
  ),
  Layer.provide(Repository.layer),
  Layer.provideMerge(layerKinAuthTest("kin-rpc-access-")),
);
it.layer(accessLayer)("KIN_RPC_ACCESS", (it) => {
  it.effect(
    "checks the current level per call: both owners can use every method and teammates only their own",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const identity = yield* KinIdentity;
        yield* pairSession(session("kin-default-owner").sessionId);
        yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('ravi', ${orgId}, 'ravi', 'Ravi', '2026-11-15T00:00:00.000Z', 'co_owner'),
            ('meera', ${orgId}, 'meera', 'Meera', '2026-11-15T00:00:00.000Z', 'member')`;
        yield* sql`INSERT INTO kin_session_bindings (session_id, org_id, person_id, bound_at)
          VALUES ('ravi', ${orgId}, 'ravi', 0), ('meera', ${orgId}, 'meera', 0)`;
        const devSessions = ["reusable-dev-token", "reusable-dev-token-child"].map((subject) => ({
          ...session(subject),
          scopes: AuthAdministrativeClientScopes,
        }));
        for (const dev of devSessions) {
          yield* sql`INSERT INTO kin_auth_paired_sessions (session_id, via, created_at)
            VALUES (${dev.sessionId}, 'reusable-dev-token', 0)`;
          assert.deepStrictEqual(yield* identity.resolve(dev), [identity.owner]);
        }
        // The gate reads only the identity and the database.
        const services = Option.some(
          Context.make(KinIdentity, identity).pipe(
            Context.add(SqlClient.SqlClient, sql),
          ) as unknown as Context.Context<Services>,
        );
        const allowed = (person: string, method: string) =>
          admits(session(person), services, kinRpcAccess(method)).pipe(
            Effect.as(true),
            Effect.catchTags({ EnvironmentAuthorizationError: () => Effect.succeed(false) }),
          );
        const methods = KinRpcs.map((rpc) => rpc._tag).toSorted();
        const table = { owner: [] as string[], coOwner: [] as string[], member: [] as string[] };
        for (const method of methods) {
          if (yield* allowed("kin-default-owner", method)) table.owner.push(method);
          if (yield* allowed("ravi", method)) table.coOwner.push(method);
          if (yield* allowed("meera", method)) table.member.push(method);
        }
        assert.deepStrictEqual(table.owner, methods);
        // A method that names a handover: the owner level always, a teammate once handed it.
        const defaults = "kin.agents.defaults";
        assert.strictEqual(kinRpcAccess(defaults), "handover:agents");
        assert.isTrue(yield* allowed("ravi", defaults));
        assert.isFalse(yield* allowed("meera", defaults));
        yield* sql`INSERT INTO kin_handovers (org_id, person_id, thing, given_by, given_at)
          VALUES (${orgId}, 'meera', 'agents', 'kin-default-owner', 0)`;
        assert.isTrue(yield* allowed("meera", defaults));
        yield* sql`DELETE FROM kin_handovers WHERE person_id = 'meera'`;
        // Recording money in takes the books: seeing Money alone records nothing.
        for (const method of ["kin.work.recordPayment", "kin.work.voidPayment"]) {
          assert.strictEqual(kinRpcAccess(method), "handover:books", method);
          assert.isFalse(yield* allowed("meera", method), method);
        }
        yield* sql`UPDATE kin_people SET sees_money = 1 WHERE person_id = 'meera'`;
        assert.isFalse(yield* allowed("meera", "kin.work.recordPayment"));
        yield* sql`INSERT INTO kin_handovers (org_id, person_id, thing, given_by, given_at)
          VALUES (${orgId}, 'meera', 'books', 'kin-default-owner', 0)`;
        for (const method of ["kin.work.recordPayment", "kin.work.voidPayment"])
          assert.isTrue(yield* allowed("meera", method), method);
        assert.isFalse(yield* allowed("meera", "kin.work.issue"));
        yield* sql`DELETE FROM kin_handovers WHERE person_id = 'meera'`;
        yield* sql`UPDATE kin_people SET sees_money = 0 WHERE person_id = 'meera'`;
        {
          const daily = "kin.host.cacheDaily";
          assert.include(table.owner, daily);
          assert.notInclude(table.member, daily);
          assert.strictEqual(yield* allowed("stranger", daily), false);
          assert.strictEqual(
            Reflect.get(CLIENT_GUARDED_RPC_SCOPES, daily),
            AuthDiagnosticsReadScope,
          );
          for (const scope of [AuthKinTasksScope, AuthKinChatScope]) {
            assert.strictEqual(
              (yield* authorizeRpc([scope], daily, {}).pipe(Effect.exit))._tag,
              "Failure",
            );
          }
          yield* authorizeRpc([AuthDiagnosticsReadScope], daily, {});
        }
        const companyRows = [
          "kin.app.builds",
          "kin.work.setCompanyProfile",
          "kin.goals.save",
          "kin.host.status",
        ] as const;
        const ownerLevelRows = [
          "kin.taskCard.cancel",
          "kin.taskCard.steer",
          "kin.memory.readRules",
          "kin.memory.saveRules",
          "kin.work.exportLink",
          "kin.host.cacheDaily",
          "kin.refreshes.announce",
          "kin.work.statementApply",
          "kin.work.statementUndo",
          "kin.work.statementSelect",
          "kin.work.statementRows",
        ] as const;
        const unpairedApiSession = {
          ...session("unpaired-api"),
          method: "bearer-access-token" as const,
          scopes: AuthAdministrativeClientScopes,
        };
        for (const method of [...ownerLevelRows, ...companyRows]) {
          yield* authorizeRpc(unpairedApiSession.scopes, method, {});
          assert.isTrue(
            yield* Effect.isFailure(admits(unpairedApiSession, services, kinRpcAccess(method))),
            method,
          );
          for (const dev of devSessions) {
            // The paired development credential already reaches the base role gate as the owner.
            // Standing rules still have a separate service-layer provenance check.
            yield* authorizeRpc(dev.scopes, method, {});
            yield* admits(dev, services, "org_owner");
            yield* admits(dev, services, kinRpcAccess(method));
          }
          for (const scopes of [[], [AuthKinTasksScope]]) {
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
              kinRpcAccess(method) !==
                (method.startsWith("kin.memory.") ? "handover:agents" : "owner_level") ||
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
          KIN_READ_RPCS.has("kin.connections.mineCalendar"),
          "Calendar token rotation needs the existing writer transaction.",
        );
        for (const method of [
          "kin.work.undoCreditPayment",
          "kin.work.unapplyCredit",
          "kin.work.draftCreditNote",
        ] as const) {
          assert.strictEqual(kinRpcAccess(method), "owner_level");
          assert.strictEqual(CLIENT_GUARDED_RPC_SCOPES[method], AuthKinChatScope);
        }
        for (const method of [
          "kin.bankSenders.list",
          "kin.bankSenders.add",
          "kin.bankSenders.remove",
          "kin.bankSenders.approve",
          "kin.bankSenders.decline",
          "kin.billSenders.list",
          "kin.billSenders.approve",
          "kin.billSenders.decline",
          "kin.billSenders.remove",
          "kin.billSenders.add",
          "kin.billSenders.readSince",
        ]) {
          assert.include(table.owner, method);
          assert.include(table.coOwner, method);
          assert.notInclude(table.member, method);
          assert.isFalse(yield* allowed("agent:finance", method));
          assert.strictEqual(Reflect.get(CLIENT_GUARDED_RPC_SCOPES, method), AuthKinChatScope);
        }
        for (const method of [
          "kin.mailRules.create",
          "kin.mailRules.setLimit",
          "kin.mailRules.update",
          "kin.mailRules.preview",
          "kin.mailRules.runNow",
        ] as const) {
          assert.include(table.coOwner, method);
          assert.notInclude(table.member, method);
          assert.strictEqual(kinRpcAccess(method), "owner_level");
          assert.strictEqual(CLIENT_GUARDED_RPC_SCOPES[method], AuthKinChatScope);
        }
        // Anyone lists, pauses and removes the rules they made, even after losing the mailbox;
        // resuming one or reading its mail needs a mailbox. The service keeps each to their own.
        const ownRules = [
          "kin.mailRules.list",
          "kin.mailRules.pause",
          "kin.mailRules.remove",
        ] as const;
        const mailboxRules = ["kin.mailRules.resume", "kin.mailRules.history"] as const;
        for (const method of ownRules) {
          assert.include(table.member, method);
          assert.strictEqual(kinRpcAccess(method), "person");
          assert.strictEqual(CLIENT_GUARDED_RPC_SCOPES[method], AuthKinChatScope);
        }
        for (const method of mailboxRules) {
          assert.include(table.coOwner, method);
          assert.notInclude(table.member, method);
          assert.strictEqual(kinRpcAccess(method), "handover:mailbox");
          assert.strictEqual(CLIENT_GUARDED_RPC_SCOPES[method], AuthKinChatScope);
        }
        yield* sql`INSERT INTO kin_handovers (org_id, person_id, thing, scope, given_by, given_at)
          VALUES (${orgId}, 'meera', 'mailbox', 'any-mailbox', 'kin-default-owner', 0)`;
        for (const method of [...ownRules, ...mailboxRules])
          assert.isTrue(yield* allowed("meera", method), method);
        assert.isFalse(yield* allowed("meera", "kin.mailRules.setLimit"));
        yield* sql`DELETE FROM kin_handovers WHERE person_id = 'meera'`;
        for (const method of ownRules) assert.isTrue(yield* allowed("meera", method), method);
        for (const method of mailboxRules) assert.isFalse(yield* allowed("meera", method), method);
        for (const method of [
          "kin.chat.pins",
          "kin.chat.pin",
          "kin.chat.unpin",
          "kin.messages.retry",
        ] as const) {
          assert.strictEqual(kinRpcAccess(method), "person");
          assert.strictEqual(CLIENT_GUARDED_RPC_SCOPES[method], AuthKinChatScope);
        }
        assert.strictEqual(KIN_RPC_AGGREGATES["kin.mailRules.setLimit"], "kin-connections");
        // Files and doc labels: owner level or a Files holder; no API key without a person,
        // no tasks key, no plain teammate reaches them. Document templates stay owner level.
        const filesHandover = [
          "kin.files.emptyTrash",
          "kin.files.setAudience",
          "kin.files.label",
          "kin.files.check",
        ] as const;
        const docsHandover = ["kin.docs.label"] as const;
        const docsOwnerOnly = [
          "kin.docs.recipes",
          "kin.docs.render",
          "kin.docs.undoRecipe",
          "kin.docs.clearRecipeLabel",
          "kin.docs.labelRecipe",
          "kin.docs.setDefaultRecipe",
          "kin.docs.startWhatWeSell",
        ] as const;
        for (const method of [...filesHandover, ...docsHandover]) {
          assert.strictEqual(kinRpcAccess(method), "handover:files");
          assert.strictEqual(CLIENT_GUARDED_RPC_SCOPES[method], AuthKinChatScope);
          assert.include(table.owner, method);
          assert.include(table.coOwner, method);
          assert.notInclude(table.member, method);
          assert.isFalse(yield* allowed("stranger", method));
          assert.isFalse(yield* allowed("agent:finance", method));
          assert.isTrue(
            yield* Effect.isFailure(admits(unpairedApiSession, services, kinRpcAccess(method))),
            method,
          );
          for (const scopes of [[], [AuthKinTasksScope]])
            assert.strictEqual(
              (yield* authorizeRpc(scopes, method, {}).pipe(Effect.exit))._tag,
              "Failure",
              method,
            );
        }
        yield* sql`INSERT INTO kin_handovers (org_id, person_id, thing, given_by, given_at)
          VALUES (${orgId}, 'meera', 'files', 'kin-default-owner', 0)`;
        for (const method of [...filesHandover, ...docsHandover])
          assert.isTrue(yield* allowed("meera", method), method);
        for (const method of docsOwnerOnly) {
          assert.strictEqual(kinRpcAccess(method), "owner_level");
          assert.isFalse(yield* allowed("meera", method), method);
        }
        assert.isFalse(yield* allowed("meera", "kin.work.cash"));
        yield* sql`DELETE FROM kin_handovers WHERE person_id = 'meera'`;
        const filesMethods = methods.filter((method) => method.startsWith("kin.files."));
        assert.lengthOf(filesMethods, 20);
        for (const method of filesMethods) {
          assert.strictEqual(Reflect.get(CLIENT_GUARDED_RPC_SCOPES, method), AuthKinChatScope);
          assert.strictEqual(
            KIN_RPC_AGGREGATES[method as keyof typeof KIN_RPC_AGGREGATES],
            "kin-files",
          );
          assert.strictEqual(
            (yield* authorizeRpc([AuthKinTasksScope], method, {}).pipe(Effect.exit))._tag,
            "Failure",
            method,
          );
        }
        assert.deepStrictEqual(
          filesMethods.filter((method) => !filesHandover.includes(method as never)),
          MEMBER.filter((method) => method.startsWith("kin.files.")),
        );
        // Bills become the company's expenses: the owner level's, never a member's.
        const bills = methods.filter((method) => method.startsWith("kin.bills."));
        assert.lengthOf(bills, 7);
        assert.include(bills, "kin.bills.keepEntered");
        assert.propertyVal(CLIENT_GUARDED_RPC_SCOPES, "kin.bills.keepEntered", AuthKinChatScope);
        assert.deepStrictEqual(
          bills.filter((method) => !table.coOwner.includes(method) || MEMBER.includes(method)),
          [],
        );
        assert.strictEqual(kinRpcAccess("kin.app.requirement"), "person");
        yield* sql`INSERT INTO kin_handovers (org_id, person_id, thing, given_by, given_at)
          VALUES (${orgId}, 'meera', 'company', 'kin-default-owner', 0)`;
        for (const method of companyRows) {
          assert.isTrue(yield* allowed("meera", method), method);
          assert.notInclude(table.member, method);
        }
        for (const method of [
          "kin.work.cash",
          "kin.work.exportLink",
          "kin.shell.set",
          "kin.host.backUpNow",
          "kin.handovers.give",
        ]) {
          assert.isFalse(yield* allowed("meera", method), method);
        }
        yield* sql`DELETE FROM kin_handovers WHERE person_id = 'meera'`;
        assert.include(table.coOwner, "kin.app.builds");
        assert.notInclude(table.member, "kin.app.builds");
        assert.isFalse(yield* allowed("meera", "kin.app.builds"));
        assert.include(table.coOwner, "kin.work.answerCountryCard");
        assert.notInclude(table.member, "kin.work.answerCountryCard");
        // Every method is in the table, so a new one can't slip past the gate unlisted.
        assert.deepStrictEqual(
          methods.filter((method) => kinRpcAccess(method) === undefined),
          [],
        );

        // Kinds are stored data: a demotion holds from the very next call, a promotion likewise.
        yield* sql`UPDATE kin_people SET access = 'member' WHERE person_id = 'ravi'`;
        assert.isFalse(yield* allowed("ravi", "kin.work.recordPayment"));
        // Sending a mail with one's own edits is a Confirm: whoever may confirm, as they stand now.
        // Keeping them on the card unsent is for the same people.
        assert.isFalse(yield* allowed("ravi", "kin.connections.sendEdited"));
        assert.isFalse(yield* allowed("ravi", "kin.connections.saveEdited"));
        // The service checks the direction of a mailbox move.
        assert.isFalse(yield* allowed("ravi", "kin.connections.moveMailbox"));
        yield* sql`UPDATE kin_people SET access = 'co_owner' WHERE person_id = 'meera'`;
        assert.isTrue(yield* allowed("meera", "kin.work.recordPayment"));
        assert.isTrue(yield* allowed("meera", "kin.connections.sendEdited"));
        assert.isTrue(yield* allowed("meera", "kin.connections.saveEdited"));
        assert.isTrue(yield* allowed("meera", "kin.connections.moveMailbox"));
        yield* sql`INSERT INTO kin_handovers (org_id, person_id, thing, given_by, given_at)
          VALUES (${orgId}, 'ravi', 'connections', 'kin-default-owner', 1)`;
        for (const method of [
          "kin.connections.list",
          "kin.connections.update",
          "kin.connections.moveMailbox",
          "kin.github.repos.set",
        ])
          assert.isTrue(yield* allowed("ravi", method), method);
        for (const method of [
          "kin.connections.calls",
          "kin.mailRules.create",
          "kin.mailRules.preview",
          "kin.connections.setKey",
          "kin.connections.setSignInClient",
          "kin.connections.sendEdited",
          "kin.github.connect.start",
        ])
          assert.isFalse(yield* allowed("ravi", method), method);
        yield* sql`DELETE FROM kin_handovers WHERE org_id = ${orgId} AND person_id = 'ravi' AND thing = 'connections'`;
        // Someone the org doesn't know is refused, not admitted as a member of nothing.
        assert.isFalse(yield* allowed("stranger", "kin.work.recordPayment"));
        // Team memory is the owner's call: a co-owner (now Meera) may set it, a member never.
        assert.isTrue(yield* allowed("meera", "kin.memory.setTeamMemory"));
        assert.isFalse(yield* allowed("ravi", "kin.memory.setTeamMemory"));
        // Who may not message whom is set by owners and co-owners alone.
        for (const method of ["kin.reach.list", "kin.reach.set"]) {
          assert.isTrue(yield* allowed("meera", method));
          assert.isFalse(yield* allowed("ravi", method));
          assert.isFalse(yield* allowed("stranger", method));
        }
        // Letting Kin set the webhook of an App it didn't make, and Check again, go as Disconnect does.
        for (const method of [
          "kin.github.app.disconnect",
          "kin.github.app.hook.allow",
          "kin.github.app.look",
        ]) {
          assert.isTrue(yield* allowed("kin-default-owner", method));
          assert.isTrue(yield* allowed("meera", method));
          assert.isFalse(yield* allowed("ravi", method));
          assert.isFalse(yield* allowed("stranger", method));
        }

        // Kin's computer: owners can read and act, plain teammates can do neither.
        for (const method of [
          "kin.host.status",
          "kin.host.freeSpace",
          "kin.host.backUpNow",
          "kin.host.retry",
          "kin.host.restartHandled",
        ]) {
          assert.isTrue(yield* allowed("kin-default-owner", method));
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
          )(new KinChatError({ reason: "invalid_state", message })).pipe(
            Effect.flip,
            Effect.map((error) => error.message),
          );
        const named = countryFirstMessage("Jamie McKay");
        assert.deepStrictEqual(
          [
            yield* said("kin-default-owner", named),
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

it.effect("a coding agent key reaches no RPC: every method T3 and Kin serve refuses it", () =>
  Effect.gen(function* () {
    const admitted: Array<string> = [];
    for (const method of WsRpcGroup.requests.keys()) {
      // A payload that doesn't decode is refused too: only a clean pass counts as reached.
      const result = yield* Effect.suspend(() =>
        authorizeRpc([AuthKinTasksScope], method, {}),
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
      (yield* authorizeRpc([AuthKinTasksScope], "kin.bills.keepEntered", entered).pipe(Effect.exit))
        ._tag,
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
      ["kin.spaces.proposeAction", action],
      ["kin.spaces.confirmAction", { ...action, opId: "ship-1", expectedPayloadHash: "seal" }],
      ["kin.spaces.cancelAction", { orgId, opId: "ship-1" }],
    ] as const) {
      yield* authorizeRpc([AuthKinChatScope], method, payload);
      assert.strictEqual(
        (yield* authorizeRpc([AuthKinTasksScope], method, payload).pipe(Effect.exit))._tag,
        "Failure",
      );
    }
    assert.isAbove(WsRpcGroup.requests.size, KinRpcs.length);
    assert.deepStrictEqual(admitted, []);
  }),
);

it.effect(
  "a search for chat messages needs kin:chat: a key or a session without it is refused",
  () =>
    Effect.gen(function* () {
      const input = { orgId, text: "zebra budget", messages: true };
      const reached = (scopes: Parameters<typeof authorizeRpc>[0]) =>
        authorizeRpc(scopes, "kin.search", input).pipe(
          Effect.exit,
          Effect.map((exit) => exit._tag),
        );
      assert.strictEqual(yield* reached([AuthKinTasksScope]), "Failure");
      assert.strictEqual(yield* reached([AuthOrchestrationOperateScope]), "Failure");
      assert.strictEqual(yield* reached([AuthKinChatScope]), "Success");
    }),
);

const socketGroupWithFiles = servedWsRpcGroup;

it.effect("the served socket preserves scope middleware and defers only Kin payload decoding", () =>
  Effect.gen(function* () {
    const wire = yield* socketGroupWithFiles;
    const raw = [...wire.requests.values()]
      .filter((rpc) => (rpc.payloadSchema as Schema.Top) === Schema.Unknown)
      .map((rpc) => rpc._tag);
    assert.deepStrictEqual(raw.toSorted(), KinRpcs.map((rpc) => rpc._tag).toSorted());
    const missingScope = raw.filter(
      (tag) => !wire.requests.get(tag)?.middlewares.has(RpcScopeAuthorization),
    );
    assert.strictEqual(
      missingScope.length,
      0,
      `served Kin RPCs missing scope authorization (first: ${missingScope[0]})`,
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
        (rpc) => rpc._tag === "kin.host.cacheDaily" || rpc._tag === "kin.refreshes.announce",
      ),
    );
    const exits = yield* Queue.unbounded<Exit.Exit<unknown, unknown>>();
    const reached = Effect.fail(
      new KinChatError({ reason: "invalid_state", message: "Handler reached" }),
    );
    const server = yield* RpcServer.makeNoSerialization(restricted, {
      onFromServer: (response) =>
        response._tag === "Exit" ? Queue.offer(exits, response.exit) : Effect.void,
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          restricted.toLayer({
            "kin.host.cacheDaily": () => reached,
            "kin.refreshes.announce": () => reached,
          }),
          rpcAuthorizationLayer(session("ravi").scopes),
          makeRpcInstrumentationLayer({ userAgent: undefined, surface: undefined }),
        ),
      ),
    );

    const failures: Record<string, unknown> = {};
    const methods = ["kin.host.cacheDaily", "kin.refreshes.announce"] as const;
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
      "kin.host.cacheDaily": rpcAuthorizationError(AuthDiagnosticsReadScope),
      "kin.refreshes.announce": rpcAuthorizationError(AuthOrchestrationOperateScope),
    });
  }),
);
