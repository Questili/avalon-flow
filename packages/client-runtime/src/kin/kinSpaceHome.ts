import { msg, type M } from "gt-i18n";
import {
  KIN_SPACE_MONEY_OWNER_PARTS,
  KIN_SPACE_NATIVE_SLOTS,
  KIN_SPACE_COMMANDS,
  KIN_SPACE_SLOT_PART,
  kinSpaceIsCommand,
  kinSpaceIsStarterEntries,
  kinSpaceIsNativeSlot,
  kinSpaceHomeDefaults,
  kinSpaceOwnerSlot,
  type KinSpaceBlock,
  type KinSpaceHomePart,
  type KinSpaceShapeInput,
  type KinSpaceView,
} from "@t3tools/contracts";
import { kinSpaceBlockTitle } from "./kinSpace.ts";
import { KIN_MONEY_BLOCKS } from "./kinMoney.ts";

export const HOME_COPY = {
  sections: msg("Sections"),
  remove: msg("Remove"),
  add: msg("Add"),
  empty: msg("Choose a section from the layout menu to get started."),
};
// Each part by the heading it has on the page where web and phone share one; folds draws "This
// month and next" on the web and a Reports row on the phone, so it keeps a name covering both.
const titles = {
  tasks: msg("Tasks"),
  projects: msg("Projects"),
  clients: msg("Clients"),
  ledgers: msg("Ledgers"),
  owed: msg("Owed"),
  look: msg("To look at"),
  bank: msg("In the bank"),
  recent: msg("Recent"),
  partners: msg("Partners"),
  folds: msg("Monthly reports"),
} satisfies Record<Exclude<KinSpaceHomePart, "entries">, string>;
// The plain list a home can add beside its own part: what it lists, by the page's own noun.
const KIN_SPACE_LIST_OF = {
  tasks: msg("Tasks as a list"),
  projects: msg("Projects as a list"),
  clients: msg("Clients as a list"),
  money: msg("Invoices as a list"),
};
type Choice = {
  readonly id: string;
  readonly label: string;
  readonly shown: boolean;
  readonly change: Pick<KinSpaceShapeInput, "hiddenParts" | "ops">;
};

function blockName(block: KinSpaceBlock, m: M, composedTasks: boolean) {
  if (composedTasks && block.type === "list" && block.id === "entries") {
    const { hidden: _hidden, ...list } = block;
    if (kinSpaceIsStarterEntries("tasks", list)) return m(KIN_SPACE_LIST_OF.tasks);
  }
  if (block.type === "slot" && kinSpaceIsCommand(block.slot)) return KIN_SPACE_COMMANDS[block.slot];
  // A composed home's slot keeps the agent-facing name as its title until someone renames it.
  if (block.type === "slot" && kinSpaceIsNativeSlot(block.slot)) {
    const part = KIN_SPACE_SLOT_PART[block.slot];
    if (part && (!block.title || block.title === KIN_SPACE_NATIVE_SLOTS[block.slot]))
      return m(titles[part]);
  }
  if (block.title) return block.title;
  if (block.type === "actions") return block.items.map((item) => item.label).join(" / ");
  if (block.type === "slot" && kinSpaceIsNativeSlot(block.slot))
    return KIN_SPACE_NATIVE_SLOTS[block.slot];
  if (block.type === "slot" && block.slot === "dealFilters") return m(msg("Deal filters"));
  if (block.type === "container" && block.id === "figures") return m(msg("Pipeline totals"));
  return kinSpaceBlockTitle(block);
}

export function kinSpaceHome(view: KinSpaceView, m: M, selected?: string) {
  const homes = view.body.pages.filter((one) => !one.param);
  const page = homes.find((one) => one.id === selected) ?? homes[0];
  const tabs = homes.map(({ id, title }) => ({
    id,
    title: title ?? (id === "home" ? view.body.name : id.replaceAll("-", " ")),
  }));
  const defaults = kinSpaceHomeDefaults(view.space, view.body);
  const kind = view.body.composed ? null : defaults.kind;
  const hidden = defaults.hidden;
  const blocks = page?.blocks ?? [];
  const entries = kind && blocks.find((block) => block.id === "entries");
  const invoicesOff =
    defaults.kind === "money" && !view.lists.some((list) => list.list === "invoices");
  // A composed home holds these as plain blocks, so they are gated by what they are.
  const gated = (block: KinSpaceBlock) =>
    (view.ownerLevel === false && block.type === "slot" && kinSpaceOwnerSlot(block.slot)) ||
    (invoicesOff &&
      block.id === "entries" &&
      (block === entries || (block.type === "list" && block.source.list === "invoices")));
  const available = KIN_MONEY_BLOCKS.filter(
    (id) => view.ownerLevel !== false || !KIN_SPACE_MONEY_OWNER_PARTS.some((part) => part === id),
  );
  const native: readonly KinSpaceHomePart[] = kind === "money" ? available : kind ? [kind] : [];
  const choices: Choice[] = [];
  const toggle = (id: KinSpaceHomePart, label: string) => {
    const shown = !hidden.has(id);
    const next = new Set(hidden);
    if (shown) next.add(id);
    else next.delete(id);
    choices.push({ id: "home:" + id, label, shown, change: { hiddenParts: [...next] } });
  };
  for (const id of native) if (id !== "entries") toggle(id, m(titles[id]));
  for (const block of blocks) {
    if (gated(block)) continue;
    if (kind && block === entries && !block.hidden) {
      toggle("entries", m(KIN_SPACE_LIST_OF[kind]));
      continue;
    }
    choices.push({
      id: "block:" + block.id,
      label: blockName(block, m, view.body.composed === true && defaults.kind === "tasks"),
      shown: !block.hidden,
      change: { ops: [{ op: "set", part: block.id, props: { hidden: !block.hidden } }] },
    });
  }
  const money = kind === "money" ? available.filter((id) => !hidden.has(id)) : [];
  return {
    kind,
    tabs,
    work: kind && kind !== "money" && !hidden.has(kind) ? kind : null,
    money,
    choices:
      view.team?.archived || view.privateArchived
        ? []
        : view.ownerLevel === undefined
          ? choices.filter((choice) => !choice.change.hiddenParts)
          : choices,
    page: page && {
      ...page,
      blocks: blocks.filter(
        (block) => !block.hidden && !gated(block) && !(block === entries && hidden.has("entries")),
      ),
    },
  };
}
