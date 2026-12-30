import { AVALON_ENGINE_COPY } from "@t3tools/client-runtime/avalon/engine/copy";
import {
  avalonViewControls,
  type AvalonViewQuery,
} from "@t3tools/client-runtime/avalon/engine/lists";
import {
  avalonRangeRead,
  avalonRangeText,
  avalonRangeUnread,
} from "@t3tools/client-runtime/avalon/engine/viewLook";
import { AVALON_NO_CURRENCY, avalonCurrency } from "@t3tools/contracts/avalonCurrency";
import type { AvalonEngineColumn, AvalonEngineListBlock } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineViewFilter } from "@t3tools/contracts/avalonEngineViews";
import { avalonSpaceDayIn } from "@t3tools/contracts/avalonSpace";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { useGT, useLocale, useMessages } from "gt-react";
import { ArrowDownUpIcon, CheckIcon, LayersIcon, ListFilterIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../../components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { Separator } from "../../components/ui/separator";
import type { EngineHost } from "./engineHost";
import { useAvalonEngineOptions } from "./avalonEngineHooks";

const DAY_MS = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const DEFAULT = "\u0000default";
const NONE = "\u0000none";

function formatMinor(minor: number, currency: string): string {
  const { decimals } = avalonCurrency(currency);
  const major = decimals === 0 ? minor : minor / 10 ** decimals;
  return `${currency} ${major.toLocaleString(undefined, { maximumFractionDigits: decimals })}`;
}

/**
 * Filter, group, and sort controls for any Space list: supports choices, people, links, days,
 * amounts/numbers, text, yes/no, and blank on every shown column.
 */
export function EngineListFilter(props: {
  readonly block: AvalonEngineListBlock;
  readonly space: string | undefined;
  readonly query: AvalonViewQuery;
  readonly onChange: (next: AvalonViewQuery) => void;
  readonly onLinkLabel?: ((id: string, title: string) => void) | undefined;
  readonly host: EngineHost;
  readonly showControls: boolean;
}) {
  const gt = useGT();
  const { block, space, query, onChange, host } = props;
  const controls = avalonViewControls(block);
  const filters = query.filters ?? [];
  const [open, setOpen] = useState(false);
  const [selectedField, setSelectedField] = useState<string | null>(null);
  /** How often all was cleared: the open editor starts over, with what was typed in it gone. */
  const [cleared, setCleared] = useState(0);
  const currency = host.currency ?? AVALON_NO_CURRENCY;

  const activeField =
    controls.filter.find((one) => one.name === selectedField) ?? controls.filter[0] ?? null;

  const setFilter = (name: string, nextFilter: AvalonEngineViewFilter | null) => {
    const rest = filters.filter((one) => one.name !== name);
    const next = nextFilter === null ? rest : [...rest, nextFilter];
    const { filters: _f, ...others } = query;
    onChange(next.length === 0 ? others : { ...others, filters: next });
  };

  const sortWords = (column: AvalonEngineColumn, down: boolean) => {
    if (column.type._tag === "date")
      return down ? gt`${column.label}, latest first` : gt`${column.label}, earliest first`;
    if (column.type._tag === "money" || column.type._tag === "number")
      return down ? gt`${column.label}, most first` : gt`${column.label}, least first`;
    return down ? gt`${column.label}, Z to A` : gt`${column.label}, A to Z`;
  };

  const sortValue =
    query.sort === undefined ? DEFAULT : `${query.sort.name}:${query.sort.down ? "down" : "up"}`;
  const groupValue =
    query.group === undefined ? DEFAULT : query.group === null ? NONE : query.group;
  const activeSortCol =
    query.sort === undefined
      ? null
      : (controls.sort.find((c) => c.name === query.sort?.name) ?? null);
  const activeGroupCol =
    typeof query.group === "string"
      ? (controls.group.find((c) => c.name === query.group) ?? null)
      : null;

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      {props.showControls && controls.filter.length > 0 ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={
              <Button
                size={filters.length > 0 ? "sm" : "icon-sm"}
                variant={filters.length > 0 ? "secondary" : "ghost"}
                aria-label={filters.length > 0 ? gt`Filter (${filters.length} active)` : gt`Filter`}
                title={gt`Filter`}
              >
                <ListFilterIcon aria-hidden />
                {filters.length > 0 ? (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {filters.length}
                  </span>
                ) : null}
              </Button>
            }
          />
          <PopoverPopup aria-label={gt`Filter`} align="start" width="lg" padding="none">
            <div className="flex max-h-96 flex-col sm:flex-row">
              <div
                className="flex shrink-0 flex-row gap-1 overflow-x-auto border-b border-border/70 p-2 [scrollbar-width:none] sm:w-40 sm:flex-col sm:overflow-y-auto sm:border-e sm:border-b-0"
                role="tablist"
                aria-label={gt`Fields`}
              >
                {controls.filter.map((column) => {
                  const has = filters.some((f) => f.name === column.name);
                  const current = activeField?.name === column.name;
                  return (
                    <Button
                      key={column.name}
                      size="xs"
                      role="tab"
                      aria-selected={current}
                      variant={current ? "secondary" : "ghost"}
                      className="justify-between whitespace-nowrap"
                      onClick={() => setSelectedField(column.name)}
                    >
                      <span className="truncate">{column.label}</span>
                      {has ? (
                        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
                      ) : null}
                    </Button>
                  );
                })}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
                {activeField === null ? null : (
                  <FieldFilterEditor
                    key={`${activeField.name}:${cleared}`}
                    column={activeField}
                    block={block}
                    space={space}
                    host={host}
                    currency={currency}
                    filter={filters.find((one) => one.name === activeField.name)}
                    onLinkLabel={props.onLinkLabel}
                    onChange={(next) => setFilter(activeField.name, next)}
                  />
                )}
              </div>
            </div>
            {filters.length > 0 ? (
              <>
                <Separator />
                <div className="flex items-center justify-between px-3 py-2">
                  <span className="text-xs text-muted-foreground">
                    {filters.length === 1 ? gt`1 filter` : gt`${filters.length} filters`}
                  </span>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      const { filters: _f, ...rest } = query;
                      onChange(rest);
                      setCleared((n) => n + 1);
                    }}
                  >
                    {gt`Clear all`}
                  </Button>
                </div>
              </>
            ) : null}
          </PopoverPopup>
        </Popover>
      ) : null}

      {props.showControls && controls.group.length > 0 ? (
        <Menu>
          <MenuTrigger
            render={
              <Button
                size={query.group !== undefined ? "sm" : "icon-sm"}
                variant={query.group !== undefined ? "secondary" : "ghost"}
                aria-label={gt`Group by`}
                title={gt`Group by`}
              >
                <LayersIcon aria-hidden />
                {query.group === undefined ? null : (
                  <span className="max-w-28 truncate">
                    {activeGroupCol !== null ? activeGroupCol.label : gt`No groups`}
                  </span>
                )}
              </Button>
            }
          />
          <MenuPopup align="end">
            <MenuGroup>
              <MenuGroupLabel>{gt`Group by`}</MenuGroupLabel>
              <MenuRadioGroup
                value={groupValue}
                onValueChange={(value) => {
                  const { group: _g, ...rest } = query;
                  if (value === DEFAULT) onChange(rest);
                  else if (value === NONE) onChange({ ...rest, group: null });
                  else onChange({ ...rest, group: String(value) });
                }}
              >
                <MenuRadioItem value={DEFAULT} closeOnClick>
                  {gt`Usual groups`}
                </MenuRadioItem>
                <MenuRadioItem value={NONE} closeOnClick>
                  {gt`No groups`}
                </MenuRadioItem>
                <MenuSeparator />
                {controls.group.map((column) => (
                  <MenuRadioItem key={column.name} value={column.name} closeOnClick>
                    {column.label}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuGroup>
          </MenuPopup>
        </Menu>
      ) : null}

      {props.showControls && controls.sort.length > 0 ? (
        <Menu>
          <MenuTrigger
            render={
              <Button
                size={activeSortCol !== null ? "sm" : "icon-sm"}
                variant={activeSortCol !== null ? "secondary" : "ghost"}
                aria-label={gt`Sort by`}
                title={gt`Sort by`}
              >
                <ArrowDownUpIcon aria-hidden />
                {activeSortCol === null ? null : (
                  <span className="max-w-28 truncate">{activeSortCol.label}</span>
                )}
              </Button>
            }
          />
          <MenuPopup align="end">
            <MenuGroup>
              <MenuGroupLabel>{gt`Sort by`}</MenuGroupLabel>
              <MenuRadioGroup
                value={sortValue}
                onValueChange={(value) => {
                  const { sort: _s, ...rest } = query;
                  if (value === DEFAULT) onChange(rest);
                  else {
                    const [name = "", way] = String(value).split(":");
                    onChange({ ...rest, sort: { name, down: way === "down" } });
                  }
                }}
              >
                <MenuRadioItem value={DEFAULT} closeOnClick>
                  {gt`Usual order`}
                </MenuRadioItem>
                <MenuSeparator />
                {controls.sort.flatMap((column) => [
                  <MenuRadioItem key={`${column.name}:up`} value={`${column.name}:up`} closeOnClick>
                    {sortWords(column, false)}
                  </MenuRadioItem>,
                  <MenuRadioItem
                    key={`${column.name}:down`}
                    value={`${column.name}:down`}
                    closeOnClick
                  >
                    {sortWords(column, true)}
                  </MenuRadioItem>,
                ])}
              </MenuRadioGroup>
            </MenuGroup>
          </MenuPopup>
        </Menu>
      ) : null}
    </div>
  );
}

/** Active filter chips rendered neatly under the list header so each filter can be removed in one tap. */
export function EngineFilterChips(props: {
  readonly block: AvalonEngineListBlock;
  readonly query: AvalonViewQuery;
  readonly host: EngineHost;
  readonly linkLabels?: Readonly<Record<string, string>> | undefined;
  readonly onChange: (next: AvalonViewQuery) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { block, query, host, onChange } = props;
  const filters = query.filters ?? [];
  if (filters.length === 0) return null;
  const currency = host.currency ?? AVALON_NO_CURRENCY;
  const todayMs = avalonSpaceDayIn(host.zone)(host.now) * DAY_MS;
  const today = iso(todayMs);
  const tomorrow = iso(todayMs + DAY_MS);
  const nextWeek = iso(todayMs + 7 * DAY_MS);
  const last14 = iso(todayMs - 14 * DAY_MS);
  const day = (value: string, shift = 0) =>
    formatAvalonWhen(Date.parse(`${value}T12:00:00Z`) + shift * DAY_MS, "date", {
      zone: "UTC",
      locale,
    });
  const people = new Map(host.people.map((one) => [one.id, one.name]));
  const linkTitles = new Map<string, string>(Object.entries(props.linkLabels ?? {}));
  for (const row of block.rows) {
    for (const cell of Object.values(row.cells)) {
      if (cell !== null && typeof cell === "object") {
        if (cell._tag === "people") for (const p of cell.who) people.set(p.id, p.name);
        if (cell._tag === "links")
          for (const l of cell.to) if (l.id !== null) linkTitles.set(l.id, l.title);
      }
    }
  }
  const describe = (filter: AvalonEngineViewFilter): string => {
    const column = block.columns.find((one) => one.name === filter.name);
    const label = column?.label ?? filter.name;
    if (filter.blank === true) return gt`${label}: Blank`;
    if (filter.blank === false) return gt`${label}: Filled`;
    if (filter.contains !== undefined) return gt`${label}: "${filter.contains}"`;
    if (filter.from !== undefined || filter.before !== undefined) {
      if (filter.from === undefined && filter.before === today) return gt`${label}: Before today`;
      if (filter.from === today && filter.before === tomorrow) return gt`${label}: Today`;
      if (filter.from === today && filter.before === nextWeek) return gt`${label}: Next 7 days`;
      if (filter.from === last14 && filter.before === tomorrow) return gt`${label}: Last 14 days`;
      if (filter.from !== undefined && filter.before !== undefined)
        return gt`${label}: ${day(filter.from)} to ${day(filter.before, -1)}`;
      if (filter.from !== undefined) return gt`${label}: from ${day(filter.from)}`;
      return gt`${label}: before ${day(filter.before!)}`;
    }
    if (filter.min !== undefined || filter.max !== undefined) {
      const fmt = (n: number) =>
        column?.type._tag === "money" ? formatMinor(n, filter.currency ?? currency) : String(n);
      if (filter.min !== undefined && filter.max !== undefined)
        return gt`${label}: ${fmt(filter.min)} to ${fmt(filter.max)}`;
      if (filter.min !== undefined) return gt`${label}: ${fmt(filter.min)} or more`;
      return gt`${label}: ${fmt(filter.max!)} or less`;
    }
    if (filter.is !== undefined && filter.is.length > 0) {
      const names = filter.is.map((v) => {
        if (v === null) return gt`Blank`;
        if (column?.type._tag === "choice")
          return column.type.of.find((o) => o.id === v)?.label ?? v;
        if (column?.type._tag === "person") return people.get(v) ?? v;
        if (column?.type._tag === "link") return linkTitles.get(v) ?? v;
        if (column?.type._tag === "yesno") return v === "true" ? gt`Yes` : gt`No`;
        return v;
      });
      return `${label}: ${names.join(", ")}`;
    }
    return label;
  };

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5" data-avalon-filter-chips>
      {filters.map((filter) => {
        const text = describe(filter);
        return (
          <Button
            key={filter.name}
            size="xs"
            variant="secondary"
            aria-label={gt`Remove filter ${text}`}
            onClick={() => {
              const rest = filters.filter((one) => one.name !== filter.name);
              const { filters: _f, ...others } = query;
              onChange(rest.length === 0 ? others : { ...others, filters: rest });
            }}
          >
            <span className="max-w-56 truncate">{text}</span>
            <XIcon aria-hidden />
          </Button>
        );
      })}
      {filters.length > 1 ? (
        <Button
          size="xs"
          variant="ghost-muted"
          onClick={() => {
            const { filters: _f, ...others } = query;
            onChange(others);
          }}
        >
          {gt`Clear`}
        </Button>
      ) : null}
    </div>
  );
}

function BlankRow(props: {
  readonly filter: AvalonEngineViewFilter | undefined;
  readonly name: string;
  readonly onChange: (next: AvalonEngineViewFilter | null) => void;
}) {
  const gt = useGT();
  const blank = props.filter?.blank;
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2">
      <Button
        size="xs"
        variant={blank === true ? "secondary" : "outline"}
        aria-pressed={blank === true}
        onClick={() => props.onChange(blank === true ? null : { name: props.name, blank: true })}
      >
        {gt`Blank`}
      </Button>
      <Button
        size="xs"
        variant={blank === false ? "secondary" : "outline"}
        aria-pressed={blank === false}
        onClick={() => props.onChange(blank === false ? null : { name: props.name, blank: false })}
      >
        {gt`Not blank`}
      </Button>
      {props.filter !== undefined ? (
        <Button
          size="xs"
          variant="ghost-muted"
          className="ms-auto"
          onClick={() => props.onChange(null)}
        >
          {gt`Clear`}
        </Button>
      ) : null}
    </div>
  );
}

function FieldFilterEditor(props: {
  readonly column: AvalonEngineColumn;
  readonly block: AvalonEngineListBlock;
  readonly space: string | undefined;
  readonly host: EngineHost;
  readonly currency: string;
  readonly filter: AvalonEngineViewFilter | undefined;
  readonly onLinkLabel?: ((id: string, title: string) => void) | undefined;
  readonly onChange: (next: AvalonEngineViewFilter | null) => void;
}) {
  const gt = useGT();
  const { column, block, space, host, currency, filter, onChange } = props;
  const { type } = column;

  if (type._tag === "choice") {
    const picked = new Set((filter?.is ?? []).filter((v): v is string => v !== null));
    const toggle = (id: string) => {
      const next = new Set(picked);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      onChange(next.size === 0 ? null : { name: column.name, is: [...next] });
    };
    return (
      <>
        <div className="text-xs font-medium text-muted-foreground">{column.label}</div>
        <div className="flex flex-col gap-1">
          {type.of.map((option) => {
            const on = picked.has(option.id);
            return (
              <Button
                key={option.id}
                size="xs"
                variant={on ? "secondary" : "ghost"}
                className="justify-between"
                aria-pressed={on}
                onClick={() => toggle(option.id)}
              >
                <span className="truncate">{option.label}</span>
                {on ? <CheckIcon aria-hidden className="size-3.5 shrink-0" /> : null}
              </Button>
            );
          })}
        </div>
        <BlankRow filter={filter} name={column.name} onChange={onChange} />
      </>
    );
  }

  if (type._tag === "person") {
    const people = new Map(host.people.map((one) => [one.id, one.name]));
    for (const row of block.rows) {
      const cell = row.cells[column.name];
      if (cell !== null && typeof cell === "object" && cell._tag === "people")
        for (const p of cell.who) people.set(p.id, p.name);
    }
    const picked = new Set((filter?.is ?? []).filter((v): v is string => v !== null));
    const toggle = (id: string) => {
      const next = new Set(picked);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      onChange(next.size === 0 ? null : { name: column.name, is: [...next] });
    };
    return (
      <>
        <div className="text-xs font-medium text-muted-foreground">{column.label}</div>
        <div className="flex flex-col gap-1">
          {[...people].map(([id, name]) => {
            const on = picked.has(id);
            return (
              <Button
                key={id}
                size="xs"
                variant={on ? "secondary" : "ghost"}
                className="justify-between"
                aria-pressed={on}
                onClick={() => toggle(id)}
              >
                <span className="truncate">{name}</span>
                {on ? <CheckIcon aria-hidden className="size-3.5 shrink-0" /> : null}
              </Button>
            );
          })}
        </div>
        <BlankRow filter={filter} name={column.name} onChange={onChange} />
      </>
    );
  }

  if (type._tag === "link") {
    return (
      <LinkFilterEditor
        column={column}
        kind={type.kind}
        block={block}
        space={space}
        host={host}
        filter={filter}
        onLinkLabel={props.onLinkLabel}
        onChange={onChange}
      />
    );
  }

  if (type._tag === "date") {
    const todayMs = avalonSpaceDayIn(host.zone)(host.now) * DAY_MS;
    const today = iso(todayMs);
    const tomorrow = iso(todayMs + DAY_MS);
    const nextWeek = iso(todayMs + 7 * DAY_MS);
    const last14 = iso(todayMs - 14 * DAY_MS);
    const presets: ReadonlyArray<{
      readonly label: string;
      readonly from?: string;
      readonly before?: string;
    }> = [
      { label: gt`Before today`, before: today },
      { label: gt`Today`, from: today, before: tomorrow },
      { label: gt`Next 7 days`, from: today, before: nextWeek },
      { label: gt`Last 14 days`, from: last14, before: tomorrow },
    ];
    return (
      <>
        <div className="text-xs font-medium text-muted-foreground">{column.label}</div>
        <div className="flex flex-wrap gap-1.5">
          {presets.map((preset) => {
            const active =
              filter?.blank === undefined &&
              filter?.from === preset.from &&
              filter?.before === preset.before;
            return (
              <Button
                key={preset.label}
                size="xs"
                variant={active ? "secondary" : "outline"}
                aria-pressed={active}
                onClick={() =>
                  onChange(
                    active
                      ? null
                      : {
                          name: column.name,
                          ...(preset.from === undefined ? {} : { from: preset.from }),
                          ...(preset.before === undefined ? {} : { before: preset.before }),
                        },
                  )
                }
              >
                {preset.label}
              </Button>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            <span>{gt`From`}</span>
            <Input
              type="date"
              size="sm"
              aria-label={gt`${column.label} from`}
              value={filter?.from ?? ""}
              onChange={(event) => {
                const from = event.currentTarget.value || undefined;
                const before = filter?.before;
                if (from === undefined && before === undefined) onChange(null);
                else
                  onChange({
                    name: column.name,
                    ...(from === undefined ? {} : { from }),
                    ...(before === undefined ? {} : { before }),
                  });
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            <span>{gt`Before`}</span>
            <Input
              type="date"
              size="sm"
              aria-label={gt`${column.label} before`}
              value={filter?.before ?? ""}
              onChange={(event) => {
                const before = event.currentTarget.value || undefined;
                const from = filter?.from;
                if (from === undefined && before === undefined) onChange(null);
                else
                  onChange({
                    name: column.name,
                    ...(from === undefined ? {} : { from }),
                    ...(before === undefined ? {} : { before }),
                  });
              }}
            />
          </label>
        </div>
        <BlankRow filter={filter} name={column.name} onChange={onChange} />
      </>
    );
  }

  if (type._tag === "money" || type._tag === "number") {
    return (
      <RangeFilterEditor column={column} currency={currency} filter={filter} onChange={onChange} />
    );
  }

  if (type._tag === "yesno") {
    const current = filter?.is?.[0];
    return (
      <>
        <div className="text-xs font-medium text-muted-foreground">{column.label}</div>
        <div className="flex gap-1.5">
          {[
            { value: "true", label: gt`Yes` },
            { value: "false", label: gt`No` },
          ].map((option) => (
            <Button
              key={option.value}
              size="xs"
              variant={current === option.value ? "secondary" : "outline"}
              aria-pressed={current === option.value}
              onClick={() =>
                onChange(
                  current === option.value ? null : { name: column.name, is: [option.value] },
                )
              }
            >
              {option.label}
            </Button>
          ))}
        </div>
        <BlankRow filter={filter} name={column.name} onChange={onChange} />
      </>
    );
  }

  if (type._tag === "text") {
    return <TextFilterEditor column={column} filter={filter} onChange={onChange} />;
  }

  return (
    <>
      <div className="text-xs font-medium text-muted-foreground">{column.label}</div>
      <BlankRow filter={filter} name={column.name} onChange={onChange} />
    </>
  );
}

function LinkFilterEditor(props: {
  readonly column: AvalonEngineColumn;
  readonly kind: string;
  readonly block: AvalonEngineListBlock;
  readonly space: string | undefined;
  readonly host: EngineHost;
  readonly filter: AvalonEngineViewFilter | undefined;
  readonly onLinkLabel?: ((id: string, title: string) => void) | undefined;
  readonly onChange: (next: AvalonEngineViewFilter | null) => void;
}) {
  const { column, kind, block, space, host, filter, onLinkLabel, onChange } = props;
  const canQueryOptions = space !== undefined && host.made !== true && kind !== "any";
  const remote = canQueryOptions ? (
    <LiveLinkPicker
      column={column}
      kind={kind}
      space={space}
      host={host}
      filter={filter}
      onLinkLabel={onLinkLabel}
      onChange={onChange}
    />
  ) : (
    <RowLinkPicker
      column={column}
      block={block}
      filter={filter}
      onLinkLabel={onLinkLabel}
      onChange={onChange}
    />
  );
  return (
    <>
      <div className="text-xs font-medium text-muted-foreground">{column.label}</div>
      {remote}
      <BlankRow filter={filter} name={column.name} onChange={onChange} />
    </>
  );
}

function LiveLinkPicker(props: {
  readonly column: AvalonEngineColumn;
  readonly kind: string;
  readonly space: string;
  readonly host: EngineHost;
  readonly filter: AvalonEngineViewFilter | undefined;
  readonly onLinkLabel?: ((id: string, title: string) => void) | undefined;
  readonly onChange: (next: AvalonEngineViewFilter | null) => void;
}) {
  const gt = useGT();
  const { column, kind, space, host, filter, onLinkLabel, onChange } = props;
  const { text, setText, options } = useAvalonEngineOptions(host.target, space, kind);
  const picked = new Set((filter?.is ?? []).filter((v): v is string => v !== null));
  const toggle = (id: string, name: string) => {
    onLinkLabel?.(id, name);
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next.size === 0 ? null : { name: column.name, is: [...next] });
  };
  return (
    <>
      <Input
        type="search"
        size="sm"
        aria-label={gt`Search ${column.label}`}
        placeholder={gt`Find ${column.label.toLowerCase()}…`}
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
      />
      <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
        {options === undefined ? (
          <span className="px-2 py-1 text-xs text-muted-foreground">{gt`Loading…`}</span>
        ) : options === null ? (
          <span className="px-2 py-1 text-xs text-muted-foreground">{gt`Couldn't load.`}</span>
        ) : options.length === 0 ? (
          <span className="px-2 py-1 text-xs text-muted-foreground">{gt`None found.`}</span>
        ) : (
          options.map((option) => {
            const on = picked.has(option.id);
            return (
              <Button
                key={option.id}
                size="xs"
                variant={on ? "secondary" : "ghost"}
                className="justify-between"
                aria-pressed={on}
                onClick={() => toggle(option.id, option.name)}
              >
                <span className="truncate">{option.name}</span>
                {on ? <CheckIcon aria-hidden className="size-3.5 shrink-0" /> : null}
              </Button>
            );
          })
        )}
      </div>
    </>
  );
}

function RowLinkPicker(props: {
  readonly column: AvalonEngineColumn;
  readonly block: AvalonEngineListBlock;
  readonly filter: AvalonEngineViewFilter | undefined;
  readonly onLinkLabel?: ((id: string, title: string) => void) | undefined;
  readonly onChange: (next: AvalonEngineViewFilter | null) => void;
}) {
  const gt = useGT();
  const { column, block, filter, onLinkLabel, onChange } = props;
  const known = new Map<string, string>();
  for (const row of block.rows) {
    const cell = row.cells[column.name];
    if (cell !== null && typeof cell === "object" && cell._tag === "links") {
      for (const link of cell.to) if (link.id !== null) known.set(link.id, link.title);
    }
  }
  const picked = new Set((filter?.is ?? []).filter((v): v is string => v !== null));
  const toggle = (id: string, title: string) => {
    onLinkLabel?.(id, title);
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next.size === 0 ? null : { name: column.name, is: [...next] });
  };
  return (
    <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
      {known.size === 0 ? (
        <span className="px-2 py-1 text-xs text-muted-foreground">{gt`None here.`}</span>
      ) : (
        [...known].map(([id, title]) => {
          const on = picked.has(id);
          return (
            <Button
              key={id}
              size="xs"
              variant={on ? "secondary" : "ghost"}
              className="justify-between"
              aria-pressed={on}
              onClick={() => toggle(id, title)}
            >
              <span className="truncate">{title}</span>
              {on ? <CheckIcon aria-hidden className="size-3.5 shrink-0" /> : null}
            </Button>
          );
        })
      )}
    </div>
  );
}

function RangeFilterEditor(props: {
  readonly column: AvalonEngineColumn;
  readonly currency: string;
  readonly filter: AvalonEngineViewFilter | undefined;
  readonly onChange: (next: AvalonEngineViewFilter | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { column, currency, filter, onChange } = props;
  const locale = useLocale();
  const isMoney = column.type._tag === "money";
  const unit = isMoney ? currency : null;
  const [minText, setMinText] = useState(() => avalonRangeText(filter?.min, unit, locale));
  const [maxText, setMaxText] = useState(() => avalonRangeText(filter?.max, unit, locale));

  const min = avalonRangeRead(minText, unit, locale);
  const minUnread = avalonRangeUnread(minText, min);
  const max = avalonRangeRead(maxText, unit, locale);
  const maxUnread = avalonRangeUnread(maxText, max);
  const unread = minUnread || maxUnread;

  const apply = () => {
    if (unread) return;
    if (min === undefined && max === undefined) onChange(null);
    else
      onChange({
        name: column.name,
        ...(min === undefined ? {} : { min }),
        ...(max === undefined ? {} : { max }),
      });
  };

  return (
    <>
      <div className="text-xs font-medium text-muted-foreground">
        {isMoney && currency !== AVALON_NO_CURRENCY
          ? `${column.label} (${currency})`
          : column.label}
      </div>
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          apply();
        }}
      >
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            <span>{gt`At least`}</span>
            <Input
              size="sm"
              inputMode="decimal"
              aria-label={gt`${column.label} at least`}
              aria-invalid={minUnread || undefined}
              placeholder="0"
              value={minText}
              onChange={(event) => setMinText(event.currentTarget.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            <span>{gt`At most`}</span>
            <Input
              size="sm"
              inputMode="decimal"
              aria-label={gt`${column.label} at most`}
              aria-invalid={maxUnread || undefined}
              placeholder=""
              value={maxText}
              onChange={(event) => setMaxText(event.currentTarget.value)}
            />
          </label>
        </div>
        {unread ? (
          <p role="alert" className="text-xs text-destructive-foreground">
            {m(AVALON_ENGINE_COPY.typeANumber)}
          </p>
        ) : null}
        <div className="flex justify-end">
          <Button type="submit" size="xs" variant="outline" disabled={unread}>
            {gt`Apply`}
          </Button>
        </div>
      </form>
      <BlankRow
        filter={filter}
        name={column.name}
        onChange={(next) => {
          setMinText("");
          setMaxText("");
          onChange(next);
        }}
      />
    </>
  );
}

function TextFilterEditor(props: {
  readonly column: AvalonEngineColumn;
  readonly filter: AvalonEngineViewFilter | undefined;
  readonly onChange: (next: AvalonEngineViewFilter | null) => void;
}) {
  const gt = useGT();
  const { column, filter, onChange } = props;
  const [text, setText] = useState(filter?.contains ?? "");
  return (
    <>
      <div className="text-xs font-medium text-muted-foreground">{column.label}</div>
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = text.trim();
          onChange(trimmed === "" ? null : { name: column.name, contains: trimmed });
        }}
      >
        <Input
          size="sm"
          aria-label={gt`${column.label} contains`}
          placeholder={gt`Contains…`}
          value={text}
          onChange={(event) => setText(event.currentTarget.value)}
        />
        <Button type="submit" size="xs" variant="outline">
          {gt`Apply`}
        </Button>
      </form>
      <BlankRow
        filter={filter}
        name={column.name}
        onChange={(next) => {
          setText("");
          onChange(next);
        }}
      />
    </>
  );
}
