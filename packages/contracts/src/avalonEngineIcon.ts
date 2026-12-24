import * as Schema from "effect/Schema";

/**
 * The pictures a Space can have, by plain name. Each app maps a name once to its own icon family.
 * A Space without one shows `squares`.
 */
export const AVALON_ENGINE_ICONS = [
  "people",
  "person",
  "briefcase",
  "building",
  "home",
  "shop",
  "money",
  "bank",
  "document",
  "cart",
  "chart",
  "target",
  "flag",
  "tasks",
  "board",
  "calendar",
  "book",
  "mail",
  "phone",
  "box",
  "truck",
  "car",
  "plane",
  "map",
  "globe",
  "tools",
  "leaf",
  "food",
  "heart",
  "medical",
  "school",
  "camera",
  "music",
  "scissors",
  "key",
  "star",
  "gift",
  "ticket",
  "laptop",
  "paw",
  "bed",
  "gym",
  "idea",
  "squares",
] as const;
export const AvalonEngineIcon = Schema.Literals(AVALON_ENGINE_ICONS);
export type AvalonEngineIcon = typeof AvalonEngineIcon.Type;
