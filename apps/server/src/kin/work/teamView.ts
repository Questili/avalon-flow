import {
  kinCurrenciesWithDecimals,
  type KinAgentId,
  KinChatError,
  type KinOrgId,
  type KinRecordId,
  type KinRecordKey,
  type KinPersonId,
  type KinRecord,
  type KinRecordChange,
  type KinRecordDetail,
  type KinRecordCan,
  type KinRecordLink,
  KIN_LISTS_NEVER_TEAM,
  KIN_RECORD_LINKED_FROM_CAP,
  type KinRecordState,
  type KinWorkPrincipal,
} from "@t3tools/contracts";
import { governedTransition } from "../spaces/workSources.ts";
import { spacedName } from "./nameMatch.ts";
import { get as shellOf, sectionName, sectionOn, sectionOnFor } from "../shell/KinShell.ts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { inPersonScopeSql } from "../access/scopeSight.ts";
import { personReads } from "../chat/sharing.ts";
import {
  docInheritedSensitive,
  docKeyWithheld,
  docMoneyDocsOf,
  docOwnOpen as kinDocOwnOpen,
  docPictureOrigin,
  docPictureVersionSeen,
} from "../docs/docRules.ts";
import { isOwnerLevelSql } from "../people/KinAccess.ts";
import { holds } from "../people/handoverRows.ts";
import { directKey } from "../lead/LeadAccess.ts";
import { targetless } from "../numbers/numberRows.ts";
import { approvedDocOrigin } from "../questions/approval.ts";
import { LISTS, TEAM_LIST_RESERVED } from "./lists.ts";
import { contactField, listDef, sensitiveKeys, RegisterActionKey } from "./registers.ts";
import { FUNDED_BY } from "./reimbursement.ts";
import {
  inheritedSensitive,
  iso,
  issuedNumber,
  keySensitive,
  keyWithheld,
  notFound,
  ownerOnly,
  type RecordRow,
  samePrincipal,
  sensitiveNow,
  wordsOf,
} from "./recordRows.ts";
import { typedSql } from "../chat/keySent.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";

// SQLite 3.54 can replan on a bare comparison or LIMIT parameter. Unary + keeps the value bound
// and unchanged, without letting the planner specialize on it.
export const stableBinding = (sql: SqlClient.SqlClient, value: string | number) => sql`(+${value})`;

/** Lists a project's people write in, inside that project; quotes and invoices only as drafts, with Money. */
const PROJECT_LISTS = ["work", "milestones", "docs", "quotes", "invoices"] as const;
const DRAFT_LISTS = ["quotes", "invoices"] as const;
/** What a project's people see of it beside their scopes, whatever their switches (a goal's money progress follows Money). */
const PROJECT_SIGHT = ["work", "milestones", "goals", "projects", "clients", "contacts"] as const;
/** Registers that are not one of the company's lists of money and records. */
const NOT_LISTS = [
  "work",
  "milestones",
  "docs",
  "clients",
  "contacts",
  "projects",
  "deals",
  "bank_transactions",
];

/**
 * `r` is a bank row: in Kin's own register, or the list Kin marked as the bank when it adopted it
 * (`ensureBankList`). The bank stays the owner's however it is named; a name is just a name.
 */
export const bankRow = (sql: SqlClient.SqlClient) =>
  sql`(r.register_id = 'bank_transactions' OR EXISTS (SELECT 1 FROM kin_registers bk
    WHERE bk.org_id = r.org_id AND bk.register_id = r.register_id AND bk.bank_register = 1))`;

/** A place the owner switched on for this person (`kin_people.sees_*`). */
const placeOn = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
  place: "sees_clients" | "sees_docs" | "sees_money",
) =>
  sql`EXISTS (SELECT 1 FROM kin_people sp WHERE sp.org_id = r.org_id AND sp.person_id = ${typeof personId === "string" ? stableBinding(sql, personId) : personId}
    AND sp.${sql.literal(place)} = 1 AND sp.removed_at IS NULL)`;

/** This person keeps the books (`kin_handovers`); `inOwnProject` still asks for their Money switch. */
const keepsBooks = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) =>
  sql`EXISTS (SELECT 1 FROM kin_handovers bh WHERE bh.org_id = r.org_id AND bh.thing = 'books'
    AND bh.person_id = ${typeof personId === "string" ? stableBinding(sql, personId) : personId})`;

const listMoneyFor = (
  sql: SqlClient.SqlClient,
  people: ReadonlyArray<KinPersonId | Statement.Fragment>,
) =>
  sql`(r.register_id IN ${sql.in(TEAM_LIST_RESERVED)} OR ${
    people.length === 0
      ? sql`0 = 1`
      : sql.and(
          people.map(
            (person) =>
              sql`(${placeOn(sql, person, "sees_money")} OR ${legacyPersonSees(sql, person)})`,
          ),
        )
  })`;

export const listMoneySeenBy = (sql: SqlClient.SqlClient, viewer: KinViewer) =>
  viewer._tag === "ownerLevel"
    ? sql`1 = 1`
    : sql`CASE WHEN ${listMoneyFor(sql, viewer.people)} THEN 1 ELSE 0 END`;

const privateFieldSpec = (sql: SqlClient.SqlClient) =>
  sql`(json_extract(spec.value, '$.sensitive') = 1 OR json_extract(spec.value, '$.type') = 'money')`;

export const privateListField = (sql: SqlClient.SqlClient, key: string | Statement.Fragment) =>
  sql`EXISTS (SELECT 1 FROM kin_registers g, json_each(g.definition_json, '$.fields') spec
    WHERE g.org_id = r.org_id AND g.register_id = r.register_id
      AND json_extract(spec.value, '$.key') = ${key}
      AND ${privateFieldSpec(sql)})`;

export const listNumberSeenBy = (sql: SqlClient.SqlClient, viewer: KinViewer) =>
  viewer._tag === "ownerLevel"
    ? sql`1 = 1`
    : sql`(${listMoneySeenBy(sql, viewer)} OR NOT ${privateListField(sql, "number")})`;

/**
 * `r` carries no label of the owner's own: money lists label every entry sensitive by default
 * (`registers.ts`), which hides it from no one the owner let see it.
 */
const ownLabelOff = (sql: SqlClient.SqlClient) =>
  sql`(r.sensitive = 0 OR EXISTS (SELECT 1 FROM kin_registers g WHERE g.org_id = r.org_id
    AND g.register_id = r.register_id AND g.built_in = 0
    AND json_extract(g.definition_json, '$.sensitive') = 1))`;

/** `r`'s project (or `r`, given `r.record_id`) names this person among its `fields.members`. */
const onProject = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
  project = sql`r.project_id`,
) =>
  sql`EXISTS (SELECT 1 FROM kin_records mp, json_each(mp.fields_json, '$.members') m
    WHERE mp.org_id = r.org_id AND mp.register_id = 'projects' AND mp.record_id = ${project}
      AND m.value = 'person:' || ${personId})`;

/** `r` is filed under (or is) a project this person leads, is a member of, or holds a task in. */
const projectPerson = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
  project = sql`r.project_id`,
) =>
  sql`(${onProject(sql, personId, project)} OR EXISTS (SELECT 1 FROM kin_records pw
    WHERE pw.org_id = r.org_id AND pw.owner_kind = 'person' AND pw.owner_id = ${personId}
      AND ((pw.register_id = 'work' AND pw.project_id = ${project})
        OR (pw.register_id = 'projects' AND pw.record_id = ${project}))))`;

/**
 * `r` is unlabelled, no bank row, and a project of theirs (`projectPerson`) or filed under one; with
 * Clients, its client or a contact; money-list entries need Money, and with the books
 * (`keepsBooks`) need no project. Each way in finds its project by key or client
 * (`idx_kin_records_party`; `+` keeps the planner off the list's own index), never by scanning.
 */
const inOwnProject = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) => {
  const clientProject = (party: Statement.Fragment) =>
    sql`EXISTS (SELECT 1 FROM kin_records lp WHERE lp.org_id = r.org_id AND lp.party_id = ${party}
      AND +lp.register_id = 'projects' AND ${projectPerson(sql, personId, sql`lp.record_id`)})`;
  return sql`(NOT ${scopeLabelled(sql)} AND NOT ${bankRow(sql)}
    AND (r.register_id IN ${sql.in(PROJECT_SIGHT)}
      OR (r.register_id NOT IN ${sql.in(NOT_LISTS)} AND ${placeOn(sql, personId, "sees_money")}))
    AND ((r.register_id = 'projects' AND ${projectPerson(sql, personId, sql`r.record_id`)})
      OR (r.project_id IS NOT NULL AND ${projectPerson(sql, personId)})
      OR (r.register_id = 'clients' AND ${placeOn(sql, personId, "sees_clients")}
        AND ${clientProject(sql`r.record_id`)})
      OR (r.register_id = 'contacts' AND r.party_id IS NOT NULL
        AND ${placeOn(sql, personId, "sees_clients")} AND ${clientProject(sql`r.party_id`)})
      OR (r.register_id IN ${sql.in(KIN_LISTS_NEVER_TEAM)} AND ${keepsBooks(sql, personId)})))`;
};

/** Every picture's doc (`kin_picture`) has an origin key that starts with this. */
export const PICTURE_DOC_ORIGIN = "picture:";
const PICTURE_DOC_PATTERN = `'${PICTURE_DOC_ORIGIN.replaceAll("'", "''")}%'`;

export const pictureOrigin = (sql: SqlClient.SqlClient) =>
  sql`r.origin_key LIKE ${sql.literal(PICTURE_DOC_PATTERN)}`;

/**
 * Version `pv` of a picture was made in a turn others read and posted on a reply this person reads
 * now: in its chat, from their join on (`personReads`). `keptImages`: its images whose chat was
 * cleared that this person still opens as a reader of then (`KinChatService`), read as that reply.
 */
const pictureVersionReader = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
  keptImages: ReadonlyArray<string> = [],
) =>
  sql`COALESCE(pv.audience = 'shared' AND (EXISTS (SELECT 1 FROM kin_picture_images pi
    JOIN kin_message_attachments pa ON pa.org_id = pi.org_id AND pa.attachment_id = pi.attachment_id
    JOIN kin_messages ON kin_messages.org_id = pa.org_id AND kin_messages.message_id = pa.message_id
    WHERE pi.org_id = pv.org_id AND pi.record_id = pv.record_id AND pi.version = pv.version
      AND kin_messages.status <> 'deleted' AND ${personReads(sql, typeof personId === "string" ? stableBinding(sql, personId) : personId)})${
        keptImages.length === 0
          ? sql``
          : sql` OR EXISTS (SELECT 1 FROM kin_picture_images pi
            WHERE pi.org_id = pv.org_id AND pi.record_id = pv.record_id AND pi.version = pv.version
              AND pi.attachment_id IN ${sql.in([...keptImages])})`
      }), 0)`;

/**
 * How a picture is read beyond its chat: `main` only for `legacyPersonSees`; `keptImages` only
 * where its file or image is served (`docFileServed`), its images whose chat was cleared.
 */
type PictureSight = {
  readonly main?: boolean;
  readonly keptImages?: ReadonlyArray<string> | undefined;
};

/**
 * Version `pv` of picture doc `r`, for someone below the owner level: unlabelled, and its reply
 * read or the doc shared with the team. The one rule its doc, history, file, image and `doc_read`
 * follow, with `pictureReader` for the doc itself.
 */
export const pictureVersionSeen = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
  sight: PictureSight = {},
) =>
  sql`(NOT ${sensitiveNow(sql)} AND (${pictureVersionReader(sql, personId, sight.keptImages)}
    OR (r.team_shared = 1 AND ${sight.main === true ? placeOn(sql, personId, "sees_docs") : sql`1 = 1`})))`;

/**
 * `r` is a picture whose latest version this person reads; a later owner-only one takes it back.
 * `main` is the rule main kept, "Can see Docs" included, for `legacyPersonSees` alone.
 */
const pictureReader = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
  sight: PictureSight = {},
) =>
  sql`(${pictureOrigin(sql)} AND EXISTS (SELECT 1 FROM kin_doc_versions pv
    WHERE pv.org_id = r.org_id AND pv.record_id = r.record_id
      AND pv.version = (SELECT MAX(lv.version) FROM kin_doc_versions lv
        WHERE lv.org_id = r.org_id AND lv.record_id = r.record_id)
      AND ${pictureVersionSeen(sql, personId, sight)}))`;

const isPicture = (sql: SqlClient.SqlClient) =>
  sql`(r.register_id = 'docs' AND ${pictureOrigin(sql)})`;

/** `r` is a meeting this person is one of the people at (`fields.attendees`). */
const attends = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) =>
  sql`EXISTS (SELECT 1 FROM json_each(r.fields_json, '$.attendees') a
    WHERE a.value = 'person:' || ${personId})`;

/** `r` is a task this person is on besides its holder (`fields.alsoOn`). */
export const alsoOnIt = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) =>
  sql`(r.register_id = 'work' AND EXISTS (SELECT 1 FROM json_each(r.fields_json, '$.alsoOn') o
    WHERE o.value = 'person:' || ${personId}))`;

const teamListRow = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) =>
  sql`(r.team_shared = 1 AND ${ownLabelOff(sql)}
    AND NOT ${inheritedSensitive(sql)} AND ${placeOn(sql, personId, "sees_money")})`;

/** A defined team list `g`. */
const teamRegister = (sql: SqlClient.SqlClient) =>
  sql`(g.built_in = 0 AND json_type(g.definition_json, '$.team') = 'true'
    AND g.register_id NOT IN ${sql.in(TEAM_LIST_RESERVED)}
    AND g.bank_register = 0
    AND json_extract(g.definition_json, '$.visibility.neverTeam') IS NOT 1
    AND json_type(g.definition_json, '$.sensitive') = 'false'
    AND json_type(g.definition_json, '$.teamSince') = 'integer'
    AND json_extract(g.definition_json, '$.teamSince') >= 0)`;

/** A declared place adds a section gate; it never replaces the payments gate. */
const teamSectionOff = (sql: SqlClient.SqlClient) =>
  sql`EXISTS (SELECT 1 FROM kin_company_shell sh, json_each(sh.shell_json) section
      WHERE sh.org_id = g.org_id AND json_type(section.value, '$.on') = 'false'
        AND (json_extract(section.value, '$.id') = json_extract(g.definition_json, '$.visibility.place')
          OR (g.register_id NOT IN ('dates', 'subscriptions')
            AND json_type(g.definition_json, '$.payments') IS 'true'
            AND json_extract(section.value, '$.id') = 'money')))`;

const policyDenies = (sql: SqlClient.SqlClient, person: KinPersonId | Statement.Fragment) =>
  sql`EXISTS (SELECT 1 FROM kin_registers g
    WHERE g.org_id = r.org_id AND g.register_id = r.register_id AND g.built_in = 0
      AND g.register_id NOT IN ${sql.in(TEAM_LIST_RESERVED)}
      AND json_type(g.definition_json, '$.visibility') IS NOT NULL
      AND (json_extract(g.definition_json, '$.visibility.neverTeam') IS NOT 0
        OR (json_extract(g.definition_json, '$.visibility.requiresBooks') IS NOT 0 AND NOT ${keepsBooks(sql, person)})
        OR NOT CASE json_extract(g.definition_json, '$.visibility.place')
          WHEN 'none' THEN 1
          WHEN 'clients' THEN ${placeOn(sql, person, "sees_clients")}
          WHEN 'money' THEN ${placeOn(sql, person, "sees_money")}
          WHEN 'docs' THEN ${placeOn(sql, person, "sees_docs")}
          ELSE 0 END))`;

export const linkRecordGrants = (
  sql: SqlClient.SqlClient,
  orgId: KinOrgId,
  personId: KinPersonId,
) =>
  sql`SELECT 'list' AS kind, json_array(g.register_id,
      json_extract(g.definition_json, '$.teamSince'),
      CASE WHEN g.register_id NOT IN ('dates', 'subscriptions')
        AND json_type(g.definition_json, '$.payments') IS 'true' THEN 1 ELSE 0 END) AS grant_id
    FROM kin_registers g WHERE g.org_id = ${orgId} AND ${teamRegister(sql)}
    UNION ALL
    SELECT 'listDefaultLabel', g.register_id FROM kin_registers g
      WHERE g.org_id = ${orgId} AND g.built_in = 0
        AND json_extract(g.definition_json, '$.sensitive') = 1
    UNION ALL
    SELECT 'listPrivateNumber', r.register_id FROM kin_registers r
      WHERE r.org_id = ${orgId} AND ${privateListField(sql, "number")}
    UNION ALL
    SELECT 'ledProject', json_array(r.record_id, r.party_id) FROM kin_records r
      WHERE r.org_id = ${orgId} AND r.register_id = 'projects'
        AND r.owner_kind = 'person' AND r.owner_id = ${personId}
    UNION ALL
    SELECT 'projectMember', r.record_id FROM kin_records r
      WHERE r.org_id = ${orgId} AND r.register_id = 'projects'
        AND EXISTS (SELECT 1 FROM json_each(r.fields_json, '$.members') m
          WHERE m.value = 'person:' || ${personId})
    UNION ALL
    SELECT DISTINCT 'projectTaskHolder', r.project_id FROM kin_records r
      WHERE r.org_id = ${orgId} AND r.register_id = 'work' AND r.project_id IS NOT NULL
        AND r.owner_kind = 'person' AND r.owner_id = ${personId}
    UNION ALL
    SELECT 'task', r.record_id FROM kin_records r
      WHERE r.org_id = ${orgId} AND r.register_id = 'work'
        AND ((r.owner_kind = 'person' AND r.owner_id = ${personId})
          OR ${attends(sql, personId)} OR ${alsoOnIt(sql, personId)})
    UNION ALL
    SELECT 'docDraft', r.record_id FROM kin_docs r
      WHERE r.org_id = ${orgId}
        AND json_extract(r.fields_json, '$.draftFor') = ${personId}
    UNION ALL
    SELECT 'books', h.thing FROM kin_handovers h
      WHERE h.org_id = ${orgId} AND h.person_id = ${personId} AND h.thing = 'books'
    UNION ALL
    SELECT 'files', COALESCE(MAX(seq), 0) FROM kin_file_changes WHERE org_id = ${orgId}`;

export const teamLists = Effect.fn("KinTeamView.lists")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string }>`SELECT g.register_id AS id FROM kin_registers g
    WHERE g.org_id = ${orgId} AND ${teamRegister(sql)} AND NOT ${teamSectionOff(sql)}
    ORDER BY g.register_id`;
  return new Set(rows.map((row) => row.id));
});

/**
 * `r` is on a team list: `open` one the team reads now (`teamLists`), or one whose section is
 * switched off, closed to everyone below the owner level. Never NULL.
 */
export const teamListOf = (sql: SqlClient.SqlClient, which: "open" | "closed") =>
  sql`EXISTS (SELECT 1 FROM kin_registers g WHERE g.org_id = r.org_id
    AND g.register_id = r.register_id AND ${teamRegister(sql)}
    AND ${which === "open" ? sql`NOT ${teamSectionOff(sql)}` : teamSectionOff(sql)})`;

// All org/list pairs let SQLite build membership once, even in a query whose rows span orgs.
const onTeamList = (sql: SqlClient.SqlClient) =>
  sql`((r.org_id, r.register_id) IN (SELECT g.org_id, g.register_id FROM kin_registers g
    WHERE ${teamRegister(sql)}))`;

export const allSeeMoney = Effect.fn("KinTeamView.allSeeMoney")(function* (
  orgId: KinOrgId,
  people: ReadonlyArray<KinPersonId>,
) {
  const ids = [...new Set(people)];
  if (ids.length === 0) return false;
  const seeing = yield* peopleSeeingMoney(orgId, ids);
  return ids.every((id) => seeing.has(id));
});

/** Which of these people see money now: one read for any number of them. */
export const peopleSeeingMoney = Effect.fn("KinTeamView.peopleSeeingMoney")(function* (
  orgId: KinOrgId,
  people: ReadonlyArray<KinPersonId>,
) {
  const ids = [...new Set(people)];
  if (ids.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string }>`SELECT person_id AS id FROM kin_people
    WHERE org_id = ${orgId} AND person_id IN ${sql.in(ids)}
      AND removed_at IS NULL AND sees_money = 1
    ORDER BY person_id`;
  return new Set(rows.map((row) => row.id));
});

/** Doc kinds that carry prices: labelled when made (`Docs.create`). */
export const MONEY_DOC_KINDS: ReadonlyArray<string> = ["quote", "proposal"];

/**
 * `r` is a priced draft filed at this person's own ask to go up from their card (`draftDoc`): it
 * keeps its kind's label, and they read it while a person has not labelled it themselves and every
 * version is theirs: by their hand, or an agent's in a turn others read (it passed their view).
 */
export const ownMoneyDraft = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
) =>
  sql`COALESCE(r.register_id = 'docs' AND r.sensitive = 1 AND r.marked_by_person_id IS NULL
    AND r.category IN ${sql.in(MONEY_DOC_KINDS)}
    AND json_extract(r.fields_json, '$.draftFor') = ${personId} AND NOT ${inheritedSensitive(sql)}
    AND NOT EXISTS (SELECT 1 FROM kin_doc_versions ov
      WHERE ov.org_id = r.org_id AND ov.record_id = r.record_id
        AND NOT COALESCE((ov.actor_kind = 'person' AND ov.actor_id = ${personId})
          OR (ov.actor_kind = 'agent' AND ov.audience = 'shared'), 0)), 0)`;

/**
 * The rule from before scopes, kept for money alone: whose money fields an entry shows
 * (`listMoneyFor`) and whether a total may be told (`legacySeenBy`). Those are a figure's sight,
 * no entry's; whether an entry is seen at all is `personSees`. Never NULL.
 */
const legacyPersonSees = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) =>
  sql`COALESCE((CASE WHEN ${isPicture(sql)} THEN ${pictureReader(sql, personId, { main: true })}
  WHEN r.register_id = 'goals' AND ${targetless(sql)}
    THEN json_type(r.fields_json, '$.spec') IS NULL AND ${teamListRow(sql, personId)}
  ELSE ((r.register_id = 'work' AND NOT ${inheritedSensitive(sql)}
      AND ((r.owner_kind = 'person' AND r.owner_id = ${personId})
      OR ${attends(sql, personId)} OR ${alsoOnIt(sql, personId)} OR r.marked_by_person_id = ${personId}
      OR (r.sensitive = 0 AND ((r.created_by_kind = 'person' AND r.created_by_id = ${personId})
        OR r.assigned_by_person_id = ${personId}))))
  OR (r.register_id IN ('work', 'milestones') AND NOT ${sensitiveNow(sql)}
    AND (r.team_shared = 1 OR ${onProject(sql, personId)}))
  OR ${inOwnProject(sql, personId)}
  OR (NOT ${sensitiveNow(sql)} AND (
    (r.register_id = 'projects' AND ${onProject(sql, personId, sql`r.record_id`)})
    OR (r.register_id IN ('clients', 'contacts') AND ${placeOn(sql, personId, "sees_clients")})
    OR (r.register_id = 'docs' AND r.project_id IS NOT NULL AND ${projectPerson(sql, personId)})
    OR (r.register_id = 'docs' AND json_extract(r.fields_json, '$.draftFor') = ${personId})
    OR (r.register_id = 'docs' AND (r.team_shared = 1
      OR json_extract(r.fields_json, '$.home') = 'company')
      AND ${placeOn(sql, personId, "sees_docs")})))
  OR (r.register_id = 'docs' AND r.sensitive = 1 AND r.marked_by_person_id = ${personId}
    AND json_extract(r.fields_json, '$.draftFor') = ${personId} AND NOT ${inheritedSensitive(sql)})
  OR ${ownMoneyDraft(sql, personId)}
  OR (r.register_id = 'deals' AND NOT ${keySensitive(sql)}
    AND ${placeOn(sql, personId, "sees_clients")})
  OR (r.register_id NOT IN ${sql.in(NOT_LISTS)} AND NOT ${bankRow(sql)}
    AND ${teamListRow(sql, personId)})) END), 0)`;

/** `role` of folder `n` without a given-up suffix (`client:<record>~<file>`), as `roleRecord` reads it. */
const folderRole = (sql: SqlClient.SqlClient) =>
  sql`(CASE WHEN instr(n.role, '~') > 0 THEN substr(n.role, 1, instr(n.role, '~') - 1) ELSE n.role END)`;
/** `role` names a client's, project's or task's folder (`files/visibility.ts` `roleRecord`). */
const recordFolder = (sql: SqlClient.SqlClient, role: Statement.Fragment) =>
  sql`(${role} LIKE 'client:%' OR ${role} LIKE 'project:%' OR ${role} LIKE 'task:%')`;
/** This person has `place` on in the company of file `s`. */
const fileOwnerHas = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
  place: "sees_money",
) =>
  sql`EXISTS (SELECT 1 FROM kin_people sp WHERE sp.org_id = s.org_id
    AND sp.person_id = ${typeof personId === "string" ? stableBinding(sql, personId) : personId}
    AND sp.${sql.literal(place)} = 1)`;
/**
 * The client, project or task `r` behind a folder, as this person reaches it: a task by Work's
 * own rule, so only who sees the task sees its folder, its holder whatever they labelled; a
 * client or project open to everyone unless it, its client or its project's client is labelled.
 * The one gate every Files read asks, here and in `files/visibility.ts`.
 */
export const gateRecordSeen = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
) =>
  sql`(CASE WHEN r.register_id = 'work' THEN COALESCE(${recordSeesNotDoc(sql, personId)}, 0)
    ELSE NOT ${sensitiveNow(sql)} END)`;
const gateSeen = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
  recordId: Statement.Fragment,
) =>
  sql`EXISTS (SELECT 1 FROM kin_records r WHERE r.org_id = s.org_id AND r.record_id = ${recordId}
    AND ${gateRecordSeen(sql, personId)})`;
/** File `s` and every folder above it, as ids to seek: an OR of the two reads every company file. */
const selfAndAbove = (sql: SqlClient.SqlClient) =>
  sql`(SELECT value FROM json_each(s.chain_json) UNION ALL SELECT s.file_id)`;
/**
 * File `s` sits under Money and came from no mailbox, and this person has Money: Kin's own
 * owners-only mark there (`owners_only`) opens to them (`files/visibility.ts` `reachOf`).
 */
const moneyOpen = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) =>
  sql`(s.untrusted = 0 AND ${fileOwnerHas(sql, personId, "sees_money")}
    AND EXISTS (SELECT 1 FROM kin_files mn WHERE mn.org_id = s.org_id AND mn.role = 'money'
      AND mn.file_id IN ${selfAndAbove(sql)}))`;
/** Doc `r` in `kin_docs` as this person reads the doc itself. */
const docGateSeen = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) =>
  sql`COALESCE(${kinDocOwnOpen(sql, personId)}, 0)`;
/**
 * File `s` and every folder above it (`kin_files.chain_json`, kept by the database) open to this
 * person: none marked owners-only (Money's own mark opens with Money), each client's, project's
 * or task's folder open to them (`gateRecordSeen`), nothing in Trash wider than when it went, the
 * chain whole. With `fileOpen` it is the one rule for who may see a file.
 */
export const fileChainOpen = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
) =>
  sql`(s.chain_json IS NOT NULL AND json_array_length(s.chain_json) = (SELECT COUNT(*)
      FROM kin_files z WHERE z.org_id = s.org_id
        AND z.file_id IN (SELECT value FROM json_each(s.chain_json)))
    AND NOT EXISTS (SELECT 1 FROM kin_files n WHERE n.org_id = s.org_id
      AND n.file_id IN ${selfAndAbove(sql)}
      AND (n.audience = 'owners'
        OR (n.owners_only = 1 AND NOT ${moneyOpen(sql, personId)})
        OR (${recordFolder(sql, folderRole(sql))}
          AND NOT ${gateSeen(sql, personId, sql`substr(${folderRole(sql)}, instr(${folderRole(sql)}, ':') + 1)`)})
        OR (n.trashed_reach_json IS NOT NULL AND (NOT json_valid(n.trashed_reach_json)
          OR json_extract(n.trashed_reach_json, '$.owners') IS NOT 0
          OR (json_extract(n.trashed_reach_json, '$.money') = 1
            AND NOT ${fileOwnerHas(sql, personId, "sees_money")})
          OR EXISTS (SELECT 1 FROM json_each(n.trashed_reach_json, '$.gates') g
            WHERE CASE WHEN instr(g.value, '@') > 0
              THEN NOT EXISTS (SELECT 1 FROM kin_docs r WHERE r.org_id = s.org_id
                AND r.record_id = substr(g.value, 1, instr(g.value, '@') - 1)
                AND g.value = r.record_id || '@' || (SELECT MAX(lv.version)
                  FROM kin_doc_versions lv WHERE lv.org_id = r.org_id AND lv.record_id = r.record_id)
                AND ${docGateSeen(sql, personId)})
              ELSE NOT ${gateSeen(sql, personId, sql`g.value`)} END))))))`;
/**
 * The one rule for file `s`: who may list, open, download, version, move, overwrite or be shown
 * it. Its chain open to them (`fileChainOpen`), and a doc's file only at the doc's latest version
 * and to someone who reads the doc itself. Every Files read asks it (`files/visibility.ts`
 * `visible`), and so do a doc's place (`placeOpen`) and the asset route (`docFileServed`).
 */
export const fileOpen = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) =>
  sql`(${fileChainOpen(sql, personId)} AND (s.record_id IS NULL OR EXISTS (SELECT 1
    FROM kin_docs r WHERE r.org_id = s.org_id AND r.record_id = s.record_id
      AND s.doc_version = (SELECT MAX(lv.version) FROM kin_doc_versions lv
        WHERE lv.org_id = r.org_id AND lv.record_id = r.record_id)
      AND ${docGateSeen(sql, personId)})))`;
/** The live folder that holds `role` (`files/core.ts` `roleRow`), or NULL. */
const roleFolder = (sql: SqlClient.SqlClient, role: Statement.Fragment) =>
  sql`(SELECT rf.file_id FROM kin_files rf WHERE rf.org_id = r.org_id AND rf.role = ${role}
    AND rf.trashed_at IS NULL AND NOT EXISTS (SELECT 1 FROM kin_files ta
      WHERE ta.org_id = rf.org_id AND ta.trashed_at IS NOT NULL
        AND ta.file_id IN (SELECT value FROM json_each(rf.chain_json)))
    ORDER BY rf.serial LIMIT 1)`;
/** A version of doc `r` is a made file of this kind (`files/upkeep.ts` `homeOf`). */
const fileVersion = (sql: SqlClient.SqlClient, kind: Statement.Fragment) =>
  sql`EXISTS (SELECT 1 FROM kin_doc_versions fv WHERE fv.org_id = r.org_id
    AND fv.record_id = r.record_id AND fv.body_kind = 'file' AND ${kind})`;
/** Doc `r` holds company money: a quote or proposal, an invoice's file, or one made from a money entry. */
const moneyDoc = (sql: SqlClient.SqlClient) =>
  sql`(COALESCE(r.category IN ${sql.in(MONEY_DOC_KINDS)}, 0) OR COALESCE(${moneyKind(sql)}, 0)
    OR ${fileVersion(sql, sql`json_valid(fv.file_json) AND json_extract(fv.file_json, '$.number') IS NOT NULL`)})`;
/** Which of these docs hold company money (`docMoneyDoc`): below owner level, never changed by hand. */
export const moneyDocsOf = docMoneyDocsOf;
/** Doc `r` came from the company's mailbox or someone else's, or holds a file Kin can't read. */
const othersMail = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) =>
  fileVersion(
    sql,
    sql`(NOT json_valid(fv.file_json) OR (json_extract(fv.file_json, '$.source.kind') = 'mail'
      AND json_extract(fv.file_json, '$.source.privateTo') IS NOT ${personId}
      AND NOT ${heldMail(sql, personId)}))`,
  );
/**
 * Version `fv` was saved for this person from a company mailbox handed to them, which they still
 * hold (`saveAttachment` `heldBy`): theirs beside the owners', for as long as the handover lasts.
 */
const heldMail = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) =>
  sql`(json_extract(fv.file_json, '$.source.heldBy.personId') = ${personId}
    AND EXISTS (SELECT 1 FROM kin_handovers h JOIN kin_people hp ON hp.org_id = h.org_id
      AND hp.person_id = h.person_id AND hp.removed_at IS NULL
      WHERE h.org_id = fv.org_id AND h.person_id = ${personId} AND h.thing = 'mailbox'
        AND h.scope = json_extract(fv.file_json, '$.source.heldBy.connectionId')))`;
/**
 * Doc `r` was written in an owner-only turn and kept where main kept it from this person: not
 * shared with the team, not in a project or Company, not their own draft. A source the one rule
 * doesn't name, kept as it was.
 */
const ownerTurnKept = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) =>
  sql`(r.team_shared = 0 AND r.project_id IS NULL
    AND json_extract(r.fields_json, '$.home') IS NOT 'company'
    AND json_extract(r.fields_json, '$.draftFor') IS NOT ${personId}
    AND EXISTS (SELECT 1 FROM kin_doc_versions ov WHERE ov.org_id = r.org_id
      AND ov.record_id = r.record_id AND ov.audience = 'owner_only'))`;
/**
 * Doc `r` is another person's draft they keep to themselves and the owners: not shared with the
 * team, in a project too, only Company publishing it (`ownerDocs.ts` readers "owners" and "draft").
 */
const othersDraft = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) =>
  sql`(json_extract(r.fields_json, '$.draftFor') IS NOT NULL
    AND json_extract(r.fields_json, '$.draftFor') IS NOT ${personId}
    AND r.team_shared = 0 AND json_extract(r.fields_json, '$.home') IS NOT 'company')`;
/**
 * Doc `r` by what it is, whatever its folder: hidden only when labelled by anyone but this person
 * (a kind's own label too), someone else's private draft, money they lack Money for, mail from
 * anyone's mailbox but theirs, or kept from an owner-only turn. Their own priced draft is theirs.
 */
const docOwnOpen = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
  keptImages?: ReadonlyArray<string>,
) =>
  sql`(CASE WHEN ${isPicture(sql)} THEN ${pictureReader(sql, personId, { keptImages })}
    WHEN ${ownMoneyDraft(sql, personId)} THEN 1
    ELSE NOT ${ownerTurnKept(sql, personId)} AND NOT ${othersDraft(sql, personId)}
      AND NOT ${othersMail(sql, personId)}
      AND (NOT ${moneyDoc(sql)} OR ${placeOn(sql, personId, "sees_money")})
      AND (r.sensitive = 0 OR COALESCE(r.marked_by_person_id = ${personId}, 0))
  END)`;
/**
 * Doc `r`'s place in Files open to this person (`files/visibility.ts` `sees`). One not filed yet
 * (made in this write) opens as its home folder will (`files/upkeep.ts` `homeOf`): Money with
 * Money; never the company's mail, a client or project gone or labelled; nor, once deleted for
 * good from Files, ever again.
 */
const placeOpen = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) => {
  // A home folder not made yet is made at its default, open to the team (`files/core.ts` STARTING).
  const folderOpen = (start: Statement.Fragment) =>
    sql`COALESCE((SELECT ${fileChainOpen(sql, personId)} FROM kin_files s
      WHERE s.org_id = r.org_id AND s.file_id = ${start}), 1)`;
  return sql`COALESCE(
    (SELECT ${fileChainOpen(sql, personId)} FROM kin_files s
      WHERE s.org_id = r.org_id AND s.record_id = r.record_id),
    CASE WHEN EXISTS (SELECT 1 FROM kin_file_changes fh WHERE fh.org_id = r.org_id
        AND fh.source_key = 'doc:' || r.record_id) THEN 0
      WHEN EXISTS (SELECT 1 FROM kin_doc_versions hv WHERE hv.org_id = r.org_id
        AND hv.record_id = r.record_id AND hv.body_kind = 'file'
        AND hv.version = (SELECT MAX(lv.version) FROM kin_doc_versions lv
          WHERE lv.org_id = r.org_id AND lv.record_id = r.record_id)
        AND (NOT json_valid(hv.file_json)
          OR (json_extract(hv.file_json, '$.source.kind') = 'mail'
            AND json_extract(hv.file_json, '$.source.privateTo') IS NULL
            AND json_extract(hv.file_json, '$.source.heldBy') IS NULL))) THEN 0
      WHEN EXISTS (SELECT 1 FROM kin_doc_versions hv WHERE hv.org_id = r.org_id
        AND hv.record_id = r.record_id AND hv.body_kind = 'file'
        AND hv.version = (SELECT MAX(lv.version) FROM kin_doc_versions lv
          WHERE lv.org_id = r.org_id AND lv.record_id = r.record_id)
        AND (r.category = 'quote' OR json_extract(hv.file_json, '$.number') IS NOT NULL))
        THEN ${placeOn(sql, personId, "sees_money")}
      WHEN ${inheritedSensitive(sql)} THEN 0
      WHEN r.project_id IS NOT NULL THEN COALESCE((SELECT ${folderOpen(sql`COALESCE(${roleFolder(sql, sql`'project:' || hp.record_id`)},
            ${roleFolder(sql, sql`'client:' || hp.party_id`)}, ${roleFolder(sql, sql`'clients'`)})`)}
        FROM kin_records hp WHERE hp.org_id = r.org_id AND hp.record_id = r.project_id), 0)
      WHEN r.party_id IS NOT NULL THEN EXISTS (SELECT 1 FROM kin_records hc
          WHERE hc.org_id = r.org_id AND hc.record_id = r.party_id)
        AND ${folderOpen(sql`COALESCE(${roleFolder(sql, sql`'client:' || r.party_id`)}, ${roleFolder(sql, sql`'clients'`)})`)}
      ELSE ${folderOpen(roleFolder(sql, sql`CASE WHEN json_extract(r.fields_json, '$.home') = 'company' THEN 'company' ELSE 'unfiled' END`))}
    END)`;
};

/**
 * Doc `r` itself at version `pv`, whatever its place: the half of the one rule Files' own tree
 * adds its folders to (`files/visibility.ts` `recordsSeen`), so who a move lets in is read whole.
 */
export const docOwnSeen = (sql: SqlClient.SqlClient, personId: KinPersonId) =>
  sql`(COALESCE(${docOwnOpen(sql, personId)}, 0)
    AND (NOT ${isPicture(sql)} OR ${pictureVersionSeen(sql, personId)}))`;

/**
 * The one rule for a doc, the same in Files and everywhere a doc is read: its place in Files open
 * and the doc itself not kept from this person. "Can see Docs" no longer decides anything.
 */
const docOpen = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
  keptImages?: ReadonlyArray<string>,
) => sql`(${docOwnOpen(sql, personId, keptImages)} AND ${placeOpen(sql, personId)})`;

/** Doc `r` in `kin_docs`: its place in Files open to this person. */
const docPlaceOpenHere = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) => {
  const folderOpen = (start: Statement.Fragment) =>
    sql`COALESCE((SELECT ${fileChainOpen(sql, personId)} FROM kin_files s
      WHERE s.org_id = r.org_id AND s.file_id = ${start}), 1)`;
  return sql`COALESCE(
    (SELECT ${fileChainOpen(sql, personId)} FROM kin_files s
      WHERE s.org_id = r.org_id AND s.record_id = r.record_id),
    CASE WHEN EXISTS (SELECT 1 FROM kin_file_changes fh WHERE fh.org_id = r.org_id
        AND fh.source_key = 'doc:' || r.record_id) THEN 0
      WHEN EXISTS (SELECT 1 FROM kin_doc_versions hv WHERE hv.org_id = r.org_id
        AND hv.record_id = r.record_id AND hv.body_kind = 'file'
        AND hv.version = (SELECT MAX(lv.version) FROM kin_doc_versions lv
          WHERE lv.org_id = r.org_id AND lv.record_id = r.record_id)
        AND (NOT json_valid(hv.file_json)
          OR (json_extract(hv.file_json, '$.source.kind') = 'mail'
            AND json_extract(hv.file_json, '$.source.privateTo') IS NULL
            AND json_extract(hv.file_json, '$.source.heldBy') IS NULL))) THEN 0
      WHEN EXISTS (SELECT 1 FROM kin_doc_versions hv WHERE hv.org_id = r.org_id
        AND hv.record_id = r.record_id AND hv.body_kind = 'file'
        AND hv.version = (SELECT MAX(lv.version) FROM kin_doc_versions lv
          WHERE lv.org_id = r.org_id AND lv.record_id = r.record_id)
        AND (r.category = 'quote' OR json_extract(hv.file_json, '$.number') IS NOT NULL))
        THEN ${placeOn(sql, personId, "sees_money")}
      WHEN ${docInheritedSensitive(sql)} THEN 0
      WHEN r.project_id IS NOT NULL THEN COALESCE((SELECT ${folderOpen(sql`COALESCE(${roleFolder(sql, sql`'project:' || hp.record_id`)},
            ${roleFolder(sql, sql`'client:' || hp.party_id`)}, ${roleFolder(sql, sql`'clients'`)})`)}
        FROM kin_records hp WHERE hp.org_id = r.org_id AND hp.record_id = r.project_id), 0)
      WHEN r.party_id IS NOT NULL THEN EXISTS (SELECT 1 FROM kin_records hc
          WHERE hc.org_id = r.org_id AND hc.record_id = r.party_id)
        AND ${folderOpen(sql`COALESCE(${roleFolder(sql, sql`'client:' || r.party_id`)}, ${roleFolder(sql, sql`'clients'`)})`)}
      ELSE ${folderOpen(roleFolder(sql, sql`CASE WHEN json_extract(r.fields_json, '$.home') = 'company' THEN 'company' ELSE 'unfiled' END`))}
    END)`;
};

const docOpenHere = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
  keptImages?: ReadonlyArray<string>,
) =>
  sql`COALESCE(${kinDocOwnOpen(sql, personId, keptImages)} AND ${docPlaceOpenHere(sql, personId)}, 0)`;

const docSeenByHere = (sql: SqlClient.SqlClient, viewer: KinViewer) =>
  sql`(${viewer._tag === "ownerLevel" ? sql`1 = 1` : viewer.people.length === 0 ? sql`0 = 1` : sql.and(viewer.people.map((person) => docOpenHere(sql, person)))} AND ${viewer.keyed !== true ? sql`1 = 1` : sql`NOT ${docKeyWithheld(sql)}`})`;

/**
 * Whether doc `recordId` is open below owner level under the one doc rule (`docOpenHere`): either to a
 * plain member by its place and flags (even before teammates join) or to any current non-owner
 * person in the company (such as a Money teammate or a draft's own writer).
 */
export const docOpenBelowOwner = Effect.fn("KinTeamView.docOpenBelowOwner")(function* (
  orgId: KinOrgId,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ ok: number }>`SELECT 1 AS ok FROM kin_docs r
    WHERE r.org_id = ${orgId} AND r.record_id = ${recordId}
      AND (${docOpenHere(sql, sql`''`)}
        OR EXISTS (SELECT 1 FROM kin_people p
          WHERE p.org_id = r.org_id AND p.removed_at IS NULL
            AND NOT ${sql.literal(isOwnerLevelSql("p"))}
            AND ${docOpenHere(sql, sql`p.person_id`)}))
    LIMIT 1`;
  return rows.length > 0;
});

/**
 * A team list adds its unlabelled entries from its opening on; it takes nothing the older rule
 * gives. A doc is seen by the one rule for docs (`docOpen`).
 */
export const personSees = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
  keptImages?: ReadonlyArray<string>,
) =>
  sql`(CASE WHEN r.register_id = 'docs' THEN COALESCE(${docOpen(sql, personId, keptImages)}, 0)
  ELSE ${recordSeesNotDoc(sql, personId)} END)`;

/**
 * `r` is labelled: by a person or a kind, or through its client, project or deal. A list that
 * labels every entry when it is made (`registers.ts`) labels none by that alone. Never NULL: an
 * entry whose label can't be read is labelled. `KinScopes` names a labelled entry the owners',
 * and Work reads the label itself too, so one put on by any hand hides the entry at once.
 */
export const scopeLabelled = (sql: SqlClient.SqlClient) =>
  sql`COALESCE(${inheritedSensitive(sql)} OR (r.sensitive = 1
    AND NOT (r.marked_by_person_id IS NULL AND EXISTS (SELECT 1 FROM kin_registers g
      WHERE g.org_id = r.org_id AND g.register_id = r.register_id AND g.built_in = 0
        AND json_extract(g.definition_json, '$.sensitive') = 1))), 1)`;

/**
 * `r` is in a scope this person is in now (`KinScopes`). A label and the bank keep an entry to
 * the owners whatever scope it was last named. The owner level reads by `KIN_OWNER_LEVEL`, never
 * through this: asked as a person they have only their own part, so who gains or loses sight of
 * an entry never counts them.
 */
const inScope = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) => {
  const person = typeof personId === "string" ? stableBinding(sql, personId) : personId;
  return sql`(${inPersonScopeSql(sql, sql`r.org_id`, person, sql`r.scope_id`)}
    AND NOT ${scopeLabelled(sql)} AND NOT ${bankRow(sql)}
    AND NOT EXISTS (SELECT 1 FROM kin_people ol WHERE ol.org_id = r.org_id
      AND ol.person_id = ${person} AND ${sql.literal(isOwnerLevelSql("ol"))}))`;
};

/**
 * What someone still in the company reads beside their scopes: a task they hold, are on, attend,
 * marked private, or made or gave unlabelled; a project of theirs (`inOwnProject`); their own
 * unlabelled team-list entry from before it opened; an unlabelled expense they paid (`owedExpense.ts`).
 */
const ownPart = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) =>
  sql`(EXISTS (SELECT 1 FROM kin_people ap WHERE ap.org_id = r.org_id
      AND ap.person_id = ${personId} AND ap.removed_at IS NULL)
    AND ((r.register_id = 'work' AND NOT ${inheritedSensitive(sql)}
      AND ((r.owner_kind = 'person' AND r.owner_id = ${personId})
      OR ${attends(sql, personId)} OR ${alsoOnIt(sql, personId)} OR r.marked_by_person_id = ${personId}
      OR (r.sensitive = 0 AND ((r.created_by_kind = 'person' AND r.created_by_id = ${personId})
        OR r.assigned_by_person_id = ${personId}))))
    OR ${inOwnProject(sql, personId)}
    OR (${onTeamList(sql)} AND r.sensitive = 0 AND NOT ${inheritedSensitive(sql)}
      AND r.created_by_kind = 'person' AND r.created_by_id = ${personId})
    OR (r.register_id = 'expenses' AND NOT ${scopeLabelled(sql)} AND NOT ${bankRow(sql)}
      AND json_extract(r.fields_json, ${`$.${FUNDED_BY}`}) = 'person:' || ${personId})))`;

/**
 * `personSees` for a record that is not a doc: tasks, clients, projects, list entries. Its scope
 * (`KinScopes`: the company, a department, a project, the owners), and beside it a person's own
 * part in it (`ownPart`). A team list whose section is off is closed to everyone below the owner
 * level, and a number Kin works out with no target is read by its scope alone. Never NULL.
 */
const recordSeesNotDoc = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) =>
  sql`COALESCE(CASE
    WHEN ${policyDenies(sql, personId)} THEN 0
    WHEN ${onTeamList(sql)} AND EXISTS (SELECT 1 FROM kin_registers g WHERE g.org_id = r.org_id
      AND g.register_id = r.register_id AND ${teamSectionOff(sql)}) THEN 0
    WHEN r.register_id = 'goals' AND ${targetless(sql)} THEN ${inScope(sql, personId)}
    ELSE ${inScope(sql, personId)} OR ${ownPart(sql, personId)} END, 0)`;

/** Version `pv` of doc `r` as this person reads it: the doc, and a picture's version by its own rule. */
export const docVersionSeen = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
  keptImages?: ReadonlyArray<string>,
) =>
  sql`(${personSees(sql, personId, keptImages)} AND (NOT ${isPicture(sql)}
    OR ${pictureVersionSeen(sql, personId, { keptImages })}))`;

/** Doc `r`'s file in Files is in Trash, or was deleted for good from it. */
export const docFileGone = (sql: SqlClient.SqlClient) =>
  sql`(EXISTS (SELECT 1 FROM kin_files s WHERE s.org_id = r.org_id AND s.record_id = r.record_id
      AND (s.trashed_at IS NOT NULL OR EXISTS (SELECT 1 FROM kin_files t
        WHERE t.org_id = s.org_id AND t.trashed_at IS NOT NULL
          AND t.file_id IN (SELECT value FROM json_each(s.chain_json)))))
    OR (NOT EXISTS (SELECT 1 FROM kin_files s WHERE s.org_id = r.org_id AND s.record_id = r.record_id)
      AND EXISTS (SELECT 1 FROM kin_file_changes fh WHERE fh.org_id = r.org_id
        AND fh.source_key = 'doc:' || r.record_id)))`;

/**
 * The file of version `pv` of doc `r` as the asset route serves it: to whoever reads that version
 * by the one rule, its place in Files included, never in Trash or deleted for good. `keptImages`:
 * a picture's images whose chat was cleared that they still open as kept files, as replies read.
 */
export const docFileServed = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
  keptImages?: ReadonlyArray<string>,
) => sql`(${docVersionSeen(sql, personId, keptImages)} AND NOT ${docFileGone(sql)})`;

/** `personSees` over another alias of `kin_records`, such as a directory's `c` or `p`. */
export const personSeesAs = (sql: SqlClient.SqlClient, personId: KinPersonId, alias: string) =>
  sql`EXISTS (SELECT 1 FROM kin_records r WHERE r.org_id = ${sql(alias)}.org_id
    AND r.record_id = ${sql(alias)}.record_id AND ${personSees(sql, personId)})`;

/**
 * `r` is money: an entry of one of the company's lists (quotes, invoices, receipts and the rest),
 * or a doc that is a quote or was made from such an entry.
 */
const moneyKind = (sql: SqlClient.SqlClient) =>
  sql`((r.register_id NOT IN ${sql.in(NOT_LISTS.filter((one) => one !== "bank_transactions"))}
      AND NOT EXISTS (SELECT 1 FROM kin_registers g WHERE g.org_id = r.org_id
        AND g.register_id = r.register_id AND g.built_in = 0
        AND g.register_id NOT IN ${sql.in(TEAM_LIST_RESERVED)}
        AND json_extract(g.definition_json, '$.visibility.place') IN ('clients','docs','none')
        AND json_extract(g.definition_json, '$.amount') IS NOT 1
        AND json_extract(g.definition_json, '$.payments') IS NOT 1
        AND NOT EXISTS (SELECT 1 FROM json_each(g.definition_json, '$.fields') spec
          WHERE ${privateFieldSpec(sql)})))
    OR (r.register_id = 'docs' AND (r.category = 'quote' OR EXISTS (SELECT 1
      FROM kin_doc_versions mv
      JOIN kin_doc_jobs mj ON mj.org_id = mv.org_id AND mj.worker_id = mv.worker_id
      JOIN kin_records me ON me.org_id = mj.org_id AND me.record_id = mj.entry_record_id
      WHERE mv.org_id = r.org_id AND mv.record_id = r.record_id
        AND me.register_id NOT IN ${sql.in(NOT_LISTS)}))))`;

/**
 * What Clients shows this person of `r`'s money: all of it with the Money switch, none without,
 * whichever project they lead. Money's own screens keep `personSees`.
 */
const clientMoneySeen = (sql: SqlClient.SqlClient, personId: KinPersonId | Statement.Fragment) =>
  sql`(NOT ${moneyKind(sql)} OR ${placeOn(sql, personId, "sees_money")})`;

export const clientCreditSeenBy = (sql: SqlClient.SqlClient, viewer: KinViewer) =>
  viewer.keyed === true
    ? sql`0 = 1`
    : viewer._tag === "ownerLevel"
      ? sql`1 = 1`
      : viewer.people.length === 0
        ? sql`0 = 1`
        : sql.and(viewer.people.map((person) => clientMoneySeen(sql, person)));

/**
 * What a client's Docs list shows this person of `r`'s money: `clientMoneySeen`, and their own
 * priced draft of either kind wherever they read it (`ownMoneyDraft`), as an owner's list shows it.
 */
export const clientDocMoneySeen = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId | Statement.Fragment,
) => sql`(${clientMoneySeen(sql, personId)} OR ${ownMoneyDraft(sql, personId)})`;

/**
 * What a member reads in Clients (rows, counts, next steps, contact, history, contacts): what
 * `personSees` shows them, less anything labelled itself or through its client or project, tasks
 * included, and less money without the Money switch. Tasks keeps `personSees`.
 */
export const crmSees = (
  sql: SqlClient.SqlClient,
  personId: KinPersonId,
  includeSharedLists = false,
) =>
  sql`(${personSees(sql, personId)} AND NOT ${keySensitive(sql)}
    AND (${clientMoneySeen(sql, personId)}${includeSharedLists ? sql` OR ${onTeamList(sql)}` : sql``}))`;

/** `crmSees` for every one of a viewer's people; the owner level reads everything. */
export const crmSeenBy = (
  sql: SqlClient.SqlClient,
  viewer: KinViewer,
  { includeSharedLists = false } = {},
) =>
  sql`(${
    viewer._tag === "ownerLevel"
      ? sql`1 = 1`
      : viewer.people.length === 0
        ? sql`0 = 1`
        : sql.and(viewer.people.map((person) => crmSees(sql, person, includeSharedLists)))
  } AND ${keyedAs(sql, viewer)})`;

/** `crmSees` over another alias of `kin_records`, such as the directory's `c`. */
export const crmSeesAs = (sql: SqlClient.SqlClient, personId: KinPersonId, alias: string) =>
  sql`EXISTS (SELECT 1 FROM kin_records r WHERE r.org_id = ${sql(alias)}.org_id
    AND r.record_id = ${sql(alias)}.record_id AND ${crmSees(sql, personId)})`;

/** Of these, the ones this member may see in Clients (`crmSees`), read through the caller's transaction. */
export const crmVisible = Effect.fn("KinTeamView.crmVisible")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  recordIds: ReadonlyArray<string>,
) {
  if (recordIds.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ recordId: string }>`SELECT r.record_id AS "recordId" FROM kin_records r
    WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in([...new Set(recordIds)])}
      AND ${crmSees(sql, personId)}
    ORDER BY r.record_id`;
  return new Set(rows.map((row) => row.recordId));
});

/** Of these, the clients and prospects this person reaches through their Clients switch. */
export const teamClients = Effect.fn("KinTeamView.clients")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  recordIds: ReadonlyArray<string>,
) {
  if (recordIds.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ recordId: string }>`SELECT r.record_id AS "recordId" FROM kin_records r
    WHERE r.org_id = ${stableBinding(sql, orgId)} AND r.record_id IN ${sql.in([...new Set(recordIds)])}
      AND r.register_id = 'clients' AND ${placeOn(sql, personId, "sees_clients")}
      AND ${crmSees(sql, personId)}
    ORDER BY r.record_id`;
  return new Set(rows.map((row) => row.recordId));
});

/**
 * Of these clients (by id or key), the ones a task of theirs may name to this person: one their
 * Clients switch reaches, or one whose name they see through a project they lead (`personSees`).
 */
export const taskClients = Effect.fn("KinTeamView.taskClients")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  refs: ReadonlyArray<string>,
) {
  if (refs.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const asked = [...new Set(refs)];
  const rows = yield* sql<{ recordId: string; key: string }>`SELECT r.record_id AS "recordId",
      r.key FROM kin_records r
    WHERE r.org_id = ${stableBinding(sql, orgId)} AND r.register_id = 'clients'
      AND (r.record_id IN ${sql.in(asked)} OR r.key IN ${sql.in(asked)})
      AND ${personSees(sql, personId)}
    ORDER BY r.record_id`;
  return new Set(rows.flatMap((row) => [row.recordId, row.key]));
});

/**
 * The places this person has beyond Tasks: their own switches, nothing else. Leading a project
 * opens no place. Removed, they have none.
 */
export const placesOf = Effect.fn("KinTeamView.placesOf")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ clients: number; money: number; docs: number }>`SELECT
      sees_clients AS clients, sees_money AS money, sees_docs AS docs
    FROM kin_people WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NULL`;
  return { clients: row?.clients === 1, money: row?.money === 1, docs: row?.docs === 1 };
});

/**
 * Whether this person, still in the company, changes this unlabelled project's record: one of its
 * people (`inProject`), the lead among them.
 */
export const mayWriteProject = Effect.fn("KinTeamView.mayWriteProject")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  row: Pick<RecordRow, "recordId" | "registerId" | "sensitive" | "inheritedSensitive">,
) {
  if (row.registerId !== "projects" || row.sensitive !== 0 || row.inheritedSensitive !== 0)
    return false;
  const sql = yield* SqlClient.SqlClient;
  const [active] = yield* sql`SELECT 1 FROM kin_people
    WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NULL`;
  return active !== undefined && (yield* inProject(orgId, personId, row.recordId));
});

/** The projects this person leads, by name: a label for who is asked first, granting nothing. */
export const ledProjects = Effect.fn("KinTeamView.ledProjects")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ recordId: KinRecordId; key: KinRecordKey; title: string }>`SELECT
      record_id AS "recordId", key, title FROM kin_records
    WHERE org_id = ${orgId} AND register_id = 'projects' AND owner_kind = 'person'
      AND owner_id = ${personId}
    ORDER BY lower(title), key`;
});

/** The unlabelled projects this person is one of the people of (`projectOpensFor`), by name. */
export const projectsOn = Effect.fn("KinTeamView.projectsOn")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ recordId: KinRecordId; key: KinRecordKey; title: string }>`SELECT
      r.record_id AS "recordId", r.key, r.title FROM kin_records r
    WHERE r.org_id = ${orgId} AND ${projectOpensFor(sql, personId)}
    ORDER BY lower(r.title), r.key`;
});

/**
 * A row a shared turn reads whole: a doc or list entry they all see, or a task of a project every
 * one of them is on. Anything else they read as a teammate (`teamRecord`, `teamChanges`).
 */
export const viewReadsWhole = Effect.fn("KinTeamView.readsWhole")(function* (
  orgId: KinOrgId,
  people: ReadonlyArray<KinPersonId>,
  row: { readonly registerId: string; readonly projectId: string | null | undefined },
) {
  if (row.registerId === "clients" || row.registerId === "contacts") return false;
  if (row.registerId !== "work") return true;
  const projectId = row.projectId;
  if (projectId === null || projectId === undefined || people.length === 0) return false;
  for (const person of people) if (!(yield* inProject(orgId, person, projectId))) return false;
  return true;
});

/**
 * Whether these people read clients' details: the company's Clients section on and each one's
 * Clients switch. None reads nothing. Without it, a project they lead shows its client and
 * contacts by name only (`ownerClients.ts` `party`).
 */
export const allSeeClients = Effect.fn("KinTeamView.allSeeClients")(function* (
  orgId: KinOrgId,
  people: ReadonlyArray<KinPersonId>,
) {
  const ids = [...new Set(people)];
  if (ids.length === 0 || !(yield* sectionOnFor(orgId, "clients"))) return false;
  for (const person of ids) if (!(yield* placesOf(orgId, person)).clients) return false;
  return true;
});

/** `allSeeClients` for a reader: the owner level needs only the company's Clients section. */
export const viewerSeesClients = Effect.fn("KinTeamView.viewerSeesClients")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
) {
  if (viewer._tag === "people") return yield* allSeeClients(orgId, viewer.people);
  return yield* sectionOnFor(orgId, "clients");
});

/**
 * Why an agent's read shows these people less: the places (Money, Clients) their own switch keeps
 * off, in one sentence the agent can repeat, as their screens refuse it ("Only the owner or a
 * co-owner can open Money for you"). It turns on the switch alone, never on what is hidden, so it
 * tells no one whether hidden rows exist. A section the company switched off explains itself.
 */
export const placesOffNote = Effect.fn("KinTeamView.placesOffNote")(function* (
  orgId: KinOrgId,
  people: ReadonlyArray<KinPersonId>,
  places: ReadonlyArray<"money" | "clients">,
) {
  const shell = yield* shellOf(orgId);
  const off: Array<{ readonly place: string; readonly people: Array<KinPersonId> }> = [];
  for (const place of new Set(places)) {
    if (!sectionOn(shell, place)) continue;
    const without: Array<KinPersonId> = [];
    for (const person of new Set(people))
      if (!(yield* placesOf(orgId, person))[place]) without.push(person);
    if (without.length > 0) off.push({ place: sectionName(shell, place), people: without });
  }
  if (off.length === 0) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: string; name: string }>`SELECT person_id AS "personId",
      display_name AS name FROM kin_people
    WHERE org_id = ${orgId} AND person_id IN ${sql.in(off.flatMap((one) => one.people))}
    ORDER BY person_id`;
  const names = new Map(rows.map((row) => [row.personId, row.name]));
  const listed = (ids: ReadonlyArray<KinPersonId>) => {
    const all = ids.map((id) => names.get(id) ?? "someone");
    return all.length === 1 ? all[0]! : `${all.slice(0, -1).join(", ")} and ${all.at(-1)!}`;
  };
  const said = off.map(
    (one, at) => `${one.place} ${at === 0 ? "is off for " : "for "}${listed(one.people)}`,
  );
  return `${said.join(" and ")}: only an owner can turn ${off.length === 1 ? "it" : "them"} on, in Settings → Team.`;
});

/** What every one of these people sees: a turn's view (`turnPeople`). None sees nothing. */
export const viewSees = (sql: SqlClient.SqlClient, people: ReadonlyArray<KinPersonId>) =>
  people.length === 0
    ? sql`0 = 1`
    : sql`(${sql.and(people.map((person) => personSees(sql, person)))})`;

/**
 * Who a read is for. Every read model a person reaches takes one (`t3code/kin-viewer-scoped-reads`):
 * `people` reads what every one of them sees, `ownerLevel` everything.
 */
export type KinViewer =
  | { readonly _tag: "ownerLevel"; readonly keyed?: true }
  | { readonly _tag: "people"; readonly people: ReadonlyArray<KinPersonId>; readonly keyed?: true };
/** The unscoped read: the owner, a co-owner, or Kin's own work for them. */
export const KIN_OWNER_LEVEL: KinViewer = { _tag: "ownerLevel" };

/** A project's price and terms are money: for the owner level and whoever has the Money switch. */
export const seesProjectTerms = Effect.fn("KinTeamView.seesProjectTerms")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
) {
  return viewer._tag === "ownerLevel" || (yield* allSeeMoney(orgId, viewer.people));
});

export const viewerOfPeople = (people: ReadonlyArray<KinPersonId>): KinViewer => ({
  _tag: "people",
  people,
});
/**
 * The same viewer read through a coding agent's key: every read scoped by it also leaves out what
 * a key never carries (`keyWithheld`), before any match, sort, count or limit.
 */
export const keyedViewer = (viewer: KinViewer): KinViewer => ({ ...viewer, keyed: true });
/** With a keyed viewer, `alias` (default `r`) is nothing a key never carries; else always true. */
export const keyedAs = (sql: SqlClient.SqlClient, viewer: KinViewer, alias = "r") =>
  viewer.keyed !== true
    ? sql`1 = 1`
    : alias === "r"
      ? sql`NOT ${keyWithheld(sql)}`
      : // oxlint-disable-next-line t3code/kin-viewer-scoped-reads -- the same row as `alias`, only narrowed further
        sql`NOT EXISTS (SELECT 1 FROM kin_records r WHERE r.org_id = ${sql(alias)}.org_id
          AND r.record_id = ${sql(alias)}.record_id AND ${keyWithheld(sql)})`;
/** Entries `r` this viewer sees. */
export const seenBy = (sql: SqlClient.SqlClient, viewer: KinViewer) =>
  sql`(${viewer._tag === "ownerLevel" ? sql`1 = 1` : viewSees(sql, viewer.people)} AND ${keyedAs(sql, viewer)})`;

export const legacySeenBy = (sql: SqlClient.SqlClient, viewer: KinViewer) =>
  viewer._tag === "ownerLevel"
    ? sql`1 = 1`
    : viewer.people.length === 0
      ? sql`0 = 1`
      : sql.and(viewer.people.map((person) => legacyPersonSees(sql, person)));

/** Like the invoice sheet, a reserved list has no redacted-row tier: the record gate controls the figures. */
export const invoiceReaders = Effect.fn("KinTeamView.invoiceReaders")(function* (
  orgId: KinOrgId,
  recordIds: ReadonlyArray<string>,
  personId?: KinPersonId,
) {
  if (recordIds.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const reader = sql`reader.person_id`;
  return yield* sql<{ personId: KinPersonId; recordId: string }>`
    SELECT r.record_id AS "recordId", reader.person_id AS "personId"
    FROM kin_records r JOIN kin_people reader ON reader.org_id = r.org_id
    WHERE r.org_id = ${orgId} AND r.register_id = 'invoices' AND r.record_id IN ${sql.in(recordIds)}
      AND reader.removed_at IS NULL ${personId === undefined ? sql`` : sql`AND reader.person_id = ${personId}`}
      AND (${sql.literal(isOwnerLevelSql("reader"))}
        OR ${personSees(sql, reader)})`;
});

export const recordFieldAccess = Effect.fn("KinTeamView.recordFieldAccess")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ full: number }>`SELECT ${listMoneySeenBy(sql, viewer)} AS full
    FROM kin_records r WHERE r.org_id = ${orgId} AND r.record_id = ${recordId}
      AND ${seenBy(sql, viewer)} LIMIT 1`;
  return row;
});

/** Whether every one of these people may see this entry or doc now. */
export const viewVisible = Effect.fn("KinTeamView.viewVisible")(function* (
  orgId: KinOrgId,
  people: ReadonlyArray<KinPersonId>,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM kin_records r
    WHERE r.org_id = ${orgId} AND r.record_id = ${recordId} AND ${viewSees(sql, people)}
    UNION ALL
    SELECT 1 FROM kin_docs r
    WHERE r.org_id = ${orgId} AND r.record_id = ${recordId}
      AND ${people.length === 0 ? sql`0 = 1` : sql.and(people.map((person) => docOpenHere(sql, person)))}
    LIMIT 1`;
  return rows.length > 0;
});

/**
 * Whether every one of these people may read this version of the doc now: the doc, and for a
 * picture that version by its own rule (`docPictureVersionSeen`).
 */
export const viewVersionVisible = Effect.fn("KinTeamView.viewVersionVisible")(function* (
  orgId: KinOrgId,
  people: ReadonlyArray<KinPersonId>,
  recordId: string,
  version: number,
) {
  const sql = yield* SqlClient.SqlClient;
  if (people.length === 0) return false;
  const rows = yield* sql`SELECT 1 FROM kin_docs r JOIN kin_doc_versions pv
      ON pv.org_id = r.org_id AND pv.record_id = r.record_id AND pv.version = ${version}
    WHERE r.org_id = ${orgId} AND r.record_id = ${recordId}
      AND ${sql.and(
        people.map(
          (person) =>
            sql`(${docOpenHere(sql, person)} AND (NOT ${docPictureOrigin(sql)}
              OR ${docPictureVersionSeen(sql, person)}))`,
        ),
      )} LIMIT 1`;
  return rows.length > 0;
});

/**
 * A turn's write in a chat others read, inside its transaction. A task, meeting or milestone that
 * everyone there sees, and stays shared, may be made or changed for any of them (`roomWork`);
 * anything else only as each person behind it could on their own screens.
 */
export const viewGuard = Effect.fn("KinTeamView.viewGuard")(function* (
  orgId: KinOrgId,
  view: {
    readonly people: ReadonlyArray<KinPersonId>;
    readonly askers: ReadonlyArray<KinPersonId>;
  },
  write: TeamWrite & {
    readonly row: Pick<RecordRow, "recordId" | "key" | "registerId"> | undefined;
  },
  /** The agent's turn making the write, which `draftDoc` reads its ask from. */
  turn?: HeadStartTurn,
) {
  if (view.people.length === 0) return yield* noLongerTeam;
  const taskUpdate = write.changes && write.row?.registerId === "work";
  const fields = write.input.fields;
  const changesWith =
    taskUpdate && typeof fields === "object" && fields !== null && "alsoOn" in fields;
  if (changesWith && view.askers.length === 0) return yield* TEAM_REFUSED;
  if (yield* roomWork(orgId, view.people, write)) {
    if (taskUpdate)
      for (const person of view.askers)
        yield* teamGuard(orgId, person, write, { room: !changesWith });
    return;
  }
  const draft = yield* draftDoc(orgId, view, write, turn);
  if (draft === "filed") return { draftFor: view.people[0]! };
  for (const person of view.people)
    yield* teamGuard(
      orgId,
      person,
      {
        ...write,
        changes: write.changes && view.askers.includes(person),
      },
      { readOnly: view.askers.length === 0, teamListChanges: write.changes },
    ).pipe(
      Effect.mapError((error) =>
        draft === "elsewhere" && error === TEAM_REFUSED ? DRAFT_OWN_CHAT_ONLY : error,
      ),
    );
});

/** Lists a turn others read writes for the room, shared with the team (`KinRecords.insert`). */
export const ROOM_LISTS = ["work", "milestones"] as const;
/** What a room's write never sets: labels, sharing, money, repeats, sources, links, lists. */
const ROOM_REFUSED = [
  "sensitive",
  "team",
  "confirmed",
  "amount",
  "repeat",
  "source",
  "links",
] as const;

/** What a doc filed at one teammate's own ask may carry besides its text (`draftDoc`). */
const DRAFT_DOC_FIELDS: ReadonlySet<string> = new Set(["list", "source", "partyId", "projectId"]);
/** Kinds whose text sets how Kin works for everyone (`playbooks.ts`): the owner level's to file. */
const COMPANY_DOC_KINDS: ReadonlyArray<unknown> = ["playbook", "policy"];
/** A priced draft to send up from its card, or its repeat, keeps its kind's label. */
const moneyDraftLabel = (write: Parameters<typeof teamGuard>[2], turn: HeadStartTurn | undefined) =>
  turn?.draftCard === true &&
  write.input.sensitive === true &&
  MONEY_DOC_KINDS.some((kind) => kind === write.input.category);

/**
 * A doc filed at the one teammate's ask behind the turn, marked theirs (`draftFor`), so they see
 * it (`personSees`) and their turns may revise its text (`teamRule`): no label, sharing, money or
 * company home, under a client they see and a project they are in.
 */
const draftDoc = Effect.fn("KinTeamView.draftDoc")(function* (
  orgId: KinOrgId,
  view: {
    readonly people: ReadonlyArray<KinPersonId>;
    readonly askers: ReadonlyArray<KinPersonId>;
  },
  write: Parameters<typeof teamGuard>[2],
  turn: HeadStartTurn | undefined,
) {
  const { row, input } = write;
  const [person] = view.people;
  if (
    person === undefined ||
    view.people.length !== 1 ||
    view.askers.length !== 1 ||
    view.askers[0] !== person ||
    input.list !== "docs" ||
    COMPANY_DOC_KINDS.includes(input.category) ||
    write.changes ||
    OWNERS_FIELDS.some(
      (field) =>
        input[field] !== undefined &&
        !DRAFT_DOC_FIELDS.has(field) &&
        !(field === "sensitive" && moneyDraftLabel(write, turn)),
    )
  )
    return undefined;
  if (row === undefined && (turn === undefined || !(yield* ownDirectAsk(orgId, person, turn)))) {
    if (turn?.headStartFor !== person) return "elsewhere" as const;
    if (yield* docMadeIn(orgId, turn)) return yield* HEAD_START_ONE_DOC;
  }
  const facts = yield* teamFactsOf(
    orgId,
    person,
    row === undefined ? [] : [row.recordId],
    typeof input.partyId === "string" ? [input.partyId] : [],
  );
  const own = facts(row?.recordId);
  if (!own.member) return yield* noLongerTeam;
  if (row !== undefined)
    return own.seen !== null && own.seen !== undefined ? ("filed" as const) : undefined;
  if (typeof input.partyId === "string" && !(own.clients.on && own.clients.seen.has(input.partyId)))
    return undefined;
  return typeof input.projectId !== "string" || (yield* inProject(orgId, person, input.projectId))
    ? ("filed" as const)
    : undefined;
});

/**
 * A lead's turn writing; `headStartFor` is the holder whose doc head start it is, read from its
 * stored wake (`pulse/draftWake.ts` `docHeadStart`): its one new doc is filed for them.
 */
type HeadStartTurn = {
  readonly agentId: KinAgentId;
  readonly wakeupId: string;
  readonly headStartFor?: KinPersonId | undefined;
  /** A draft filed to go up from its card (`doc_create` with draft). */
  readonly draftCard?: boolean | undefined;
};

export const HEAD_START_ONE_DOC = new KinChatError({
  reason: "not_allowed",
  message: "This head start makes one doc, and it is already made. Nothing was written.",
});

/** Whether this turn already filed a doc of its own (`leadDocs` origin keys name the turn). */
const docMadeIn = Effect.fn("KinTeamView.docMadeIn")(function* (
  orgId: KinOrgId,
  turn: HeadStartTurn,
) {
  const sql = yield* SqlClient.SqlClient;
  const made = yield* sql`SELECT 1 FROM kin_docs WHERE org_id = ${orgId}
      AND origin_key LIKE 'doc:%'
      AND instr(origin_key, ${`:${turn.agentId}:${turn.wakeupId}:`}) > 0 LIMIT 1`;
  return made.length > 0;
});

export const DRAFT_OWN_CHAT_ONLY = new KinChatError({
  reason: "not_allowed",
  message:
    "A teammate's doc is filed only at their own word in their own chat with you. Nothing was written.",
});

/**
 * The turn answers this person's own message in their own direct chat with the agent, or a task
 * they gave it there by their own hand in words only they wrote, and nothing in it was carried
 * from another chat, person or agent.
 */
const ownDirectAsk = Effect.fn("KinTeamView.ownDirectAsk")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  turn: { readonly agentId: KinAgentId; readonly wakeupId: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const key = directKey(personId, turn.agentId);
  const toAgent = `agent:${turn.agentId}`;
  const asks = yield* sql<{
    own: number | null;
    recordId: string | null;
    seq: number | null;
  }>`SELECT CASE e.tag WHEN 'chat.message' THEN
        (${sql.literal(typedSql("m"))} AND m.author_person_id = ${personId}
          AND json_extract(e.json, '$.origin') IS NULL AND c.kind = 'direct'
          AND c.archived_at IS NULL AND c.direct_key = ${key})
      ELSE (json_extract(e.json, '$.origin.personId') = ${personId}
        AND json_extract(e.json, '$.reason') = 'assigned' AND t.kind = 'direct'
        AND t.archived_at IS NULL AND t.direct_key = ${key}
        AND EXISTS (SELECT 1 FROM kin_record_changes rc, json_each(rc.fields_json) f
          WHERE rc.org_id = e.org_id AND rc.record_id = json_extract(e.json, '$.recordId')
          AND rc.seq = json_extract(e.json, '$.seq') AND rc.actor_kind = 'person'
          AND rc.actor_id = ${personId} AND rc.coding_agent_key IS NULL
          AND json_extract(f.value, '$.field') = 'owner'
          AND json_extract(f.value, '$.to') = ${toAgent}
          AND json_extract(f.value, '$.from') IS NOT ${toAgent})) END AS own,
      json_extract(e.json, '$.recordId') AS "recordId", json_extract(e.json, '$.seq') AS seq
    FROM kin_events e
    LEFT JOIN kin_messages m ON m.org_id = e.org_id
      AND m.message_id = json_extract(e.json, '$.messageId')
    LEFT JOIN kin_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
    LEFT JOIN kin_chats t ON t.org_id = e.org_id AND t.chat_id = json_extract(e.json, '$.origin.chatId')
    WHERE e.org_id = ${orgId} AND e.agent_id = ${turn.agentId} AND e.wakeup_id = ${turn.wakeupId}
      AND e.tag IN ('chat.message', 'record.changed')
    ORDER BY e.event_id`;
  if (asks.length === 0 || asks.some((ask) => ask.own !== 1)) return false;
  for (const ask of asks) {
    if (ask.recordId === null || ask.seq === null) continue;
    const { writers, madeBy } = yield* wordsOf(orgId, ask.recordId, ask.seq);
    const hers = (kind: string, id: string | null) => kind === "person" && id === personId;
    if (
      madeBy === undefined ||
      !hers(madeBy.kind, madeBy.id) ||
      !writers.every((one) => hers(one.actorKind, one.actorId) && one.coding === 0)
    )
      return false;
  }
  return true;
});

/** Whether the write is team-visible work everyone behind the turn sees, before and after. */
const roomWork = Effect.fn("KinTeamView.roomWork")(function* (
  orgId: KinOrgId,
  people: ReadonlyArray<KinPersonId>,
  write: Parameters<typeof teamGuard>[2],
) {
  const { row, input } = write;
  if (ROOM_REFUSED.some((field) => input[field] !== undefined)) return false;
  const fields = input.fields;
  if (
    fields !== undefined &&
    (typeof fields !== "object" ||
      fields === null ||
      Object.keys(fields).some((key) => !LISTS.work.fields.includes(key)))
  )
    return false;
  const sql = yield* SqlClient.SqlClient;
  const letIn = yield* sql<{ personId: string }>`SELECT DISTINCT b.person_id AS "personId"
    FROM kin_session_bindings b WHERE b.org_id = ${orgId} AND b.revoked_at IS NULL
      AND b.person_id IN ${sql.in(people)} ORDER BY b.person_id`;
  if (letIn.length !== new Set(people).size) return yield* noLongerTeam;
  // A client set or changed for the room is one each of them could set on their own screen.
  if (input.partyId !== undefined)
    for (const person of people) {
      const facts = yield* teamFactsOf(
        orgId,
        person,
        row === undefined ? [] : [row.recordId],
        typeof input.partyId === "string" ? [input.partyId] : [],
      );
      if (!clientFits(facts(row?.recordId), input)) return false;
    }
  if (row === undefined) {
    const list = typeof input.list === "string" ? input.list : "work";
    return (ROOM_LISTS as ReadonlyArray<string>).includes(list);
  }
  if (input.list !== undefined) return false;
  const seen = yield* sql`SELECT 1 FROM kin_records r WHERE r.org_id = ${orgId}
    AND r.record_id = ${row.recordId} AND r.register_id IN ${sql.in(ROOM_LISTS)}
    AND r.sensitive = 0 AND ${viewSees(sql, people)} LIMIT 1`;
  return seen.length > 0;
});

/**
 * A teammate changes only a task they hold, gave to whoever holds it or marked private,
 * never one they only see; one of a project's people also anything of the project in
 * `PROJECT_LISTS`, quotes and invoices as drafts and only with the Money switch.
 */
const teamWrites = (sql: SqlClient.SqlClient, personId: KinPersonId) =>
  sql`(${personSees(sql, personId)} AND ((NOT ${booksAloneShow(sql, personId)}
      AND ((r.owner_kind = 'person' AND r.owner_id = ${personId})
        OR (r.assigned_by_person_id = ${personId} AND r.register_id <> 'docs')
        OR (r.marked_by_person_id = ${personId} AND r.register_id <> 'docs')))
    OR ${projectWrites(sql, personId)}))`;

/**
 * A money-list entry only the books show them (`inOwnProject`): none of a project of theirs, no
 * expense they paid. Reading it is theirs; changing it stays an owner's, whoever holds it.
 */
const booksAloneShow = (sql: SqlClient.SqlClient, personId: KinPersonId) =>
  sql`(r.register_id IN ${sql.in(KIN_LISTS_NEVER_TEAM)} AND ${keepsBooks(sql, personId)}
    AND NOT ${scopeLabelled(sql)} AND NOT ${bankRow(sql)}
    AND NOT (r.project_id IS NOT NULL AND ${projectPerson(sql, personId)})
    AND json_extract(r.fields_json, ${`$.${FUNDED_BY}`}) IS NOT ('person:' || ${personId}))`;

const projectWrites = (sql: SqlClient.SqlClient, personId: KinPersonId) =>
  sql`(${ownLabelOff(sql)} AND r.register_id IN ${sql.in(PROJECT_LISTS)}
    AND (r.register_id NOT IN ${sql.in(DRAFT_LISTS)}
      OR (r.state = 'open' AND ${placeOn(sql, personId, "sees_money")}))
    AND r.project_id IS NOT NULL AND ${projectPerson(sql, personId)})`;

export const projectOpensFor = (sql: SqlClient.SqlClient, personId: KinPersonId) =>
  sql`(r.register_id = 'projects' AND r.sensitive = 0
    AND ${projectPerson(sql, personId, sql`r.record_id`)})`;

export const projectOpensAs = (sql: SqlClient.SqlClient, personId: KinPersonId, alias: string) =>
  sql`EXISTS (SELECT 1 FROM kin_records r WHERE r.org_id = ${sql(alias)}.org_id
    AND r.record_id = ${sql(alias)}.record_id AND ${projectOpensFor(sql, personId)})`;

/** Whether this person leads, is a member of, or holds a task in this unlabelled project: one of its people. */
export const inProject = Effect.fn("KinTeamView.inProject")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  projectId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql`SELECT 1 FROM kin_records r WHERE r.org_id = ${orgId}
    AND r.record_id = ${projectId} AND ${projectOpensFor(sql, personId)}`;
  return row !== undefined;
});

/** The record ids of these this teammate may see, read through the caller's transaction. */
export const teamVisible = Effect.fn("KinTeamView.visible")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  recordIds: ReadonlyArray<string>,
) {
  if (recordIds.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const ids = [...new Set(recordIds)];
  const rows = yield* sql<{ recordId: string }>`SELECT r.record_id AS "recordId" FROM kin_records r
    WHERE r.org_id = ${stableBinding(sql, orgId)} AND r.record_id IN ${sql.in(ids)}
      AND ${personSees(sql, personId)}
    UNION
    SELECT r.record_id AS "recordId" FROM kin_docs r
    WHERE r.org_id = ${stableBinding(sql, orgId)} AND r.record_id IN ${sql.in(ids)}
      AND ${docOpenHere(sql, personId)}
    ORDER BY 1`;
  return new Set(rows.map((row) => row.recordId));
});

/**
 * The entries and docs linking to this one that `viewer` sees, newest first, and how many more.
 * One that this one links back to is in its own `links` already, so it is left out here.
 */
export const linkedFromOf = Effect.fn("KinTeamView.linkedFrom")(function* (
  orgId: KinOrgId,
  recordId: string,
  viewer: KinViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  const org = stableBinding(sql, orgId);
  const target = stableBinding(sql, recordId);
  const rows = yield* sql<{
    relation: KinRecordLink["relation"];
    createdAt: number;
    recordId: KinRecordId;
    key: KinRecordKey;
    title: KinRecord["title"];
    number: unknown;
    total: number;
  }>`SELECT relation, createdAt, recordId, key, title, number, COUNT(*) OVER () AS total FROM (
      SELECT l.relation, l.created_at AS createdAt, r.record_id AS recordId, r.key, r.title,
        CASE WHEN ${listNumberSeenBy(sql, viewer)} THEN json_extract(r.fields_json, '$.number') END
          AS number
      FROM kin_record_links l
      JOIN kin_records r ON r.org_id = l.org_id AND r.record_id = l.record_id
      WHERE l.org_id = ${org} AND l.kind = 'record' AND l.target = ${target}
        AND NOT EXISTS (SELECT 1 FROM kin_record_links b WHERE b.org_id = l.org_id
          AND b.record_id = l.target AND b.kind = 'record' AND b.target = l.record_id)
        AND NOT EXISTS (SELECT 1 FROM kin_doc_links b WHERE b.org_id = l.org_id
          AND b.record_id = l.target AND b.kind = 'record' AND b.target = l.record_id)
        AND ${seenBy(sql, viewer)}
      UNION ALL
      SELECT l.relation, l.created_at AS createdAt, r.record_id AS recordId, r.key, r.title,
        NULL AS number
      FROM kin_doc_links l
      JOIN kin_docs r ON r.org_id = l.org_id AND r.record_id = l.record_id
      WHERE l.org_id = ${org} AND l.kind = 'record' AND l.target = ${target}
        AND NOT EXISTS (SELECT 1 FROM kin_record_links b WHERE b.org_id = l.org_id
          AND b.record_id = l.target AND b.kind = 'record' AND b.target = l.record_id)
        AND NOT EXISTS (SELECT 1 FROM kin_doc_links b WHERE b.org_id = l.org_id
          AND b.record_id = l.target AND b.kind = 'record' AND b.target = l.record_id)
        AND ${docSeenByHere(sql, viewer)}
    )
    ORDER BY createdAt DESC, key
    LIMIT ${stableBinding(sql, KIN_RECORD_LINKED_FROM_CAP)}`;
  const more = (rows[0]?.total ?? 0) - rows.length;
  return {
    ...(rows.length === 0
      ? {}
      : {
          linkedFrom: rows.map((row): KinRecordLink => ({
            kind: "record",
            relation: row.relation,
            target: row.recordId,
            chatId: null,
            label: null,
            createdAt: iso(row.createdAt),
            record: { recordId: row.recordId, key: row.key, title: row.title },
            ...issuedNumber(row.number),
          })),
        }),
    ...(more > 0 ? { linkedFromMore: more } : {}),
  } satisfies Pick<KinRecordDetail, "linkedFrom" | "linkedFromMore">;
});

export const VISIBLE_FIELDS_ONLY =
  "Leave out fields they cannot see, in both the work and your reply. Missing from this view does not mean empty. Never ask them to fill in an omitted field.";

export const TEAM_REFUSED = new KinChatError({
  reason: "not_allowed",
  message: "Only an owner changes that.",
});
const REPEAT_REFUSED = new KinChatError({
  reason: "not_allowed",
  message: "Only an owner or whoever gave the task changes how it repeats.",
});
const noLongerTeam = new KinChatError({
  reason: "not_allowed",
  message: REFUSAL_WORDS.ownerOnlyWork,
});

/** What a teammate's write may never touch: labels, sharing, money, list detail, clients, projects. */
const OWNERS_FIELDS = [
  "sensitive",
  "team",
  "confirmed",
  "amount",
  "repeat",
  "dateAt",
  "dateAllDay",
  "fields",
  "partyId",
  "projectId",
  "list",
  "source",
  "links",
] as const;

/** A write that changes only who is on a project (`fields.members`): its people may make it. */
const peopleOnly = (input: TeamWrite["input"]) => {
  const { fields, ...rest } = input;
  return (
    typeof fields === "object" &&
    fields !== null &&
    Object.keys(fields).length > 0 &&
    Object.keys(fields).every((key) => key === "members") &&
    Object.values(rest).every((value) => value === undefined)
  );
};

/** What a project person's write in it still leaves to the owner: links, sources and clients. */
const PROJECT_REFUSED = ["confirmed", "repeat", "partyId", "source", "links"] as const;
const DRAFTS_ONLY = new KinChatError({
  reason: "not_allowed",
  message:
    "Only an owner issues, sends or marks a quote or invoice paid; someone on the project with Money keeps it a draft (state open).",
});
const NO_MONEY = new KinChatError({
  reason: "not_allowed",
  message: "Quotes and invoices need Money. Only an owner can turn it on, in Settings → Team.",
});

type TeamWrite = {
  readonly row: { readonly recordId: string; readonly key: string } | undefined;
  /** A change to the task, not a retry of the create that made it. */
  readonly changes: boolean;
  /** The repository checked that this patch only takes this person off the task. */
  readonly leaveBy?: KinPersonId | undefined;
  readonly input: Readonly<
    Partial<Record<(typeof OWNERS_FIELDS)[number] | "state" | "category", unknown>>
  >;
};

export const hasLiveTeamSession = Effect.fn("KinTeamView.hasLiveTeamSession")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const member = yield* sql`SELECT 1 FROM kin_session_bindings b
    JOIN kin_people p ON p.org_id = b.org_id AND p.person_id = b.person_id
    WHERE b.org_id = ${orgId} AND b.person_id = ${personId} AND b.revoked_at IS NULL LIMIT 1`;
  return member.length > 0;
});

/** What `teamRule` decides these entries' writes on: read once, inside the write's transaction. */
const teamFactsOf = Effect.fn("KinTeamView.facts")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  recordIds: ReadonlyArray<string>,
  /** Clients a write would put an entry under. */
  partyIds: ReadonlyArray<string> = [],
) {
  const sql = yield* SqlClient.SqlClient;
  const member = yield* hasLiveTeamSession(orgId, personId);
  const files = yield* holds(orgId, personId, "files");
  const on = new Set((yield* projectsOn(orgId, personId)).map((project) => project.recordId));
  const { money } = yield* placesOf(orgId, personId);
  const seen =
    recordIds.length === 0
      ? []
      : yield* sql<{
          recordId: string;
          writes: number;
          onTask: number;
          ownerKind: string;
          ownerId: string;
          inProject: number;
          marked: number;
          gave: number;
          draft: number;
          registerId: string;
          partyId: string | null;
          projectId: string | null;
          projectPartyId: string | null;
          teamList: number;
          madeByViewer: number;
          heldByViewer: number;
        }>`SELECT
          r.record_id AS "recordId", ${teamWrites(sql, personId)} AS writes,
          ${onTeamList(sql)} AS "teamList",
          r.created_by_kind = 'person' AND r.created_by_id = ${personId} AS "madeByViewer",
          r.owner_kind = 'person' AND r.owner_id = ${personId} AS "heldByViewer",
          ${alsoOnIt(sql, personId)} AS "onTask", r.owner_kind AS "ownerKind", r.owner_id AS "ownerId",
          r.party_id AS "partyId", r.project_id AS "projectId",
          (SELECT p.party_id FROM kin_records p WHERE p.org_id = r.org_id
            AND p.record_id = r.project_id) AS "projectPartyId",
          COALESCE(r.assigned_by_person_id = ${personId}, 0) AS gave,
          COALESCE(r.register_id = 'docs'
            AND json_extract(r.fields_json, '$.draftFor') = ${personId}, 0) AS draft,
          ${projectWrites(sql, personId)} AS inProject,
          COALESCE(r.marked_by_person_id = ${personId}, 0) AS marked, r.register_id AS "registerId"
        FROM kin_records r WHERE r.org_id = ${stableBinding(sql, orgId)}
          AND r.record_id IN ${sql.in([...new Set(recordIds)])} AND ${personSees(sql, personId)}
        UNION ALL
        SELECT
          r.record_id AS "recordId",
          (${docOpenHere(sql, personId)} AND ((r.owner_kind = 'person' AND r.owner_id = ${personId})
            OR (r.sensitive = 0 AND r.project_id IS NOT NULL AND ${projectPerson(sql, personId)}))) AS writes,
          0 AS "teamList",
          r.created_by_kind = 'person' AND r.created_by_id = ${personId} AS "madeByViewer",
          r.owner_kind = 'person' AND r.owner_id = ${personId} AS "heldByViewer",
          0 AS "onTask", r.owner_kind AS "ownerKind", r.owner_id AS "ownerId",
          r.party_id AS "partyId", r.project_id AS "projectId",
          (SELECT p.party_id FROM kin_records p WHERE p.org_id = r.org_id
            AND p.record_id = r.project_id) AS "projectPartyId",
          COALESCE(r.assigned_by_person_id = ${personId}, 0) AS gave,
          COALESCE(json_extract(r.fields_json, '$.draftFor') = ${personId}, 0) AS draft,
          (r.sensitive = 0 AND r.project_id IS NOT NULL AND ${projectPerson(sql, personId)}) AS inProject,
          COALESCE(r.marked_by_person_id = ${personId}, 0) AS marked, 'docs' AS "registerId"
        FROM kin_docs r WHERE r.org_id = ${stableBinding(sql, orgId)}
          AND r.record_id IN ${sql.in([...new Set(recordIds)])} AND ${docOpenHere(sql, personId)}
        ORDER BY 1`;
  const byId = new Map(seen.map((row) => [row.recordId, row]));
  const clients = {
    on: yield* allSeeClients(orgId, [personId]),
    seen: yield* teamClients(orgId, personId, [
      ...partyIds,
      ...seen.flatMap((row) => (row.partyId === null ? [] : [row.partyId])),
    ]),
  };
  /** One entry's facts; `undefined` for a write that makes one. */
  return (recordId: string | undefined) => ({
    member,
    files,
    on,
    money,
    clients,
    seen: recordId === undefined ? undefined : (byId.get(recordId) ?? null),
  });
});
type TeamFacts = ReturnType<Effect.Success<ReturnType<typeof teamFactsOf>>>;

const TEAM_LIST_REFUSED = new KinChatError({
  reason: "not_allowed",
  message: "Only an owner can do that on this list.",
});
const TEAM_LIST_EDITS: ReadonlySet<string> = new Set([
  "state",
  "fields",
  "title",
  "notes",
  "amount",
]);
/** On a team list whoever holds an entry still archives it and gives it away, as a holder could before. */
const teamListEdit = (facts: TeamFacts, write: TeamWrite) => {
  const holds = facts.seen?.heldByViewer === 1;
  if (write.input.state === "dropped" && facts.seen?.madeByViewer !== 1 && !holds)
    return TEAM_LIST_REFUSED;
  return Object.entries(write.input).some(
    ([key, value]) =>
      value !== undefined && !TEAM_LIST_EDITS.has(key) && !(holds && key === "owner"),
  )
    ? TEAM_REFUSED
    : undefined;
};

/**
 * Whether a teammate's write goes through, and the refusal when it doesn't: they are still let in,
 * the task is one they see (else it is no task at all) and, for a change, one they hold or gave
 * away, or one of a project they are on. Both the write (`teamGuard`) and what a sheet offers
 * (`teamCan`) ask this, so a control the host offers is one it takes.
 */
const teamRule = (facts: TeamFacts, write: TeamWrite): KinChatError | undefined => {
  if (!facts.member) return noLongerTeam;
  // Without Clients, a client and its contacts are names they change nothing of, as their Clients
  // page refuses (`memberParty`); holding the record doesn't change that.
  const list =
    write.row === undefined
      ? typeof write.input.list === "string"
        ? write.input.list
        : "work"
      : facts.seen?.registerId;
  if (!facts.clients.on && (list === "clients" || list === "contacts")) return ownerOnly;
  if (facts.seen?.teamList === 1) return teamListEdit(facts, write);
  const filesUnmarks =
    facts.files &&
    facts.seen != null &&
    (NOT_LISTS as ReadonlyArray<string>).includes(facts.seen.registerId) &&
    facts.seen.registerId !== "bank_transactions" &&
    facts.seen.registerId !== "deals";
  if (write.changes && filesUnmarks && unmarkOnly(write.input)) return undefined;
  if (write.changes && withOnly(facts)) return WITH_REFUSED;
  // Who is on a task besides its holder is set by whoever may change the task.
  if (alsoOnOnly(facts, write))
    return teamRule(facts, { ...write, input: { ...write.input, fields: undefined } });
  const { row } = write;
  // Whoever marked it "Only me", or a Files holder who sees it, may take the mark off again.
  const unmarked =
    write.input.sensitive === false && (facts.seen?.marked === 1 || filesUnmarks)
      ? { ...write.input, sensitive: undefined }
      : write.input;
  // Whoever gives a task says whether it comes back; one they make (or retry making) they give.
  const task =
    row === undefined || !write.changes
      ? (typeof unmarked.list === "string" ? unmarked.list : "work") === "work"
      : facts.seen?.registerId === "work" && facts.seen.gave === 1;
  const own = task ? { ...unmarked, repeat: undefined } : unmarked;
  const fits = clientFits(facts, own);
  if (
    fits &&
    row !== undefined &&
    leavesProject(facts, write.changes, own) &&
    teamRule(facts, { ...write, input: { ...own, partyId: undefined, projectId: null } }) !==
      undefined
  )
    return keepsProject(row.key);
  const input = fits ? { ...own, partyId: undefined } : own;
  if (
    !task &&
    unmarked.repeat !== undefined &&
    row !== undefined &&
    facts.seen?.registerId === "work"
  )
    return REPEAT_REFUSED;
  if (row !== undefined && facts.on.has(row.recordId as KinRecordId) && peopleOnly(input))
    return facts.seen === null || facts.seen === undefined ? notFound(row.key) : undefined;
  // A project's own record changes through its form (`updateProject`); here only who is on it.
  if (write.changes && facts.seen?.registerId === "projects") return TEAM_REFUSED;
  const intoOwn = input.projectId === undefined || facts.on.has(input.projectId as KinRecordId);
  let project: { readonly draft: boolean } | undefined;
  if (row !== undefined) {
    const seen = facts.seen;
    if (seen === undefined || seen === null) return notFound(row.key);
    // Their own draft (`draftDoc`): a new version of its text, and nothing else about it.
    if (write.changes && seen.writes !== 1 && seen.draft === 1)
      return Object.values(write.input).some((value) => value !== undefined)
        ? TEAM_REFUSED
        : undefined;
    if (write.changes && seen.writes !== 1)
      return new KinChatError({
        reason: "not_allowed",
        message: `Only whoever holds ${row.key}, or gave it to them, can change it.`,
      });
    if (seen.inProject === 1 && intoOwn)
      project = { draft: (DRAFT_LISTS as ReadonlyArray<string>).includes(seen.registerId) };
    if (project !== undefined && input.list !== undefined) return TEAM_REFUSED;
  } else {
    const list = typeof input.list === "string" ? input.list : "work";
    const draft = (DRAFT_LISTS as ReadonlyArray<string>).includes(list);
    if (input.projectId !== undefined && intoOwn && draft && !facts.money) return NO_MONEY;
    if (
      input.projectId !== undefined &&
      intoOwn &&
      (PROJECT_LISTS as ReadonlyArray<string>).includes(list)
    )
      project = { draft };
  }
  if (project === undefined)
    return OWNERS_FIELDS.some((field) => input[field] !== undefined) ? TEAM_REFUSED : undefined;
  // Making something more private is always theirs; un-marking it is the owner's.
  if (PROJECT_REFUSED.some((field) => input[field] !== undefined) || input.sensitive === false)
    return TEAM_REFUSED;
  // An invoice is made issued unless it says otherwise, so a new draft must say so.
  if (project.draft && (row === undefined ? input.state !== "open" : input.state !== undefined))
    return DRAFTS_ONLY;
  return undefined;
};

const unmarkOnly = (input: TeamWrite["input"]) =>
  input.sensitive === false &&
  Object.entries(input).every(([key, value]) => key === "sensitive" || value === undefined);

const withOnly = (facts: TeamFacts) => facts.seen?.onTask === 1 && facts.seen.writes !== 1;
const WITH_REFUSED = new KinChatError({
  reason: "not_allowed",
  message: "You're on this task, not holding it: you can comment or leave.",
});

/** A write to a task whose only list detail is who is on it (`fields.alsoOn`). */
const alsoOnOnly = (facts: TeamFacts, write: TeamWrite) => {
  const { fields } = write.input;
  const task =
    write.row === undefined
      ? (typeof write.input.list === "string" ? write.input.list : "work") === "work"
      : facts.seen?.registerId === "work";
  return (
    task &&
    typeof fields === "object" &&
    fields !== null &&
    Object.keys(fields).length === 1 &&
    "alsoOn" in fields
  );
};

/** A new client that isn't its project's takes a task out of that project (`KinRecords.update`). */
const leavesProject = (facts: TeamFacts, changes: boolean, input: TeamWrite["input"]) => {
  const seen = facts.seen;
  return (
    changes &&
    seen !== undefined &&
    seen !== null &&
    typeof input.partyId === "string" &&
    input.projectId === undefined &&
    seen.projectPartyId !== null &&
    seen.projectPartyId !== input.partyId &&
    seen.partyId !== input.partyId
  );
};
const keepsProject = (key: string) =>
  new KinChatError({
    reason: "not_allowed",
    message: `${key} is part of a project for another client, so it keeps that client. An owner can take it out of the project first.`,
  });

/**
 * With the Clients switch on, a task of theirs may name a client they see, or drop one they see.
 * Anything else about the client stays the owner's (`OWNERS_FIELDS`).
 */
const clientFits = (facts: TeamFacts, input: TeamWrite["input"]) => {
  const { partyId } = input;
  if (partyId === undefined || !facts.clients.on) return false;
  const task =
    facts.seen === undefined
      ? (typeof input.list === "string" ? input.list : "work") === "work"
      : facts.seen?.registerId === "work";
  if (!task) return false;
  const now = facts.seen?.partyId ?? null;
  if (partyId === null) return now === null || facts.clients.seen.has(now);
  return typeof partyId === "string" && facts.clients.seen.has(partyId);
};

/**
 * A teammate's write, checked inside its transaction before any retry, revision or other answer.
 * The repository runs this, so no caller's earlier read decides it.
 */
export const teamGuard = Effect.fn("KinTeamView.guard")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  write: TeamWrite,
  options?: {
    readonly room?: boolean;
    readonly readOnly?: boolean;
    readonly teamListChanges?: boolean;
  },
) {
  const factsOf = yield* teamFactsOf(
    orgId,
    personId,
    write.row === undefined ? [] : [write.row.recordId],
    typeof write.input.partyId === "string" ? [write.input.partyId] : [],
  );
  const facts = factsOf(write.row?.recordId);
  if (facts.member && facts.seen != null) {
    if (write.leaveBy === personId && facts.seen.onTask === 1) return;
    if (options?.room === true && !withOnly(facts)) return;
  }
  const list = write.row === undefined ? write.input.list : facts.seen?.registerId;
  const teamList =
    facts.member &&
    typeof list === "string" &&
    !TEAM_LIST_RESERVED.includes(list) &&
    (write.row === undefined ? (yield* teamLists(orgId)).has(list) : facts.seen?.teamList === 1);
  if (teamList) {
    if (options?.readOnly === true) return yield* TEAM_LIST_REFUSED;
    const refused =
      write.row !== undefined && (options?.teamListChanges ?? write.changes)
        ? teamListEdit(facts, write)
        : OWNERS_FIELDS.some(
              (field) =>
                field !== "list" &&
                field !== "fields" &&
                field !== "amount" &&
                write.input[field] !== undefined,
            )
          ? TEAM_REFUSED
          : undefined;
    if (refused !== undefined) return yield* refused;
    const { fields, amount } = write.input;
    const def = yield* listDef(orgId, list);
    if (def === undefined) return yield* TEAM_REFUSED;
    if (
      def.actions?.length &&
      write.row &&
      (yield* RegisterActionKey) !== write.row.key &&
      (yield* governedTransition(
        orgId,
        viewerOfPeople([personId]),
        def,
        write.row.key,
        write.input,
      ))
    )
      return yield* TEAM_REFUSED;
    const place = def.visibility?.place;
    if (place && place !== "none" && !(yield* placesOf(orgId, personId))[place])
      return yield* TEAM_REFUSED;
    if (
      (def.visibility?.requiresBooks || def.payments) &&
      !(yield* holds(orgId, personId, "books"))
    )
      return yield* TEAM_REFUSED;
    if (fields !== undefined || amount !== undefined) {
      if (
        typeof fields === "object" &&
        fields !== null &&
        def.fields.some((field) => contactField(def, field) && Object.hasOwn(fields, field.key)) &&
        !(yield* placesOf(orgId, personId)).clients
      )
        return yield* TEAM_REFUSED;
      if (
        (amount !== undefined ||
          (typeof fields === "object" &&
            fields !== null &&
            sensitiveKeys(def).some((key) => Object.hasOwn(fields, key)))) &&
        !(yield* allSeeMoney(orgId, [personId]))
      )
        return yield* TEAM_REFUSED;
    }
    return;
  }
  const input: TeamWrite["input"] = yield* promiseParts(orgId, personId, write);
  const refused = teamRule(facts, { ...write, input });
  if (refused === WITH_REFUSED && facts.seen != null) {
    const sql = yield* SqlClient.SqlClient;
    const { ownerKind, ownerId } = facts.seen;
    const [holder] =
      ownerKind === "agent"
        ? yield* sql<{ name: string }>`SELECT display_name AS name FROM kin_agents
            WHERE org_id = ${orgId} AND agent_id = ${ownerId}`
        : yield* sql<{ name: string }>`SELECT display_name AS name FROM kin_people
            WHERE org_id = ${orgId} AND person_id = ${ownerId}`;
    const name = holder?.name.trim() || "Whoever holds it";
    return yield* new KinChatError({
      reason: "not_allowed",
      message: `${WITH_REFUSED.message} ${name} can change it.`,
    });
  }
  if (refused !== undefined) return yield* refused;
});

/**
 * A new task on a client this teammate sees in Clients may say where it was promised
 * (`fields.from`) and sit on one of that client's deals they see (`promises.ts`); those parts
 * are theirs to set, and the rest of the write is decided as any other.
 */
const promiseParts = Effect.fn("KinTeamView.promiseParts")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  write: TeamWrite,
) {
  const { input } = write;
  const { fields, links, list, ...rest } = input;
  if (write.row !== undefined || typeof input.partyId !== "string") return input;
  if ((typeof list === "string" ? list : "work") !== "work") return input;
  if (fields === undefined && links === undefined) return input;
  const fromOnly =
    fields === undefined ||
    (typeof fields === "object" &&
      fields !== null &&
      Object.keys(fields).every((key) => key === "from"));
  const deals = Array.isArray(links) ? (links as ReadonlyArray<Record<string, unknown>>) : [];
  if (!fromOnly || (links !== undefined && !Array.isArray(links))) return input;
  if (deals.some((link) => link.kind !== "record" || link.relation !== "relates")) return input;
  const targets = deals.map((link) => String(link.target));
  if (targets.length > 0) {
    const sql = yield* SqlClient.SqlClient;
    const onIt = yield* sql<{ recordId: string }>`SELECT r.record_id AS "recordId"
      FROM kin_records r WHERE r.org_id = ${orgId} AND r.register_id = 'deals'
        AND r.party_id = ${input.partyId} AND r.record_id IN ${sql.in(targets)}
        AND ${crmSees(sql, personId)}
      ORDER BY r.record_id`;
    if (onIt.length !== new Set(targets).size) return input;
  }
  return rest;
});

type CanRow = {
  readonly recordId: string;
  readonly key: string;
  readonly state: KinRecordState;
  readonly owner: KinWorkPrincipal;
  /** Its list's states (`checkInput` refuses any other). */
  readonly states: ReadonlyArray<KinRecordState>;
};

/**
 * What a teammate may do to each of these entries, as `teamRule` would answer each write: the
 * same facts, one probe per control, read once for them all.
 */
export const teamCan = Effect.fn("KinTeamView.can")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  rows: ReadonlyArray<CanRow>,
) {
  const factsOf = yield* teamFactsOf(
    orgId,
    personId,
    rows.map((row) => row.recordId),
  );
  return new Map(
    rows.map((row) => {
      const facts = factsOf(row.recordId);
      const takes = (input: TeamWrite["input"]) =>
        teamRule(facts, { row, changes: true, input }) === undefined;
      const open = row.state !== "done" && row.state !== "dropped";
      // Into another project they are on: every one takes it alike (`intoOwn`).
      const on = [...facts.on].find((id) => id !== facts.seen?.projectId);
      const moves = takes({});
      // Under a project's client, a task's client moves only with the task out of the project.
      const held =
        facts.seen?.projectPartyId !== undefined &&
        facts.seen.projectPartyId !== null &&
        !takes({ projectId: null });
      const can: KinRecordCan = {
        states: row.states.filter((state) => state !== row.state && takes({ state })),
        edit: moves,
        party:
          !held &&
          (takes({ partyId: "" }) ||
            (facts.clients.on && facts.seen?.registerId === "work" && moves)),
        project: on !== undefined && takes({ projectId: on }),
        clearProject: takes({ projectId: null }),
        give: open && moves && (facts.seen?.teamList !== 1 || facts.seen.heldByViewer === 1),
        takeBack:
          open &&
          moves &&
          facts.seen?.teamList !== 1 &&
          !samePrincipal(row.owner, { _tag: "person", personId }),
        mark: takes({ sensitive: true }),
        unmark: takes({ sensitive: false }),
        share: false,
        confirm: false,
        repeat: takes({ repeat: { every: "month" } }),
        ...(facts.seen?.teamList === 1 ? { links: false } : {}),
      };
      return [row.recordId, can] as const;
    }),
  );
});

/**
 * `p` is a teammate who sees `r`: a person let in by an invite, never the owner's own session.
 * An IN list, not EXISTS: SQLite runs an EXISTS last, after `personSees` for everyone, owner too.
 */
const teammateSees = (sql: SqlClient.SqlClient) =>
  sql`(p.person_id IN (SELECT b.person_id FROM kin_session_bindings b WHERE b.org_id = p.org_id)
    AND ${personSees(sql, sql`p.person_id`)})`;

/** Who sees which of these entries now, as person and record pairs, through the caller's transaction. */
export const teamPairs = Effect.fn("KinTeamView.pairs")(function* (
  orgId: KinOrgId,
  recordIds: ReadonlyArray<string>,
) {
  if (recordIds.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ personId: string; recordId: string }>`
    SELECT p.person_id AS "personId", r.record_id AS "recordId"
    FROM kin_people p JOIN kin_records r ON r.org_id = p.org_id
    WHERE p.org_id = ${stableBinding(sql, orgId)} AND r.record_id IN ${sql.in([...new Set(recordIds)])}
      AND ${teammateSees(sql)}
    ORDER BY p.person_id, r.record_id`;
});

/** Rows whose visibility can follow a client, project, deal or a receipt's payment source. */
export const dependentRows = Effect.fn("KinTeamView.dependentRows")(function* (
  orgId: KinOrgId,
  recordId: string,
  registerId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  if (registerId === "deals")
    return yield* sql<{ recordId: string; key: string; registerId: string }>`SELECT
        r.record_id AS "recordId", r.key, r.register_id AS "registerId"
      FROM kin_record_links l JOIN kin_records r ON r.org_id = l.org_id AND r.record_id = l.record_id
      WHERE l.org_id = ${orgId} AND l.kind = 'record' AND l.target = ${recordId}
        AND r.register_id = 'work' AND r.category = 'obligation'
      ORDER BY r.record_id`;
  const directory = registerId === "clients" || registerId === "projects";
  const relatedPayments = directory
    ? sql`OR p.record_id IN (SELECT source.record_id FROM kin_records source
        WHERE source.org_id = ${orgId} AND (source.party_id = ${recordId}
          OR source.project_id = ${recordId}
          OR source.project_id IN (SELECT project.record_id FROM kin_records project
            WHERE project.org_id = ${orgId} AND project.register_id = 'projects'
              AND project.party_id = ${recordId})))`
    : sql``;
  const receipts = sql`(r.register_id = 'receipts' AND json_extract(r.fields_json, '$.payment') IN (
    SELECT p.payment_id FROM kin_record_payments p
    WHERE p.org_id = ${orgId} AND (p.record_id = ${recordId} ${relatedPayments})))`;
  const linked = directory
    ? sql`${receipts} OR r.party_id = ${recordId}
      OR r.project_id = ${recordId} OR r.project_id IN (SELECT p.record_id FROM kin_records p
        WHERE p.org_id = r.org_id AND p.register_id = 'projects' AND p.party_id = ${recordId})
      OR r.record_id IN (SELECT p.party_id FROM kin_records p
        WHERE p.org_id = r.org_id AND p.record_id = ${recordId})
      OR (r.register_id = 'contacts' AND r.party_id IN (SELECT p.party_id FROM kin_records p
        WHERE p.org_id = r.org_id AND p.record_id = ${recordId}))`
    : receipts;
  return yield* sql<{ recordId: string; key: string; registerId: string }>`SELECT
      r.record_id AS "recordId", r.key, r.register_id AS "registerId" FROM kin_records r
    WHERE r.org_id = ${orgId} AND (${linked})
    ORDER BY r.record_id`;
});

/**
 * Moves each person's own change number on by one, in the caller's transaction, and returns the
 * new numbers. A teammate's number counts only changes to tasks they could see before or after.
 */
export const bumpTeamSeqs = Effect.fn("KinTeamView.bump")(function* (
  orgId: KinOrgId,
  personIds: ReadonlyArray<string>,
) {
  if (personIds.length === 0) return new Map<string, number>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: string; seq: number }>`
    INSERT INTO kin_team_seqs (org_id, person_id, seq)
    SELECT p.org_id, p.person_id, 1 FROM kin_people p
    WHERE p.org_id = ${orgId} AND p.person_id IN ${sql.in([...new Set(personIds)])}
    ON CONFLICT (org_id, person_id) DO UPDATE SET seq = seq + 1
    RETURNING person_id AS "personId", seq`;
  return new Map(rows.map((row) => [row.personId, row.seq]));
});

/**
 * This teammate's own change number: it moves only when a task they could see changes, so it
 * says nothing of anything else. The owner's number is the org's (`latestSeq`).
 */
export const teamSeq = Effect.fn("KinTeamView.seq")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ seq: number }>`SELECT seq FROM kin_team_seqs
    WHERE org_id = ${orgId} AND person_id = ${personId}`;
  return row?.seq ?? 0;
});

/** Whether this teammate may see the entry or doc with this key now. */
export const teamSeesKey = Effect.fn("KinTeamView.seesKey")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  key: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM kin_records r
    WHERE r.org_id = ${orgId} AND r.key = ${key} AND ${personSees(sql, personId)}
    UNION ALL
    SELECT 1 FROM kin_docs r
    WHERE r.org_id = ${orgId} AND r.key = ${key} AND ${docOpenHere(sql, personId)}
    LIMIT 1`;
  return rows.length > 0;
});

/** The key and list of every entry or doc this teammate may see now, for telling them when one is hidden. */
export const teamKeyLists = Effect.fn("KinTeamView.keyLists")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ key: string; registerId: string }>`SELECT r.key,
      r.register_id AS "registerId" FROM kin_records r
    WHERE r.org_id = ${stableBinding(sql, orgId)} AND ${personSees(sql, personId)}
    UNION ALL
    SELECT r.key, 'docs' AS "registerId" FROM kin_docs r
    WHERE r.org_id = ${stableBinding(sql, orgId)} AND ${docOpenHere(sql, personId)}
    ORDER BY 1`;
  return new Map(rows.map((row) => [row.key, row.registerId]));
});

/** A Work task as a teammate reads it: no client, project, money, list fields, files or payments. */
export const teamRecord = <
  A extends KinRecord & { readonly files?: unknown; readonly payments?: unknown },
>({
  party: _party,
  project: _project,
  amount: _amount,
  balance: _balance,
  received: _received,
  tdsDeducted: _tds,
  fields: _fields,
  list: _list,
  listCategory: _listCategory,
  dateAt: _dateAt,
  dateAllDay: _dateAllDay,
  sensitiveInherited: _inherited,
  files: _files,
  payments: _payments,
  ...record
}: A) => record;

/**
 * `teamRecord`, keeping its project where the teammate sees that project (`personSees`), and its
 * client where they reach it through their Clients switch (`teamClients`).
 */
export const teamRecordIn = <
  A extends KinRecord & { readonly files?: unknown; readonly payments?: unknown },
>(
  record: A,
  seen: ReadonlySet<string>,
  clients: ReadonlySet<string> = new Set(),
) => {
  const plain = teamRecord(record);
  return {
    ...plain,
    ...(record.project !== undefined && seen.has(record.project.recordId)
      ? { project: record.project }
      : {}),
    ...(record.party !== undefined && clients.has(record.party.recordId)
      ? { party: record.party }
      : {}),
  };
};

/** History lines a teammate reads: what the task says and who is on it, never money or labels. */
const TEAM_FIELDS = new Set([
  "title",
  "state",
  "owner",
  "alsoOn",
  "due",
  "dueAllDay",
  "waitingOn",
  "category",
  "side",
  "repo",
  "notes",
  "confirmed",
  "handedBack",
  "repeat",
]);
export const teamSeesField = (field: string, includesNotes = true) =>
  TEAM_FIELDS.has(field) && (includesNotes || field !== "notes");
/** Every one of `viewer`'s people has the Money switch (`seesProjectTerms`). */
export const moneyPlaceSeenBy = (sql: SqlClient.SqlClient, viewer: KinViewer) =>
  viewer._tag === "ownerLevel"
    ? sql`1 = 1`
    : viewer.people.length === 0
      ? sql`0 = 1`
      : sql.and(viewer.people.map((person) => placeOn(sql, person, "sees_money")));
/** This entry's project has each reader among its people (`projectPerson`). */
export const onEntryProject = (sql: SqlClient.SqlClient, viewer: KinViewer) =>
  sql`EXISTS (SELECT 1 FROM kin_records p WHERE p.org_id = r.org_id
    AND p.record_id = r.project_id AND p.register_id = 'projects' AND ${
      viewer._tag === "ownerLevel"
        ? sql`1 = 1`
        : viewer.people.length === 0
          ? sql`0 = 1`
          : sql.and(viewer.people.map((person) => projectPerson(sql, person, sql`p.record_id`)))
    })`;

/** `allSeeClients` in SQL for `r`'s company: its Clients section on and each person's switch. */
export const clientsPlaceSeenBy = (sql: SqlClient.SqlClient, viewer: KinViewer) =>
  viewer._tag === "ownerLevel"
    ? sql`1 = 1`
    : viewer.people.length === 0
      ? sql`0 = 1`
      : sql.and([
          sql`NOT EXISTS (SELECT 1 FROM kin_company_shell sh, json_each(sh.shell_json) j
          WHERE sh.org_id = r.org_id AND json_extract(j.value, '$.id') = 'clients'
            AND json_extract(j.value, '$.on') = 0)`,
          ...viewer.people.map((person) => placeOn(sql, person, "sees_clients")),
        ]);

/** `r`'s notes as its page shows them: a client's or contact's with Clients; a project's, its terms, with Money. */
export const notesSeenBy = (sql: SqlClient.SqlClient, viewer: KinViewer) =>
  viewer._tag === "ownerLevel"
    ? sql`r.notes`
    : sql`CASE
        WHEN r.register_id = 'projects' AND NOT ${moneyPlaceSeenBy(sql, viewer)} THEN ''
        WHEN r.register_id IN ('clients', 'contacts') AND NOT ${clientsPlaceSeenBy(sql, viewer)} THEN ''
        ELSE r.notes
      END`;

/**
 * A field of `c` (`f`) a teammate reads: a list's private one stays out without Money
 * (`listEntryFor`), and a project's notes, which carry its terms (`projectDetail`).
 */
const teamField = (sql: SqlClient.SqlClient, viewer: KinViewer) =>
  sql`(f.value ->> '$.field' IN ${sql.in([...TEAM_FIELDS])} AND (${listMoneySeenBy(sql, viewer)} = 1
    OR NOT ${privateListField(sql, sql`f.value ->> '$.field'`)})
    AND (r.register_id <> 'projects' OR f.value ->> '$.field' <> 'notes'
      OR ${moneyPlaceSeenBy(sql, viewer)}))`;
export const teamSeesChange = (sql: SqlClient.SqlClient, viewer: KinViewer) =>
  sql`(c.kind = 'created' OR (c.kind = 'updated' AND EXISTS (
    SELECT 1 FROM json_each(c.fields_json) f WHERE ${teamField(sql, viewer)})))`;
/** Those fields' names, comma-separated: each is one of `TEAM_FIELDS`. */
export const teamChangeFields = (sql: SqlClient.SqlClient, viewer: KinViewer) =>
  sql`(SELECT group_concat(f.value ->> '$.field', ',') FROM json_each(c.fields_json) f
    WHERE ${teamField(sql, viewer)})`;
/** A project's change a teammate without Money sees: no price or terms; no list's private field applies. */
export const teamSeesProjectChange = (sql: SqlClient.SqlClient) =>
  sql`(c.kind = 'created' OR (c.kind = 'updated' AND EXISTS (
    SELECT 1 FROM json_each(c.fields_json) f WHERE f.value ->> '$.field' IN ${sql.in([...TEAM_FIELDS].filter((field) => teamSeesField(field, false)))}
  )))`;

/** Numbered among themselves, newest highest: the org's numbers would show what they can't see. */
export const teamChanges = (changes: ReadonlyArray<KinRecordChange>) => {
  const shown = changes.flatMap((change): ReadonlyArray<KinRecordChange> => {
    if (change.kind === "linked") return [];
    const fields = change.fields.filter((field) => teamSeesField(field.field));
    return change.kind === "updated" && fields.length === 0 ? [] : [{ ...change, fields }];
  });
  return shown.map((change, index) => ({ ...change, seq: shown.length - index }));
};

export const listLinksFor = Effect.fn("KinTeamView.listLinksFor")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  links: ReadonlyArray<KinRecordLink>,
) {
  if (viewer._tag === "ownerLevel") return links;
  const targets = links.flatMap((link) =>
    link.kind === "record" && link.number !== undefined ? [link.target] : [],
  );
  if (targets.length === 0) return links;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string }>`SELECT r.record_id AS id FROM kin_records r
    WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in(targets)}
      AND ${listNumberSeenBy(sql, viewer)} ORDER BY r.record_id`;
  const seen = new Set(rows.map((row) => row.id));
  return links.map((link): KinRecordLink => {
    if (link.kind !== "record" || link.number === undefined || seen.has(link.target)) return link;
    const { number: _number, ...rest } = link;
    return rest;
  });
});

/**
 * A task's sheet as a teammate reads it. Links keep pull requests, web addresses and tasks they
 * may see; messages, workers and memory are the owner's. Where it was first asked is not theirs.
 */
export const teamDetail = Effect.fn("KinTeamView.detail")(function* (
  detail: KinRecordDetail,
  personId: KinPersonId,
  /** Their own change number, read no later than the sheet. */
  seq: number,
  /** A row of a project they lead, a doc or a list entry: read whole, as its owner does. */
  whole = false,
) {
  const linked = detail.links.flatMap((link) =>
    link.kind === "record" && link.record !== undefined ? [link.record.recordId] : [],
  );
  const visible = yield* teamVisible(detail.orgId, personId, [
    ...linked,
    ...(detail.project === undefined ? [] : [detail.project.recordId]),
  ]);
  const clients = yield* teamClients(
    detail.orgId,
    personId,
    detail.party === undefined ? [] : [detail.party.recordId],
  );
  // Read whole, its link history keeps only lines whose other end they may see, as its links do.
  const linkedTo = (change: KinRecordDetail["changes"][number]) =>
    change.fields.flatMap((field) =>
      field.field === "record" && typeof field.to === "string" ? [field.to] : [],
    );
  const historyEnds = whole
    ? yield* teamVisible(detail.orgId, personId, detail.changes.flatMap(linkedTo))
    : new Set<string>();
  const historySeen = (change: KinRecordDetail["changes"][number]) =>
    change.kind !== "linked" ||
    change.fields.every((field) =>
      field.field === "pull_request" || field.field === "url"
        ? true
        : field.field === "record" && typeof field.to === "string" && historyEnds.has(field.to),
    );
  const sheet: KinRecordDetail = {
    ...(whole ? detail : teamRecordIn(detail, visible, clients)),
    source: { chatId: null, messageId: null },
    links: yield* listLinksFor(
      detail.orgId,
      viewerOfPeople([personId]),
      detail.links.filter((link) =>
        link.kind === "pull_request" || link.kind === "url"
          ? true
          : link.kind === "record" &&
            link.record !== undefined &&
            visible.has(link.record.recordId),
      ),
    ),
    changes: whole
      ? detail.changes
          .filter(historySeen)
          .map((change, index, kept) => ({ ...change, seq: kept.length - index }))
      : teamChanges(detail.changes),
    seq,
  };
  return sheet;
});

const CURRENCY_WORD = "(?:rupees?|dollars?|euros?|pounds?|bucks|rs\\.?|inr|usd|eur|gbp)";
// A figure starts a word: the digits inside a token ("ab3k", "W-3") are no figure of their own.
const FIGURE = "(?<![\\p{L}\\p{N}_.])\\d[\\d,.]*";
// A currency's symbol or word on either side of a figure, or lakh and crore after one.
const AMOUNT = new RegExp(
  `[₹$€£]\\s?\\d[\\d,.]*|${FIGURE}\\s?[₹$€£]|\\b${CURRENCY_WORD}\\s?\\d[\\d,.]*|${FIGURE}\\s?(?:lakhs?|lacs?|crores?|cr|${CURRENCY_WORD})\\b`,
  "iu",
);
// "3k" is a sum only where the words around it are about money: "3k followers" is a count.
const THOUSANDS = new RegExp(`${FIGURE}\\s?k\\b`, "iu");
const MONEY_CONTEXT =
  /\b(?:rupees?|dollars?|euros?|pounds?|bucks|inr|usd|eur|gbp|budget|cost|costs|price|priced|pay|pays|paid|payment|fee|fees|invoice|invoiced|quote|quoted|salary|rate|owe|owed|owes|spend|spent|charge|charged|bill|billed|refund|deposit|advance|revenue|profit|loss|discount|money|amount|cash)\b/i;
const NUMBER_WORD =
  "(?:a|half|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion)";
// "forty thousand rupees", "five lakh", "Rupees fifty thousand": an amount in words is an amount.
const AMOUNT_WORDS = new RegExp(
  `\\b${NUMBER_WORD}(?:[\\s-]+(?:and[\\s-]+)?${NUMBER_WORD})*[\\s-]+(?:lakhs?|lacs?|crores?|${CURRENCY_WORD})\\b|\\b${CURRENCY_WORD}[\\s-]+(?!a\\b)${NUMBER_WORD}\\b`,
  "i",
);
const MONEY_NUMBER = /\b[A-Z]{2,5}\/\d{2}-\d{2}\/\d+\b/;
// "987.654,00": thousands by dots and a decimal comma is a sum of money, not a count.
const EURO_FIGURE = /\b\d{1,3}(?:\.\d{3})+,\d{1,2}\b/;

const SMALL: Readonly<Record<string, number>> = Object.fromEntries([
  ..."zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen"
    .split(" ")
    .map((word, n) => [word, n] as const),
  ..."twenty thirty forty fifty sixty seventy eighty ninety"
    .split(" ")
    .map((word, n) => [word, (n + 2) * 10] as const),
]);
const SCALE: Readonly<Record<string, number>> = {
  thousand: 1e3,
  lakh: 1e5,
  lakhs: 1e5,
  lac: 1e5,
  lacs: 1e5,
  million: 1e6,
  crore: 1e7,
  crores: 1e7,
  billion: 1e9,
};
/** Every whole figure of four digits or more the text writes, in digits or in words. */
const figuresIn = (text: string) => {
  const found = new Set<number>();
  const keep = (n: number) => {
    if (Number.isSafeInteger(n) && n >= 1000) found.add(n);
  };
  for (const [run] of text.matchAll(/\d(?:[\d.,'’]*\d)?/g)) {
    keep(Number(run.replace(/\D/g, "")));
    keep(Number(run.replace(/[.,]\d{1,2}$/, "").replace(/\D/g, "")));
  }
  let total = 0;
  let current = 0;
  let inRun = false;
  const end = () => {
    if (inRun) keep(total + current);
    total = 0;
    current = 0;
    inRun = false;
  };
  for (const word of text.toLowerCase().split(/[^a-z]+/)) {
    if (word in SMALL) {
      current += SMALL[word]!;
      inRun = true;
    } else if (word === "hundred" && inRun) current *= 100;
    else if (word in SCALE && inRun) {
      total += current * SCALE[word]!;
      current = 0;
    } else if (word !== "and" || !inRun) end();
  }
  end();
  return [...found];
};
/** An entry's key in text: its list's prefix (`KinListDefinition.prefix`, up to six letters and
 * digits, such as `BK9`) and its number. The one pattern for keys read out of text. */
export const ENTRY_KEY = /\b[A-Z][A-Z0-9]{0,5}-\d{1,6}\b/g;
const FIGURE_RUN = /\d(?:[\d.,'’]*\d)?/g;
const digitsOf = (run: string) => run.replace(/[.,]00?$/, "").replace(/\D/g, "");

/** `text` without the figures that `own` also carries, however each is grouped ("2,50,000"). */
export const withoutOwnFigures = (text: string, own: string) => {
  const mine = new Set([...own.matchAll(FIGURE_RUN)].map(([run]) => digitsOf(run)));
  // An entry key's number ("INV-3") is no figure of hers: it stays for the hidden-entry check.
  return text.replace(FIGURE_RUN, (run, at: number) =>
    mine.has(digitsOf(run)) && !/[A-Z]-$/.test(text.slice(0, at)) ? "" : run,
  );
};

/**
 * Why `text` can't go to this person, or undefined: no amount, money document number, client's
 * terms, or key or title of an entry they don't see. `askedBy`'s words meet only rows and sums they
 * all read, never an owner-level field. `own`: figures theirs to read, exempt from the sum checks.
 */
export const unreadableBy = Effect.fn("KinTeamView.unreadableBy")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  text: string,
  askedBy?: KinPersonId | ReadonlyArray<KinPersonId>,
  own?: string,
) {
  const listed =
    askedBy === undefined ? undefined : typeof askedBy === "string" ? [askedBy] : askedBy;
  // No asker below the owner level reads as the owner level's ask: every hidden row counts.
  const askers = listed?.length === 0 ? undefined : listed;
  // Keys, titles and terms are matched as written: an exempt figure never hides one.
  const sums = own === undefined ? text : withoutOwnFigures(text, own);
  // The agent is told which words read as a sum, so it can send the rest or ask the owner.
  const figure = (said: string) =>
    `“${said.trim()}” reads as an amount of money, which they may not see`;
  const written =
    AMOUNT.exec(sums) ??
    AMOUNT_WORDS.exec(sums) ??
    MONEY_NUMBER.exec(sums) ??
    EURO_FIGURE.exec(sums) ??
    (MONEY_CONTEXT.test(sums) ? THOUSANDS.exec(sums) : null);
  if (written !== null) return figure(written[0]);
  const sql = yield* SqlClient.SqlClient;
  const known = askers === undefined ? sql`1 = 1` : viewSees(sql, askers);
  // A bare figure that is the sum on something they can't see, however it is written.
  const figures = figuresIn(sums);
  if (figures.length > 0) {
    // The sum in whole units of its own currency, as a person writes it: yen have no minor unit.
    const same = (column: Statement.Fragment, currency: Statement.Fragment) =>
      sql`(${column} IN ${sql.in(figures)} OR (CASE
        WHEN ${currency} IN ${sql.in(kinCurrenciesWithDecimals(0))} THEN ${column}
        WHEN ${currency} IN ${sql.in(kinCurrenciesWithDecimals(3))} THEN ${column} / 1000
        ELSE ${column} / 100 END) IN ${sql.in(figures)})`;
    const figureSeen = sql`(${personSees(sql, personId)} AND ${listMoneyFor(sql, [personId])})`;
    // Askers' words meet only sums they read themselves: with Money on, or on a deal of their own
    // (`dealValuesSeen`), never one their own sight would not show them.
    const figureKnown =
      askers === undefined
        ? known
        : sql`(${known} AND ${sql.and(
            askers.map(
              (asker) =>
                sql`(${placeOn(sql, asker, "sees_money")} OR (r.register_id = 'deals'
                  AND r.owner_kind = 'person' AND r.owner_id = ${asker}))`,
            ),
          )})`;
    const [hit] = yield* sql<{ hit: number }>`SELECT EXISTS (SELECT 1 FROM kin_records r
        WHERE r.org_id = ${orgId} AND r.amount_minor IS NOT NULL
          AND ${same(sql`r.amount_minor`, sql`r.currency`)} AND NOT ${figureSeen} AND ${figureKnown})
      OR EXISTS (SELECT 1 FROM kin_record_payments p
        JOIN kin_records r ON r.org_id = p.org_id AND r.record_id = p.record_id
        WHERE p.org_id = ${orgId} AND ${same(sql`p.amount_minor`, sql`p.currency`)}
          AND NOT ${figureSeen} AND ${figureKnown}) AS hit`;
    if (hit?.hit === 1) return "it carries a figure that is a sum they may not see";
  }
  const keys = [...new Set(text.match(ENTRY_KEY) ?? [])];
  if (keys.length > 0) {
    const rows = yield* sql<{ key: string }>`SELECT r.key FROM kin_records r
      WHERE r.org_id = ${orgId} AND r.key IN ${sql.in(keys)} AND NOT ${personSees(sql, personId)}
        AND ${known}
      ORDER BY r.key LIMIT 1`;
    if (rows[0] !== undefined) return `${rows[0].key} is something they can't see`;
  }
  const folded = spacedName(text);
  // Labelled entries they can't see, and every client's terms, by their words.
  // A doc Kin wrote from their own approved send-up is one they asked for and were told of.
  const hidden = yield* sql<{ words: string | null }>`SELECT r.title AS words FROM kin_records r
      WHERE r.org_id = ${orgId} AND ${sensitiveNow(sql)} AND NOT ${personSees(sql, personId)}
        AND length(r.title) >= 6 AND ${known}
        AND NOT EXISTS (SELECT 1 FROM kin_questions q WHERE q.org_id = r.org_id
          AND q.for_person_id = ${personId}
          AND r.origin_key = ${approvedDocOrigin("")} || q.question_id)
    ${
      askers === undefined
        ? sql`UNION ALL SELECT json_extract(r.fields_json, '$.terms') FROM kin_records r
      WHERE r.org_id = ${orgId} AND r.register_id = 'clients'
        AND length(json_extract(r.fields_json, '$.terms')) >= 10`
        : sql``
    }
    LIMIT 2000`;
  const named = hidden.find((row) => row.words !== null && folded.includes(spacedName(row.words)));
  if (named !== undefined) return "it repeats a private entry or a client's terms they can't see";
  // A client's terms are the owner level's own field, on a row a teammate may well see: askers'
  // words are never weighed against them, so no answer of theirs depends on what terms say.
  if (askers !== undefined) return undefined;
  const termsFigures = yield* sql<{ terms: string }>`SELECT json_extract(r.fields_json, '$.terms')
      AS terms FROM kin_records r
    WHERE r.org_id = ${orgId} AND r.register_id = 'clients'
      AND json_extract(r.fields_json, '$.terms') GLOB '*[0-9]*'
    LIMIT 2000`;
  return figures.length > 0 &&
    termsFigures.some((row) => figuresIn(row.terms).some((n) => figures.includes(n)))
    ? "it carries a figure from a client's terms they may not see"
    : undefined;
});
