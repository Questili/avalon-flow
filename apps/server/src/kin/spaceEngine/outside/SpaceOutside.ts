import {
  type KinEngineDoor,
  type KinEngineLinkMade,
  type KinEngineLinkMakeInput,
  type KinEngineOutLink,
  type KinEngineOutside,
  type KinEngineOutsideInput,
  KIN_DEFAULT_HOME_CURRENCY,
  KIN_OUTSIDE_ROUTE,
  KinChatError,
  KinOrgId,
  KinPersonId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../../chat/KinIdentity.ts";
import { KinFiles } from "../../files/KinFiles.ts";
import type { Stored } from "../../files/stored.ts";
import { outsideSource } from "../../lead/OutsideContent.ts";
import { ownerLevel } from "../../people/KinAccess.ts";
import { publicAddress } from "../../publicAddress.ts";
import { companyName, homeCurrency, textLocale } from "../../work/companyProfile.ts";
import { kindOfId } from "../engine.ts";
import * as Filing from "../files/SpaceFiles.ts";
import { takenBy, type C, type CKind } from "../lang.ts";
import { formatPrintValue } from "../prints/format.ts";
import { PLAIN } from "../refuse.ts";
import { heldIn } from "../roles.ts";
import { type SpaceAsker, SpaceEngine } from "../service/SpaceEngine.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import { mentioned, typeIn, type Lookup } from "../service/shapes.ts";
import { kindWords, labelOf, partLabel } from "../service/words.ts";
import { settledAs } from "../settled.ts";
import { withReadSession } from "../store/readSession.ts";
import { peopleNames } from "../store/titles.ts";
import type { Cmd, Company, Raw, RawRow, Who } from "../types.ts";
import { doorKey, type Door } from "./doors.ts";
import { outsideId } from "./ids.ts";
import {
  addLink,
  dropLink,
  LINK_LIMITS,
  linkById,
  linkOf,
  linksOut,
  mayTry,
  nameFor,
  newToken,
  noteOpened,
  noteSent,
  type LinkRow,
} from "./links.ts";
import { doorLabel, doorSays } from "./says.ts";
import { fieldOf, OUTSIDE_FILES, typedValue, type OutsideField } from "./values.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, KinChatError>;

export type OutsideCell = {
  readonly text: string;
  /** Files it holds, each by a name only this link's page can use. */
  readonly files?: ReadonlyArray<{ readonly ref: string; readonly name: string }>;
};
export type OutsideForm = {
  /** The move, or nothing for a form that adds. */
  readonly act: string;
  readonly button: string;
  readonly fields: ReadonlyArray<OutsideField>;
};
/** All a link's page says. Nothing in it is an id, a count or a name the definition doesn't give. */
export type OutsidePage = {
  readonly company: string;
  readonly heading: string;
  readonly language: string | null;
  readonly shown: ReadonlyArray<OutsideCell & { readonly label: string }>;
  readonly lists: ReadonlyArray<{
    readonly label: string;
    readonly columns: ReadonlyArray<string>;
    readonly rows: ReadonlyArray<ReadonlyArray<OutsideCell>>;
    readonly more: boolean;
  }>;
  readonly forms: ReadonlyArray<OutsideForm>;
};
export type OutsideSend = {
  readonly act: string;
  /** Drawn with the page, so a tap sent twice saves once. */
  readonly once: string;
  readonly values: Readonly<Record<string, string>>;
  readonly files: ReadonlyArray<{
    readonly field: string;
    readonly name: string;
    readonly mimeType: string;
    readonly path: string;
    readonly bytes: number;
  }>;
};
export type OutsideSent =
  | { readonly _tag: "sent" }
  /** `say` is only ever what the definition's author wrote to be told. */
  | { readonly _tag: "refused"; readonly why: "no" | "busy" | "said"; readonly say?: string }
  | {
      readonly _tag: "wrong";
      readonly fields: Readonly<Record<string, "needed" | "unread" | "long">>;
    };

/**
 * Links that let someone with no account take part in a Space: made and taken back by people in the
 * company, and used by whoever holds one. What the holder may see or do is asked of the engine, as
 * the one role their link is; nothing here decides it.
 */
export class SpaceOutside extends Context.Service<
  SpaceOutside,
  {
    readonly out: (people: People, input: KinEngineOutsideInput) => Answer<KinEngineOutside>;
    readonly make: (people: People, input: KinEngineLinkMakeInput) => Answer<KinEngineLinkMade>;
    readonly takeBack: (
      people: People,
      input: { readonly orgId: KinOrgId; readonly id: string },
    ) => Answer<{ readonly ok: true }>;
    /** Nothing for a link that is wrong, over, taken back or no longer anyone's to give: which isn't said. */
    readonly open: (token: string) => Answer<OutsidePage | "busy" | undefined>;
    /** Whether a send this large may be read at all. Counted before its body is. */
    readonly admits: (token: string, bytes: number) => Answer<"yes" | "busy" | "no">;
    readonly send: (token: string, sent: OutsideSend) => Answer<OutsideSent | undefined>;
    readonly file: (
      token: string,
      ref: string,
    ) => Answer<(Stored & { readonly name: string }) | undefined>;
  }
>()("t3/kin/spaceEngine/outside/SpaceOutside") {}

/** Rows of a list one page takes. */
const MOST_ROWS = 100;
const MOST_OUT = 200;
/** What a link for one record lives when its definition doesn't say. */
const USUAL_DAYS = 30;
const NOT_THEIRS = new KinChatError({ reason: "not_found", message: "You can't open this." });
const refusing = (message: string) => new KinChatError({ reason: "invalid_state", message });
const settled = settledAs("A link for someone outside failed");

const daysOf = (door: Door) => door.days ?? (door.adds ? undefined : USUAL_DAYS);
const cellIn = (row: RawRow, name: string): Raw | undefined =>
  name === "stage" ? row.stage : row.cells[name];
const alike = (a: Raw | undefined, b: Raw | undefined) => JSON.stringify(a) === JSON.stringify(b);

/** A link with everything it stands on, found to stand. */
type Standing = {
  readonly link: LinkRow;
  readonly orgId: KinOrgId;
  readonly company: Company;
  readonly door: Door;
  readonly who: Who;
  readonly maker: KinPersonId;
  /** The record it is for and what its page lists; nothing for a form. */
  readonly read?: Reading;
};
type Reading = {
  readonly row: RawRow;
  /** Where it stands, which says what the link offers now even when the page doesn't show it. */
  readonly stage: string | null;
  readonly lists: ReadonlyArray<{ readonly rows: ReadonlyArray<RawRow>; readonly more: boolean }>;
};

const make = Effect.gen(function* () {
  const engine = yield* SpaceEngine;
  const store = yield* SpaceRecords;
  const spaceFiles = yield* Filing.SpaceFiles;
  const files = yield* KinFiles;
  const sql = yield* SqlClient.SqlClient;
  const context = yield* Effect.context<never>();
  const withSql = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
    effect.pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const address = publicAddress().pipe(Effect.provideContext(context));

  /** What someone may read of a door's record and its lists, or nothing when it isn't theirs. */
  const readingFor = Effect.fnUntraced(function* (
    org: string,
    who: Who,
    door: Door,
    record: string,
  ) {
    const row = yield* store.record(org, who, record);
    if (row === undefined) return undefined;
    const lists = yield* Effect.forEach(door.lists, (list) =>
      store.list(org, who, {
        kind: list.kind,
        // Which of a kind linked to it are theirs is what the door opens; a part's are all of them.
        ...(list.part ? { linked: { field: list.link, to: record } } : {}),
        ...(list.sort === undefined ? {} : { sort: list.sort }),
        size: MOST_ROWS,
      }),
    );
    if (lists.some((list) => list === undefined)) return undefined;
    const whole = yield* store.record(org, { id: who.id, owner: true, roles: [] }, record);
    return {
      row,
      stage: whole?.stage ?? null,
      lists: lists.map((list) => ({ rows: list!.rows, more: list!.next !== undefined })),
    };
  });

  /** Whether whoever makes a link can read all it shows, and reads the same there. */
  const seesAll = Effect.fnUntraced(function* (org: string, who: Who, door: Door, read: Reading) {
    if (who.owner) return true;
    const same = Effect.fnUntraced(function* (row: RawRow, names: ReadonlyArray<string>) {
      const mine = yield* store.record(org, who, row.id);
      return (
        mine !== undefined &&
        names.every(
          (name) =>
            cellIn(mine, name) !== undefined && alike(cellIn(mine, name), cellIn(row, name)),
        )
      );
    });
    if (!(yield* same(read.row, door.show))) return false;
    for (const [at, { rows }] of read.lists.entries())
      for (const row of rows) if (!(yield* same(row, door.lists[at]!.show))) return false;
    return true;
  });

  const mayMake = (who: Who, door: Door) =>
    who.owner || door.by.some((role) => who.roles.includes(heldIn(door.space, role)));
  const isPaused = (company: Company, door: Door) =>
    company.paused.has(door.space) ||
    [door.kind, ...door.lists.map((one) => one.kind)].some((kind) =>
      company.paused.has(company.c.kinds[kind]!.space),
    );
  const holderOf = (door: Door, record: string | null): Who => ({
    id: outsideId(record ?? undefined),
    owner: false,
    roles: [doorKey(door.space, door.name)],
  });

  /**
   * The link this opens and all it stands on, asked again each time: that it is out, that the live
   * definition still has it, that whoever made it is still here, may still make it and sees all of it.
   */
  const standing = Effect.fn("SpaceOutside.standing")(function* (token: string) {
    const link = yield* linkOf(token);
    if (link === undefined) return undefined;
    const orgId = KinOrgId.make(link.org);
    const maker = KinPersonId.make(link.madeBy);
    const company = yield* store.company(link.org);
    const door = company.c.doors[doorKey(link.space, link.door)];
    if (door === undefined || isPaused(company, door)) return undefined;
    const owner = yield* ownerLevel(orgId, maker);
    const makerWho = yield* store.who(link.org, { id: maker, owner });
    if (!mayMake(makerWho, door) || door.adds !== (link.record === null)) return undefined;
    const who = holderOf(door, link.record);
    const found: Standing = { link, orgId, company, door, who, maker };
    if (link.record === null) return found;
    if (kindOfId(link.record) !== door.kind) return undefined;
    const read = yield* readingFor(link.org, who, door, link.record);
    if (read === undefined || !(yield* seesAll(link.org, makerWho, door, read))) return undefined;
    return { ...found, read };
  });

  const formsOf = (
    c: C,
    door: Door,
    home: string,
    stage: string | null | undefined,
  ): ReadonlyArray<OutsideForm> => {
    const k = c.kinds[door.kind]!;
    if (door.adds)
      return [
        {
          act: "",
          button: "",
          fields: door.show.map((name) =>
            fieldOf(
              k,
              name,
              k.fields[name]!.start === undefined &&
                (k.fields[name]!.d.need === true ||
                  k.fields[name]!.d.need_at?.includes(k.stages[0] ?? "") === true),
              home,
            ),
          ),
        },
      ];
    return door.does.flatMap((move) => {
      const m = k.d.moves![move]!;
      if (!m.from.includes(stage ?? "")) return [];
      return [
        {
          act: move,
          button: labelOf(move, m as never),
          fields: takenBy(k, move).map((name) =>
            fieldOf(k, name, m.asks?.includes(name) === true, home),
          ),
        },
      ];
    });
  };

  /** Every value a page shows, as words. A file is named by a hash only this link makes. */
  const drawn = Effect.fnUntraced(function* (token: string, at: Standing) {
    const { orgId, link, company, door, read } = at;
    const { c } = company;
    const home = (yield* homeCurrency(orgId)) ?? KIN_DEFAULT_HOME_CURRENCY;
    const page = {
      company: (yield* companyName(orgId)) ?? "",
      heading: doorLabel(c, door),
      language: link.language,
      forms: formsOf(c, door, home, read?.stage),
    };
    if (read === undefined) return { ...page, shown: [], lists: [] } satisfies OutsidePage;
    const only = (row: RawRow, names: ReadonlyArray<string>): RawRow => ({
      ...row,
      cells: Object.fromEntries(
        names.flatMap((name) => (name in row.cells ? [[name, row.cells[name]!]] : [])),
      ),
    });
    const row = only(read.row, door.show);
    const lists = read.lists.map(({ rows }, i) =>
      rows.map((one) => only(one, door.lists[i]!.show)),
    );
    const { people, files: held } = mentioned(c, [row, ...lists.flat()]);
    const lookup: Lookup = {
      titles: new Map(),
      people: yield* peopleNames(link.org, [...people]),
      files: yield* store.files(link.org, [...held]),
      home,
    };
    const locale = yield* textLocale(orgId);
    const cell = (k: CKind, one: RawRow, name: string): OutsideCell => {
      const raw = cellIn(one, name);
      const type = typeIn(k, name)?.t;
      if (type === "file" || type === "files")
        return {
          text: "",
          files: [raw ?? []].flat().flatMap((id) => {
            const file = typeof id === "string" ? lookup.files.get(id) : undefined;
            return file === undefined ? [] : [{ ref: nameFor(token, file.id), name: file.name }];
          }),
        };
      // A record keeps times on the company's own clock, so they are said as they are.
      return { text: formatPrintValue(k, name, raw, one.currency, lookup, locale, "UTC") ?? "" };
    };
    const k = c.kinds[door.kind]!;
    return {
      ...page,
      shown: door.show.map((name) => ({ label: partLabel(k, name), ...cell(k, row, name) })),
      lists: door.lists.map((list, i) => {
        const of = c.kinds[list.kind]!;
        return {
          label: kindWords(list.kind, of.d as never).many,
          columns: list.show.map((name) => partLabel(of, name)),
          rows: lists[i]!.map((one) => list.show.map((name) => cell(of, one, name))),
          more: read.lists[i]!.more,
        };
      }),
    } satisfies OutsidePage;
  });

  /** How often each link was read this minute. Kept here alone: a restart starts it again. */
  const reads = new Map<string, number>();
  let readsIn = 0;
  const mayRead = Effect.fnUntraced(function* (token: string) {
    const link = yield* linkOf(token);
    if (link === undefined) return undefined;
    const minute = Math.floor((yield* Clock.currentTimeMillis) / 60_000);
    if (minute !== readsIn) {
      reads.clear();
      readsIn = minute;
    }
    const count = (reads.get(link.id) ?? 0) + 1;
    reads.set(link.id, count);
    return count <= LINK_LIMITS.readsAMinute;
  });
  const open: SpaceOutside["Service"]["open"] = Effect.fn("SpaceOutside.open")(
    function* (token) {
      const may = yield* mayRead(token);
      if (may !== true) return may === false ? ("busy" as const) : undefined;
      const page = yield* withReadSession(
        sql,
        Effect.gen(function* () {
          const at = yield* standing(token);
          return at && { id: at.link.id, page: yield* drawn(token, at) };
        }),
      );
      if (page === undefined) return undefined;
      yield* noteOpened(page.id);
      return page.page;
    },
    settled,
    withSql,
  );

  const admits: SpaceOutside["Service"]["admits"] = Effect.fn("SpaceOutside.admits")(
    function* (token, bytes) {
      const link = yield* linkOf(token);
      if (link === undefined) return "no" as const;
      const most = link.record === null ? LINK_LIMITS.form : LINK_LIMITS.record;
      return (yield* mayTry(link.id, most, bytes)) ? ("yes" as const) : ("busy" as const);
    },
    settled,
    withSql,
  );

  const send: SpaceOutside["Service"]["send"] = Effect.fn("SpaceOutside.send")(
    function* (token, sent) {
      const at = yield* withReadSession(sql, standing(token));
      if (at === undefined) return undefined;
      const { orgId, link, company, door, who, read } = at;
      const k = company.c.kinds[door.kind]!;
      const home = (yield* homeCurrency(orgId)) ?? KIN_DEFAULT_HOME_CURRENCY;
      const form = formsOf(company.c, door, home, read?.stage).find((one) => one.act === sent.act);
      if (form === undefined) return { _tag: "refused", why: "no" } as const;
      const wrong: Record<string, "needed" | "unread" | "long"> = {};
      const values: Record<string, unknown> = {};
      const brought: Array<Filing.NewFile> = [];
      for (const field of form.fields) {
        if (field.holds === "file") {
          const some = sent.files.filter((one) => one.field === field.name);
          if (some.length === 0 && field.need) wrong[field.name] = "needed";
          if (some.length > (field.many ? OUTSIDE_FILES.count : 1)) wrong[field.name] = "unread";
          const keys = some.map((one, i) => {
            const key = `out-${nameFor(token, `${sent.once}:${field.name}:${i}`)}`;
            brought.push({ key, name: one.name, mimeType: one.mimeType, from: { path: one.path } });
            return key;
          });
          if (keys.length) values[field.name] = field.many ? keys : keys[0];
          continue;
        }
        const typed = typedValue(field, k, sent.values[field.name]);
        if ("wrong" in typed) wrong[field.name] = typed.wrong;
        else if (typed.value !== null) values[field.name] = typed.value;
      }
      if (Object.keys(wrong).length) return { _tag: "wrong", fields: wrong } as const;
      const command: Cmd = door.adds
        ? { do: "add", kind: door.kind, with: values }
        : { do: "move", id: link.record!, by: sent.act, with: values };
      const outcome = yield* spaceFiles.outsideAct({
        orgId,
        who,
        commands: [command],
        files: brought,
        requestId: sent.once,
        via: `link:${link.id}`,
        outside: outsideSource("link", [{ k: "link", name: doorLabel(company.c, door) }]),
        still: Effect.map(linkOf(token), (one) => one !== undefined),
      });
      if ("gone" in outcome) return undefined;
      if ("ok" in outcome) {
        if (!outcome.repeat) yield* noteSent(link.id);
        return { _tag: "sent" } as const;
      }
      if ("ask" in outcome) return { _tag: "refused", why: "no" } as const;
      if (outcome.field !== undefined && form.fields.some((one) => one.name === outcome.field))
        return {
          _tag: "wrong",
          fields: { [outcome.field]: outcome.rule === "needs" ? "needed" : "unread" },
        } as const;
      return outcome.rule === "hidden" && outcome.no !== PLAIN
        ? ({ _tag: "refused", why: "said", say: outcome.no } as const)
        : ({ _tag: "refused", why: "no" } as const);
    },
    settled,
    withSql,
  );

  const file: SpaceOutside["Service"]["file"] = Effect.fn("SpaceOutside.file")(
    function* (token, ref) {
      if ((yield* mayRead(token)) !== true) return undefined;
      const at = yield* withReadSession(sql, standing(token));
      if (at?.read === undefined) return undefined;
      const { door, company, read } = at;
      const held = (row: RawRow, names: ReadonlyArray<string>) => {
        const k = company.c.kinds[row.kind]!;
        return names.flatMap((name) =>
          ["file", "files"].includes(typeIn(k, name)?.t ?? "")
            ? [row.cells[name] ?? []].flat()
            : [],
        );
      };
      const id = [
        ...held(read.row, door.show),
        ...read.lists.flatMap(({ rows }, i) =>
          rows.flatMap((row) => held(row, door.lists[i]!.show)),
        ),
      ].find((one) => typeof one === "string" && nameFor(token, one) === ref);
      if (typeof id !== "string") return undefined;
      // Whoever made the link has to be able to open it as well.
      return yield* files.bytesFor(
        at.orgId,
        { _tag: "person", personId: at.maker, ownTap: false },
        id,
      );
    },
    settled,
    withSql,
  );

  const linkFor = Effect.fnUntraced(function* (
    one: SpaceAsker,
    c: C,
    rows: ReadonlyArray<LinkRow>,
  ) {
    const names = yield* one.people([...new Set(rows.map((row) => row.madeBy))]);
    const titles = yield* store.titles(one.org, one.who, [
      ...new Set(rows.flatMap((row) => row.record ?? [])),
    ]);
    return rows.map((row): KinEngineOutLink => {
      const door = c.doors[doorKey(row.space, row.door)];
      return {
        id: row.id,
        label: door === undefined ? labelOf(row.door, undefined) : doorLabel(c, door),
        ...(row.record === null
          ? {}
          : { record: { id: row.record, title: titles.get(row.record) ?? "" } }),
        madeBy: names.get(row.madeBy) ?? "",
        madeAt: row.madeAt,
        ...(row.endsAt === null ? {} : { endsAt: row.endsAt }),
        ...(row.openedAt === null ? {} : { openedAt: row.openedAt }),
        sent: row.sent,
      };
    });
  });

  /** The doors this person could make a link of here, and that would open for whoever got it. */
  const doorsFor = Effect.fnUntraced(function* (
    one: SpaceAsker,
    company: Company,
    input: { readonly space: string; readonly record?: string | undefined },
  ) {
    const { record } = input;
    const near = Object.values(company.c.doors).filter(
      (door) =>
        mayMake(one.who, door) &&
        !isPaused(company, door) &&
        (record === undefined
          ? door.adds && door.space === input.space
          : !door.adds && door.kind === kindOfId(record)),
    );
    if (record === undefined || near.length === 0) return near;
    if ((yield* store.record(one.org, one.who, record)) === undefined) return [];
    return yield* Effect.filter(near, (door) =>
      Effect.gen(function* () {
        const read = yield* readingFor(one.org, holderOf(door, record), door, record);
        return read !== undefined && (yield* seesAll(one.org, one.who, door, read));
      }),
    );
  });

  const out: SpaceOutside["Service"]["out"] = Effect.fn("SpaceOutside.out")(
    function* (people, input) {
      const one = yield* engine.asker(people, input.orgId);
      const company = yield* store.company(one.org);
      const doors = yield* doorsFor(one, company, input);
      const rows = yield* linksOut(
        one.org,
        input.record === undefined ? { space: input.space } : { record: input.record },
      );
      const theirs = rows.filter((row) => one.who.owner || row.madeBy === one.person.personId);
      return {
        doors: doors.map((door): KinEngineDoor => {
          const days = daysOf(door);
          return {
            space: door.space,
            door: door.name,
            label: doorLabel(company.c, door),
            says: doorSays(company.c, door),
            form: door.adds,
            ...(days === undefined ? {} : { days }),
          };
        }),
        links: yield* linkFor(one, company.c, theirs),
        reachable: (yield* address) !== undefined,
      };
    },
    settled,
    withSql,
  );

  const makeLink: SpaceOutside["Service"]["make"] = Effect.fn("SpaceOutside.make")(
    function* (people, input) {
      const one = yield* engine.asker(people, input.orgId);
      const company = yield* store.company(one.org);
      const door = (yield* doorsFor(one, company, input)).find(
        (it) => it.name === input.door && it.space === input.space,
      );
      if (door === undefined) return yield* NOT_THEIRS;
      const origin = yield* address;
      if (origin === undefined)
        return yield* refusing(
          "Nobody outside can reach this host, so a link wouldn't open for them. Give it an address on the internet first.",
        );
      if ((yield* linksOut(one.org, { space: door.space })).length >= MOST_OUT)
        return yield* new KinChatError({
          reason: "limit",
          message: `${MOST_OUT} links are out here already. Take some back first.`,
        });
      const token = newToken();
      const row = yield* addLink(
        {
          org: one.org,
          space: door.space,
          door: door.name,
          record: input.record ?? null,
          language: input.language ?? null,
          madeBy: one.person.personId,
          days: daysOf(door),
        },
        token,
      );
      const [link] = yield* linkFor(one, company.c, [row]);
      return { url: `${origin}${KIN_OUTSIDE_ROUTE}#${token}`, link: link! };
    },
    settled,
    withSql,
  );

  const takeBack: SpaceOutside["Service"]["takeBack"] = Effect.fn("SpaceOutside.takeBack")(
    function* (people, input) {
      const one = yield* engine.asker(people, input.orgId);
      const row = yield* linkById(one.org, input.id);
      if (row === undefined || !(one.who.owner || row.madeBy === one.person.personId))
        return yield* NOT_THEIRS;
      yield* dropLink(one.org, row.id, one.person.personId);
      return { ok: true } as const;
    },
    settled,
    withSql,
  );

  return SpaceOutside.of({ out, make: makeLink, takeBack, open, admits, send, file });
});

export const layer = Layer.effect(SpaceOutside, make).pipe(Layer.provide(Filing.layer));
