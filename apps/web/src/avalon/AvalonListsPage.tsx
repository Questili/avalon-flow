import {
  AVALON_LISTS,
  AVALON_LISTS_PAGE,
  avalonListsIndex,
  type AvalonListIndexRow,
} from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_OFFLINE_PAGE } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonPlaceLists } from "@t3tools/client-runtime/avalon/avalonWorkHome";
import type { AvalonListId } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { ChevronDownIcon, MessageSquareIcon, TableIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../components/ui/empty";
import { Input } from "../components/ui/input";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { AvalonListNewButton } from "./AvalonListNew";
import { cn } from "../lib/utils";
import { AvalonLoadFailed, AvalonWorkNotice } from "./AvalonWorkParts";
import {
  SPACE_CANVAS,
  SPACE_RAISED,
  SPACE_ROW_STATES,
  SPACE_VARS,
  SpaceCount,
  SpaceRowSkeletons,
} from "./space/surfaces";
import { useAvalonAskAgent, useAvalonListNew, useAvalonLists } from "./useAvalonMoney";
import type { AvalonWorkTarget } from "./useAvalonWork";

const ROW = cn("flex w-full items-start gap-3 px-4 py-3 text-start", SPACE_ROW_STATES);

/**
 * Lists: every list the company keeps, by name, each opening its own page. The owner level makes a
 * new one here; anyone else asks an agent to start tracking something.
 */
export function AvalonListsPage(
  props: AvalonWorkTarget & { readonly onOpenList: (list: AvalonListId) => void },
) {
  const m = useMessages();
  const lists = useAvalonLists(props, { enabled: true, archived: true });
  const agent = useAvalonAskAgent(props, null);
  const canMake = useAvalonListNew(props).allowed;
  const [text, setText] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const { state } = lists;
  const header = (
    <WorkspacePageHeader electron={hasDesktopWindowChrome}>
      <WorkspaceBreadcrumb ariaLabel={AVALON_LISTS.title}>
        <WorkspaceBreadcrumbItem current>
          <h1 className="truncate">{AVALON_LISTS.title}</h1>
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
    </WorkspacePageHeader>
  );
  const ask =
    agent === null || canMake ? null : (
      <Button size="sm" variant="outline" onClick={() => agent.ask(AVALON_LISTS.askMessage)}>
        <MessageSquareIcon />
        {AVALON_LISTS.ask}
      </Button>
    );
  const make = (
    <AvalonListNewButton
      environmentId={props.environmentId}
      orgId={props.orgId}
      onMade={props.onOpenList}
    />
  );

  let body: ReactNode;
  if (state._tag === "loading") {
    body = (
      <div role="status" aria-label={m(AVALON_LISTS_PAGE.loading)}>
        <SpaceRowSkeletons />
      </div>
    );
  } else if (state._tag === "refused") {
    body = (
      <AvalonWorkNotice
        title={m(AVALON_LISTS_PAGE.refused)}
        detail={m(AVALON_LISTS_PAGE.refusedDetail)}
      />
    );
  } else if (state._tag === "gone") {
    body = (
      <AvalonWorkNotice
        title={m(AVALON_OFFLINE_PAGE.title)}
        detail={m(AVALON_OFFLINE_PAGE.detail)}
      />
    );
  } else if (state._tag === "failed") {
    body = (
      <AvalonLoadFailed
        what={AVALON_LISTS.loadFailed}
        cause={state.cause}
        onRetry={lists.refresh}
      />
    );
  } else {
    const index = avalonListsIndex(avalonPlaceLists(state.value.lists));
    const wanted = text.trim().toLowerCase();
    const match = (row: AvalonListIndexRow) => row.name.toLowerCase().includes(wanted);
    const active = index.active.filter(match);
    const archived = index.archived.filter(match);
    if (index.active.length === 0 && index.archived.length === 0) {
      body = (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TableIcon />
            </EmptyMedia>
            <EmptyTitle>{AVALON_LISTS.none.title}</EmptyTitle>
            <EmptyDescription>{AVALON_LISTS.none.detail}</EmptyDescription>
          </EmptyHeader>
          {ask === null && !canMake ? null : (
            <EmptyContent>
              {ask}
              {make}
            </EmptyContent>
          )}
        </Empty>
      );
    } else {
      const rows = (shown: ReadonlyArray<AvalonListIndexRow>) => (
        <ul
          className={cn(
            "flex flex-col divide-y divide-border/70 overflow-hidden rounded-xl dark:divide-foreground/[0.08]",
            SPACE_RAISED,
          )}
        >
          {shown.map((row) => (
            <li key={row.list}>
              <button type="button" onClick={() => props.onOpenList(row.list)} className={ROW}>
                <TableIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm text-foreground">{row.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{row.line}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      );
      body = (
        <>
          <div className="flex flex-wrap items-center gap-2 px-2">
            <Input
              type="search"
              size="sm"
              aria-label={m(AVALON_LISTS_PAGE.search)}
              placeholder={m(AVALON_LISTS_PAGE.search)}
              value={text}
              onChange={(event) => setText(event.target.value)}
              className="min-w-0 flex-1 basis-48"
            />
            {ask}
            {make}
          </div>
          {active.length === 0 && archived.length === 0 ? (
            <p className="px-2 py-4 text-sm text-muted-foreground">
              {m(AVALON_LISTS_PAGE.noMatch)}
            </p>
          ) : (
            rows(active)
          )}
          {archived.length === 0 ? null : (
            <section className="mt-4 flex flex-col items-start gap-2">
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={showArchived || wanted !== ""}
                onClick={() => setShowArchived(!showArchived)}
              >
                <ChevronDownIcon
                  className={showArchived || wanted !== "" ? undefined : "-rotate-90"}
                />
                {AVALON_LISTS.archived}
                <SpaceCount count={archived.length} />
              </Button>
              {showArchived || wanted !== "" ? (
                <div className="w-full">{rows(archived)}</div>
              ) : null}
            </section>
          )}
        </>
      );
    }
  }

  return (
    <>
      {header}
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both",
          SPACE_CANVAS,
        )}
        style={SPACE_VARS}
      >
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-4">{body}</div>
      </div>
    </>
  );
}
