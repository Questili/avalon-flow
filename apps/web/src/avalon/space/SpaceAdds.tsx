import {
  avalonSpaceBlocks,
  avalonSpaceIsCommand,
  type AvalonSpaceBlock,
  type AvalonSpaceList,
  type AvalonSpaceBody,
} from "@t3tools/contracts";
import type { Kit } from "./kit";
import { AVALON_TASKS } from "@t3tools/client-runtime/avalon/avalonTasksList";
import { AVALON_WORK_HOME } from "@t3tools/client-runtime/avalon/avalonWorkHome";
import { useGT } from "gt-react";
import {
  SearchIcon,
  PanelsTopLeftIcon,
  ChevronDownIcon,
  PlusIcon,
  type LucideIcon,
} from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

import { Button } from "../../components/ui/button";
import { Group, GroupSeparator } from "../../components/ui/group";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";

/** An icon button in the header says what it does on hover too. */
export function CompactTip(props: { readonly label: string; readonly children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={props.children} />
      <TooltipPopup>{props.label}</TooltipPopup>
    </Tooltip>
  );
}

/** One way to start something from a Space's home, as its header offers it. */
export interface SpaceAdd {
  readonly label: string;
  readonly icon?: LucideIcon | undefined;
  /** Waiting on the host: shown greyed, as the homes' own Add is. */
  readonly disabled?: boolean | undefined;
  readonly run: () => void;
  /** Adds that open the same form share it, so the header offers that form once. */
  readonly same?: string | undefined;
}

interface Entry extends SpaceAdd {
  readonly key: string;
  readonly rank: readonly [number, number];
}

/**
 * What the home's blocks offer, in page order. Each command stays mounted where the layout puts
 * it, keeping its own gates and dialog, and hands the header only its label and how to open it.
 */
function createAdds() {
  const held = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  let snapshot: ReadonlyArray<Entry> = [];
  const publish = () => {
    const seen = new Set<string>();
    const sorted = [...held.values()].sort(
      (a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1],
    );
    // The same form placed twice, by an action and a command, is one choice for the person.
    snapshot = sorted.filter((entry) => {
      const same = entry.same ?? entry.key;
      if (seen.has(same)) return false;
      seen.add(same);
      return true;
    });
    for (const listener of listeners) listener();
  };
  return {
    set(entry: Entry) {
      held.set(entry.key, entry);
      publish();
      return () => {
        if (held.get(entry.key) !== entry) return;
        held.delete(entry.key);
        publish();
      };
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read: () => snapshot,
  };
}

interface SpaceAddsValue {
  readonly adds: ReturnType<typeof createAdds>;
  readonly actions: ReturnType<typeof createAdds>;
  readonly rank: (block: string) => number;
  /** A record is open beside the home; Lists' entry adds wait until it closes. */
  readonly recordOpen: boolean;
  /** What a small form an add asks in is drawn beside: the header's button. */
  readonly anchor: RefObject<HTMLDivElement | null>;
  readonly tools: HTMLElement | null;
}

const SpaceAddsContext = createContext<SpaceAddsValue | null>(null);
const SpaceAddAt = createContext<{ readonly block: string; readonly index: number } | null>(null);

/** The blocks whose buttons the header carries instead of the body. */
const spaceBlockLifts = (block: AvalonSpaceBlock) =>
  block.type === "actions" || (block.type === "slot" && avalonSpaceIsCommand(block.slot));

/**
 * Whether a block draws anything on a home whose adds are lifted: a frame whose parts are all
 * adds goes with them, title and all, and an empty one keeps its title as before.
 */
export const spaceBlockShows = (block: AvalonSpaceBlock): boolean => {
  if (block.hidden === true) return false;
  if (block.type !== "container") return !spaceBlockLifts(block);
  const shown = block.blocks.filter((child) => child.hidden !== true);
  return shown.length === 0 || shown.some(spaceBlockShows);
};

/** Whether this part of the page hands its adds to the header's button. */
export const useSpaceAddsOn = () => useContext(SpaceAddsContext) !== null;

/** The home's adds, for its header and blocks; a record's page keeps its own buttons. */
export function useSpaceAddsRoot(
  body: AvalonSpaceBody,
  home: AvalonSpaceBody["pages"][number] | undefined,
  recordOpen: boolean,
  tools: HTMLElement | null,
): SpaceAddsValue {
  const [adds] = useState(createAdds);
  const [actions] = useState(createAdds);
  const anchor = useRef<HTMLDivElement | null>(null);
  const order = new Map(
    avalonSpaceBlocks({ ...body, pages: home ? [home] : [] }).map((block, index) => [
      block.id,
      index,
    ]),
  );
  return {
    adds,
    actions,
    anchor,
    tools,
    recordOpen,
    rank: (block) => (block === SPACE_HOME_ADDS ? -1 : (order.get(block) ?? order.size)),
  };
}

export function SpaceAddsProvider(props: {
  readonly value: SpaceAddsValue | null;
  readonly children: ReactNode;
}) {
  return (
    <SpaceAddsContext.Provider value={props.value}>{props.children}</SpaceAddsContext.Provider>
  );
}

/** Where in the page the adds below come from: a block, and an item's place in it. */
export function SpaceAddPlace(props: {
  readonly block: string;
  readonly index?: number;
  readonly children: ReactNode;
}) {
  return (
    <SpaceAddAt.Provider value={{ block: props.block, index: props.index ?? 0 }}>
      {props.children}
    </SpaceAddAt.Provider>
  );
}

/** Whether this part of the page hands its adds to the header, and whether a record is open. */
export function useSpaceAddsLifted() {
  const value = useContext(SpaceAddsContext);
  const at = useContext(SpaceAddAt);
  const lifted = value !== null && at !== null;
  return { lifted, recordOpen: lifted && value.recordOpen, anchor: value?.anchor };
}

/**
 * Offers `add` in the header when this block's adds are lifted there, and says so: the caller
 * then draws no button of its own, only what the add opens. `null` withdraws it.
 */
export function useSpaceAdd(add: SpaceAdd | null, kind: "adds" | "actions" = "adds"): boolean {
  const value = useContext(SpaceAddsContext);
  const at = useContext(SpaceAddAt);
  const store = value !== null && (at !== null || kind === "actions") ? value[kind] : null;
  const block = at?.block ?? SPACE_HOME_ADDS;
  const index = at?.index ?? 0;
  const rank = value?.rank(block) ?? 0;
  const label = add?.label;
  const icon = add?.icon;
  const disabled = add?.disabled === true;
  const run = add?.run;
  const same = add?.same;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the add to the header's store, which lives outside this block's render.
  useEffect(() => {
    if (store === null || label === undefined || run === undefined) return;
    return store.set({
      key: `${block}:${index}`,
      rank: [rank, index],
      label,
      icon,
      disabled,
      run,
      same,
    });
  }, [store, block, index, rank, label, icon, disabled, run, same]);
  return store !== null;
}

const SPACE_HOME_ADDS = ":home";

/** A native add leads the menu when a Space command opens the same form. */
export function SpaceHomeAdds(props: { readonly adds: ReadonlyArray<SpaceAdd> }) {
  return props.adds.map((add, index) => (
    <SpaceAddPlace key={add.same ?? add.label} block={SPACE_HOME_ADDS} index={index}>
      <HomeAdd add={add} />
    </SpaceAddPlace>
  ));
}

function HomeAdd(props: { readonly add: SpaceAdd }) {
  useSpaceAdd(props.add);
  return null;
}

/** On a phone the page owns Search. Offer the wider work search just once under its field. */
export function SpaceWorkSearch(props: {
  readonly tools: Kit["listTools"];
  readonly list: AvalonSpaceList;
  readonly onSearch: () => void;
}) {
  const value = useContext(SpaceAddsContext);
  if (props.tools?.work) {
    const { work, searchHost, query } = props.tools;
    return work === props.list && searchHost
      ? createPortal(
          <Button variant="ghost" size="sm" onClick={props.onSearch}>
            <SearchIcon />
            <span className="min-w-0 truncate">
              {query.trim() ? AVALON_TASKS.searchAll(query.trim()) : AVALON_WORK_HOME.search}
            </span>
          </Button>,
          searchHost,
        )
      : null;
  }
  // On desktop, Tasks renders its own inline Search tasks box (with Search all Spaces), so omit
  // a second magnifying-glass button in the top-right header.
  if (props.list === "work") return null;
  const button = (
    <Button
      size="icon-sm"
      variant="ghost"
      aria-label={AVALON_WORK_HOME.search}
      onClick={props.onSearch}
    >
      <SearchIcon />
    </Button>
  );
  if (value === null) return button;
  return value.tools === null ? null : createPortal(button, value.tools);
}

const NO_ADDS: ReadonlyArray<Entry> = [];
const noAdds = () => NO_ADDS;
const noListen = () => () => {};

/** The header's adds again as buttons, for an empty part that offers the first one. */
export function SpaceAddsInline() {
  const adds = useContext(SpaceAddsContext)?.adds;
  const entries = useSyncExternalStore(
    adds?.subscribe ?? noListen,
    adds?.read ?? noAdds,
    adds?.read ?? noAdds,
  );
  if (entries.length === 0) return null;
  return (
    <span className="flex flex-wrap justify-center gap-2">
      {entries.map((entry) => {
        const Icon = entry.icon ?? PlusIcon;
        return (
          <Button
            key={entry.key}
            size="sm"
            variant="outline"
            disabled={entry.disabled}
            onClick={entry.run}
          >
            <Icon />
            {entry.label}
          </Button>
        );
      })}
    </span>
  );
}

/** Secondary destinations and exports share the page's order and deduplication, not the Add menu. */
export function SpaceTools({ value }: { readonly value: SpaceAddsValue }) {
  const gt = useGT();
  const { actions } = value;
  const tools = useSyncExternalStore(actions.subscribe, actions.read, actions.read);
  if (tools.length > 2)
    return (
      <Menu>
        <MenuTrigger
          render={<Button size="icon-sm" variant="ghost" aria-label={gt`More actions`} />}
        >
          <PanelsTopLeftIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          {tools.map((tool) => {
            const Icon = tool.icon ?? PanelsTopLeftIcon;
            return (
              <MenuItem key={tool.key} disabled={tool.disabled} onClick={tool.run}>
                <Icon />
                {tool.label}
              </MenuItem>
            );
          })}
        </MenuPopup>
      </Menu>
    );
  return tools.map((tool) => {
    const Icon = tool.icon ?? PanelsTopLeftIcon;
    return (
      <CompactTip key={tool.key} label={tool.label}>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={tool.label}
          disabled={tool.disabled}
          onClick={tool.run}
        >
          <Icon />
        </Button>
      </CompactTip>
    );
  });
}

/**
 * The page's one filled button: its first add, with the rest behind the arrow beside it. At phone
 * width a single plus, which opens the add or, when there are several, the list of them.
 */
export function SpaceAddButton(props: {
  readonly value: SpaceAddsValue;
  /** Another main action already leads the header (Money's Add): this one is outlined. */
  readonly primary: boolean;
}) {
  const { adds, anchor } = props.value;
  const entries = useSyncExternalStore(adds.subscribe, adds.read, adds.read);
  return <AddButton entries={entries} primary={props.primary} anchor={anchor} />;
}

/** A page's adds: the first as the button, the rest in its menu; one round button on a phone. */
export function AddButton(props: {
  readonly entries: ReadonlyArray<Pick<Entry, "key" | "label" | "run" | "icon" | "disabled">>;
  readonly primary: boolean;
  readonly anchor?: SpaceAddsValue["anchor"];
}) {
  const gt = useGT();
  const { entries, anchor = null } = props;
  const first = entries[0];
  if (first === undefined) return <div ref={anchor} className="contents" />;
  const rest = entries.slice(1);
  const variant = props.primary ? "default" : "outline";
  const more = gt`More ways to add`;
  const items = (list: typeof entries) =>
    list.map((entry) => {
      const Icon = entry.icon ?? PlusIcon;
      return (
        <MenuItem key={entry.key} disabled={entry.disabled} onClick={entry.run}>
          <Icon />
          {entry.label}
        </MenuItem>
      );
    });
  return (
    <div ref={anchor} className="flex shrink-0 items-center" data-avalon-space-adds="">
      <Group aria-label={gt`Add`} className="max-sm:hidden">
        <Button size="sm" variant={variant} disabled={first.disabled} onClick={first.run}>
          <PlusIcon />
          {first.label}
        </Button>
        {rest.length === 0 ? null : (
          <>
            <GroupSeparator />
            <Menu>
              <CompactTip label={more}>
                <MenuTrigger
                  render={
                    <Button size="icon-sm" variant={variant} aria-label={more}>
                      <ChevronDownIcon />
                    </Button>
                  }
                />
              </CompactTip>
              <MenuPopup align="end">{items(rest)}</MenuPopup>
            </Menu>
          </>
        )}
      </Group>
      {rest.length === 0 ? (
        <Button
          size="icon-sm-pill"
          variant={variant}
          className="sm:hidden"
          aria-label={first.label}
          disabled={first.disabled}
          onClick={first.run}
        >
          <PlusIcon />
        </Button>
      ) : (
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-sm-pill"
                variant={variant}
                className="sm:hidden"
                aria-label={gt`Add`}
              />
            }
          >
            <PlusIcon />
          </MenuTrigger>
          <MenuPopup align="end">{items(entries)}</MenuPopup>
        </Menu>
      )}
    </div>
  );
}
