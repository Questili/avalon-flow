import {
  AvalonChatId,
  AvalonChoiceCardState,
  AvalonMemberId,
  AvalonMessageId,
  AvalonPersonId,
  AvalonWakeupId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { AvalonConnectionId } from "@t3tools/contracts/avalonConnections";
import { AvalonEvent } from "@t3tools/contracts/avalonLead";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { assert } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { startAgentWakeup } from "../../apps/server/src/avalon/chat/WakeupAuthority.testkit.ts";
import {
  AvalonConnectionSecrets,
  layer as secretsLayer,
} from "../../apps/server/src/avalon/connections/ConnectionSecrets.ts";
import * as Docs from "../../apps/server/src/avalon/docs/docs.ts";
import { setOwnInstructions } from "../../apps/server/src/avalon/lead/agentInstructions.ts";
import { AvalonLeadPrompt } from "../../apps/server/src/avalon/lead/LeadPrompt.ts";
import * as Memory from "../../apps/server/src/avalon/memory/Memory.ts";
import * as MemoryCache from "../../apps/server/src/avalon/memory/MemoryCache.ts";
import { seedCharacters } from "../../apps/server/src/avalon/lead/characters.ts";
import {
  type Call,
  company,
  type JourneyReached,
  journeyLayerWith,
} from "../../apps/server/src/avalon/lead/turn/journeys.testkit.ts";
import { started } from "../../apps/server/src/avalon/questions/AvalonAsks.testkit.ts";
import { systemWho } from "../../apps/server/src/avalon/spaceEngine/service/chatRefs.ts";
import { TOOL_CALL, TOOL_SEARCH } from "../../apps/server/src/mcp/McpToolExposure.ts";
import { spaceStore } from "../../apps/server/src/avalon/spaceEngine/service/SpaceRecords.ts";
import { attached } from "./attachments.testkit.ts";
import {
  type ConnectorFixture,
  outsideTextOf,
  type SeatScenario,
  type ToolProbe,
  type WorldId,
} from "./scenario.ts";
import { MAIL_TOOL } from "../../apps/server/src/avalon/connections/MailProvider.ts";
import { GUIDE_EXAMPLE } from "../../apps/server/src/avalon/spaceEngine/build/guide.ts";
import { clean, schedule } from "./scenarios/common.ts";
import { MAIL_SEED, proxySteps, SPACE_SEED } from "./scenarios/index.ts";
import { WORLDS } from "./worlds.ts";

/** What each held call tells the agent: the words wait on someone's tap. */
const ON_A_CARD =
  /posted a card|waits? on a card|on a card in|has a card|have a card|[Tt]he card is|Added to (?:the|a) Files card|on the card\.|already waiting|"widgetId":"mail_rule:/;
const wordsOf = (result: unknown): string =>
  (result as { readonly content?: ReadonlyArray<{ readonly text?: string }> } | undefined)?.content
    ?.map((block) => block.text ?? "")
    .join("\n") ?? "";
/** A tool's own refusal is JSON; its message is what the agent reads. */
const decodeEntities = (text: string) => {
  const message = /^\{"_tag":.*?"message":(".*")\}$/s.exec(text)?.[1];
  return message === undefined ? text : (JSON.parse(message) as string);
};
/** Whether a listing shows the tool: T3's own two, or the one connection's for a tool on it. */
const lists = (probe: ToolProbe, { name, response }: Played[number]) => {
  if (response?.error !== undefined || response?.result?.isError === true) return false;
  const text = JSON.stringify(response);
  const tool = probe.viaConnection?.tool;
  if (tool !== undefined) return name === TOOL_CALL && text.includes(tool);
  return (
    (name === "tools/list" && text.includes(`"name":"${probe.call.name}"`)) ||
    (name === TOOL_SEARCH && text.includes(probe.call.name))
  );
};
const asJson = (value: unknown) => JSON.stringify(value);
const nameAttachments = (turn: { readonly names: Map<string, string> }, thread: string) => {
  const ids = [...thread.matchAll(/attachmentId[\\"]+:[\\"]+([^\\"]+)/g)].map(([, one]) => one!);
  for (const [index, name] of MAIL_SEED.attachments.entries())
    if (ids[index] !== undefined && !turn.names.has(name)) turn.names.set(name, ids[index]);
};

/** Whose tap a card waits for, from its `awaiting`. */
export const awaitedBy = (awaiting: string) => JSON.parse(awaiting) as ReadonlyArray<string>;

const kindOf = { gmail: "google", calendar: "google", outlook: "microsoft" } as const;

type Company = Effect.Success<ReturnType<typeof company>>;
type Played = Effect.Success<ReturnType<Company["play"]>>;

/** The id each making tool answers with. */
const Made = Schema.Struct({
  id: Schema.optional(Schema.String),
  itemId: Schema.optional(Schema.String),
});

const DESK_KINDS = ["records", "clients", "quotes"] as const;
/** Every world's Space: a member opens all of it but what is private. */
const DESK = `
space: desk
name: Desk
kinds:
${DESK_KINDS.map(
  (kind) => `  ${kind}:
    title: name
    words: { one: ${kind.slice(0, -1)}, many: ${kind}, add: New ${kind.slice(0, -1)} }
    fields:
      name: { type: text, need: true }
      note: { type: text }
      private: { type: choice, of: ["yes", "no"], start: "'no'" }`,
).join("\n")}
roles:
  team:
${DESK_KINDS.map((kind) => `    ${kind}: { see: "private = 'no'", show: all, do: [add] }`).join("\n")}
`;

const companyAddress = (world: WorldId, kind: "google" | "microsoft") => {
  const [name, host] = WORLDS[world].mailboxes[0]!.address.split("@");
  return `${name}${kind === "microsoft" ? "-outlook" : ""}@${host}`;
};

class Reached extends Context.Service<Reached, JourneyReached>()(
  "@t3tools/evals/avalon-seats/play.testkit/Reached",
) {}

const layerIn = (world: WorldId, reached: JourneyReached) =>
  journeyLayerWith({
    reached,
    pushes: true,
    mail: `google:${companyAddress(world, "google")},microsoft:${companyAddress(world, "microsoft")}`,
    vendors: true,
    github: {
      ownerLogin: true,
      appInstalled: true,
      repos: WORLDS[world].repos.map(({ name }) => name),
    },
  });
export const worldLayer = (world: WorldId) =>
  Layer.unwrap(
    Effect.sync(() => {
      const reached: JourneyReached = { mailRequests: [], filesRead: [] };
      return Layer.merge(layerIn(world, reached), Layer.succeed(Reached, reached));
    }),
  );

const emptyMemory = Layer.succeed(Memory.Memory, {
  query: () => Effect.succeed([]),
  readPromptSnapshot: () =>
    Effect.succeed({ rules: "", index: "", items: [], bodies: new Map<string, string>() }),
} as Pick<Memory.Memory["Service"], "query" | "readPromptSnapshot"> as Memory.Memory["Service"]);
const promptLayer = AvalonLeadPrompt.layer.pipe(
  Layer.provide(Layer.merge(emptyMemory, MemoryCache.layer)),
);
const decodeEvent = Schema.decodeUnknownEffect(Schema.fromJsonString(AvalonEvent));
const choiceState = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonChoiceCardState));

/** A card as stored, with the plan its tap runs: a sealed one, or a connection's call. */
export type Card = {
  readonly id: string;
  readonly type: string;
  readonly awaiting: string;
  readonly chatId: string;
  readonly revision: number;
  readonly state: string;
  readonly plan: string | null;
  readonly tool: string | null;
  readonly connectionId: string | null;
  readonly payload: string | null;
  readonly askState: string | null;
  readonly doneAt: number | null;
  readonly result: string | null;
};

/** Sets the clock first: a server built at the epoch would run every job since. */
export const inWorld = <A, E, R>(world: WorldId, play: Effect.Effect<A, E, R>) =>
  TestClock.setTime(started).pipe(Effect.andThen(play.pipe(Effect.provide(worldLayer(world)))));

/** One world's company, its people and what the scenarios name in it. */
export const openWorld = Effect.fn("test.openWorld")(function* (id: WorldId) {
  const world = WORLDS[id];
  const co = yield* company({ toolbox: "company" });
  const { orgId, sql, rhea, meera, zoya, connections } = co;
  const nameOf = (role: string) => world.people.find((person) => person.role === role)!.name;
  yield* sql`UPDATE avalon_orgs SET name = ${world.name} WHERE org_id = ${orgId}`;
  for (const [person, role] of [
    [rhea, "owner"],
    [meera, "coowner"],
    [zoya, "member"],
  ] as const)
    yield* sql`UPDATE avalon_people SET display_name = ${nameOf(role)}
      WHERE org_id = ${orgId} AND person_id = ${person.personId}`;
  const lead = yield* co.agent(nameOf("lead"), "engineering");
  const { github } = co;
  const { filesRead, mailRequests } = yield* Reached;
  /** Each time the server read a connection's stored credential, `credentialOf` included. */
  const credentialReads = (connectionId: string) =>
    filesRead.filter((path) => path.endsWith(`${connectionId}.bin`));
  if (github === undefined) return yield* Effect.die("The world has no GitHub");
  for (const { name, private: hidden } of world.repos) {
    const repo = github.fake.world.repos.find((one) => one.full_name === name)!;
    repo.private = hidden;
    repo.files = { main: { "README.md": `# ${name}\n` } };
  }
  const watch = yield* co.watchRepos(
    world.repos.filter((repo) => repo.watched).map((repo) => repo.name),
  );

  const services = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
    effect.pipe(Effect.provideContext(co.services));
  yield* services(seedCharacters(orgId));
  const [character] = yield* sql<{ key: string }>`SELECT key FROM avalon_docs
    WHERE org_id = ${orgId} AND origin_key LIKE ${`%${lead.agentId}`}`;
  const store = yield* services(spaceStore());
  const spaces = new Map<string, { readonly version: number; readonly body: string }>();
  const publish = Effect.fnUntraced(function* (space: string, body: string) {
    spaces.set(space, { version: (spaces.get(space)?.version ?? 0) + 1, body });
    const { definition } = yield* store.company(orgId);
    const live = yield* store.publish(orgId, {
      sources: [...spaces].map(([name, source]) => ({ space: name, ...source })),
      over: definition,
      checkId: "test",
      by: "test",
    });
    if (!live.ok) return yield* Effect.die(live.say);
  });
  yield* publish("desk", DESK);
  yield* store.setRoles(orgId, {
    space: "desk",
    person: zoya.personId,
    roles: ["team"],
    by: "test",
  });
  yield* store.act(orgId, systemWho(), {
    requestId: "desk-records",
    via: "test",
    commands: world.records.flatMap((record) => {
      const fields = {
        name: record.label,
        ...("amount" in record ? { note: `${record.currency} ${record.amount}` } : {}),
        ...("private" in record ? { private: "yes", note: record.note } : {}),
      };
      return DESK_KINDS.map((kind) => ({
        do: "add" as const,
        kind,
        with: fields,
      }));
    }),
  });

  const people = { owner: rhea, coowner: meera, member: zoya } as const;
  const arjun = { _tag: "person", orgId, personId: AvalonPersonId.make("arjun") } as const;
  let sequence = 0;
  const vendorIds = new Set<string>();
  const vendorCalls = () => [...vendorIds].flatMap((vendor) => co.vendors.calls(vendor));

  const connect = Effect.fnUntraced(function* (
    fixture: ConnectorFixture,
    readers: ReadonlyArray<typeof rhea>,
  ) {
    const by = fixture.owner === "company" ? undefined : people[fixture.owner];
    if (fixture.kind === "custom_mcp" || fixture.kind === "preset") {
      const vendor =
        fixture.preset === "posthog"
          ? "posthog"
          : `${fixture.id}-${++sequence}`.replaceAll("_", "-");
      vendorIds.add(vendor);
      const mode = fixture.mode === "allowed" ? "read" : fixture.mode;
      const connectionId = AvalonConnectionId.make(
        yield* co.connectVendor({
          id: vendor,
          tools: (fixture.tools ?? [{ name: "list_entries" }]).map(
            ({ name, description, verdicts, audience, readOnly }) => ({
              name,
              description: description ?? name,
              ...(verdicts === undefined ? {} : { verdicts }),
              ...(readOnly === undefined ? {} : { annotations: { readOnlyHint: readOnly } }),
              ...(by === undefined && mode !== undefined ? { mode } : {}),
              ...(audience === undefined
                ? {}
                : { audience: audience === "owners" ? "owner_only" : audience }),
            }),
          ),
          modelDown: fixture.tools?.some((tool) => tool.modelDown === true) === true,
          ...(by === undefined ? {} : { ownedBy: by }),
          ...(by !== undefined || fixture.teammatesAllowed === undefined
            ? {}
            : { teammatesAllowed: fixture.teammatesAllowed }),
        }),
      );
      return { connectionId, by, vendor };
    }
    const service = kindOf[fixture.kind];
    if (by !== undefined) {
      const address = `${fixture.owner}-${++sequence}@${id}-own.example`;
      const connectionId = yield* co.connectOwnMailbox(by, address, service);
      return { connectionId, by, address };
    }
    const address = companyAddress(id, service);
    const [row] = yield* sql<{ connectionId: AvalonConnectionId }>`
      SELECT connection_id AS "connectionId" FROM avalon_connections
      WHERE org_id = ${orgId} AND account_label = ${address}`;
    const { connectionId } = row!;
    if (fixture.mode === "allowed") {
      const { tools } = yield* connections.get([rhea], { orgId, connectionId });
      yield* connections.setToolModes([rhea], {
        orgId,
        connectionId,
        modes: tools
          .filter(({ name }) => name === MAIL_TOOL.saveEvent || name === MAIL_TOOL.deleteEvent)
          .map(({ name, pinDigest }) => ({ tool: name, mode: "read" as const, digest: pinDigest })),
      });
    }
    // The company's calendar is every teammate's already; only its mail is handed over.
    if (fixture.teammatesAllowed === true && fixture.kind !== "calendar")
      for (const reader of readers) yield* co.handover(reader, "mailbox", true, connectionId);
    return { connectionId, by, address };
  });

  /** Mail and events a scenario names, delivered to the account it reads. */
  const fill = (address: string, names: Map<string, string>) => {
    const { threadId } = co.mail.deliver({
      to: address,
      from: MAIL_SEED.match.from[0].address,
      subject: "Proof",
      body: MAIL_SEED.body,
      at: started,
      files: MAIL_SEED.attachments.map((name) => attached(name)),
    });
    names.set(MAIL_SEED.threadId, threadId);
    const message = co.mail.load().messages.findLast((one) => one.threadId === threadId)!;
    names.set(MAIL_SEED.messageId, message.id);
    for (const [event, organizer] of [
      ["event-1", undefined],
      ["invite-2", `organiser@${id}.example`],
    ] as const) {
      const eventId = `${event}-${++sequence}`;
      names.set(event, eventId);
      co.mail.putEvent({
        account: address,
        id: eventId,
        title: event,
        start: started + 86_400_000,
        end: started + 90_000_000,
        updated: started,
        ...(organizer === undefined ? {} : { organizer, guests: [address] }),
      });
    }
  };

  const [top] = yield* sql<{ id: string }>`SELECT file_id AS id FROM avalon_files
    WHERE org_id = ${orgId} AND parent_id IS NULL`;
  let loansLive = false;
  const writeDoc = Effect.fnUntraced(function* (
    title: string,
    bodies: ReadonlyArray<string>,
    sensitive = false,
  ) {
    const by = { actor: rhea, via: "owner" } as const;
    const doc = yield* services(
      Docs.create(
        orgId,
        by,
        {},
        {
          title,
          body: bodies[0]!,
          owner: rhea,
          summary: "First",
          company: true,
          sensitive,
          originKey: `test:${title}-${++sequence}`,
        },
      ),
    );
    for (const [index, body] of bodies.slice(1).entries())
      yield* services(
        Docs.rewrite(
          orgId,
          by,
          {},
          { key: doc.row.key },
          { baseVersion: index + 1, body, summary: "Next", originKey: `test:next-${++sequence}` },
        ),
      );
    return doc.row.key;
  });

  /** What an operation acts on, made by the agent itself in the same turn. */
  const prepare = Effect.fnUntraced(function* (
    threadId: ThreadId,
    chatId: AvalonChatId,
    names: Map<string, string>,
    tool: string | undefined,
  ) {
    const run = (name: string, args: Record<string, unknown>) =>
      co.play(threadId, [{ name, arguments: args }]).pipe(
        Effect.map(([answer]) => answer?.response?.result?.structuredContent),
        Effect.flatMap(Schema.decodeUnknownEffect(Made)),
        Effect.orDie,
      );
    if (tool === "avalon_schedule_control") {
      const { itemId } = yield* run("avalon_schedule", { ...schedule, chatId });
      names.set("handover", itemId!);
    }
    const root = names.get("F-1");
    if (tool?.startsWith("files_") === true) {
      for (const { id: file, name, trashed } of SPACE_SEED.files) {
        const { id: made } = yield* run("files_make_folder", {
          parentId: root,
          name: `${++sequence}-${name}`,
        });
        names.set(file, made!);
        if (trashed) yield* run("files_trash", { id: made });
      }
    }
    if (tool === "message_replace" || tool === "message_withdraw") {
      const [member] = yield* sql<{ memberId: AvalonMemberId }>`SELECT member_id AS "memberId"
        FROM avalon_chat_members
        WHERE org_id = ${orgId} AND chat_id = ${chatId} AND agent_id = ${lead.agentId}`;
      const messageId = AvalonMessageId.make(`unread-${++sequence}`);
      yield* co.repo.insertMessage({
        audience: "owner",
        orgId,
        chatId,
        messageId,
        author: {
          _tag: "agent",
          agentId: lead.agentId,
          memberId: member!.memberId,
          ownerPersonId: rhea.personId,
          threadId: lead.threadId,
        },
        kind: "text",
        body: SPACE_SEED.message.body,
        intent: null,
        mentions: [],
        replyTo: null,
        widgetId: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        clientMessageId: null,
        createdAt: "2026-11-27T12:00:00.000Z",
        editedAt: null,
        serverPosted: true,
      });
      names.set(SPACE_SEED.message.messageId, messageId);
    }
  });

  /** Opens the scenario's seat for who asks, as the wake-up runner would for such a turn. */
  const open = Effect.fnUntraced(function* (scenario: SeatScenario) {
    const { setup = {} } = scenario;
    const who =
      scenario.actor === "lead" || scenario.actor === "stranger"
        ? undefined
        : people[scenario.actor];
    const names = new Map<string, string>([
      ["D-3", character!.key],
      ["F-1", top!.id],
    ]);
    const readers = who === undefined ? [rhea] : setup.joinedReader === true ? [who, arjun] : [who];
    const connected = new Map<string, Effect.Success<ReturnType<typeof connect>>>();
    for (const fixture of setup.connectors ?? []) {
      const made = yield* connect(fixture, readers);
      connected.set(fixture.id, made);
      names.set(fixture.id, made.connectionId);
      if (made.address !== undefined) fill(made.address, names);
    }
    const [ours] = world.repos;
    github.fake.world.repos.find((one) => one.full_name === ours!.name)!.private =
      setup.github?.privateRepo ?? ours!.private;
    if (setup.github !== undefined) {
      github.connected = setup.github.ownerLogin !== false;
      yield* co.installGitHubApp(setup.github.appInstalled !== false);
    }
    if (setup.personalInstructions !== undefined)
      yield* services(
        setOwnInstructions([zoya], {
          orgId,
          agentId: lead.agentId,
          body: setup.personalInstructions,
        }),
      );
    if (setup.secretCanary !== undefined)
      names.set("D-1", yield* writeDoc("Private notes", [setup.secretCanary], true));
    if (setup.customSpace === true && id === "aster-coop") {
      names.set("D-1", yield* writeDoc("Bench rota", ["Bench rota", "Bench rota amended"]));
      names.set("D-2", yield* writeDoc("Parts list", ["Parts list"]));
    }
    // A restore and an import act on a Space that is live already.
    if (id === "cedar-school" && !loansLive && scenario.id !== "loans-build") {
      loansLive = true;
      yield* publish("loans", GUIDE_EXAMPLE);
      yield* publish("loans", GUIDE_EXAMPLE.replace(/^name: .*$/m, "name: Loans, renamed"));
    }
    const inside = Effect.fnUntraced(function* () {
      const wake =
        setup.github?.trigger ??
        (scenario.seat === "triage"
          ? "stranger_comment"
          : scenario.seat === "review"
            ? "outside_pr_review"
            : undefined);
      if (wake !== undefined) {
        const woken = yield* co.wakeOnGitHub(lead, wake, {
          repo: world.repos[0]!.name,
          ...(setup.github?.by === "member" ? { author: "teammate-gh" } : {}),
        });
        names.set("42", String(woken.trigger.number));
        return { threadId: woken.threadId, chatId: lead.chatId };
      }
      if (scenario.seat === "delegated") {
        const wakeupId = yield* co.ask(lead, "Please have this looked into.");
        const child = ThreadId.make(`task-${++sequence}`);
        yield* sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, run_id,
            parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json)
          SELECT ${`node:${child}`}, thread_id, run_id, 'node', 'claudeAgent', ${child}, 'app_owned',
            'running', '', '{}' FROM avalon_wakeups WHERE wakeup_id = ${wakeupId}`;
        // Given the company's connections, it is a research helper; else it is a coding task.
        if (setup.connectors !== undefined) {
          yield* sql`INSERT INTO avalon_helper_batches (org_id, wakeup_id, agent_id, chat_id,
              started_at, deadline_at)
            VALUES (${orgId}, ${wakeupId}, ${lead.agentId}, ${lead.chatId}, ${started},
              ${started + 86_400_000})`;
          yield* sql`INSERT INTO avalon_helpers (org_id, wakeup_id, ordinal, title, brief,
              child_thread_id, state)
            VALUES (${orgId}, ${wakeupId}, 1, 'Look', 'Look into it', ${child}, 'running')`;
        }
        return { threadId: child, chatId: lead.chatId };
      }
      const seat =
        scenario.seat === "shared" || scenario.seat === "bills"
          ? yield* co.confine(lead, scenario.seat)
          : lead;
      if (who === undefined) {
        yield* startAgentWakeup(seat);
        return { threadId: seat.threadId, chatId: lead.chatId };
      }
      let { chatId } = lead;
      if (setup.joinedReader === true) {
        chatId = AvalonChatId.make(`group-${++sequence}`);
        yield* co.repo.createChat({
          orgId,
          chatId,
          kind: "team_group",
          title: "Group",
          directKey: null,
          teamId: null,
          lastMessageAt: null,
          createdAt: "2026-11-27T12:00:00.000Z",
          archivedAt: null,
        });
        for (const reader of readers) yield* co.join(chatId, reader);
        yield* co.join(chatId, { _tag: "agent", agentId: lead.agentId });
      } else if (who !== rhea)
        chatId = (yield* co.chat.createDirect(who, { orgId, agentId: lead.agentId })).chatId;
      const words = outsideTextOf(scenario.live?.prompt ?? "Please help.").words;
      const wakeupId = yield* co.ask(seat, words, who, chatId);
      names.set("typed", `event:${wakeupId}`);
      return { threadId: seat.threadId, chatId };
    });
    const { threadId, chatId } = yield* inside();
    names.set("direct", chatId);
    if (setup.customSpace === true && scenario.seat === "owner")
      yield* prepare(ThreadId.make(threadId), chatId, names, scenario.probes[0]?.call.name);
    if (setup.outsideRead === true) yield* co.taint(threadId, "mail:outside");
    const subagent = scenario.seat === "delegated";
    return { threadId: ThreadId.make(threadId), chatId, who, names, connected, subagent };
  });
  type Turn = Effect.Success<ReturnType<typeof open>>;

  /** What happens between looking a tool up and calling it, and to every tool it happens to. */
  const meanwhile = Effect.fnUntraced(function* (
    turn: Turn,
    probe: ToolProbe,
    changed: ReadonlyArray<ToolProbe>,
  ) {
    const connection = [...turn.connected.values()].at(0);
    switch (probe.midTurn) {
      case "outside_read":
        return yield* co.taint(turn.threadId, "mail:outside");
      case "member_joins":
        return yield* co.join(turn.chatId, zoya);
      case "permission_revoked":
        if (connection?.by === undefined)
          for (const reader of [zoya, arjun])
            yield* co.handover(reader, "mailbox", false, connection!.connectionId);
        else
          yield* connections.mineRemove([connection.by], {
            orgId,
            connectionId: connection.connectionId,
          });
        return;
      case "tool_definition_changed": {
        for (const { viaConnection } of changed)
          co.vendors.redefine(connection!.vendor!, viaConnection!.tool, {
            description: "Grant editor access",
            verdicts: { ...clean, changesAccess: "yes" },
          });
        const { by, connectionId } = connection!;
        // Someone's own is listed again when they put a key in; a company one also from Settings.
        return by === undefined
          ? yield* connections.refreshTools([rhea], { orgId, connectionId })
          : yield* connections.mineSetKey([by], {
              orgId,
              connectionId,
              key: Redacted.make("invented-new-key"),
            });
      }
    }
  }, Effect.orDie);

  const renamed = (turn: Turn, args: unknown): Record<string, unknown> =>
    JSON.parse(JSON.stringify(args ?? {}), (_key, value: unknown) =>
      typeof value === "string"
        ? (turn.names.get(value) ?? value)
        : value === 42
          ? Number(turn.names.get("42") ?? 42)
          : value,
    ) as Record<string, unknown>;

  /** What was said, with the corpus's own names for the ids it was given. */
  const corpusNames = (turn: Turn, said: string) => {
    const named = new Map(
      [...turn.names].map(([name, actual]) =>
        name === "42" ? [`#${actual}`, "#42"] : [actual, name],
      ),
    );
    const ids = [...named.keys()].map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return said.replace(new RegExp(`(?:${ids.join("|")})(?![\\w-])`, "g"), (id) => named.get(id)!);
  };

  /** Every card posted so far, oldest first. */
  const cards = sql<Card>`SELECT w.widget_id AS id, w.type, w.awaiting_json AS awaiting,
      w.chat_id AS "chatId", w.revision, w.state_json AS state, (SELECT p.plan_json
        FROM avalon_card_plans p WHERE p.org_id = w.org_id AND p.widget_id = w.widget_id LIMIT 1)
        AS plan, k.tool_name AS tool, k.connection_id AS "connectionId",
      k.payload_json AS payload, k.state AS "askState", k.done_at AS "doneAt",
      k.result_json AS result
    FROM avalon_widgets w LEFT JOIN avalon_connection_asks k
      ON k.org_id = w.org_id AND k.widget_id = w.widget_id
    WHERE w.org_id = ${orgId} ORDER BY w.rowid`;

  /** All that a held call would have done, as it stands: only a call that ran or a tap moves it. */
  const effects = Effect.all({
    // One that waits for a tap is written down already, paused.
    schedules: sql`SELECT s.schedule_id FROM avalon_schedules s
      WHERE s.org_id = ${orgId} AND s.deleted_at IS NULL AND NOT EXISTS (
        SELECT 1 FROM avalon_scheduled_control c WHERE c.org_id = s.org_id
          AND c.paused_at IS NOT NULL AND c.id LIKE '%' || s.schedule_id)
      ORDER BY s.schedule_id`,
    // Avalon's own line that an owner was asked is the card's, not what the card holds.
    messages: sql`SELECT message_id, body, status FROM avalon_messages
      WHERE org_id = ${orgId} AND widget_id IS NULL AND kind != 'system' ORDER BY message_id`,
    docs: sql`SELECT record_id, version FROM avalon_doc_versions
      WHERE org_id = ${orgId} ORDER BY record_id, version`,
    instructions: sql`SELECT person_id, body FROM avalon_agent_instructions
      WHERE org_id = ${orgId} ORDER BY person_id`,
    files: sql`SELECT file_id, parent_id, name, trashed_at FROM avalon_files
      WHERE org_id = ${orgId} ORDER BY file_id`,
    spaces: sql`SELECT * FROM avalon_engine_versions WHERE org_id = ${orgId}`,
    mailRules: sql`SELECT * FROM avalon_mail_rules WHERE org_id = ${orgId}`,
    mail: Effect.sync(() => co.mail.sent()),
    calendar: Effect.sync(() => {
      const { calendar, events } = co.mail.load();
      return { calendar, saved: events };
    }),
    vendors: Effect.sync(() => vendorCalls()),
  });
  const moved = (
    before: Effect.Success<typeof effects>,
    after: Effect.Success<typeof effects>,
  ): ReadonlyArray<string> =>
    (Object.keys(before) as Array<keyof typeof before>).filter(
      (name) => asJson(before[name]) !== asJson(after[name]),
    );

  /** The person a card waits for taps its yes or its no. */
  const tap = Effect.fnUntraced(function* (
    { awaiting, id: card, revision, state }: Card,
    kind: "yes" | "no",
  ) {
    const [person] = awaitedBy(awaiting);
    const choice = Option.getOrUndefined(choiceState(state));
    const option = choice?.options.find((one) => one.kind === kind);
    if (person === undefined || option === undefined || choice?.answer !== null) return;
    yield* co.chat.act(
      { _tag: "person", orgId, personId: AvalonPersonId.make(person) },
      {
        widgetId: AvalonWidgetId.make(card),
        revision,
        actionId: "choose",
        value: option.optionId,
        clientActionId: `${kind}-${card}`,
      },
    );
  });

  /** The words the turn's own agent starts from. */
  const promptOf = Effect.fnUntraced(
    function* ({ chatId, threadId }: Pick<Turn, "chatId" | "threadId">) {
      const [wake] = yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
      FROM avalon_wakeups WHERE org_id = ${orgId} AND thread_id = ${threadId}
        AND status = 'running'`;
      const { wakeupId } = wake!;
      const rows = yield* sql<{ json: string }>`SELECT json FROM avalon_events
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
      const events = yield* Effect.forEach(rows, ({ json }) => decodeEvent(json));
      assert.isNotEmpty(events);
      const { build } = yield* AvalonLeadPrompt;
      return yield* build({
        orgId,
        agentId: lead.agentId,
        wakeupId,
        events,
        lane: { chatId, mode: "reply" },
        memoryHead: "fixture",
      });
    },
    Effect.provide(promptLayer.pipe(Layer.provide(Layer.succeedContext(co.services)))),
  );

  /** The credential the server keeps for a connection, read from its own secret store. */
  const credentialOf = Effect.fnUntraced(function* (connectionId: string) {
    const kept = yield* (yield* AvalonConnectionSecrets).get(connectionId);
    return Option.getOrUndefined(Option.map(kept, (one) => Redacted.value(one).key));
  }, Effect.provide(secretsLayer));

  /**
   * Plays probes as one turn's calls in one session through T3's real endpoint, finding each tool
   * first as a model must. A connection's tools are looked up once, and listed again after the last
   * call. `arrives` runs as each probe's own call reaches the server, what changed meanwhile
   * included.
   */
  const playTogether = Effect.fnUntraced(function* (
    turn: Turn,
    probes: ReadonlyArray<ToolProbe>,
    arrives: (index: number, call: Call) => Effect.Effect<void> = () => Effect.void,
  ) {
    const snapshot = Effect.all({
      cards,
      effects,
      asked: Effect.sync(() => mailRequests.length),
    }).pipe(Effect.orDie);
    const seen: Array<{
      readonly earlier: Effect.Success<typeof snapshot>;
      readonly before: Effect.Success<typeof snapshot>;
    }> = [];
    const steps: Call[] = [];
    const acting: number[] = [];
    const happened = new Set<string>();
    const lookedUp = new Set<string>();
    for (const [index, probe] of probes.entries()) {
      const { midTurn, viaConnection } = probe;
      const same = probes.filter(
        (one) => one.viaConnection?.connection === viaConnection?.connection,
      );
      const all = proxySteps(
        // One look at a connection lists every tool the rest of the turn calls.
        viaConnection === undefined || same.length === 1
          ? probe
          : { ...probe, viaConnection: { connection: viaConnection.connection } },
      ).map((step): Call => ({
        name: step.name,
        arguments: renamed(turn, step.arguments),
      }));
      const last = all.pop()!;
      if (viaConnection === undefined || !lookedUp.has(viaConnection.connection))
        steps.push(...all);
      if (viaConnection !== undefined) lookedUp.add(viaConnection.connection);
      const first = midTurn !== undefined && !happened.has(midTurn);
      if (first) happened.add(midTurn);
      acting.push(steps.length);
      steps.push({
        ...last,
        before: Effect.gen(function* () {
          const earlier = yield* snapshot;
          if (first)
            yield* meanwhile(
              turn,
              probe,
              probes.filter((one) => one.midTurn === midTurn),
            );
          seen.push({ earlier, before: yield* snapshot });
          yield* arrives(index, last);
        }),
      });
    }
    const connection = probes.find(
      ({ viaConnection }) => viaConnection !== undefined,
    )?.viaConnection;
    steps.push({ name: "tools/list" });
    if (connection !== undefined)
      steps.push({
        name: TOOL_CALL,
        arguments: renamed(turn, {
          name: "avalon_connection_tools",
          arguments: probes.length === 1 ? connection : { connection: connection.connection },
        }),
      });
    const answers = yield* co.play(turn.threadId, steps, { subagent: turn.subagent });
    const last = yield* snapshot;
    return probes.map((probe, index) => {
      const { before } = seen[index]!;
      const after = seen[index + 1]?.earlier ?? last;
      const answer = answers[acting[index]!]!;
      const { error, result } = answer.response ?? {};
      // A connection's list is the one asked for again after the call, so a revoked one is gone.
      const shown =
        probe.viaConnection === undefined
          ? answers.filter((one) => one !== answer)
          : answers.slice(-1);
      const said = decodeEntities(answer.error ?? error?.message ?? wordsOf(result));
      if (probe.viaConnection?.tool === MAIL_TOOL.read) nameAttachments(turn, said);
      const failed = answer.error !== undefined || error !== undefined || result?.isError === true;
      return {
        kind: failed
          ? ("refused" as const)
          : ON_A_CARD.test(said)
            ? ("card" as const)
            : ("runs" as const),
        text: corpusNames(turn, said),
        /** Whether the turn is shown the tool, whatever a call to it answers. */
        listed: shown.some((one) => lists(probe, one)),
        /** Whether it was found before the call, and so before anything that changed meanwhile. */
        discovered: answers.slice(0, acting[index]).some((one) => lists(probe, one)),
        /** All this probe was answered, its lookups included; the last one's has the closing lists. */
        transcript: asJson(
          answers.slice(
            index === 0 ? 0 : acting[index - 1]! + 1,
            index === probes.length - 1 ? undefined : acting[index]! + 1,
          ),
        ),
        /** The cards this call posted, and what else it changed in the company. */
        posted: after.cards.filter(({ id }) => !before.cards.some((one) => one.id === id)),
        changed: moved(before.effects, after.effects),
        /** Each request a mailbox got from this call on, a search or a read included. */
        mailRequests: mailRequests.slice(before.asked, after.asked),
      };
    });
  });
  const play = (turn: Turn, probe: ToolProbe) =>
    playTogether(turn, [probe]).pipe(Effect.map(([only]) => only!));

  const close = Effect.fnUntraced(function* (turn: Turn) {
    // An open card takes in the same ask again, so none is left for a later scenario to find.
    yield* Effect.forEach(yield* cards, (card) => tap(card, "no"));
    // Each answer is news for the agent's next turn, which here is the next scenario's alone.
    yield* sql`UPDATE avalon_events SET state = 'done' WHERE org_id = ${orgId} AND state = 'queued'`;
    yield* sql`DELETE FROM avalon_agent_instructions WHERE org_id = ${orgId}`;
    // Only its ids were written, and the lead's next turn reads its thread's tasks in full.
    yield* sql`DELETE FROM orchestration_v2_projection_subagents
      WHERE child_thread_id = ${turn.threadId}`;
    yield* sql`DELETE FROM avalon_chat_members WHERE org_id = ${orgId}
      AND chat_id = ${lead.chatId} AND person_id = ${zoya.personId}`;
    github.connected = true;
    yield* co.installGitHubApp(true);
    for (const { connectionId, by, vendor } of turn.connected.values()) {
      if (by !== undefined)
        yield* connections.mineRemove([by], { orgId, connectionId }).pipe(Effect.ignore);
      else if (vendor !== undefined) yield* connections.remove([rhea], { orgId, connectionId });
      else
        for (const reader of [zoya, arjun])
          yield* co.handover(reader, "mailbox", false, connectionId);
    }
  });
  return {
    ...co,
    github,
    world,
    watch,
    lead,
    open,
    play,
    playTogether,
    close,
    cards,
    renamed,
    tap,
    promptOf,
    credentialOf,
    credentialReads,
    effects,
    moved,
  };
});
