import {
  KIN_LISTS,
  kinListsIndex,
  type KinListIndexRow,
} from "@t3tools/client-runtime/kin/kinLists";
import { KIN_OFFLINE_PAGE } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinPlaceLists } from "@t3tools/client-runtime/kin/kinWorkHome";
import type { KinListId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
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
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { KinListNewButton } from "./KinListNew";
import { KinLoadFailed, KinWorkNotice, KinWorkRowSkeletons } from "./KinWorkParts";
import { useKinAskAgent, useKinListNew, useKinLists } from "./useKinMoney";
import type { KinWorkTarget } from "./useKinWork";

const ROW =
  "flex w-full items-start gap-3 rounded-md px-2 py-2 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset";

/**
 * Lists: every list the company keeps, by name, each opening its own page. The owner level makes a
 * new one here; anyone else asks an agent to start tracking something.
 */
export function KinListsPage(
  props: KinWorkTarget & { readonly onOpenList: (list: KinListId) => void },
) {
  const gt = useGT();
  const lists = useKinLists(props, { enabled: true, archived: true });
  const agent = useKinAskAgent(props, null);
  const canMake = useKinListNew(props).allowed;
  const [text, setText] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const { state } = lists;
  const header = (
    <WorkspacePageHeader electron={hasDesktopWindowChrome}>
      <WorkspaceBreadcrumb ariaLabel={KIN_LISTS.title}>
        <WorkspaceBreadcrumbItem current>
          <h1 className="truncate">{KIN_LISTS.title}</h1>
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
    </WorkspacePageHeader>
  );
  const ask =
    agent === null || canMake ? null : (
      <Button size="sm" variant="outline" onClick={() => agent.ask(KIN_LISTS.askMessage)}>
        <MessageSquareIcon />
        {KIN_LISTS.ask}
      </Button>
    );
  const make = (
    <KinListNewButton
      environmentId={props.environmentId}
      orgId={props.orgId}
      onMade={props.onOpenList}
    />
  );

  let body: ReactNode;
  if (state._tag === "loading") {
    body = (
      <div role="status" aria-label={gt`Loading lists`}>
        <KinWorkRowSkeletons />
      </div>
    );
  } else if (state._tag === "refused") {
    body = (
      <KinWorkNotice
        title={gt`Lists aren't open to you`}
        detail={gt`The owner or a co-owner decides who sees the company's lists.`}
      />
    );
  } else if (state._tag === "gone") {
    body = <KinWorkNotice {...KIN_OFFLINE_PAGE} />;
  } else if (state._tag === "failed") {
    body = (
      <KinLoadFailed what={KIN_LISTS.loadFailed} cause={state.cause} onRetry={lists.refresh} />
    );
  } else {
    const index = kinListsIndex(kinPlaceLists(state.value.lists));
    const wanted = text.trim().toLowerCase();
    const match = (row: KinListIndexRow) => row.name.toLowerCase().includes(wanted);
    const active = index.active.filter(match);
    const archived = index.archived.filter(match);
    if (index.active.length === 0 && index.archived.length === 0) {
      body = (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TableIcon />
            </EmptyMedia>
            <EmptyTitle>{KIN_LISTS.none.title}</EmptyTitle>
            <EmptyDescription>{KIN_LISTS.none.detail}</EmptyDescription>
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
      const rows = (shown: ReadonlyArray<KinListIndexRow>) => (
        <ul className="flex flex-col">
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
              aria-label={gt`Search lists`}
              placeholder={gt`Search lists`}
              value={text}
              onChange={(event) => setText(event.target.value)}
              className="min-w-0 flex-1 basis-48"
            />
            {ask}
            {make}
          </div>
          {active.length === 0 && archived.length === 0 ? (
            <p className="px-2 py-4 text-sm text-muted-foreground">
              <T>No list is called that.</T>
            </p>
          ) : (
            rows(active)
          )}
          {archived.length === 0 ? null : (
            <section className="mt-4">
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={showArchived || wanted !== ""}
                onClick={() => setShowArchived(!showArchived)}
              >
                <ChevronDownIcon
                  className={showArchived || wanted !== "" ? undefined : "-rotate-90"}
                />
                {KIN_LISTS.archived} · {archived.length}
              </Button>
              {showArchived || wanted !== "" ? rows(archived) : null}
            </section>
          )}
        </>
      );
    }
  }

  return (
    <>
      {header}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 p-4">{body}</div>
      </div>
    </>
  );
}
