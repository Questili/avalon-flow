import {
  AvalonChatError,
  AvalonShell as Shell,
  AvalonShellSection,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { liveScopes } from "../access/liveScopes.ts";
import * as SqlClient from "effect/sql/SqlClient";
import { SqlError, UnknownError } from "effect/sql/SqlError";

import { AvalonRefreshObserver, AvalonWorkRefresh } from "../chat/AvalonRefreshHub.ts";
import { isOwnerLevelSql } from "../people/AvalonAccess.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { listSectionRefused, type SectionId } from "./sections.ts";

const BUILT_INS = [
  "clients",
  "deals",
  "money",
  "invoices",
  "docs",
] as const satisfies readonly SectionId[];
const BUILT_IN_DOCK_SECTIONS = ["docs", "money", "clients"] as const satisfies readonly SectionId[];
export const canDockBuiltIn = (id: string) => BUILT_IN_DOCK_SECTIONS.some((one) => one === id);

export const defaultShell = (): Shell => ({
  rev: 0,
  sections: BUILT_INS.map((id) => ({ id, on: true })),
});
const SectionsJson = Schema.fromJsonString(Schema.Array(AvalonShellSection));
const decode = Schema.decodeUnknownEffect(SectionsJson);
const encode = Schema.encodeEffect(SectionsJson);

/** A company list shown as a section of its own: `list:<its id>`. */
export const listSectionId = (listId: string): `list:${string}` => `list:${listId}`;
/** The list a section id names, or undefined for a built-in or unknown id. */
export const listOfSection = (id: string) =>
  /^list:[a-z][a-z0-9_]{1,39}$/.test(id) ? id.slice(5) : undefined;

/** Built-ins in their fixed order, then each list section once, in the order added. */
const ordered = (sections: readonly AvalonShellSection[]) => [
  ...BUILT_INS.map((id) => sections.find((section) => section.id === id) ?? { id, on: true }),
  ...sections.filter(
    (section, index) =>
      listOfSection(section.id) !== undefined &&
      sections.findIndex((one) => one.id === section.id) === index,
  ),
];

const storedOn = (shell: Pick<Shell, "sections">, id: SectionId) =>
  shell.sections.find((section) => section.id === id)?.on !== false;

/** Every built-in section switched on: no tool or record is kept from an agent by the shell. */
export const builtInsOn = (shell: Shell) => BUILT_INS.every((id) => storedOn(shell, id));

/** A list is a section only while the shell names it and its switch is on. */
export const listSectionOn = (shell: Shell, listId: string) =>
  shell.sections.some((section) => section.id === listSectionId(listId) && section.on);

export const sectionOn = (shell: Shell, id: SectionId) =>
  storedOn(shell, id) &&
  (id !== "deals" || storedOn(shell, "clients")) &&
  (id !== "invoices" || storedOn(shell, "money"));

export const sectionName = (shell: Shell, id: SectionId) =>
  (id === "clients" ? shell.sections.find((section) => section.id === id)?.name : undefined) ??
  {
    clients: "Clients",
    deals: "Deals",
    money: "Money",
    invoices: "Invoices and quotes",
    docs: "Files",
  }[id];

// One line of plain text: no line breaks, controls, or direction and other format marks.
const UNSAFE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const hasControl = (label: string) => label.search(UNSAFE) >= 0;
/** An older stored label is shown with what a label may not hold removed. */
const cleanLabel = (label: string | undefined) => label?.replace(UNSAFE, "").trim() || undefined;

const labelsOf = ({ id, on, name, noun, dock }: AvalonShellSection): AvalonShellSection => {
  const plural = cleanLabel(name);
  const singular = cleanLabel(noun);
  return {
    id,
    on,
    ...(id === "clients" && plural ? { name: plural } : {}),
    ...(id === "clients" && singular ? { noun: singular } : {}),
    ...(dock === undefined ? {} : { dock }),
  };
};

// Share each database's latest revision across readers, never across database instances.
const caches = new WeakMap<SqlClient.SqlClient, Map<AvalonOrgId, { shell?: Shell }>>();
const cacheFor = (sql: SqlClient.SqlClient) => {
  const cache = caches.get(sql) ?? new Map<AvalonOrgId, { shell?: Shell }>();
  caches.set(sql, cache);
  return cache;
};

export const invalidate = Effect.fn("AvalonShell.invalidate")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  cacheFor(sql).delete(orgId);
});

const INVALID_SHELL_MESSAGE = "Invalid company shell in storage.";

const read = Effect.fn("AvalonShell.read")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ shellJson: string; rev: number }>`SELECT shell_json AS "shellJson", rev
    FROM avalon_company_shell WHERE org_id = ${orgId}`;
  if (row === undefined) return defaultShell();
  const sections = yield* decode(row.shellJson).pipe(
    Effect.mapError(
      (cause) =>
        new SqlError({
          reason: new UnknownError({
            message: INVALID_SHELL_MESSAGE,
            cause,
          }),
        }),
    ),
  );
  return { rev: row.rev, sections: ordered(sections).map(labelsOf) };
});

export const get = Effect.fn("AvalonShell.get")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  // A snapshot must neither borrow a newer revision nor populate the shared cache.
  if (Option.isSome(yield* Effect.serviceOption(sql.transactionService))) return yield* read(orgId);
  const cache = cacheFor(sql);
  const slot = cache.get(orgId) ?? {};
  if (slot.shell !== undefined) return slot.shell;
  cache.set(orgId, slot);
  const shell = yield* read(orgId);
  // A commit can drop this slot while its read is in flight.
  slot.shell = shell;
  return shell;
});

export const getForDisplay = Effect.fn("AvalonShell.getForDisplay")(function* (orgId: AvalonOrgId) {
  return yield* get(orgId).pipe(
    Effect.catch(
      Effect.fnUntraced(function* (error) {
        yield* Effect.logWarning("Avalon couldn't read the company shell; using defaults.", {
          orgId,
        });
        if (error.reason._tag !== "UnknownError" || error.reason.message !== INVALID_SHELL_MESSAGE)
          return defaultShell();
        const sql = yield* SqlClient.SqlClient;
        const rev = yield* sql<{
          rev: number;
        }>`SELECT rev FROM avalon_company_shell WHERE org_id = ${orgId}`.pipe(
          Effect.map(([row]) =>
            typeof row?.rev === "number" && Number.isInteger(row.rev) && row.rev >= 0 ? row.rev : 0,
          ),
          Effect.orElseSucceed(() => 0),
        );
        return { ...defaultShell(), rev };
      }),
    ),
  );
});

export const sectionOnFor = Effect.fn("AvalonShell.sectionOn")(function* (
  orgId: AvalonOrgId,
  id: SectionId,
) {
  return sectionOn(yield* get(orgId), id);
});

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const conflict = new AvalonChatError({
  reason: "conflict",
  message:
    "Someone else changed the sections just now, so nothing was saved. Check them and save again.",
});
/**
 * Why the setter refuses a section change, in its own words. An agent's proposal checks
 * the same rules before making its card.
 */
export const shellRefusal = (input: readonly AvalonShellSection[]): string | undefined => {
  for (const { id, on, name, noun, dock } of ordered(input)) {
    if (input.filter((section) => section.id === id).length > 1)
      return "A section can only be set once.";
    if (id === "docs" && !on) return "Docs can't be turned off.";
    if (dock !== undefined && listOfSection(id) === undefined && !canDockBuiltIn(id))
      return "Only Money, Clients and Docs have a place in the dock.";
    for (const label of [name, noun]) {
      if (label === undefined) continue;
      if (hasControl(label)) return "A name is one line of plain text.";
      if (label.trim().length > 40) return "A name can be at most 40 characters.";
    }
  }
  return undefined;
};

const dockRefusal = (
  sections: readonly AvalonShellSection[],
  held: readonly AvalonShellSection[],
) => {
  const docked = (section: AvalonShellSection) =>
    listOfSection(section.id) !== undefined && section.on && section.dock === true;
  const next = sections.filter(docked);
  const builtInsDocked = BUILT_IN_DOCK_SECTIONS.filter((id) => {
    const section = sections.find((one) => one.id === id);
    return section?.on !== false && section?.dock !== false;
  });
  const room = 5 - (2 + builtInsDocked.length);
  if (
    next.length > room &&
    (next.some((one) => !held.some((before) => before.id === one.id && docked(before))) ||
      held.some((before) => before.dock === false && builtInsDocked.some((id) => id === before.id)))
  )
    return "The dock holds five places. Take one out of the dock first.";
  return undefined;
};

/**
 * Why one of these list sections can't be in the shell, in the setter's words; else undefined. A
 * section the shell already `held` stays whatever its list has become: put away, it waits there.
 */
export const listSectionsRefusal = Effect.fn("AvalonShell.listSectionsRefusal")(function* (
  orgId: AvalonOrgId,
  sections: readonly AvalonShellSection[],
  held: readonly AvalonShellSection[] = [],
) {
  const lists = sections.flatMap((section) =>
    held.some((one) => one.id === section.id) ? [] : (listOfSection(section.id) ?? []),
  );
  if (lists.length === 0) return dockRefusal(sections, held);
  const sql = yield* SqlClient.SqlClient;
  const defined = yield* sql<{
    id: string;
    name: string;
    payments: number | null;
    bankRegister: number;
    archivedAt: number | null;
  }>`SELECT register_id AS id, name, archived_at AS "archivedAt",
      json_extract(definition_json, '$.payments') AS payments, bank_register AS "bankRegister"
    FROM avalon_registers WHERE org_id = ${orgId} AND built_in = 0
      AND register_id IN ${sql.in(lists)} ORDER BY register_id`;
  for (const id of lists) {
    const list = defined.find((one) => one.id === id && one.archivedAt === null);
    if (list === undefined) return `There is no list ${id} to show as a section.`;
    if (listSectionRefused(list))
      return `${list.name} has its place in Avalon Flow already, so it can't be a section of its own.`;
  }
  return dockRefusal(sections, held);
});

/**
 * The setter's sections with those it wasn't shown put back where they were: a put-away list's
 * section is in nobody's shell (`shellFor`), so a save without it is no ask to take it out.
 */
const withPutAway = Effect.fn("AvalonShell.withPutAway")(function* (
  orgId: AvalonOrgId,
  previous: readonly AvalonShellSection[],
  input: readonly AvalonShellSection[],
) {
  const missing = previous.flatMap((section) => {
    const list = listOfSection(section.id);
    return list === undefined || input.some((one) => one.id === section.id) ? [] : [list];
  });
  if (missing.length === 0) return input;
  const sql = yield* SqlClient.SqlClient;
  const away = new Set<string>(
    (yield* sql<{ id: string }>`SELECT register_id AS id FROM avalon_registers
      WHERE org_id = ${orgId} AND built_in = 0 AND archived_at IS NOT NULL
        AND register_id IN ${sql.in(missing)} ORDER BY register_id`).map((row) =>
      listSectionId(row.id),
    ),
  );
  const out = [...input];
  previous.forEach((section, index) => {
    if (!away.has(section.id)) return;
    const before = previous
      .slice(0, index)
      .findLast((one) => out.some((kept) => kept.id === one.id));
    out.splice(
      before === undefined ? 0 : out.findIndex((kept) => kept.id === before.id) + 1,
      0,
      section,
    );
  });
  return out;
});

/**
 * Writes the next revision over `before` in the caller's transaction, for every reader after it
 * commits. Open Work pages restart only when a built-in switch takes effect: a list section gates
 * no Work row, so it moves the shell and pulse topics alone, as a rename does.
 */
const HIDES_PROMISES = ["deals", "clients"] as const;

const save = Effect.fn("AvalonShell.save")(function* (
  orgId: AvalonOrgId,
  personId: string,
  before: Shell,
  sections: readonly AvalonShellSection[],
) {
  const sql = yield* SqlClient.SqlClient;
  const refresh = yield* AvalonRefreshObserver;
  const refreshWork = yield* AvalonWorkRefresh;
  const next = before.rev + 1;
  const after = { rev: next, sections };
  yield* sql`INSERT INTO avalon_company_shell (org_id, shell_json, rev, set_by, set_at)
    VALUES (${orgId}, ${yield* encode(sections)}, ${next}, ${personId}, ${yield* Clock.currentTimeMillis})
    ON CONFLICT (org_id) DO UPDATE SET shell_json = excluded.shell_json, rev = excluded.rev,
      set_by = excluded.set_by, set_at = excluded.set_at`;
  yield* sql.afterCommit(invalidate(orgId));
  yield* refresh.touch(orgId, "shell");
  // The open attention stream has its own counter, even though the sensed rows haven't moved.
  yield* refresh.touch(orgId, "pulse");
  if (BUILT_INS.some((id) => sectionOn(before, id) !== sectionOn(after, id))) {
    // A section off closes its team lists and the promises on its deals: their entries are
    // where that leaves them before Work reads again.
    yield* liveScopes(sql).followListFacts(orgId);
    yield* refreshWork(orgId);
  }
  // Deals or Clients off hides promises on deals: their task chats drop whoever no longer sees them.
  if (HIDES_PROMISES.some((id) => sectionOn(before, id) && !sectionOn(after, id))) {
    const { pruneTaskChatsForLostAccess } = yield* Effect.promise(
      () => import("../work/taskDiscuss.ts"),
    );
    yield* pruneTaskChatsForLostAccess(orgId);
  }
  return after;
});

const withListShown = (
  current: readonly AvalonShellSection[],
  listId: string,
  dock: boolean | undefined,
) => {
  const id = listSectionId(listId);
  const shown = { id, on: true, ...(dock === undefined ? {} : { dock }) };
  return current.some((section) => section.id === id)
    ? current.map((section) => (section.id === id ? { ...section, ...shown } : section))
    : [...current, shown];
};

export const listDockRefusal = Effect.fn("AvalonShell.listDockRefusal")(function* (
  orgId: AvalonOrgId,
  listId: string,
  dock: boolean | undefined,
) {
  const { sections } = yield* get(orgId);
  return dockRefusal(withListShown(sections, listId, dock), sections);
});

/**
 * Shows a list as a section, switched on, in the caller's transaction: the owner-level answer on
 * the list's own card (`registers.defineList`) is who set it. `dock` given sets its dock switch.
 */
export const showList = Effect.fn("AvalonShell.showList")(function* (
  orgId: AvalonOrgId,
  listId: string,
  dock: boolean | undefined,
  personId: string,
) {
  const current = yield* get(orgId);
  const sections = withListShown(current.sections, listId, dock);
  const refusal = yield* listSectionsRefusal(orgId, sections, current.sections);
  if (refusal !== undefined) return yield* invalid(refusal);
  return yield* save(orgId, personId, current, sections.map(labelsOf));
});

export const set = Effect.fn("AvalonShell.set")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  rev: number,
  input: readonly AvalonShellSection[],
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql
    .withTransaction(
      Effect.gen(function* () {
        const [allowed] = yield* sql`SELECT 1 FROM avalon_people p WHERE p.org_id = ${orgId}
      AND p.person_id = ${personId} AND p.removed_at IS NULL AND ${sql.literal(isOwnerLevelSql("p"))}`;
        if (allowed === undefined)
          return yield* new AvalonChatError({
            reason: "not_allowed",
            message: REFUSAL_WORDS.ownerOnly,
          });
        const [stored] = yield* sql<{
          rev: number;
          shellJson: string;
        }>`SELECT rev, shell_json AS "shellJson" FROM avalon_company_shell WHERE org_id = ${orgId}`;
        if (rev !== (stored?.rev ?? 0)) return yield* conflict;
        const previous =
          stored === undefined
            ? undefined
            : Option.getOrUndefined(yield* Effect.option(decode(stored.shellJson)));
        const refusal = shellRefusal(input);
        if (refusal !== undefined) return yield* invalid(refusal);
        const sections = ordered(yield* withPutAway(orgId, previous ?? [], input)).map(labelsOf);
        const lists = yield* listSectionsRefusal(orgId, sections, previous);
        if (lists !== undefined) return yield* invalid(lists);
        return yield* save(orgId, personId, { rev, sections: previous ?? [] }, sections);
      }),
    )
    .pipe(
      Effect.catchTags({
        SqlError: () =>
          Effect.fail(
            new AvalonChatError({
              reason: "unavailable",
              message: "Avalon Flow couldn't save this company's sections.",
            }),
          ),
        SchemaError: () =>
          Effect.fail(invalid("Use a name and singular name of at most 40 characters.")),
      }),
    );
});

export class AvalonShell extends Context.Service<
  AvalonShell,
  {
    readonly get: (
      orgId: AvalonOrgId,
    ) => Effect.Effect<Shell, Effect.Error<ReturnType<typeof get>>>;
    readonly set: (
      orgId: AvalonOrgId,
      personId: AvalonPersonId,
      rev: number,
      sections: readonly AvalonShellSection[],
    ) => Effect.Effect<Shell, AvalonChatError>;
    readonly sectionOn: (
      orgId: AvalonOrgId,
      id: SectionId,
    ) => Effect.Effect<boolean, Effect.Error<ReturnType<typeof get>>>;
  }
>()("t3/avalon/shell/AvalonShell") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const refresh = yield* AvalonRefreshObserver;
  const refreshWork = yield* AvalonWorkRefresh;
  // Chat sits above the shell's modules; loaded here, not at module init, to keep them acyclic.
  const { AvalonChatRepository } = yield* Effect.promise(
    () => import("../chat/AvalonChatRepository.ts"),
  );
  const { AvalonChatHub } = yield* Effect.promise(() => import("../chat/AvalonChatHub.ts"));
  const chatRepo = yield* Effect.serviceOption(AvalonChatRepository);
  const chatHub = yield* Effect.serviceOption(AvalonChatHub);
  const withChat = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Option.isSome(chatRepo) && Option.isSome(chatHub)
      ? effect.pipe(
          Effect.provideService(AvalonChatRepository, chatRepo.value),
          Effect.provideService(AvalonChatHub, chatHub.value),
        )
      : effect;
  // These wrappers supply the database and observer; the operations own the spans.
  return AvalonShell.of({
    get: Effect.fnUntraced(function* (orgId) {
      return yield* get(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    }),
    set: Effect.fnUntraced(function* (orgId, personId, rev, sections) {
      return yield* set(orgId, personId, rev, sections).pipe(
        withChat,
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.provideService(AvalonRefreshObserver, refresh),
        Effect.provideService(AvalonWorkRefresh, refreshWork),
      );
    }),
    sectionOn: Effect.fnUntraced(function* (orgId, id) {
      return yield* sectionOnFor(orgId, id).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    }),
  });
});
export const layer = Layer.effect(AvalonShell, make);
