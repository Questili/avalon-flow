import { AVALON_HOST_STATUS_COPY } from "@t3tools/client-runtime/avalon/avalonHostStatus";
import {
  AVALON_APPEARANCE_MODES,
  AVALON_SETTINGS_PAGE_TITLES,
  type AvalonSettingsGroup,
  type AvalonSettingsPage,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import { useAvalonComputerAttention } from "@t3tools/client-runtime/avalon/react/useAvalonComputerAttention";
import { T, useGT, useMessages } from "gt-react";
import { SearchIcon, XIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from "react";

import { PickerRowContent } from "../../components/ui/picker-row-content";
import { Button } from "../../components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../components/ui/input-group";
import {
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "../../components/ui/sidebar";
import { useTheme } from "../../hooks/useTheme";
import { avalonClient } from "../avalonClient";
import { useAvalonMyDeviceCount } from "../useAvalonMyDeviceCount";
import type { AvalonSettingsReach } from "../avalonSettingsSearch";
import {
  AVALON_SETTINGS_PAGE_ICONS,
  avalonSettingsRowsFound,
  type AvalonSettingsRow,
  useAvalonSettingsRows,
} from "../useAvalonSettingsRows";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

const intoView = (node: HTMLElement | null) => node?.scrollIntoView({ block: "nearest" });

/** Settings' menu, one entry per page under a search of every setting on them. */
export function AvalonSettingsMenu(props: {
  readonly target: AvalonSettingsTarget;
  readonly reach: AvalonSettingsReach & { readonly groups: ReadonlyArray<AvalonSettingsGroup> };
  /** The open page, or null while none this person holds is open. */
  readonly active: AvalonSettingsPage | null;
  readonly onOpen: (page: AvalonSettingsPage) => void;
  readonly onFound: (row: AvalonSettingsRow) => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const rows = useAvalonSettingsRows(props.reach);
  const searching = query.trim() !== "";
  const found = searching ? avalonSettingsRowsFound(rows, query) : [];
  // What a person holds can change under an open search.
  const current = Math.min(picked, Math.max(found.length - 1, 0));
  const search = (next: string) => {
    setQuery(next);
    setPicked(0);
  };
  const open = (row: AvalonSettingsRow) => {
    search("");
    props.onFound(row);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && query !== "") {
      // Clears the search first; the next Escape closes Settings.
      event.preventDefault();
      event.stopPropagation();
      search("");
      return;
    }
    if (found.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setPicked((current + step + found.length) % found.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const row = found[current];
      if (row !== undefined) open(row);
    }
  };
  const optionId = (index: number) => `${listId}-${index}`;
  return (
    <>
      <div className="shrink-0 px-2 pt-2 pb-1">
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon aria-hidden />
          </InputGroupAddon>
          {/* Native search inputs clear on Escape even during IME composition. */}
          <InputGroupInput
            ref={input}
            nativeInput
            size="sm"
            type="text"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => search(event.currentTarget.value)}
            onKeyDown={onKeyDown}
            placeholder={gt`Search settings`}
            aria-label={gt`Search settings`}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={found.length > 0}
            aria-controls={found.length > 0 ? listId : undefined}
            aria-activedescendant={found.length > 0 ? optionId(current) : undefined}
          />
          {query === "" ? null : (
            <InputGroupAddon align="inline-end">
              <Button
                size="icon-micro"
                variant="ghost-muted"
                aria-label={gt`Clear settings search`}
                onClick={() => {
                  search("");
                  input.current?.focus();
                }}
              >
                <XIcon />
              </Button>
            </InputGroupAddon>
          )}
        </InputGroup>
      </div>
      <SidebarContent className="overflow-x-hidden">
        <SidebarGroup>
          {!searching ? (
            <Pages {...props} />
          ) : found.length === 0 ? (
            <p
              role="status"
              className="px-2 py-6 text-center text-xs text-sidebar-muted-foreground"
            >
              <T>No settings found</T>
            </p>
          ) : (
            <SidebarMenu id={listId} role="listbox" aria-label={gt`Settings search results`}>
              {found.map((row, index) => (
                <SidebarMenuItem
                  key={row.value}
                  role="presentation"
                  ref={index === current ? intoView : undefined}
                >
                  <SidebarMenuButton
                    id={optionId(index)}
                    role="option"
                    aria-selected={index === current}
                    tabIndex={-1}
                    size="sm"
                    isActive={index === current}
                    className="h-auto min-h-10"
                    onClick={() => open(row)}
                  >
                    <PickerRowContent
                      icon={row.icon}
                      title={
                        <span className="truncate text-sm font-medium text-sidebar-foreground">
                          {row.title}
                        </span>
                      }
                      description={
                        <span className="truncate text-2xs text-sidebar-muted-foreground">
                          {row.description}
                        </span>
                      }
                    />
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          )}
        </SidebarGroup>
      </SidebarContent>
    </>
  );
}

function Pages(props: {
  readonly target: AvalonSettingsTarget;
  readonly reach: { readonly groups: ReadonlyArray<AvalonSettingsGroup> };
  readonly active: AvalonSettingsPage | null;
  readonly onOpen: (page: AvalonSettingsPage) => void;
}) {
  const m = useMessages();
  const attention = useAvalonComputerAttention(avalonClient, props.target);
  const { appearanceMode } = useTheme();
  const devices = useAvalonMyDeviceCount(props.target);
  const mode = AVALON_APPEARANCE_MODES.find((one) => one.mode === appearanceMode);
  // What each page is set to now, where a word or a number says it.
  const values: Partial<Record<AvalonSettingsPage, string>> = {
    ...(mode === undefined ? {} : { appearance: m(mode.label) }),
    ...(devices === null ? {} : { devices: String(devices) }),
  };
  return (
    // The sidebar's muted text at 80% reads 3.2:1 on light; Settings' labels need 4.5:1.
    <div className="flex flex-col gap-4 [--contrast-sidebar-muted-foreground:color-mix(in_oklab,var(--contrast-sidebar-foreground)_75%,var(--sidebar))]">
      {props.reach.groups.map((group) => (
        <MenuGroup key={group.id} title={m(group.title)}>
          {group.pages.map((page) => {
            const Icon = AVALON_SETTINGS_PAGE_ICONS[page];
            const active = props.active === page;
            return (
              <SidebarMenuItem key={page}>
                <SidebarMenuButton
                  isActive={active}
                  aria-current={active ? "page" : undefined}
                  data-avalon-settings-section={page}
                  onClick={() => props.onOpen(page)}
                >
                  <Icon />
                  <span className="truncate">{m(AVALON_SETTINGS_PAGE_TITLES[page])}</span>
                  {values[page] === undefined ? null : (
                    <span className="ms-auto shrink-0 text-xs text-sidebar-muted-foreground tabular-nums">
                      {values[page]}
                    </span>
                  )}
                  {attention && page === "host" ? (
                    <span className="size-2 shrink-0 rounded-full bg-destructive">
                      <span className="sr-only">{m(AVALON_HOST_STATUS_COPY.attention)}</span>
                    </span>
                  ) : null}
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </MenuGroup>
      ))}
    </div>
  );
}

function MenuGroup(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section aria-label={props.title} className="flex flex-col gap-1">
      <h3 className="px-2 text-xs font-medium text-sidebar-muted-foreground/80">{props.title}</h3>
      <SidebarMenu>{props.children}</SidebarMenu>
    </section>
  );
}
