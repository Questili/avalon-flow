import type { SpaceFocus } from "@t3tools/client-runtime/kin/react/kinSpaceFocus";
import { KIN_SPACE_COPY, kinSpaceBlockTitle } from "@t3tools/client-runtime/kin/kinSpace";
import { KIN_LISTS } from "@t3tools/client-runtime/kin/kinLists";
import { KIN_TASK_FILTER } from "@t3tools/client-runtime/kin/kinTasksList";
import type { KinSpaceLayout, KinSpaceListBlock, KinSpaceWhere } from "@t3tools/contracts";
import { useEffect, useRef } from "react";

import { ChevronDownIcon } from "lucide-react";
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
import { KinFilter, type KinFilterGroup } from "../KinWorkParts";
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
  readonly block: KinSpaceListBlock;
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
  readonly views: ReadonlyArray<KinSpaceLayout>;
  readonly shown: KinSpaceLayout;
  readonly pick: (view: KinSpaceLayout) => void;
}

/**
 * The reader's own view of the list, on this screen: it changes only what this screen draws, never the
 * layout ("Show as" saves one). Hidden while there is only one.
 */
function ViewSwitch(props: {
  readonly block: KinSpaceListBlock;
  readonly kit: Kit;
  readonly view: ReaderView;
}) {
  const { kit, view } = props;
  if (view.views.length < 2) return null;
  const names: Record<KinSpaceLayout, string> = {
    rows: kit.m(KIN_SPACE_COPY.rows),
    table: kit.m(KIN_SPACE_COPY.table),
    board: kit.m(KIN_SPACE_COPY.board),
    calendar: kit.m(KIN_SPACE_COPY.calendar),
  };
  const Icon = SHAPE_ICONS[view.shown];
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="sm"
            variant="outline"
            aria-label={`${KIN_LISTS.view}: ${kinSpaceBlockTitle(props.block)}, ${names[view.shown]}`}
          >
            <Icon /> <span className="max-sm:hidden">{names[view.shown]}</span> <ChevronDownIcon />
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
  readonly block: KinSpaceListBlock;
  readonly kit: Kit;
  readonly focus: SpaceFocus;
  readonly view: ReaderView;
  readonly list: KinSpaceListBlock["source"]["list"];
  readonly shape: React.ReactNode;
}) {
  const { block, kit, focus, list } = props;
  const mine = focus.focus?.list === list ? focus.focus : undefined;
  const where = mine?.where ?? [];
  const text = focus.typed?.list === list ? (focus.typed.query ?? "") : "";
  const field = useRef<HTMLInputElement | null>(null);
  const title = kinSpaceBlockTitle(block);
  const sharedScope = kit.dealFilters && (list === "clients" || list === "deals");
  const showField = !sharedScope && (kit.inlineSearch || focus.searchOpen || text !== "");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves keyboard focus into the first list's search field when the screen's search button opens it
  useEffect(() => {
    if (!focus.searchOpen) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest("[data-kin-list-search]") !== null) return;
    field.current?.focus();
  }, [focus.searchOpen, field]);

  const type = (next: string) => focus.search(list, next);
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
  const groups: ReadonlyArray<KinFilterGroup> = choices.map((one) => ({
    label: one.label,
    value: picked(one.name) ?? ANY,
    options: [
      { value: ANY, label: ANY_LABEL },
      ...(one.options ?? []).map((option) => ({ value: option.id, label: option.name })),
    ],
    onChange: (value) => {
      const rest = where.filter((w) => w.field !== one.name);
      const next: ReadonlyArray<KinSpaceWhere> =
        value === ANY ? rest : [...rest, { field: one.name, op: "is", value }];
      focus.filter(list, next);
    },
  }));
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
      data-kin-list-tools
    >
      {sharedScope || !fieldsOf(kit, list).some((field) => field.name === "owner") ? null : (
        <ToggleGroup
          aria-label={KIN_TASK_FILTER.scope}
          value={[mine?.mine === true ? "mine" : "team"]}
          onValueChange={(value) => {
            const next = value[0];
            if (next === "mine" || next === "team") focus.mine(list, next === "mine");
          }}
        >
          <Toggle value="mine">{KIN_TASK_FILTER.mine}</Toggle>
          <Toggle value="team">{KIN_TASK_FILTER.team}</Toggle>
        </ToggleGroup>
      )}
      {/* The screen's search button opens these; a search typed here keeps its field. */}
      {!showField ? (
        <span className="flex-1" />
      ) : (
        <div
          data-kin-list-search
          className="min-w-0 flex-1 max-sm:order-last max-sm:basis-full @2xl/block:w-52 @2xl/block:flex-none"
        >
          <Input
            ref={field}
            type="search"
            size="sm"
            aria-label={`${SEARCH_LABEL} ${title}`}
            placeholder={SEARCH_LABEL}
            value={text}
            onChange={(event) => type(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              if (text !== "") type("");
              else if (focus.searchOpen) focus.toggleSearch();
            }}
          />
        </div>
      )}
      <KinFilter groups={groups} chip={chip} onClear={() => focus.filter(list, [])} />
      {props.shape}
    </div>
  );
}

const SEARCH_LABEL = "Search";
const ANY_LABEL = "Any";
