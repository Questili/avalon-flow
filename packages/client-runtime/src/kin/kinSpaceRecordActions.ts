import {
  kinSpaceVisibleBlocks,
  kinSpaceIsRecordSlot,
  type KinSpaceRecordBlock,
  KinRecordKey,
  kinSpaceRecordSlotMatches,
  kinSpaceRegisterId,
  type EnvironmentId,
  type KinOrgId,
  type KinSpaceBody,
  type KinSpaceList,
  type KinSpaceRecordSlot,
  type KinSpaceView,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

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

function hasMatchingRecordPage(
  body: KinSpaceBody,
  slot: KinSpaceRecordSlot,
  list: KinSpaceList,
): boolean {
  return body.pages.some((page) => {
    if (page.param !== "key") return false;
    const blocks = kinSpaceVisibleBlocks(page.blocks);
    return (
      blocks.some((block) => block.type === "record" && block.list === list) &&
      blocks.some((block) => block.type === "slot" && block.slot === slot)
    );
  });
}

function targetFor(
  slot: KinSpaceRecordSlot,
  key: KinRecordKey,
  list: KinSpaceList,
): KinSpaceRecordActionTarget | null {
  switch (slot) {
    case "taskActions":
      return list === "work" ? { slot, key, list: "work" } : null;
    case "projectActions":
      return list === "projects" ? { slot, key, list: "projects" } : null;
    case "clientActions":
      return list === "clients" ? { slot, key, list: "clients" } : null;
    case "invoiceActions":
      return list === "invoices" ? { slot, key, list: "invoices" } : null;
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
  if (input.canReadWork === false || input.view.me.trim() === "") return null;
  const key = Option.getOrNull(decodeKey(input.param));
  if (key === null || input.openKey !== key) return null;
  const matches = (input.view.opened ?? []).filter(
    (one) =>
      one.row.key === key &&
      kinSpaceRecordSlotMatches(slot, one.list) &&
      hasMatchingRecordPage(input.view.body, slot, one.list),
  );
  const opened = matches[0];
  if (opened === undefined) return null;
  if (matches.some((one) => one.list !== opened.list)) return null;
  return targetFor(slot, key, opened.list);
}

/** Only the visible panel paired with this exact block can take over its heading. */
export function kinSpaceRecordPanel(
  input: KinSpaceRecordActionInput,
  record: KinSpaceRecordBlock,
): KinSpaceRecordSlot | null {
  if (record.hidden || !input.openKey) return null;
  for (const page of input.view.body.pages) {
    if (page.param !== "key") continue;
    const blocks = kinSpaceVisibleBlocks(page.blocks);
    if (
      !blocks.some(
        (part) => part.type === "record" && part.id === record.id && part.list === record.list,
      )
    )
      continue;
    for (const part of blocks) {
      if (part.type !== "slot" || !kinSpaceIsRecordSlot(part.slot)) continue;
      if (kinSpaceRecordActionTarget(input, part.slot)?.list === record.list) return part.slot;
    }
  }
  return null;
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
