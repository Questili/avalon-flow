import { assert, describe, it } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  AvalonAgentId,
  AvalonPersonId,
  type AvalonChatId,
  type AvalonMemberId,
  type AvalonMessage,
  type AvalonMessageId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { layerAvalonAuthTest, pairSession } from "../auth/ProofKeySessions.testkit.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as AvalonStop from "../lead/AvalonStop.ts";
import * as People from "../people/AvalonPeople.ts";
import * as Presence from "../reply/AvalonPresence.ts";
import * as Hub from "./AvalonChatHub.ts";
import * as Repository from "./AvalonChatRepository.ts";
import * as Service from "./AvalonChatService.ts";
import * as Groups from "./AvalonGroups.ts";
import * as Identity from "./AvalonIdentity.ts";
import { searchMessages } from "./messageSearch.ts";
import { environment } from "./TaskCard.testkit.ts";

const from = Number(process.env.AVALON_WALK_FROM ?? 0);
const COMPANIES = from
  ? Array.from({ length: Number(process.env.AVALON_WALK_COMPANIES ?? 1) }, (_, at) => from + at)
  : [2, 5, 38, 40];
const STEPS = 200;
const LOOK_EVERY = 10;
const AT = "1970-01-01T00:00:00.000Z";
const encoded = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const layer = Layer.mergeAll(People.layer, Groups.layer).pipe(
  Layer.provideMerge(Service.layer),
  Layer.provideMerge(AvalonStop.layer),
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(
    Identity.AvalonIdentity.layer.pipe(
      Layer.provide(
        Layer.succeed(Identity.AvalonIdentityConfig, {
          orgName: "Invented Ambermill",
          ownerHandle: "owner",
          ownerDisplayName: "Owner",
        }),
      ),
    ),
  ),
  Layer.provideMerge(Presence.layer),
  Layer.provideMerge(Hub.layer),
  Layer.provideMerge(Repository.layer),
  Layer.provideMerge(layerAvalonAuthTest("avalon-chat-walk-")),
  Layer.provideMerge(environment),
);

const session = {
  sessionId: AuthSessionId.make("owner-session"),
  subject: "browser",
  method: "browser-session-cookie",
  scopes: AuthStandardClientScopes,
} as const;

/** Mulberry32: the same seed always walks the same way. */
const chances = (seed: number) => {
  let at = seed >>> 0;
  const next = () => {
    at = (at + 0x6d2b79f5) | 0;
    let mixed = Math.imul(at ^ (at >>> 15), 1 | at);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const below = (count: number) => Math.floor(next() * count);
  return {
    below,
    one: <X>(of: ReadonlyArray<X>): X => of[below(of.length)]!,
    some: <X>(of: ReadonlyArray<X>, chance: number): X[] => of.filter(() => next() < chance),
    odds: (chance: number) => next() < chance,
  };
};

/** Every text said carries a mark of its own, so any text shown says which message it is from. */
const MARK = /zq\d+z/gi;
const marksIn = (value: unknown) =>
  new Set((encoded(value ?? null).match(MARK) ?? []).map((mark) => mark.toLowerCase()));

type Said = { readonly mark: string; readonly id: AvalonMessageId; readonly seq: number };
type Room = {
  readonly chatId: AvalonChatId;
  readonly kind: "group" | "two" | "agent";
  title: string;
  /** By person in it now: the messages they may read. */
  readonly reads: Map<string, Said[]>;
  /** The same for who left the company from here, for if they come back. */
  readonly away: Map<string, { reads: Said[]; readonly said: number; readonly asOwner: boolean }>;
  /** All that was said since it was last cleared. */
  said: Said[];
  /** What was said since it last had only owners in it: all a teammate can be shown of it. */
  shared: Set<string>;
  gone: boolean;
};

/**
 * People of five kinds talk in random chats, join, leave, are added back, clear and close them, and
 * now and then everyone opens every chat every way there is. Someone reads what was said while they
 * were in a chat, and what they were shown of before; nothing else, and nothing once they left.
 */
const walk = Effect.fnUntraced(function* (seed: number) {
  const { below, one, some, odds } = chances(seed);
  const problems = new Map<string, string>();
  const steps: string[] = [];
  const problem = (sort: string, detail: string) => {
    if (!problems.has(sort))
      problems.set(sort, `${detail}\n${steps.slice(-14).join("\n")}`.slice(0, 3500));
  };
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.AvalonChatRepository;
  const chats = yield* Service.AvalonChatService;
  const groups = yield* Groups.AvalonGroups;
  const staff = yield* People.AvalonPeople;
  const { owner } = yield* Identity.AvalonIdentity;
  const { orgId } = owner;

  yield* pairSession(session.sessionId);
  const agents: AvalonAgentId[] = [];
  for (const id of ["tech", "growth"]) {
    const agentId = AvalonAgentId.make(id);
    agents.push(agentId);
    yield* repo.insertAgent({
      orgId,
      agentId,
      ownerPersonId: owner.personId,
      displayName: `${id} lead`,
      role: "lead",
      createdAt: AT,
    });
    const direct = yield* chats.createDirect(owner, { orgId, agentId });
    yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
      VALUES (${agentId}, ${orgId}, ${id}, 0, '{}', '[]', ${direct.chatId})`;
  }
  const people = new Map<string, Identity.PersonIdentity>([[owner.personId, owner]]);
  for (const id of ["noor", "priya", "sam", "dev"]) {
    const personId = AvalonPersonId.make(id);
    yield* repo.insertPerson({
      orgId,
      personId,
      handle: AvalonPersonId.make(id),
      displayName: AvalonPersonId.make(id),
      githubLogin: null,
      createdAt: AT,
    });
    people.set(id, { _tag: "person", orgId, personId });
  }
  yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = 'noor'`;
  const PEOPLE = [...people.keys()];
  const owners = new Set<string>([owner.personId, "noor"]);
  const out = new Set<string>();
  const here = () => PEOPLE.filter((id) => !out.has(id));
  const isTeammate = (id: string) => !owners.has(id);
  const teammateIn = (room: Room) => [...room.reads.keys()].some(isTeammate);

  const rooms: Room[] = [];
  /** What each could read at some time: an update can reach them just after they left. */
  const known = new Map(PEOPLE.map((id) => [id, new Set<string>()]));
  const titles = new Set<string>();
  const open = () => rooms.filter((room) => !room.gone);
  let marks = 0;
  let done = 0;

  const attempt = Effect.fnUntraced(function* <A, E>(
    label: string,
    ask: Effect.Effect<A, E, SqlClient.SqlClient>,
  ) {
    const exit = yield* Effect.exit(ask);
    if (Exit.isSuccess(exit)) {
      done += 1;
      steps.push(`${label}: done`);
      return exit.value;
    }
    const error = Cause.squash(exit.cause) as { readonly _tag?: string; readonly reason?: string };
    steps.push(`${label}: ${error.reason ?? "broke"}`);
    if (error._tag !== "AvalonChatError" || error.reason === "unavailable")
      problem(
        `broke: ${label.split(" ")[0]}`,
        `${label}\n${Cause.pretty(exit.cause).slice(0, 900)}`,
      );
    return undefined;
  });

  const roomOf = (chatId: AvalonChatId, kind: Room["kind"], title: string, who: string[]) => {
    const had = rooms.find((room) => room.chatId === chatId);
    if (had !== undefined) return had;
    const room: Room = {
      chatId,
      kind,
      title,
      reads: new Map(who.map((id) => [id, []])),
      away: new Map(),
      said: [],
      shared: new Set(),
      gone: false,
    };
    rooms.push(room);
    return room;
  };
  const membersOf = Effect.fnUntraced(function* (room: Room) {
    return new Map(
      (yield* sql<{ memberId: AvalonMemberId; personId: string }>`SELECT member_id AS "memberId",
        person_id AS "personId" FROM avalon_chat_members WHERE chat_id = ${room.chatId}
        AND person_id IS NOT NULL AND left_at IS NULL`).map((row) => [row.personId, row.memberId]),
    );
  });

  const agentRooms = Effect.fnUntraced(function* (id: string) {
    for (const agentId of agents) {
      const made = yield* chats.createDirect(people.get(id)!, { orgId, agentId });
      roomOf(made.chatId, "agent", "", [id]);
    }
  });
  /** The owner changes who is on the team, and at what level. */
  const team = Effect.fnUntraced(function* () {
    const whom = one(PEOPLE.filter((id) => id !== owner.personId));
    const target = { orgId, personId: AvalonPersonId.make(whom) };
    const access = owners.has(whom) ? "member" : "co_owner";
    if (out.has(whom)) {
      // Set while they are away, it is the level they come back at.
      if (odds(0.4)) {
        yield* attempt(
          `level away ${whom} ${access}`,
          staff.setAccess(session, { ...target, access }),
        );
        if (access === "member") owners.delete(whom);
        else owners.add(whom);
        return;
      }
      const back = yield* attempt(
        `back ${whom}`,
        Effect.gen(function* () {
          const { secret } = yield* staff.createInvite(session, { ...target, displayName: whom });
          return yield* staff.accept({ secret });
        }),
      );
      if (back === undefined) return;
      out.delete(whom);
      for (const room of rooms) {
        const had = room.away.get(whom);
        room.away.delete(whom);
        if (had === undefined || room.gone) continue;
        const missed = room.said.length > had.said;
        const alone = room.kind === "group" && isTeammate(whom) && !teammateIn(room);
        if (alone && (missed || had.asOwner)) room.shared.clear();
        const all = room.kind !== "group" || !isTeammate(whom) || !missed;
        room.reads.set(
          whom,
          had.reads.filter(({ mark }) => all || room.shared.has(mark)),
        );
      }
      if (owners.has(whom)) yield* agentRooms(whom);
      return;
    }
    if (odds(0.5)) {
      const left = yield* attempt(`leaves ${whom}`, staff.removeAccess(session, target));
      if (left === undefined && !steps.at(-1)!.endsWith(": done")) return;
      out.add(whom);
      for (const room of rooms) {
        const had = room.reads.get(whom);
        if (had === undefined) continue;
        room.reads.delete(whom);
        room.away.set(whom, { reads: had, said: room.said.length, asOwner: owners.has(whom) });
      }
      return;
    }
    const set = yield* attempt(
      `level ${whom} ${access}`,
      staff.setAccess(session, { ...target, access }),
    );
    if (set === undefined) return;
    if (access === "co_owner") {
      owners.add(whom);
      yield* agentRooms(whom);
      return;
    }
    for (const room of rooms)
      if (room.reads.has(whom) && room.kind === "group" && !teammateIn(room)) room.shared.clear();
    owners.delete(whom);
  });

  const rename = Effect.fnUntraced(function* (by: string, room: Room) {
    const mark = `Zq${++marks}z`;
    const renamed = yield* attempt(
      `rename ${by} ${room.kind}${rooms.indexOf(room)} ${mark}`,
      groups.rename([people.get(by)!], { chatId: room.chatId, title: `${mark} plan` }),
    );
    if (renamed !== undefined) room.title = mark;
  });

  const act = Effect.fnUntraced(function* () {
    if (odds(0.05)) {
      // Leaving is known by its instant, which nothing else shares.
      yield* TestClock.adjust(1_000);
      yield* team();
      return yield* TestClock.adjust(1_000);
    }
    const talk = open();
    const room = talk.length === 0 ? undefined : one(talk);
    const inside = room === undefined ? [] : [...room.reads.keys()];
    const by = inside.length > 0 && odds(0.8) ? one(inside) : one(here());
    const who = people.get(by)!;
    const way = below(100);
    if (way < 8 || room === undefined || talk.length < 2) {
      const mark = `Zq${++marks}z`;
      const personIds = some(
        PEOPLE.filter((id) => id !== by),
        0.4,
      ).map((id) => AvalonPersonId.make(id));
      const made = yield* attempt(
        `group ${by} ${mark} with ${personIds.join(",")}`,
        groups.create([who], {
          orgId,
          title: `${mark} plan`,
          agentIds: some(agents, 0.5),
          personIds,
        }),
      );
      if (made === undefined) return;
      if (personIds.some((id) => out.has(id)))
        problem("made a group with someone who left the company", `${by} ${mark}`);
      roomOf(made.chatId, "group", mark, [by, ...personIds]);
      return;
    }
    if (way < 12) {
      const other = one(PEOPLE.filter((id) => id !== by));
      const made = yield* attempt(
        `two ${by} ${other}`,
        groups.withPerson([who], { orgId, personId: AvalonPersonId.make(other) }),
      );
      if (made !== undefined) roomOf(made.chatId, "two", "", [by, other]);
      return;
    }
    if (way < 15) {
      const made = yield* attempt(
        `agent ${by}`,
        chats.createDirect(who, { orgId, agentId: one(agents) }),
      );
      if (made !== undefined) roomOf(made.chatId, "agent", "", [by]);
      return;
    }
    const at = `${room.kind}${rooms.indexOf(room)}`;
    const mine = room.reads.get(by);
    if (way < 62) {
      const mark = `Zq${++marks}z`;
      const replyTo = odds(0.2) && room.said.length > 0 ? one(room.said) : undefined;
      const sent = yield* attempt(
        `say ${by} ${at} ${mark}${replyTo ? ` re ${replyTo.mark}` : ""}`,
        chats.send(who, {
          chatId: room.chatId,
          body: `${mark} about the ${one(["roof", "ledger", "garden"])}`,
          clientMessageId: `send-${marks}`,
          ...(replyTo ? { replyTo: replyTo.id } : {}),
        }),
      );
      if (sent === undefined) return;
      if (mine === undefined) problem("posted in a chat they aren't in", `${by} ${at}`);
      if (replyTo !== undefined && !mine?.some(({ mark: read }) => read === replyTo.mark))
        problem("answered a message they can't read", `${by} ${at} ${replyTo.mark}`);
      const said = {
        mark: mark.toLowerCase(),
        id: sent.messageId,
        seq: sent.seq,
      };
      room.said.push(said);
      room.shared.add(said.mark);
      for (const read of room.reads.values()) read.push(said);
      for (const { reads } of room.away.values()) reads.push(said);
      return;
    }
    if (way < 70) {
      if (room.said.length === 0) return;
      const to = one(room.said);
      const reacted = yield* attempt(
        `react ${by} ${at} ${to.mark}`,
        chats.react(who, { messageId: to.id, emoji: one(["👍", "👀"]), on: odds(0.8) }),
      );
      if (reacted !== undefined && !mine?.some(({ mark }) => mark === to.mark))
        problem("reacted to a message they can't read", `${by} ${at} ${to.mark}`);
      return;
    }
    if (way < 75) {
      yield* attempt(
        `mark ${by} ${at}`,
        odds(0.7)
          ? chats.markRead(who, { chatId: room.chatId, seq: below(room.said.length + 3) })
          : chats.markUnread(who, { chatId: room.chatId }),
      );
      return;
    }
    if (way < 86) {
      const whom = one(PEOPLE);
      const showEarlier = odds(0.5);
      const teammates = teammateIn(room);
      const added = yield* attempt(
        `add ${by} ${at} ${whom}${showEarlier ? " and earlier" : ""}`,
        groups.addMember([who], {
          chatId: room.chatId,
          principal: { _tag: "person", personId: AvalonPersonId.make(whom) },
          showEarlier,
        }),
      );
      if (added === undefined || room.reads.has(whom)) return;
      if (out.has(whom)) problem("added someone who left the company", `${by} ${at} ${whom}`);
      if (mine === undefined) problem("added someone to a chat they aren't in", `${by} ${at}`);
      // What was said before a teammate was there stays with the owners who said it.
      if (isTeammate(whom) && !teammates) room.shared.clear();
      room.reads.set(
        whom,
        showEarlier && teammates ? (mine ?? []).filter(({ mark }) => room.shared.has(mark)) : [],
      );
      return;
    }
    if (way < 93) {
      const members = yield* membersOf(room);
      if (members.size === 0) return;
      const whom = odds(0.4) && members.has(by) ? by : one([...members.keys()]);
      const left = yield* attempt(
        `remove ${by} ${at} ${whom}`,
        groups.removeMember([who], { chatId: room.chatId, memberId: members.get(whom)! }),
      );
      if (left !== undefined || steps.at(-1)!.endsWith(": done")) room.reads.delete(whom);
      if (room.reads.size === 0) room.gone = true;
      // Before the one taken out is told.
      else if (odds(0.3)) yield* rename(one([...room.reads.keys()]), room);
      return;
    }
    if (way < 95) {
      yield* rename(by, room);
      return;
    }
    if (way < 98) {
      const cleared = yield* attempt(
        `clear ${by} ${at}`,
        chats.clear(who, { chatId: room.chatId }),
      );
      if (cleared === undefined) return;
      room.said = [];
      for (const id of room.reads.keys()) room.reads.set(id, []);
      for (const [id, had] of room.away) room.away.set(id, { ...had, reads: [], said: -1 });
      return;
    }
    yield* attempt(`close ${by} ${at}`, groups.remove([who], { chatId: room.chatId }));
    if (steps.at(-1)!.endsWith(": done")) {
      room.gone = true;
      room.reads.clear();
      room.away.clear();
    }
  });

  const opened = <A, E>(ask: Effect.Effect<A, E>) =>
    Effect.map(Effect.exit(ask), (exit): { readonly shown?: A; readonly refused?: string } =>
      Exit.isSuccess(exit)
        ? { shown: exit.value }
        : { refused: Cause.pretty(exit.cause).slice(0, 300) },
    );
  const said = (messages: ReadonlyArray<AvalonMessage>) =>
    messages.flatMap((one) => (one.author._tag === "human" ? [...marksIn(one.body)] : []));
  /** By person and chat: what their phone holds, and where it stopped listening. */
  const phones = new Map<
    string,
    { held: Set<string>; readonly at: { afterSeq: number; afterChangeSeq: number } }
  >();
  /** What a phone that opens the chat again is sent, from where it stopped. */
  const catchUp = (
    who: Identity.PersonIdentity,
    chatId: AvalonChatId,
    at: { readonly afterSeq: number; readonly afterChangeSeq: number },
  ) =>
    Effect.scoped(
      Effect.gen(function* () {
        const events = yield* Stream.toQueue(chats.subscribe(who, { chatId, ...at }), {
          capacity: "unbounded",
        });
        const first = yield* Queue.take(events);
        yield* Effect.yieldNow;
        return [first, ...(yield* Queue.clear(events))];
      }),
    );

  /** Everyone opens every chat there ever was, each way the app has. */
  const lookAround = Effect.fnUntraced(function* () {
    for (const [id, who] of people) {
      const theirs = rooms.filter((room) => room.reads.has(id));
      const ever = known.get(id)!;
      const now = new Set(theirs.flatMap((room) => room.reads.get(id)!.map(({ mark }) => mark)));
      const shown = (where: string, value: unknown) => {
        for (const mark of marksIn(value))
          // A line in their own chat can name a group they have since left, as it was then.
          if (!now.has(mark) && !(ever.has(mark) && titles.has(mark)))
            problem(`shown what isn't theirs: ${where}`, `${id} saw ${mark}\n${encoded(value)}`);
      };
      const [list] = yield* chats
        .subscribeChats([who], {})
        .pipe(Stream.take(1), Stream.runCollect, Effect.orDie);
      shown("chat list", list);
      if (list?._tag !== "snapshot") return problem("no chat list", id);
      for (const room of rooms) {
        const at = `${id} ${room.kind}${rooms.indexOf(room)}`;
        const { chatId } = room;
        const reads = room.reads.get(id);
        const phone = phones.get(`${id} ${chatId}`) ?? {
          held: new Set<string>(),
          at: { afterSeq: 0, afterChangeSeq: 0 },
        };
        const page = yield* opened(chats.history(who, { chatId, beforeSeq: 100_000, limit: 100 }));
        const events = yield* opened(catchUp(who, chatId, phone.at));
        const names = yield* opened(groups.members([who], { chatId }));
        if (list.chats.some((chat) => chat.chatId === chatId) !== (reads !== undefined))
          problem("the list doesn't hold just their chats", at);
        if (reads === undefined) {
          phones.delete(`${id} ${chatId}`);
          for (const [where, { refused }] of [
            ["history", page],
            ["catching up", events],
            ["members", names],
          ] as const)
            if (refused === undefined) problem(`opened a chat they aren't in: ${where}`, at);
          continue;
        }
        if (page.shown === undefined || events.shown === undefined || names.shown === undefined) {
          problem(
            "couldn't open their own chat",
            `${at}\n${page.refused ?? events.refused ?? names.refused}`,
          );
          continue;
        }
        shown("members", names.shown);
        shown("history", page.shown);
        shown("catching up", events.shown);
        const theirsHere = reads.map(({ mark }) => mark).toSorted();
        const paged = said(page.shown.messages).toSorted();
        if (encoded(paged) !== encoded(theirsHere))
          problem(
            "history isn't all they may read",
            `${at}\nshown ${paged.join(" ")}\nfor ${theirsHere.join(" ")}`,
          );
        for (const event of events.shown) {
          // Told to start over, the app loads the page again.
          if (event._tag === "reset") phone.held = new Set(paged);
          if (event._tag === "backlog")
            for (const mark of said(event.messages)) phone.held.add(mark);
          if (event._tag === "reset" || event._tag === "backlog") {
            phone.at.afterSeq = event.lastSeq;
            phone.at.afterChangeSeq = event.lastChangeSeq ?? 0;
          }
        }
        phones.set(`${id} ${chatId}`, phone);
        const missing = theirsHere.filter((mark) => !phone.held.has(mark));
        if (missing.length > 0)
          problem(
            "a phone that caught up misses messages",
            `${at}\nmisses ${missing.join(" ")}\n${encoded(events.shown).slice(0, 900)}`,
          );
        const all = new Set(room.said.map(({ mark }) => mark));
        const stale = [...phone.held].filter((mark) => !all.has(mark));
        if (stale.length > 0)
          problem("a phone that caught up keeps cleared messages", `${at}\n${stale.join(" ")}`);
      }
      for (const text of ["roof", `zq${1 + below(marks)}z`]) {
        const hits = yield* searchMessages([who], { orgId, text, messages: true }).pipe(
          Effect.orDie,
        );
        shown("search", hits);
        const wanted = theirs
          .flatMap((room) => room.reads.get(id)!)
          .some(({ mark }) => mark === text);
        if (wanted && !hits.some((hit) => marksIn(hit.excerpt).has(text)))
          problem("search didn't find what they may read", `${id} ${text}`);
      }
    }
  });

  // One list each stays open all along, as a phone left on does. It takes one update at a time, so
  // it is told late of what changed.
  const live = new Map<string, Queue.Dequeue<unknown, Cause.Done>>();
  for (const [id, who] of people)
    live.set(
      id,
      yield* Stream.toQueue(chats.subscribeChats([who], {}).pipe(Stream.orDie), { capacity: 1 }),
    );

  for (let step = 1; step <= STEPS; step++) {
    yield* act();
    yield* Effect.yieldNow;
    for (const [id, events] of live) {
      const ever = known.get(id)!;
      for (const room of rooms)
        if (room.reads.has(id))
          for (const mark of [
            room.title.toLowerCase(),
            ...room.reads.get(id)!.map((one) => one.mark),
          ])
            ever.add(mark);
      for (const room of rooms) titles.add(room.title.toLowerCase());
      for (const event of yield* Queue.clear(events).pipe(Effect.orDie))
        for (const mark of marksIn(event))
          if (!ever.has(mark))
            problem("shown what isn't theirs: open list", `${id} saw ${mark}\n${encoded(event)}`);
    }
    if (step % LOOK_EVERY === 0) yield* lookAround();
  }
  return { done, problems: [...problems].map(([sort, detail]) => `${sort}\n${detail}`) };
}, Effect.scoped);

// A failure names its company. To walk that one again, or many others:
// AVALON_WALK_FROM=137 AVALON_WALK_COMPANIES=60 vp test run src/avalon/chat/chatWalk.test.ts
describe("a company's random talk", () => {
  it.effect.each(COMPANIES)("company %i: everyone reads what is theirs, and nothing else", (seed) =>
    Effect.gen(function* () {
      const { done, problems } = yield* walk(seed);
      assert.deepEqual(problems, []);
      // A walk where nearly everything is refused would prove nothing.
      assert.isAbove(done, STEPS / 3);
    }).pipe(Effect.provide(layer)),
  );
});
