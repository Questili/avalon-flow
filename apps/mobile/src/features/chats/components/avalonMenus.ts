import type { AvalonActDoes } from "@t3tools/client-runtime/avalon/engine/act";
import type { MenuAction } from "@react-native-menu/menu";

import type { AppBarMenu, AppBarMenuItem, AppBarProps } from "../../../components/ui/AppBar.types";
import type { AppSymbolName } from "../../../components/ui/AppSymbol";

export type AvalonMenuIcon = Extract<AppSymbolName, string>;

/** One action, one icon, on every screen. A step a Space names is drawn by what it does. */
export const AVALON_ACTION_ICONS = {
  add: "plus",
  edit: "pencil",
  remove: "trash",
  finish: "checkmark.circle",
  drop: "xmark.circle",
  void: "slash.circle",
  begin: "play",
  wait: "hourglass",
  on: "arrow.right.circle",
  back: "arrow.uturn.backward",
  amount: "banknote",
  day: "calendar",
  ask: "square.and.pencil",
  change: "slider.horizontal.3",
  askAgent: "questionmark.bubble",
  askedBy: "person.crop.circle",
  copy: "doc.on.doc",
  down: "arrow.down",
  everyone: "person.2",
  export: "square.and.arrow.up",
  filter: "line.3.horizontal.decrease",
  group: "list.bullet.indent",
  history: "clock.arrow.circlepath",
  import: "tray.and.arrow.down",
  link: "link",
  lock: "lock",
  manage: "gearshape",
  move: "folder",
  paid: "doc.text",
  pause: "pause",
  pin: "pin",
  print: "printer",
  rename: "character.cursor.ibeam",
  resume: "play.circle",
  save: "checkmark",
  savedView: "star",
  select: "checklist",
  send: "paperplane",
  sendToChat: "bubble.left",
  share: "square.and.arrow.up",
  sort: "arrow.up.arrow.down",
  stop: "stop.fill",
  takeOut: "arrow.up.right",
  totals: "chart.bar.xaxis",
  unpin: "pin.slash",
  up: "arrow.up",
} satisfies Record<AvalonActDoes, AvalonMenuIcon> & Record<string, AvalonMenuIcon>;

/**
 * A menu holds things to do, each with an icon, or choices of one kind, such as people or an order,
 * none with one. Its type is one or the other, so a row without its icon doesn't compile.
 */
type OneKind<Row, Icon extends string> =
  | ReadonlyArray<Row & { readonly [icon in Icon]: AvalonMenuIcon }>
  | ReadonlyArray<Row & { readonly [icon in Icon]?: never }>;

export type AvalonMenuActions = OneKind<Omit<MenuAction, "image" | "subactions">, "image">;

type BarRow = Omit<Extract<AppBarMenuItem, { readonly onPress: () => void }>, "icon">;
interface BarMore {
  readonly id: string;
  readonly title: string;
  readonly items: ReadonlyArray<AvalonBarAct> | ReadonlyArray<AvalonBarChoice>;
}
interface BarGroup<Row> {
  readonly id: string;
  readonly title?: string;
  readonly inline: boolean;
  readonly items: ReadonlyArray<Row>;
}
export type AvalonBarAct =
  | ((BarRow | BarMore) & { readonly icon: AvalonMenuIcon })
  | BarGroup<AvalonBarAct>;
export type AvalonBarChoice =
  | ((BarRow | BarMore) & { readonly icon?: never })
  | BarGroup<AvalonBarChoice>;
export type AvalonBarMenu = Omit<AppBarMenu, "items"> & {
  readonly marked?: boolean;
  readonly items: ReadonlyArray<AvalonBarAct> | ReadonlyArray<AvalonBarChoice>;
};
export type AvalonBarProps = Omit<AppBarProps, "menus"> & {
  readonly menus?: ReadonlyArray<AvalonBarMenu>;
};
