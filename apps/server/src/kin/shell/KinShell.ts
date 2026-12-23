import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  KinChatError,
  KinShell as Shell,
  KinShellSection,
  type KinOrgId,
} from "@t3tools/contracts";
import { SqlError, UnknownError } from "effect/sql/SqlError";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { listSectionRefused, type SectionId } from "./sections.ts";

const BUILT_INS = [
  "clients",
  "deals",
  "money",
  "invoices",
  "docs",
] as const satisfies readonly SectionId[];

const BUILT_IN_DOCK_SECTIONS = ["docs", "money", "clients"] as const satisfies readonly SectionId[];

export const defaultShell = (): Shell => ({
  rev: 0,
  sections: BUILT_INS.map((id) => ({ id, on: true })),
});

const SectionsJson = Schema.fromJsonString(Schema.Array(KinShellSection));

const decode = Schema.decodeUnknownEffect(SectionsJson);

const encode = Schema.encodeEffect(SectionsJson);

/** A company list shown as a section of its own: `list:<its id>`. */
export const listSectionId = (listId: string): `list:${string}` => `list:${listId}`;

/** The list a section id names, or undefined for a built-in or unknown id. */
export const listOfSection = (id: string) =>
  /^list:[a-z][a-z0-9_]{1,39}$/.test(id) ? id.slice(5) : undefined;

/** Built-ins in their fixed order, then each list section once, in the order added. */
const ordered = (sections: readonly KinShellSection[]) => [
  ...BUILT_INS.map((id) => sections.find((section) => section.id === id) ?? { id, on: true }),
  ...sections.filter(
    (section, index) =>
      listOfSection(section.id) !== undefined &&
      sections.findIndex((one) => one.id === section.id) === index,
  ),
];

const storedOn = (shell: Pick<Shell, "sections">, id: SectionId) =>
  shell.sections.find((section) => section.id === id)?.on !== false;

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

/** An older stored label is shown with what a label may not hold removed. */
const cleanLabel = (label: string | undefined) => label?.replace(UNSAFE, "").trim() || undefined;

const labelsOf = ({ id, on, name, noun, dock }: KinShellSection): KinShellSection => {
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
const caches = new WeakMap<SqlClient.SqlClient, Map<KinOrgId, { shell?: Shell }>>();

const cacheFor = (sql: SqlClient.SqlClient) => {
  const cache = caches.get(sql) ?? new Map<KinOrgId, { shell?: Shell }>();
  caches.set(sql, cache);
  return cache;
};

export const invalidate = Effect.fn("KinShell.invalidate")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  cacheFor(sql).delete(orgId);
});

const INVALID_SHELL_MESSAGE = "Invalid company shell in storage.";

const read = Effect.fn("KinShell.read")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ shellJson: string; rev: number }>`SELECT shell_json AS "shellJson", rev
    FROM kin_company_shell WHERE org_id = ${orgId}`;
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

export const get = Effect.fn("KinShell.get")(function* (orgId: KinOrgId) {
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

export const sectionOnFor = Effect.fn("KinShell.sectionOn")(function* (
  orgId: KinOrgId,
  id: SectionId,
) {
  return sectionOn(yield* get(orgId), id);
});

const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });

const dockRefusal = (sections: readonly KinShellSection[], held: readonly KinShellSection[]) => {
  const docked = (section: KinShellSection) =>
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
export const listSectionsRefusal = Effect.fn("KinShell.listSectionsRefusal")(function* (
  orgId: KinOrgId,
  sections: readonly KinShellSection[],
  held: readonly KinShellSection[] = [],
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
    FROM kin_registers WHERE org_id = ${orgId} AND built_in = 0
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
 * Writes the next revision over `before` in the caller's transaction, for every reader after it
 * commits. Open Work pages restart only when a built-in switch takes effect: a list section gates
 * no Work row, so it moves the shell and pulse topics alone, as a rename does.
 */
const HIDES_PROMISES = ["deals", "clients"] as const;

const save = Effect.fn("KinShell.save")(function* (
  orgId: KinOrgId,
  personId: string,
  before: Shell,
  sections: readonly KinShellSection[],
) {
  const sql = yield* SqlClient.SqlClient;
  const refresh = yield* KinRefreshObserver;
  const next = before.rev + 1;
  const after = { rev: next, sections };
  yield* sql`INSERT INTO kin_company_shell (org_id, shell_json, rev, set_by, set_at)
    VALUES (${orgId}, ${yield* encode(sections)}, ${next}, ${personId}, ${yield* Clock.currentTimeMillis})
    ON CONFLICT (org_id) DO UPDATE SET shell_json = excluded.shell_json, rev = excluded.rev,
      set_by = excluded.set_by, set_at = excluded.set_at`;
  yield* sql.afterCommit(invalidate(orgId));
  yield* refresh.touch(orgId, "shell");
  // The open attention stream has its own counter, even though the sensed rows haven't moved.
  yield* refresh.touch(orgId, "pulse");
  if (BUILT_INS.some((id) => sectionOn(before, id) !== sectionOn(after, id))) {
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
  current: readonly KinShellSection[],
  listId: string,
  dock: boolean | undefined,
) => {
  const id = listSectionId(listId);
  const shown = { id, on: true, ...(dock === undefined ? {} : { dock }) };
  return current.some((section) => section.id === id)
    ? current.map((section) => (section.id === id ? { ...section, ...shown } : section))
    : [...current, shown];
};

/**
 * Shows a list as a section, switched on, in the caller's transaction: the owner-level answer on
 * the list's own card (`registers.defineList`) is who set it. `dock` given sets its dock switch.
 */
export const showList = Effect.fn("KinShell.showList")(function* (
  orgId: KinOrgId,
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
