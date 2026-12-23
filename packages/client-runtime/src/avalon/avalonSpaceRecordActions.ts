import {
  avalonSpaceVisibleBlocks,
  avalonSpaceIsRecordSlot,
  avalonSpaceIsBuiltin,
  type AvalonSpaceRecordBlock,
  AvalonRecordKey,
  avalonSpaceRecordSlotMatches,
  avalonSpaceRegisterId,
  type EnvironmentId,
  type AvalonOrgId,
  type AvalonSpacePage,
  type AvalonSpaceSlot,
  type AvalonSpaceField,
  type AvalonSpaceListBlock,
  type AvalonSpaceList,
  type AvalonSpaceRecordSlot,
  type AvalonSpaceView,
  type AvalonChatId,
  type AvalonListDefinition,
  type AvalonSpaceRow,
  type AvalonSpaceValues,
  type AvalonWorkDiscussResult,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { avalonWorkSteps, type AvalonWorkRef } from "./avalonWork.ts";

const decodeKey = Schema.decodeUnknownOption(AvalonRecordKey);

export type AvalonSpaceRecordActionTarget =
  | { readonly slot: "taskActions"; readonly key: AvalonRecordKey; readonly list: "work" }
  | { readonly slot: "projectActions"; readonly key: AvalonRecordKey; readonly list: "projects" }
  | { readonly slot: "clientActions"; readonly key: AvalonRecordKey; readonly list: "clients" }
  | { readonly slot: "invoiceActions"; readonly key: AvalonRecordKey; readonly list: "invoices" }
  | {
      readonly slot: "entryActions";
      readonly key: AvalonRecordKey;
      readonly list: AvalonSpaceList;
      readonly register: string;
    };

export interface AvalonSpaceRecordActionInput {
  readonly canReadWork?: boolean;
  readonly openPage?: string | undefined;
  readonly view: Pick<AvalonSpaceView, "body" | "me" | "opened">;
  readonly param: string | undefined;
  readonly openKey: AvalonRecordKey | null;
}

export interface AvalonSpaceRecordActionScopeInput {
  readonly target: {
    readonly environmentId: EnvironmentId;
    readonly orgId: AvalonOrgId;
  };
  readonly view: Pick<AvalonSpaceView, "me">;
}

/** A record block declares the page's live value. Bind only to the host's exact
 * opened record, never the first row of a list, the previous page or a caller's text. */
export function avalonSpacePageRecord(
  input: AvalonSpaceRecordActionInput,
  placement:
    | AvalonSpacePage
    | AvalonSpaceRecordBlock
    | AvalonSpaceSlot
    | AvalonSpaceListBlock
    | undefined,
) {
  if (!placement || !input.view.me.trim()) return null;
  const key = Option.getOrNull(decodeKey(input.param));
  if (!key || input.openKey !== key) return null;
  for (const page of input.view.body.pages) {
    if (page.param !== "key" || (input.openPage !== undefined && input.openPage !== page.id))
      continue;
    if ("blocks" in placement && placement.id !== page.id) continue;
    const blocks = avalonSpaceVisibleBlocks(page.blocks);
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
    let panel: AvalonSpaceRecordSlot | null = null;
    if (input.canReadWork !== false) {
      for (const part of blocks) {
        if (
          part.type === "slot" &&
          avalonSpaceIsRecordSlot(part.slot) &&
          avalonSpaceRecordSlotMatches(part.slot, list)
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
export function avalonSpaceRecordProperties(
  offered: readonly AvalonSpaceField[],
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
export function avalonSpaceParentField(
  input: AvalonSpaceRecordActionInput,
  block: AvalonSpaceListBlock,
  fields: readonly AvalonSpaceField[],
) {
  if (!input.openKey || !block.source.where?.length) return undefined;
  const record = avalonSpacePageRecord(input, block);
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
  slot: AvalonSpaceRecordSlot,
  key: AvalonRecordKey,
  list: AvalonSpaceList,
): AvalonSpaceRecordActionTarget | null {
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
      const register = avalonSpaceRegisterId(list);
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
export function avalonSpaceRecordActionTarget(
  input: AvalonSpaceRecordActionInput,
  slot: AvalonSpaceRecordSlot,
): AvalonSpaceRecordActionTarget | null {
  let target: AvalonSpaceRecordActionTarget | null = null;
  for (const page of input.view.body.pages) {
    const record = avalonSpacePageRecord(input, page);
    if (record?.panel !== slot) continue;
    if (target && target.list !== record.list) return null;
    target = targetFor(slot, record.row.key, record.list);
  }
  return target;
}

/** Only the visible panel paired with this exact block can take over its heading. */
export function avalonSpaceRecordPanel(
  input: AvalonSpaceRecordActionInput,
  record: AvalonSpaceRecordBlock,
): AvalonSpaceRecordSlot | null {
  const page = record.hidden ? null : avalonSpacePageRecord(input, record);
  return page?.list === record.list ? page.panel : null;
}

/** React mount scope for a record-action panel, isolated per host, org, viewer, slot, list and key. */
export function avalonSpaceRecordActionScope(
  input: AvalonSpaceRecordActionScopeInput,
  resolved: AvalonSpaceRecordActionTarget,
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

export function avalonSpaceBoundAction(
  input: AvalonSpaceRecordActionInput & AvalonSpaceRecordActionScopeInput,
  slot: AvalonSpaceRecordSlot,
) {
  const resolved = avalonSpaceRecordActionTarget(input, slot);
  return resolved && { resolved, scope: avalonSpaceRecordActionScope(input, resolved) };
}

/** The phone lifts commands to the page bar; web keeps the slot. Both start from the
 * opened client, never a first-page row or a key supplied by the layout. */
export function avalonSpaceCommandParty(
  input: AvalonSpaceRecordActionInput,
  placement: AvalonSpacePage | AvalonSpaceSlot | undefined,
  canPick: boolean,
): AvalonWorkRef | null {
  if (!canPick || !placement) return null;
  const record = avalonSpacePageRecord(input, placement);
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
export function avalonSpaceRecordExtras(
  kit: AvalonSpaceRecordActionInput &
    AvalonSpaceRecordActionScopeInput & {
      readonly view: AvalonSpaceView;
      readonly mayChange?: boolean;
    },
  block: AvalonSpaceRecordBlock,
) {
  const page = !block.hidden && kit.view.opened?.length ? avalonSpacePageRecord(kit, block) : null;
  const opened = page?.declarations[0]?.id === block.id ? page.opened : undefined;
  const tables = opened?.children ?? [];
  const { environmentId, orgId } = kit.target;
  const registerId = opened ? avalonSpaceRegisterId(opened.list) : null;
  const record =
    opened && registerId !== null && !kit.view.team?.archived
      ? {
          scope: JSON.stringify([environmentId, orgId, kit.view.me, opened.list, opened.row.key]),
          environmentId,
          orgId,
          registerId,
          key: opened.row.key,
          rev: opened.row.rev,
          title: page?.title ?? avalonSpaceRowTitle(opened.row),
          checklist: opened.checklist,
          discussion: opened.discussion,
          stepsEnabled: opened.steps,
          canEdit: opened.row.can.edit && kit.mayChange !== false,
        }
      : null;
  if (
    !opened?.actions?.length ||
    avalonSpaceIsBuiltin(opened.list) ||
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

export type AvalonRegisterCommands = NonNullable<
  ReturnType<typeof avalonSpaceRecordExtras>["commands"]
>;
export type AvalonSpaceRecordCollabTarget = NonNullable<
  ReturnType<typeof avalonSpaceRecordExtras>["record"]
>;

const avalonSpaceRowTitle = (row: AvalonSpaceRow) => {
  const name = row.values.title ?? row.values.name;
  return typeof name === "string" && name.trim() ? name : row.key;
};

/** An action's typed inputs as fields a form can draw, named as the action names them. */
export function avalonSpaceActionInputFields(
  action: AvalonRegisterCommands["actions"][number],
  fields: ReadonlyArray<AvalonSpaceField>,
) {
  return (action.inputs ?? []).flatMap((input) => {
    const field = fields.find((one) => one.name === input.field);
    return field && !field.attachment
      ? [{ ...field, label: input.label ?? field.label, writes: true, required: !!input.required }]
      : [];
  });
}

/** The required inputs still empty, by label; none means the action may be proposed. */
export const avalonSpaceMissingInputs = (
  fields: ReadonlyArray<AvalonSpaceField & { readonly required: boolean }>,
  values: AvalonSpaceValues,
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
export function avalonSpaceRecordCollab(
  record: AvalonSpaceRecordCollabTarget,
  def: Pick<AvalonListDefinition, "discussion" | "steps"> | undefined,
) {
  const stepsEnabled = record.stepsEnabled ?? def?.steps;
  const steps =
    stepsEnabled === false
      ? null
      : avalonWorkSteps({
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
export const avalonRecordDiscussChat = (result: AvalonWorkDiscussResult): AvalonChatId | null =>
  result._tag === "chat"
    ? result.chat.chatId
    : result._tag === "direct"
      ? result.chatId
      : result.agentChatId;
