import {
  avalonSettingsGroups,
  type AvalonPhoneSettingsRow,
  type AvalonSettingsGroupId,
  type avalonPhoneSettingsRows,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import type { Msg } from "gt-react-native";

export type AvalonPhoneSettingsExtraRow =
  | "devices"
  | "thisPhone"
  | "spacesAndBar"
  | "scheduled"
  | "guides";
export type AvalonPhoneSettingsItem =
  | Exclude<AvalonPhoneSettingsRow, "stop">
  | AvalonPhoneSettingsExtraRow;

export interface AvalonPhoneSettingsGroup {
  readonly id: AvalonSettingsGroupId;
  readonly title: string | Msg;
  readonly items: ReadonlyArray<AvalonPhoneSettingsItem>;
}

// Derive group ids and localized titles directly from Web's canonical Settings menu so Web and
// mobile stay aligned without duplicating group-title translation keys.
const CANONICAL_GROUPS = avalonSettingsGroups({ ownerLevel: true, rules: true });

const GROUP_ROW_ORDER: Readonly<
  Record<AvalonSettingsGroupId, ReadonlyArray<AvalonPhoneSettingsItem>>
> = {
  you: ["profile", "devices", "thisPhone", "notifications", "appearance"],
  company: ["company", "team", "mailbox", "spacesAndBar", "sections", "deals", "mailRules"],
  agents: ["agents", "aiAccounts", "scheduled", "rules", "memory"],
  system: ["host", "guides"],
  computer: [],
};

/**
 * Aligns mobile Settings rows into Web's four groups (`You`, `Company`, `Agents`, `System`),
 * preserving every existing mobile row, permission gate, and ordering while omitting empty groups.
 */
export function avalonPhoneSettingsGroups(input: {
  readonly rows: ReturnType<typeof avalonPhoneSettingsRows>;
  readonly hasHost: boolean;
  readonly hasProfile: boolean;
  readonly hasAppearance: boolean;
  readonly hasScheduled: boolean;
  /** Off the host, how this phone connects heads the whole page instead. */
  readonly connected: boolean;
}): ReadonlyArray<AvalonPhoneSettingsGroup> {
  const available = new Set<AvalonPhoneSettingsItem>();
  for (const row of [...input.rows.you, ...input.rows.company]) {
    if (row === "stop") continue;
    if (row === "profile" && (!input.hasHost || !input.hasProfile)) continue;
    if (row === "appearance" && !input.hasAppearance) continue;
    if (row !== "profile" && row !== "notifications" && row !== "appearance" && !input.hasHost) {
      continue;
    }
    available.add(row);
  }
  if (input.connected) available.add("thisPhone");
  if (input.hasHost) {
    if (input.hasProfile) available.add("devices");
    available.add("spacesAndBar");
    if (input.hasScheduled) available.add("scheduled");
  }
  available.add("guides");

  return CANONICAL_GROUPS.flatMap((group) => {
    const items = GROUP_ROW_ORDER[group.id].filter((item) => available.has(item));
    return items.length === 0 ? [] : [{ id: group.id, title: group.title, items }];
  });
}
