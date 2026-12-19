import {
  kinSpaceVisibleBlocks,
  kinSpaceIsRecordSlot,
  kinSpaceIsBuiltin,
  type KinSpaceRecordBlock,
  KinRecordKey,
  kinSpaceRecordSlotMatches,
  kinSpaceRegisterId,
  type EnvironmentId,
  type KinOrgId,
  type KinSpacePage,
  type KinSpaceSlot,
  type KinSpaceField,
  type KinSpaceListBlock,
  type KinSpaceList,
  type KinSpaceRecordSlot,
  type KinSpaceView,
  type KinChatId,
  type KinListDefinition,
  type KinSpaceRow,
  type KinSpaceValues,
  type KinWorkDiscussResult,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { kinWorkSteps, type KinWorkRef } from "./kinWork.ts";

const decodeKey = Schema.decodeUnknownOption(KinRecordKey);

export type KinSpaceRecordActionTarget =
  | { readonly slot: "taskActions"; readonly key: KinRecordKey; readonly list: "work" }
  | { readonly slot: "projectActions"; readonly key: KinRecordKey; readonly list: "projects" }
  | { readonly slot: "clientActions"; readonly key: KinRecordKey; readonly list: "clients" }
  | { readonly slot: "invoiceActions"; readonly key: KinRecordKey; readonly list: "invoices" }
  | {
      readonly slot: "entryActions";
      readonly key: KinRecordKey;
      readonly list: KinSpaceList;
      readonly register: string;
    };

export interface KinSpaceRecordActionInput {
  readonly canReadWork?: boolean;
  readonly openPage?: string | undefined;
  readonly view: Pick<KinSpaceView, "body" | "me" | "opened">;
  readonly param: string | undefined;
  readonly openKey: KinRecordKey | null;
}

export interface KinSpaceRecordActionScopeInput {
  readonly target: {
    readonly environmentId: EnvironmentId;
    readonly orgId: KinOrgId;
  };
  readonly view: Pick<KinSpaceView, "me">;
}

/** A record block declares the page's live value. Bind only to the host's exact
 * opened record, never the first row of a list, the previous page or a caller's text. */
export function kinSpacePageRecord(
  input: KinSpaceRecordActionInput,
  placement: KinSpacePage | KinSpaceRecordBlock | KinSpaceSlot | KinSpaceListBlock | undefined,
) {
  if (!placement || !input.view.me.trim()) return null;
  const key = Option.getOrNull(decodeKey(input.param));
  if (!key || input.openKey !== key) return null;
  for (const page of input.view.body.pages) {
    if (page.param !== "key" || (input.openPage !== undefined && input.openPage !== page.id))
      continue;
    if ("blocks" in placement && placement.id !== page.id) continue;
    const blocks = kinSpaceVisibleBlocks(page.blocks);
    if (
      "type" in placement &&
      !blocks.some((b) => b.type === placement.type && b.id === placement.id)
    )
      continue;
    const records = blocks.filter((b) => b.type === "record");
    const matches = (input.view.opened ?? []).filter(
      (one) => one.row.key === key && records.some((part) => part.list === one.list),
    );
    const opened = matches[0];
    if (!opened || matches.length !== 1) return null;
    const { list, row } = opened;
    const declarations = records.filter((record) => record.list === list);
    const fields = new Set(declarations.flatMap((block) => block.fields));
    const name = fields.has("title")
      ? row.values.title
      : fields.has("name")
        ? row.values.name
        : null;
    const title = typeof name === "string" && name.trim() ? name : null;
    let panel: KinSpaceRecordSlot | null = null;
    if (input.canReadWork !== false) {
      for (const part of blocks) {
        if (
          part.type === "slot" &&
          kinSpaceIsRecordSlot(part.slot) &&
          kinSpaceRecordSlotMatches(part.slot, list)
        ) {
          panel = part.slot;
          break;
        }
      }
    }
    return { list, row, title, blocks, fields, declarations, panel, opened };
  }
  return null;
}

/** Select the current host projection, not fields from a broader Work definition.
 * A native panel owns its own title. Space-only fields follow the configured properties. */
export function kinSpaceRecordProperties(
  offered: readonly KinSpaceField[],
  requested: Iterable<string>,
  paired: boolean,
) {
  const names = new Set(requested);
  if (paired) names.delete("title");
  const byName = new Map(offered.map((field) => [field.name, field]));
  for (const field of offered) if (field.name.startsWith("xSpace")) names.add(field.name);
  return [...names].flatMap((name) => byName.get(name) ?? []);
}

/** Only omit the relationship the page already names and the whole list is pinned to. */
export function kinSpaceParentField(
  input: KinSpaceRecordActionInput,
  block: KinSpaceListBlock,
  fields: readonly KinSpaceField[],
) {
  if (!input.openKey || !block.source.where?.length) return undefined;
  const record = kinSpacePageRecord(input, block);
  if (!record?.title) return undefined;
  return fields.find(
    (field) =>
      field.kind === "link" &&
      field.to === record.list &&
      block.source.where?.some(
        (clause) =>
          clause.field === field.name && clause.op === "is" && clause.value === "$param.key",
      ),
  )?.name;
}

function targetFor(
  slot: KinSpaceRecordSlot,
  key: KinRecordKey,
  list: KinSpaceList,
): KinSpaceRecordActionTarget | null {
  switch (slot) {
    case "taskActions":
      return { slot, key, list: "work" };
    case "projectActions":
      return { slot, key, list: "projects" };
    case "clientActions":
      return { slot, key, list: "clients" };
    case "invoiceActions":
      return { slot, key, list: "invoices" };
    case "entryActions": {
      const register = kinSpaceRegisterId(list);
      return register === null ? null : { slot, key, list, register };
    }
  }
}

/**
 * Resolve the viewer-bound currently opened record for a record-action slot.
 * Never falls back to first-page list rows; requires a valid matching key, non-empty viewer,
 * an entry in `view.opened`, and both the exact list's visible record block and the visible slot
 * on the same `param: "key"` page.
 */
export function kinSpaceRecordActionTarget(
  input: KinSpaceRecordActionInput,
  slot: KinSpaceRecordSlot,
): KinSpaceRecordActionTarget | null {
  let target: KinSpaceRecordActionTarget | null = null;
  for (const page of input.view.body.pages) {
    const record = kinSpacePageRecord(input, page);
    if (record?.panel !== slot) continue;
    if (target && target.list !== record.list) return null;
    target = targetFor(slot, record.row.key, record.list);
  }
  return target;
}

/** Only the visible panel paired with this exact block can take over its heading. */
export function kinSpaceRecordPanel(
  input: KinSpaceRecordActionInput,
  record: KinSpaceRecordBlock,
): KinSpaceRecordSlot | null {
  const page = record.hidden ? null : kinSpacePageRecord(input, record);
  return page?.list === record.list ? page.panel : null;
}

/** React mount scope for a record-action panel, isolated per host, org, viewer, slot, list and key. */
export function kinSpaceRecordActionScope(
  input: KinSpaceRecordActionScopeInput,
  resolved: KinSpaceRecordActionTarget,
): string {
  return JSON.stringify([
    input.target.environmentId,
    input.target.orgId,
    input.view.me,
    resolved.slot,
    resolved.list,
    resolved.key,
  ]);
}

export function kinSpaceBoundAction(
  input: KinSpaceRecordActionInput & KinSpaceRecordActionScopeInput,
  slot: KinSpaceRecordSlot,
) {
  const resolved = kinSpaceRecordActionTarget(input, slot);
  return resolved && { resolved, scope: kinSpaceRecordActionScope(input, resolved) };
}

/** The phone lifts commands to the page bar; web keeps the slot. Both start from the
 * opened client, never a first-page row or a key supplied by the layout. */
export function kinSpaceCommandParty(
  input: KinSpaceRecordActionInput,
  placement: KinSpacePage | KinSpaceSlot | undefined,
  canPick: boolean,
): KinWorkRef | null {
  if (!canPick || !placement) return null;
  const record = kinSpacePageRecord(input, placement);
  if (record?.list !== "clients") return null;
  // A picker needs the host's client name even when the layout omits the Name field.
  const title = record.row.values.title;
  if (typeof title !== "string" || !title.trim()) return null;
  const placed = record.blocks.some(
    (block) =>
      block.type === "slot" &&
      (block.slot === "newTask" || block.slot === "newProject") &&
      ("blocks" in placement || block.id === placement.id),
  );
  return placed ? { key: record.row.key, title } : null;
}

/** A page may split its properties across blocks. Draw the host's related rows and actions once. */
export function kinSpaceRecordExtras(
  kit: KinSpaceRecordActionInput &
    KinSpaceRecordActionScopeInput & {
      readonly view: KinSpaceView;
      readonly mayChange?: boolean;
    },
  block: KinSpaceRecordBlock,
) {
  const page = !block.hidden && kit.view.opened?.length ? kinSpacePageRecord(kit, block) : null;
  const opened = page?.declarations[0]?.id === block.id ? page.opened : undefined;
  const tables = opened?.children ?? [];
  const { environmentId, orgId } = kit.target;
  const registerId = opened ? kinSpaceRegisterId(opened.list) : null;
  const record =
    opened && registerId !== null && !kit.view.team?.archived
      ? {
          scope: JSON.stringify([environmentId, orgId, kit.view.me, opened.list, opened.row.key]),
          environmentId,
          orgId,
          registerId,
          key: opened.row.key,
          rev: opened.row.rev,
          title: page?.title ?? kinSpaceRowTitle(opened.row),
          checklist: opened.checklist,
          discussion: opened.discussion,
          stepsEnabled: opened.steps,
          canEdit: opened.row.can.edit && kit.mayChange !== false,
        }
      : null;
  if (
    !opened?.actions?.length ||
    kinSpaceIsBuiltin(opened.list) ||
    !opened.row.can.edit ||
    kit.mayChange === false ||
    kit.view.team?.archived
  )
    return { tables, commands: null, record };
  const { row, actions } = opened;
  const list = opened.list;
  const input = { orgId, space: kit.view.space, list, key: row.key, rev: row.rev };
  return {
    tables,
    record,
    commands: {
      scope: JSON.stringify([environmentId, kit.view.me, kit.view.rev, input, actions]),
      environmentId,
      input,
      row,
      actions,
    },
  };
}

export type KinRegisterCommands = NonNullable<ReturnType<typeof kinSpaceRecordExtras>["commands"]>;
export type KinSpaceRecordCollabTarget = NonNullable<
  ReturnType<typeof kinSpaceRecordExtras>["record"]
>;

const kinSpaceRowTitle = (row: KinSpaceRow) => {
  const name = row.values.title ?? row.values.name;
  return typeof name === "string" && name.trim() ? name : row.key;
};

/** An action's typed inputs as fields a form can draw, named as the action names them. */
export function kinSpaceActionInputFields(
  action: KinRegisterCommands["actions"][number],
  fields: ReadonlyArray<KinSpaceField>,
) {
  return (action.inputs ?? []).flatMap((input) => {
    const field = fields.find((one) => one.name === input.field);
    return field && !field.attachment
      ? [{ ...field, label: input.label ?? field.label, writes: true, required: !!input.required }]
      : [];
  });
}

/** The required inputs still empty, by label; none means the action may be proposed. */
export const kinSpaceMissingInputs = (
  fields: ReadonlyArray<KinSpaceField & { readonly required: boolean }>,
  values: KinSpaceValues,
) =>
  fields
    .filter((field) => {
      const value = values[field.name];
      return field.required && (value === undefined || value === null || value === "");
    })
    .map((field) => field.label);

/**
 * What a custom record offers people beside its fields: its own discussion and its checklist.
 * Discussion follows the list's setting; steps show only where the host sends the checklist.
 */
export function kinSpaceRecordCollab(
  record: KinSpaceRecordCollabTarget,
  def: Pick<KinListDefinition, "discussion" | "steps"> | undefined,
) {
  const stepsEnabled = record.stepsEnabled ?? def?.steps;
  const steps =
    stepsEnabled === false
      ? null
      : kinWorkSteps({
          checklist: record.checklist,
          can: { edit: record.canEdit },
          state: "open",
        });
  return {
    discuss: (record.discussion ?? def?.discussion) === true,
    // A custom record's statuses are its own: never tell it to be marked done.
    steps: steps && { ...steps, allDone: null },
  };
}

/** The chat a Discuss answer opens; null when the host had none to give. */
export const kinRecordDiscussChat = (result: KinWorkDiscussResult): KinChatId | null =>
  result._tag === "chat"
    ? result.chat.chatId
    : result._tag === "direct"
      ? result.chatId
      : result.agentChatId;
