import type { SpaceFocus } from "@t3tools/client-runtime/avalon/react/avalonSpaceFocus";
import {
  AVALON_SPACE_COPY,
  avalonSpaceBlockTitle,
} from "@t3tools/client-runtime/avalon/avalonSpace";
import { AVALON_LISTS } from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_TASK_FILTER } from "@t3tools/client-runtime/avalon/avalonTasksList";
import type { AvalonSpaceLayout, AvalonSpaceListBlock, AvalonSpaceWhere } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useRef } from "react";

import { ChevronDownIcon, XIcon } from "lucide-react";
import { Button } from "../../components/ui/button";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../../components/ui/menu";
import { Input } from "../../components/ui/input";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { AvalonFilter, type AvalonFilterGroup } from "../AvalonWorkParts";
import { SHAPE_ICONS, ShapeMenu } from "./BlockHeader";
import { fieldsOf, type Kit } from "./kit";

const ANY = "\u0000any";
/** A choice with more options than this is a lookup, not a filter. */
const FILTER_OPTIONS_MAX = 24;

/**
 * A list's own tools, one compact line: Mine or Team, search once the screen's search button
 * opens it, Filter and how it's drawn. Every
 * narrowing is the host's (`useSpaceFocus`), so counts, pages and totals all follow it; nothing is
 * filtered here. Without a focus to hold it (an older screen), only "Show as" is offered.
 */
export function ListTools(props: {
  readonly block: AvalonSpaceListBlock;
  readonly kit: Kit;
  readonly focus: SpaceFocus | null;
  readonly view: ReaderView;
}) {
  const { block, kit, focus } = props;
  const list = block.source.list;
  const shape = (
    <>
      <ViewSwitch block={block} kit={kit} view={props.view} />
      <ShapeMenu block={block} kit={kit} reveal="always" className="-me-1.5" />
    </>
  );
  if (focus === null)
    return <div className="ms-auto flex shrink-0 items-center gap-2">{shape}</div>;
  return <FocusTools {...props} focus={focus} list={list} shape={shape} />;
}

/** How this reader looks at the list for now, among the ways it may be drawn. */
export interface ReaderView {
  readonly views: ReadonlyArray<AvalonSpaceLayout>;
  readonly shown: AvalonSpaceLayout;
  readonly pick: (view: AvalonSpaceLayout) => void;
}

/**
 * The reader's own view of the list, on this screen: it changes only what this screen draws, never the
 * layout ("Show as" saves one). Hidden while there is only one.
 */
export function ViewSwitch(props: {
  readonly block: AvalonSpaceListBlock;
  readonly kit: Pick<Kit, "m">;
  readonly view: ReaderView;
  /** Only its icon, where the list is short and its header narrow. */
  readonly quiet?: boolean;
}) {
  const { kit, view } = props;
  if (view.views.length < 2) return null;
  const names: Record<AvalonSpaceLayout, string> = {
    rows: kit.m(AVALON_SPACE_COPY.rows),
    table: kit.m(AVALON_SPACE_COPY.table),
    board: kit.m(AVALON_SPACE_COPY.board),
    calendar: kit.m(AVALON_SPACE_COPY.calendar),
  };
  const Icon = SHAPE_ICONS[view.shown];
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size={props.quiet === true ? "icon-sm" : "sm"}
            variant={props.quiet === true ? "ghost-muted" : "outline"}
            aria-label={`${AVALON_LISTS.view}: ${avalonSpaceBlockTitle(props.block)}, ${names[view.shown]}`}
          >
            <Icon />
            {props.quiet === true ? null : (
              <>
                <span className="@max-md/block:hidden">{names[view.shown]}</span>
                <ChevronDownIcon />
              </>
            )}
          </Button>
        }
      />
      <MenuPopup align="end">
        <MenuRadioGroup
          value={view.shown}
          onValueChange={(value) => {
            const next = view.views.find((one) => one === value);
            if (next) view.pick(next);
          }}
        >
          {view.views.map((one) => {
            const Item = SHAPE_ICONS[one];
            return (
              <MenuRadioItem key={one} value={one} closeOnClick>
                <Item />
                {names[one]}
              </MenuRadioItem>
            );
          })}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

function FocusTools(props: {
  readonly block: AvalonSpaceListBlock;
  readonly kit: Kit;
  readonly focus: SpaceFocus;
  readonly view: ReaderView;
  readonly list: AvalonSpaceListBlock["source"]["list"];
  readonly shape: React.ReactNode;
}) {
  const { kit, focus, list } = props;
  const mine = focus.focus?.list === list ? focus.focus : undefined;
  const where = mine?.where ?? [];
  const sharedScope = kit.dealFilters && (list === "clients" || list === "deals");
  const choices = fieldsOf(kit, list).filter(
    (one) =>
      one.kind === "choice" &&
      (one.options?.length ?? 0) > 1 &&
      (one.options?.length ?? 0) <= FILTER_OPTIONS_MAX,
  );
  const picked = (name: string) => {
    const one = where.find((w) => w.field === name && w.op === "is");
    return typeof one?.value === "string" ? one.value : null;
  };
  const hasOwner =
    !sharedScope &&
    fieldsOf(kit, list).some((field) => field.name === "owner" && field.kind === "person");
  const groups: AvalonFilterGroup[] = choices.map((one) => ({
    label: one.label,
    value: picked(one.name) ?? ANY,
    options: [
      { value: ANY, label: ANY_LABEL },
      ...(one.options ?? []).map((option) => ({ value: option.id, label: option.name })),
    ],
    onChange: (value) => {
      const rest = where.filter((w) => w.field !== one.name);
      const next: ReadonlyArray<AvalonSpaceWhere> =
        value === ANY ? rest : [...rest, { field: one.name, op: "is", value }];
      focus.filter(list, next);
    },
  }));
  if (kit.listTools && hasOwner)
    groups.unshift({
      label: AVALON_TASK_FILTER.scope,
      value: mine?.mine ? "mine" : "team",
      options: [
        { value: "mine", label: AVALON_TASK_FILTER.mine },
        { value: "team", label: AVALON_TASK_FILTER.team },
      ],
      onChange: (next) => focus.mine(list, next === "mine"),
    });
  const named = where.flatMap((w) => {
    const one = choices.find((choice) => choice.name === w.field);
    const option = one?.options?.find((o) => o.id === w.value);
    return w.op === "is" && option !== undefined ? [option.name] : [];
  });
  const chip =
    where.length === 0
      ? null
      : named.length === where.length
        ? named.join(", ")
        : where.length === 1
          ? "1 filter"
          : `${where.length} filters`;

  return (
    <div
      className="flex min-w-0 basis-full flex-wrap items-center gap-2 @2xl/block:basis-auto"
      data-avalon-list-tools
    >
      {!hasOwner || kit.listTools ? null : (
        <ToggleGroup
          aria-label={AVALON_TASK_FILTER.scope}
          value={[mine?.mine === true ? "mine" : "team"]}
          onValueChange={(value) => {
            const next = value[0];
            if (next === "mine" || next === "team") focus.mine(list, next === "mine");
          }}
        >
          <Toggle value="mine">{AVALON_TASK_FILTER.mine}</Toggle>
          <Toggle value="team">{AVALON_TASK_FILTER.team}</Toggle>
        </ToggleGroup>
      )}
      {kit.listTools ? null : <span className="flex-1" />}
      {groups.length || where.length ? (
        <AvalonFilter groups={groups} chip={chip} onClear={() => focus.filter(list, [])} />
      ) : null}
      {props.shape}
    </div>
  );
}

/** One field across the page; typing never cancels another list's query. */
export function SpacePageSearch({
  focus,
  list,
  searchHost,
}: {
  searchHost: (host: HTMLDivElement | null) => void;
  focus: SpaceFocus;
  list: AvalonSpaceListBlock["source"]["list"];
}) {
  const gt = useGT();
  const field = useRef<HTMLInputElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the user's Search command moves keyboard focus to this field.
  useEffect(() => {
    field.current?.focus();
  }, []);
  const text = focus.typed?.query ?? "";
  return (
    <div data-avalon-list-search="" className="mx-auto w-full max-w-5xl px-3 pt-3 sm:px-6 lg:px-8">
      <div className="flex items-center gap-1">
        <Input
          ref={field}
          type="search"
          size="sm"
          aria-label={gt`Search`}
          placeholder={gt`Search`}
          value={text}
          onChange={(e) => focus.search(list, e.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            if (text !== "") focus.search(list, "");
            else focus.toggleSearch();
          }}
        />
        {text ? (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt`Clear`}
            onClick={() => {
              focus.search(list, "");
              field.current?.focus();
            }}
          >
            <XIcon />
          </Button>
        ) : null}
      </div>
      <div ref={searchHost} className="mt-1 flex min-w-0 empty:hidden" />
    </div>
  );
}
const ANY_LABEL = "Any";
