import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { AvalonMemoryItemId } from "@t3tools/contracts/avalonLead";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import * as AvalonEventQueue from "../../lead/AvalonEventQueue.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { queueCheckIn } from "../../pulse/checkIn.ts";
import * as AvalonPulse from "../../pulse/AvalonPulse.ts";
import { morningPages, pageReaders } from "../../pulse/personMorning.ts";
import { buildWeeklySection, weeklyFigures } from "../../pulse/weekly.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import { starterSources } from "../starters/starters.ts";
import {
  briefLinesForChat,
  buildPersonMorning,
  formatMorningSections,
  markedBriefFigures,
  readSpaceBriefFigures,
} from "./index.ts";

// Invented company, people, and non-domain Space definitions only.
const orgId = AvalonOrgId.make("org-briefs");
const TODAY = "2026-12-22";
const MORNING_AT = Date.parse("2026-12-22T08:30:00.000Z"); // Tue 08:30 UTC
const OWNER = AvalonPersonId.make("rhea");
const DEV = AvalonPersonId.make("dev");
const NITA = AvalonPersonId.make("nita");
const CHIEF = AvalonAgentId.make("agent-chief");
const OWNER_CHAT = AvalonChatId.make("chat-owner");
const GROUP_CHAT = AvalonChatId.make("chat-group");

const layer = SpaceRecords.layer.pipe(
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-brief-" })),
  Layer.provideMerge(NodeServices.layer),
);

/** Two invented Spaces (zero money/task words) testing explicit `screens.brief` and opt-out. */
const STUDIO_SPACES = [
  {
    space: "kit",
    version: 1,
    body: `
space: kit
name: Camera Kit
kinds:
  loans:
    title: item
    words: { one: Loan, many: Loans }
    fields:
      item: { type: text, need: true }
      holder: { type: person, need: true }
      back_by: { type: date }
      secret: { type: choice, of: ["yes", "no"], start: "'no'" }
      deposit: { type: money }
    stages:
      out: {}
      returned: {}
    moves:
      return: { from: [out], to: returned }
    done: "stage = 'returned'"
    waits: { on: holder, by: back_by, say: "Bring kit back" }
figures:
  out_now: "count(loans where stage = 'out')"
  deposits_held: "sum(loans.deposit where stage = 'out' and not blank(deposit))"
  internal_only: "count(loans)"
  due_back: "count(loans on back_by)"
roles:
  crew:
    loans:
      see: "secret = 'no'"
      show: [item, holder, back_by, stage]
      do: [return]
screens:
  home:
    now: { figures: [out_now, deposits_held, internal_only] }
  brief:
    summary: { figures: [out_now, deposits_held, due_back in this_month] }
examples: []
`,
  },
  {
    space: "quiet_log",
    version: 1,
    body: `
space: quiet_log
name: Quiet Log
kinds:
  notes:
    title: note
    fields:
      note: { type: text, need: true }
figures:
  total_notes: "count(notes)"
roles: {}
screens:
  home:
    now: { figures: [total_notes] }
  brief: {}
examples: []
`,
  },
] as const;

const seedBase = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const iso = `${TODAY}T00:00:00.000Z`;
  yield* TestClock.setTime(MORNING_AT);
  yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES (${orgId}, 'Invented Ambermill', ${iso})`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, time_zone)
    VALUES (${OWNER}, ${orgId}, 'rhea', 'Rhea', ${iso}, 'owner', 'UTC'),
      (${DEV}, ${orgId}, 'dev', 'Dev', ${iso}, 'member', 'UTC'),
      (${NITA}, ${orgId}, 'nita', 'Nita', ${iso}, 'member', 'UTC')`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
    VALUES (${OWNER_CHAT}, ${orgId}, 'team_group', 0, ${iso}),
      (${GROUP_CHAT}, ${orgId}, 'team_group', 0, ${iso})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    VALUES ('m-o1', ${orgId}, ${OWNER_CHAT}, 'person', ${OWNER}, 'owner', ${iso}),
      ('m-g1', ${orgId}, ${GROUP_CHAT}, 'person', ${OWNER}, 'owner', ${iso}),
      ('m-g2', ${orgId}, ${GROUP_CHAT}, 'person', ${DEV}, 'member', ${iso})`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, role, display_name, owner_person_id, created_at)
    VALUES (${CHIEF}, ${orgId}, 'lead', 'Chief', ${OWNER}, ${iso})`;
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id, domain)
    VALUES (${CHIEF}, ${orgId}, 'Chief', 0, '{}', '[]', ${OWNER_CHAT}, 'chief-of-staff')`;
});

const publishSpaces = (
  sources: ReadonlyArray<{
    readonly space: string;
    readonly version: number;
    readonly body: string;
  }>,
) =>
  Effect.gen(function* () {
    const store = yield* SpaceRecords.SpaceRecords;
    const { definition } = yield* store.company(orgId);
    const published = yield* store.publish(orgId, {
      sources,
      over: definition,
      checkId: "brief-test",
      by: OWNER,
    });
    assert.isTrue(published.ok, JSON.stringify(published));
    return store;
  });

describe("spaceEngine/brief", () => {
  it.effect(
    "stays quiet when a company has no Spaces or nothing waiting with all-zero figures",
    () =>
      Effect.gen(function* () {
        yield* seedBase;

        // No Spaces at all: every brief and check-in stays quiet.
        assert.isEmpty(yield* pageReaders(orgId));
        assert.isEmpty(yield* briefLinesForChat({ orgId, chatId: OWNER_CHAT, now: MORNING_AT }));
        assert.strictEqual(
          yield* weeklyFigures({ orgId, chatId: OWNER_CHAT, now: MORNING_AT }),
          "",
        );
        assert.isUndefined(
          yield* buildWeeklySection({ orgId, chatId: OWNER_CHAT, now: MORNING_AT }),
        );

        const emptyCheckIn = yield* queueCheckIn({
          orgId,
          agentId: CHIEF,
          scheduleId: AvalonMemoryItemId.make("checkin-morning"),
          title: "Morning check-in",
          what: "Check in",
          dueAt: MORNING_AT,
          looseAt: null,
          zone: "UTC",
          at: MORNING_AT,
          outside: { lines: [], seen: [] },
        });
        assert.strictEqual(emptyCheckIn._tag, "nothing_new");

        // Publish Spaces with zero records: figures are 0, nothing waits -> still quiet.
        yield* publishSpaces(STUDIO_SPACES);
        const morning = yield* buildPersonMorning({
          orgId,
          personId: OWNER,
          owner: true,
          at: MORNING_AT,
          zone: "UTC",
        });
        assert.isTrue(morning.empty);
        assert.strictEqual(
          formatMorningSections({ needsYou: [], comingUp: [], figureGroups: [] }),
          "",
        );
        assert.isEmpty(yield* briefLinesForChat({ orgId, chatId: OWNER_CHAT, now: MORNING_AT }));
        assert.strictEqual(
          yield* weeklyFigures({ orgId, chatId: OWNER_CHAT, now: MORNING_AT }),
          "",
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "reads waits and owner brief figures across Spaces, enforces sight in group chats, and fires once each",
    () =>
      Effect.gen(function* () {
        yield* seedBase;
        const store = yield* publishSpaces(STUDIO_SPACES);
        yield* store.setRoles(orgId, { space: "kit", person: DEV, roles: ["crew"], by: OWNER });

        // Verify explicit `screens.brief` selection and `screens.brief: {}` opt-out.
        const company = yield* store.company(orgId);
        const marked = markedBriefFigures(company);
        assert.deepEqual(
          marked.map((one) => `${one.space}.${one.name}`),
          ["kit.out_now", "kit.deposits_held", "kit.due_back"],
        );

        const ownerWho = { id: OWNER, owner: true, roles: [] };
        const res = yield* store.act(orgId, ownerWho, {
          requestId: "seed-loans",
          via: "test",
          commands: [
            {
              do: "add",
              kind: "loans",
              as: "visible_late",
              with: { item: "Tripod A", holder: DEV, back_by: "2026-12-20", deposit: 5000 },
            },
            {
              do: "add",
              kind: "loans",
              as: "secret_late",
              with: {
                item: "HIDDEN Prototype Lens",
                holder: OWNER,
                back_by: "2026-12-19",
                secret: "yes",
                deposit: 99900,
              },
            },
            {
              do: "add",
              kind: "loans",
              as: "coming",
              with: { item: "Boom Mic", holder: DEV, back_by: "2026-12-25" },
            },
            {
              do: "add",
              kind: "notes",
              with: { note: "Should stay out of brief" },
            },
          ],
        });
        assert.isTrue("ok" in res);

        // 1. Owner morning brief includes owner-only brief figures (only marked ones) and own wait.
        const ownerMorning = yield* buildPersonMorning({
          orgId,
          personId: OWNER,
          owner: true,
          at: MORNING_AT,
          zone: "UTC",
        });
        assert.isFalse(ownerMorning.empty);
        assert.strictEqual(ownerMorning.needsYou.length, 1);
        assert.include(ownerMorning.needsYou[0]!.line, "HIDDEN Prototype Lens");
        assert.include(ownerMorning.needsYou[0]!.line, "3 days overdue");
        assert.strictEqual(ownerMorning.figureGroups.length, 1);
        assert.strictEqual(ownerMorning.figureGroups[0]!.space, "kit");
        assert.deepEqual(
          ownerMorning.figureGroups[0]!.figures.map((fig) => fig.name),
          ["out_now", "deposits_held", "due_back"],
        );

        // An already-live Space with a period it can't work out is left out, never shown as all-time.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_engine_versions (org_id, space, version, body, check_id, by_id, why, at, columns)
          SELECT org_id, space, 2, replace(body, 'due_back in this_month', 'due_back in this_quarter'),
            check_id, by_id, why, at, columns
          FROM avalon_engine_versions WHERE org_id = ${orgId} AND space = 'kit' AND version = 1`;
        yield* sql`UPDATE avalon_engine_spaces SET live = 2 WHERE org_id = ${orgId} AND space = 'kit'`;
        yield* sql`UPDATE avalon_engine_companies SET definition = definition + 1 WHERE org_id = ${orgId}`;
        const liveUnknown = yield* buildPersonMorning({
          orgId,
          personId: OWNER,
          owner: true,
          at: MORNING_AT,
          zone: "UTC",
        });
        assert.notInclude(JSON.stringify(liveUnknown.figureGroups), "quarter");
        yield* sql`UPDATE avalon_engine_spaces SET live = 1 WHERE org_id = ${orgId} AND space = 'kit'`;
        yield* sql`UPDATE avalon_engine_companies SET definition = definition + 1 WHERE org_id = ${orgId}`;

        // 2. Teammate morning brief sees ONLY visible waits, never hidden records or owner figures.
        const devMorning = yield* buildPersonMorning({
          orgId,
          personId: DEV,
          owner: false,
          at: MORNING_AT,
          zone: "UTC",
        });
        assert.isFalse(devMorning.empty);
        assert.strictEqual(devMorning.needsYou.length, 1);
        assert.include(devMorning.needsYou[0]!.line, "Tripod A");
        assert.strictEqual(devMorning.comingUp.length, 1);
        assert.include(devMorning.comingUp[0]!.line, "Boom Mic");
        // The day is the one written on the record, wherever they are.
        const farEast = yield* buildPersonMorning({
          orgId,
          personId: DEV,
          owner: false,
          at: MORNING_AT,
          zone: "Pacific/Kiritimati",
        });
        assert.include(farEast.comingUp[0]!.line, "Fri, 25 Dec");
        assert.isEmpty(devMorning.figureGroups);
        assert.notInclude(JSON.stringify(devMorning), "HIDDEN");
        assert.notInclude(JSON.stringify(devMorning), "999");

        // Non-owner cannot read owner brief figures directly.
        const devWho = yield* store.who(orgId, { id: DEV, owner: false });
        assert.isEmpty(
          yield* readSpaceBriefFigures({
            orgId,
            who: devWho,
            at: MORNING_AT,
            zone: "UTC",
            mode: "morning",
          }),
        );

        // 3. Group chat (owner + dev) NEVER leaks hidden records or owner-only figures.
        const ownerLines = yield* briefLinesForChat({
          orgId,
          chatId: OWNER_CHAT,
          now: MORNING_AT,
        });
        assert.isTrue(ownerLines.some((line) => line.includes("HIDDEN Prototype Lens")));
        assert.isTrue(ownerLines.some((line) => line.includes("Out now: 3")));

        const groupLines = yield* briefLinesForChat({
          orgId,
          chatId: GROUP_CHAT,
          now: MORNING_AT,
        });
        assert.isTrue(groupLines.some((line) => line.includes("Tripod A")));
        assert.notInclude(groupLines.join("\n"), "HIDDEN");
        assert.notInclude(groupLines.join("\n"), "Out now");
        assert.notInclude(groupLines.join("\n"), "Deposits held");

        // 4. Weekly brief: owner chat gets Space figures + overdue + coming up + load; group chat leaks nothing.
        const ownerWeekly = yield* weeklyFigures({ orgId, chatId: OWNER_CHAT, now: MORNING_AT });
        assert.include(ownerWeekly, "Camera Kit:");
        assert.include(ownerWeekly, "Out now: 3");
        assert.include(ownerWeekly, "HIDDEN Prototype Lens");
        assert.include(ownerWeekly, "Tripod A");
        assert.include(ownerWeekly, "Boom Mic");
        assert.notInclude(ownerWeekly, "Quiet Log");

        const groupWeekly = yield* weeklyFigures({ orgId, chatId: GROUP_CHAT, now: MORNING_AT });
        assert.include(groupWeekly, "Tripod A");
        assert.notInclude(groupWeekly, "HIDDEN");
        assert.notInclude(groupWeekly, "Camera Kit:");
        assert.notInclude(groupWeekly, "Deposits held");

        // 5. AvalonPulse.read for group viewer [OWNER, DEV] hides secret record completely.
        const pulseGroup = yield* AvalonPulse.read({
          orgId,
          at: MORNING_AT,
          viewer: { _tag: "people", people: [OWNER, DEV] },
        });
        assert.isTrue(pulseGroup.facts.some((fact) => fact.subject.title === "Tripod A"));
        assert.notInclude(JSON.stringify(pulseGroup), "HIDDEN");

        // 6. Agent check-in fires once per slot when Spaces have waits/figures, duplicate on repeat.
        const firstCheckIn = yield* queueCheckIn({
          orgId,
          agentId: CHIEF,
          scheduleId: AvalonMemoryItemId.make("checkin-morning"),
          title: "Morning check-in",
          what: "Check in",
          dueAt: MORNING_AT,
          looseAt: null,
          zone: "UTC",
          at: MORNING_AT,
          outside: { lines: [], seen: [] },
        });
        assert.strictEqual(firstCheckIn._tag, "queued");
        if (firstCheckIn._tag === "queued") assert.isAbove(firstCheckIn.facts, 0);

        const secondCheckIn = yield* queueCheckIn({
          orgId,
          agentId: CHIEF,
          scheduleId: AvalonMemoryItemId.make("checkin-morning"),
          title: "Morning check-in",
          what: "Check in",
          dueAt: MORNING_AT,
          looseAt: null,
          zone: "UTC",
          at: MORNING_AT + 60_000,
          outside: { lines: [], seen: [] },
        });
        assert.strictEqual(secondCheckIn._tag, "duplicate");

        // 7. Pausing a Space silences both its waits and its brief figures immediately.
        yield* store.pause(orgId, "kit", true, OWNER);
        assert.isEmpty(yield* briefLinesForChat({ orgId, chatId: OWNER_CHAT, now: MORNING_AT }));
        assert.strictEqual(
          yield* weeklyFigures({ orgId, chatId: OWNER_CHAT, now: MORNING_AT }),
          "",
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "an amount made by someone who can't see it is one line in an owner's next brief, and only theirs",
    () =>
      Effect.gen(function* () {
        yield* seedBase;
        const store = yield* publishSpaces([
          {
            space: "shop",
            version: 1,
            body: `
space: shop
name: Shop
kinds:
  prices:
    title: name
    fields: { name: { type: text, need: true }, price: { type: money } }
  jobs:
    title: what
    fields:
      what: { type: text, need: true }
      of: { type: link, to: prices }
      fee: { type: money, start: "of.price" }
      tip: { type: money }
roles:
  maker:
    prices: { see: all, show: [name] }
    jobs: { see: all, show: [what, of, tip], do: [add, edit] }
`,
          },
        ]);
        yield* store.setRoles(orgId, { space: "shop", person: DEV, roles: ["maker"], by: OWNER });
        const owner = { id: OWNER, owner: true, roles: [] };
        const act = Effect.fnUntraced(function* (
          who: Parameters<typeof store.act>[1],
          at: number,
          command: Parameters<typeof store.act>[2]["commands"][number],
        ) {
          yield* TestClock.setTime(at);
          const done = yield* store.act(orgId, who, {
            requestId: `${at}`,
            via: "app",
            commands: [command],
          });
          if (!("ok" in done)) throw new Error(JSON.stringify(done));
          return done.wrote[0]!.id;
        });
        const hour = 3_600_000;
        const price = yield* act(owner, MORNING_AT - 5 * hour, {
          do: "add",
          kind: "prices",
          with: { name: "Rewind", price: 1_300_000 },
        });
        const dev = yield* store.who(orgId, { id: DEV, owner: false });
        const job = (what: string, more = {}) =>
          ({ do: "add", kind: "jobs", with: { what, of: price, ...more } }) as const;
        const first = yield* act(dev, MORNING_AT - 4 * hour, job("Rewind the coil", { tip: 500 }));
        const known = yield* act(dev, MORNING_AT - 3 * hour, job("Known already"));
        yield* act(owner, MORNING_AT - 2 * hour, {
          do: "edit",
          id: known,
          with: { fee: 1_200_000 },
        });
        yield* TestClock.setTime(MORNING_AT);

        const line = "Rewind the coil (Shop): Fee ₹13,000. Dev added it and can't see the amount.";
        const read = (chatId: AvalonChatId, now = MORNING_AT, said?: string) =>
          Effect.map(briefLinesForChat({ orgId, chatId, now, said }), (lines) =>
            lines.filter((one) => one.includes("see the amount")),
          );
        assert.deepStrictEqual(yield* read(OWNER_CHAT), [line]);
        assert.deepStrictEqual(yield* read(GROUP_CHAT), []);
        assert.deepStrictEqual(
          yield* read(OWNER_CHAT, MORNING_AT, "Rewind the coil came to ₹13,000."),
          [],
        );
        assert.include(yield* weeklyFigures({ orgId, chatId: OWNER_CHAT, now: MORNING_AT }), line);
        const morning = (personId: AvalonPersonId, isOwner: boolean) =>
          buildPersonMorning({ orgId, personId, owner: isOwner, at: MORNING_AT, zone: "UTC" });
        assert.deepStrictEqual((yield* morning(OWNER, true)).amounts, [line]);
        assert.deepStrictEqual((yield* morning(DEV, false)).amounts, []);

        // The next brief starts where this one ended.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
            received_at, queued_at, state)
          VALUES ('brief', ${orgId}, ${CHIEF}, 'pulse', 'P2',
            '{"checkIn":{"scheduleId":"checkin-morning"}}', ${MORNING_AT}, ${MORNING_AT}, 'done')`;
        const next = MORNING_AT + 23 * hour;
        assert.deepStrictEqual(yield* read(OWNER_CHAT, next), []);
        yield* act(dev, next - hour, { do: "edit", id: first, with: { tip: 700 } });
        assert.deepStrictEqual(yield* read(OWNER_CHAT, next), []);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "works end to end on the real starter Spaces without leaking hidden records or linked titles",
    () =>
      Effect.gen(function* () {
        yield* seedBase;
        const store = yield* publishSpaces(starterSources());
        yield* store.setRoles(orgId, {
          space: "tasks",
          person: DEV,
          roles: ["team"],
          by: OWNER,
        });
        yield* store.setRoles(orgId, {
          space: "projects",
          person: DEV,
          roles: ["team"],
          by: OWNER,
        });
        const ownerWho = { id: OWNER, owner: true, roles: [] };
        const made = yield* store.act(orgId, ownerWho, {
          requestId: "seed-starters",
          via: "test",
          commands: [
            { do: "add", kind: "clients", as: "client", with: { name: "HIDDEN Lumen" } },
            {
              do: "add",
              kind: "projects",
              as: "proj",
              with: { name: "Booking app", client: "$client", lead: DEV, target: "2026-12-21" },
            },
            {
              do: "add",
              kind: "tasks",
              as: "api",
              with: { what: "Build the API", owner: DEV, project: "$proj", due: "2026-12-20" },
            },
            {
              do: "add",
              kind: "tasks",
              as: "priv",
              with: { what: "HIDDEN pay review", owner: OWNER, private: "yes", due: "2026-12-19" },
            },
          ],
        });
        assert.isTrue("ok" in made);

        // Nita has no roles and no waits: morningPages marks her quiet ('none') and sends nothing.
        const ctx = yield* AvalonPulse.context(orgId, MORNING_AT);
        yield* morningPages({ ctx, holds: [] });
        const sql = yield* SqlClient.SqlClient;
        const [nitaTold] = yield* sql<{ eventId: string }>`SELECT event_id AS "eventId"
          FROM avalon_pulse_told WHERE org_id = ${orgId} AND person_id = ${NITA}
            AND fact_key = ${`person-morning:${TODAY}`}`;
        assert.strictEqual(nitaTold?.eventId, "none");

        // Owner weekly brief surfaces real starter figures and waits; group chat never leaks HIDDEN.
        const ownerWeekly = yield* weeklyFigures({ orgId, chatId: OWNER_CHAT, now: MORNING_AT });
        assert.include(ownerWeekly, "Build the API");
        assert.include(ownerWeekly, "HIDDEN pay review");
        assert.include(ownerWeekly, "Late: 2");

        const groupWeekly = yield* weeklyFigures({ orgId, chatId: GROUP_CHAT, now: MORNING_AT });
        assert.include(groupWeekly, "Build the API");
        assert.notInclude(groupWeekly, "HIDDEN");
        assert.notInclude(groupWeekly, "Late: 2");
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "evaluates via-link waits in SQL and masks hidden linked titles and outside lines in group check-ins",
    () =>
      Effect.gen(function* () {
        yield* seedBase;
        const linkedSpace = [
          {
            space: "vault",
            version: 1,
            body: `
space: vault
name: Vault
kinds:
  boxes:
    title: label
    words: { one: Box, many: Boxes }
    fields:
      label: { type: text, need: true }
      keeper: { type: person, need: true }
      private: { type: choice, of: ["yes", "no"], start: "'no'" }
  checks:
    title: box
    words: { one: Check, many: Checks }
    fields:
      box: { type: link, to: boxes, need: true }
      checker: { type: person, need: true }
      due: { type: date }
    stages:
      open: {}
      done: {}
    moves:
      finish: { from: [open], to: done }
    done: "stage = 'done'"
    waits: { on: checker, by: due }
roles:
  staff:
    boxes: { see: "private = 'no'", show: all }
    checks: { see: "checker = me", show: [box, checker, due, stage], do: [finish] }
screens:
  home:
    open: { list: checks, where: "stage = 'open'", show: [box, checker, due] }
examples: []
`,
          },
        ];
        const store = yield* publishSpaces(linkedSpace);
        yield* store.setRoles(orgId, { space: "vault", person: DEV, roles: ["staff"], by: OWNER });
        const made = yield* store.act(
          orgId,
          { id: OWNER, owner: true, roles: [] },
          {
            requestId: "seed-vault",
            via: "test",
            commands: [
              {
                do: "add",
                kind: "boxes",
                as: "secret_box",
                with: { label: "HIDDEN Secret Box", keeper: OWNER, private: "yes" },
              },
              {
                do: "add",
                kind: "checks",
                with: { box: "$secret_box", checker: DEV, due: "2026-12-20" },
              },
            ],
          },
        );
        assert.isTrue("ok" in made);

        // Dev can see the check waiting on them, but the linked hidden box title NEVER leaks.
        const devMorning = yield* buildPersonMorning({
          orgId,
          personId: DEV,
          owner: false,
          at: MORNING_AT,
          zone: "UTC",
        });
        assert.strictEqual(devMorning.needsYou.length, 1);
        assert.notInclude(devMorning.needsYou[0]!.line, "HIDDEN Secret Box");

        // Group chat with owner + dev also masks the hidden linked title.
        const groupLines = yield* briefLinesForChat({
          orgId,
          chatId: GROUP_CHAT,
          now: MORNING_AT,
        });
        assert.strictEqual(groupLines.length, 1);
        assert.notInclude(groupLines[0]!, "HIDDEN Secret Box");

        // Adding a non-owner to the chief's chat prevents owner-only outside lines from entering check-ins.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES ('m-o2', ${orgId}, ${OWNER_CHAT}, 'person', ${DEV}, 'member', ${`${TODAY}T00:00:00.000Z`})`;
        const groupCheckIn = yield* queueCheckIn({
          orgId,
          agentId: CHIEF,
          scheduleId: AvalonMemoryItemId.make("checkin-morning"),
          title: "Morning check-in",
          what: "Check in",
          dueAt: MORNING_AT,
          looseAt: null,
          zone: "UTC",
          at: MORNING_AT,
          outside: {
            lines: [
              {
                source: "mail",
                connection: "conn-1",
                account: "owner@example.com",
                id: "msg-1",
                who: "bank@example.com",
                subject: "HIDDEN Owner Mail",
                where: null,
                at: `${TODAY}T07:00:00.000Z`,
              },
            ],
            seen: [],
          },
        });
        assert.strictEqual(groupCheckIn._tag, "queued");
        if (groupCheckIn._tag === "queued") assert.strictEqual(groupCheckIn.outside, 0);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "evaluates a co-owner's morning brief Space figures on the company's calendar day",
    () =>
      Effect.gen(function* () {
        yield* seedBase;
        const sql = yield* SqlClient.SqlClient;
        const coOwner = AvalonPersonId.make("co-owner");
        // Company is in Los Angeles (still Dec 31 at 2027-01-01T02:30Z); co-owner is in Kolkata (Jan 1).
        const at = Date.parse("2027-01-01T02:30:00.000Z");
        yield* TestClock.setTime(at);
        yield* sql`UPDATE avalon_trigger_settings SET time_zone = 'America/Los_Angeles' WHERE org_id = ${orgId}`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, time_zone)
          VALUES (${coOwner}, ${orgId}, 'meera', 'Meera', '2026-12-01T00:00:00.000Z', 'co_owner', 'Asia/Kolkata')`;
        const store = yield* publishSpaces([
          {
            space: "sales",
            version: 1,
            body: `
space: sales
name: Sales
kinds:
  orders:
    title: item
    fields:
      item: { type: text, need: true }
      paid_on: { type: date, need: true }
      amount: { type: money, need: true }
figures:
  sold: "sum(orders.amount on paid_on)"
roles: {}
screens:
  home:
    now: { figures: [sold in this_month] }
examples: []
`,
          },
        ]);
        const added = yield* store.act(
          orgId,
          { id: OWNER, owner: true, roles: [] },
          {
            requestId: "dec-sale",
            via: "test",
            commands: [
              {
                do: "add",
                kind: "orders",
                with: { item: "Retainer", paid_on: "2026-12-20", amount: 60_000 },
              },
            ],
          },
        );
        assert.isTrue("ok" in added);
        const morning = yield* buildPersonMorning({
          orgId,
          personId: coOwner,
          owner: true,
          at,
          zone: "Asia/Kolkata",
        });
        assert.strictEqual(morning.figureGroups.length, 1);
        assert.strictEqual(morning.figureGroups[0]!.figures[0]!.name, "sold");
        assert.strictEqual(morning.figureGroups[0]!.figures[0]!.period, "this month");
      }).pipe(Effect.provide(layer)),
  );
});
