import { assert, describe, expect, it } from "@effect/vitest";
import { AvalonAgentId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { MemoryItemHead } from "@t3tools/contracts/avalonLead";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { fixtureItem } from "../memory/__fixtures__/items.ts";
import { parseFrontMatter } from "../memory/frontMatter.ts";
import * as Persistence from "../persistence/AvalonPersistence.ts";
import { addTask } from "../spaceEngine/tasks.testkit.ts";
import { buildSeat, positionsLine } from "./seat.ts";

const position = (recorded_at: string) =>
  ({ title: "Invented: ship the booking screens first", recorded_at }) as MemoryItemHead;

describe("positionsLine", () => {
  it.each([
    ["2026-11-20T03:00:00.000Z", "America/Los_Angeles", "2026-11-19"],
    ["2026-11-20T12:30:00.000Z", "Pacific/Auckland", "2026-11-21"],
    ["2026-11-20", "Pacific/Auckland", "2026-11-20"],
  ])("dates a position taken at %s on the company's day in %s", (at, zone, day) => {
    expect(positionsLine([position(at)], zone)).toBe(
      `- Your positions: "Invented: ship the booking screens first" (${day}).`,
    );
  });
});

describe("buildSeat", () => {
  it.effect("lists only owner-trust decisions as standing permissions from the owner", () =>
    Effect.gen(function* () {
      const orgId = AvalonOrgId.make("org-tidewater");
      const memory = yield* Effect.forEach(
        [
          { trust: "owner", title: "Send the Friday dispatch summary" },
          { trust: "agent", title: "Send the draft report" },
          { trust: "member", title: "Share the dispatch archive" },
        ] as const,
        ({ trust, title }) =>
          Effect.gen(function* () {
            const id = `dec-${trust}`;
            const path = `decisions/${id}.md`;
            const { frontMatter } = yield* parseFrontMatter(
              orgId,
              path,
              fixtureItem({ id, kind: "decision", title, trust, links: ["permission:all"] }),
            );
            return { ...frontMatter, orgId, path };
          }),
      );
      const { seat } = yield* buildSeat({
        orgId,
        agentId: AvalonAgentId.make("chief"),
        ownerOnly: true,
        now: 0,
        memory,
      });
      assert.deepStrictEqual(
        seat.filter((line) => line.startsWith("- Standing permissions from the owner:")),
        ['- Standing permissions from the owner: "Send the Friday dispatch summary".'],
      );
    }).pipe(Effect.provide(Persistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
  );

  it.effect("says how many people the People list leaves out, and where to read them", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const orgId = AvalonOrgId.make("org-ambermill");
      yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Ambermill', '2026-11-15T00:00:00.000Z')`;
      for (let index = 0; index < 27; index++) {
        const id = `person-${String(index).padStart(2, "0")}`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES (${id}, ${orgId}, ${id}, ${`Teammate ${String(index).padStart(2, "0")}`},
            '2026-11-15T00:00:00.000Z', ${index === 0 ? "owner" : "member"})`;
        yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
          VALUES (${`session-${id}`}, ${orgId}, ${id}, '2026-11-15T00:00:00.000Z')`;
      }
      const seat = (ownerOnly: boolean) =>
        buildSeat({ orgId, agentId: AvalonAgentId.make("finance"), ownerOnly, now: 0, memory: [] });
      const { team } = yield* seat(false);
      assert.lengthOf(team, 26);
      assert.strictEqual(team.at(-1), "- 2 more: people_read lists everyone.");
      yield* sql`UPDATE avalon_people SET removed_at = '2026-11-16T00:00:00.000Z'
        WHERE person_id IN ('person-25', 'person-26')`;
      assert.notInclude((yield* seat(true)).team.join("\n"), "more: people_read");
    }).pipe(Effect.provide(Persistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
  );
  it.effect("keeps live work and status out of the standing key and lists them now", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const orgId = AvalonOrgId.make("org-tidewater");
      const at = "2026-11-27T06:30:00.000Z";
      yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Tidewater Freight', ${at})`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access,
          role_tags_json, time_zone, work_hours_json)
        VALUES ('person-rhea', ${orgId}, 'rhea', 'Rhea Kapoor', ${at}, 'owner', '[]', NULL, NULL),
          ('person-arjun', ${orgId}, 'arjun', 'Arjun Rao', ${at}, 'member', '["engineering"]',
            'Asia/Kolkata', '{"days":[1,2,3,4,5],"start":"09:00","end":"18:00"}')`;
      yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
        VALUES ('session-rhea', ${orgId}, 'person-rhea', ${at}),
          ('session-arjun', ${orgId}, 'person-arjun', ${at})`;
      const rhea = AvalonPersonId.make("person-rhea");
      yield* addTask(orgId, rhea, {
        title: "Audit the Tidewater Freight port manifest",
        ownerId: "person-arjun",
        dueAt: Date.parse("2026-11-26T00:00:00.000Z"),
      });
      const seat = (now: number) =>
        buildSeat({
          orgId,
          agentId: AvalonAgentId.make("chief"),
          ownerOnly: true,
          now,
          memory: [],
        });
      const first = yield* seat(Date.parse(at));
      const arjun = first.team.find((line) => line.startsWith('- "Arjun Rao":'));
      expect(arjun).toBe(
        '- "Arjun Rao": member, engineering; Mon–Fri 09:00–18:00 Asia/Kolkata, working now; 1 open, 1 late',
      );
      expect(first.keys.team).toContain(
        '- "Arjun Rao": member, engineering; Mon–Fri 09:00–18:00 Asia/Kolkata',
      );
      expect(first.now).toContain('- "Arjun Rao": working now; 1 open, 1 late');
      expect(first.seat[0]).toBe("- You hold 0 open.");
      expect(first.keys.seat).not.toContain(first.seat[0]);
      expect(first.now[0]).toBe("- You: 0 open");

      yield* addTask(orgId, rhea, { title: "Check the dispatch book", ownerId: "person-arjun" });
      const later = yield* seat(Date.parse("2026-11-27T14:00:00.000Z"));
      expect(later.keys).toEqual(first.keys);
      expect(later.team).not.toEqual(first.team);
      expect(later.now).toContain('- "Arjun Rao": off now; 2 open, 1 late');
    }).pipe(Effect.provide(Persistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
  );

  it.effect(
    "orders equal display names by person id with matching ordinal labels on both halves",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const orgId = AvalonOrgId.make("org-dup-names");
        const at = "2026-11-27T06:30:00.000Z";
        yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Dup Co', ${at})`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access,
          role_tags_json, time_zone, work_hours_json)
        VALUES ('person-rhea', ${orgId}, 'rhea', 'Rhea Kapoor', ${at}, 'owner', '[]', NULL, NULL),
          ('person-alex-b', ${orgId}, 'alex-b', 'Alex Chen', ${at}, 'member', '["design"]',
            'America/New_York', '{"days":[1,2,3,4,5],"start":"09:00","end":"18:00"}'),
          ('person-alex-a', ${orgId}, 'alex-a', 'Alex Chen', ${at}, 'member', '["engineering"]',
            'Asia/Kolkata', '{"days":[1,2,3,4,5],"start":"09:00","end":"18:00"}')`;
        yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
        VALUES ('s-rhea', ${orgId}, 'person-rhea', ${at}),
          ('s-alex-b', ${orgId}, 'person-alex-b', ${at}),
          ('s-alex-a', ${orgId}, 'person-alex-a', ${at})`;
        const built = yield* buildSeat({
          orgId,
          agentId: AvalonAgentId.make("chief"),
          ownerOnly: true,
          now: Date.parse(at),
          memory: [],
        });
        expect(built.keys.team).toEqual([
          '- "Rhea Kapoor": owner',
          '- "Alex Chen (#1)": member, engineering; Mon–Fri 09:00–18:00 Asia/Kolkata',
          '- "Alex Chen (#2)": member, design; Mon–Fri 09:00–18:00 America/New_York',
        ]);
        expect(built.now).toEqual([
          "- You: 0 open",
          '- "Rhea Kapoor": 0 open',
          '- "Alex Chen (#1)": working now; 0 open',
          '- "Alex Chen (#2)": off now; 0 open',
        ]);
      }).pipe(
        Effect.provide(Persistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()))),
      ),
  );
});
