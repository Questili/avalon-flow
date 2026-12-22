import { AVALON_LIST_DEFAULT_FILTER } from "@t3tools/client-runtime/avalon/avalonLists";
import {
  AVALON_WORK_LOAD_FAILED,
  avalonWorkOffline,
  avalonWorkOnlyOwner,
} from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonListId, AvalonRecordKey } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useRef } from "react";
import { ArrowLeftIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { retryAvalonAccess } from "./avalonClient";
import { AvalonWorkItemSheet } from "./AvalonWorkItemSheet";
import { AvalonWorkListPage } from "./AvalonWorkLists";
import { AvalonLoadFailed, AvalonWorkNotice, AvalonWorkRowSkeletons } from "./AvalonWorkParts";
import { useAvalonChatOpensIn } from "./useAvalonChatOpensIn";
import { avalonListsOf, useAvalonLists } from "./useAvalonMoney";
import { useAvalonSectionOn } from "./useAvalonShell";
import {
  avalonWorkLiveAtom,
  useAvalonWork,
  useAvalonWorkChanges,
  useAvalonWorkChoices,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./useAvalonWork";

/** Where a list section's page sends what it can't show itself. */
export interface AvalonListSectionGo {
  readonly onOpenKey: (key: AvalonRecordKey | null) => void;
  readonly onOpenClient: (key: AvalonRecordKey) => void;
  readonly onOpenProject: (key: AvalonRecordKey) => void;
  readonly onOpenDoc: (key: AvalonRecordKey) => void;
  /** The list is gone: to Lists, where the company's lists are. */
  readonly onGone: () => void;
}

/**
 * A company list shown as a section. The list's own rules decide who reads it, as under Lists.
 */
export function AvalonListSectionPage(
  props: AvalonWorkTarget &
    AvalonListSectionGo & {
      readonly list: AvalonListId;
      readonly openKey: AvalonRecordKey | null;
    },
) {
  const gt = useGT();
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const wide = useMediaQuery("lg");
  const beside = useAvalonChatOpensIn(target) === "side" && wide;
  const fullPage = props.openKey !== null && !beside;
  const close = () => props.onOpenKey(null);
  const previous = useRef(props.openKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Back or Escape returns keyboard focus to the row.
  useEffect(() => {
    const key = previous.current;
    previous.current = props.openKey;
    if (key && !props.openKey)
      document.querySelector<HTMLElement>(`[data-avalon-row="${key}"]`)?.focus();
  }, [props.openKey]);
  const state = useAvalonWork(target);
  const ready = state._tag === "ready";
  const directory = useAvalonWorkDirectory(target, ready);
  const changes = useAvalonWorkChanges(target);
  const clientsOn = useAvalonSectionOn(props.environmentId, "clients");
  const choices = useAvalonWorkChoices(target, ready && clientsOn);
  const lists = useAvalonLists(target, { enabled: ready, archived: true });
  const name = avalonListsOf(lists).find((def) => def.list === props.list)?.name ?? "List";
  return (
    <>
      <WorkspacePageHeader electron={hasDesktopWindowChrome}>
        {fullPage ? (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt`Back to ${{ place: name }}`}
            onClick={close}
          >
            <ArrowLeftIcon />
          </Button>
        ) : null}
        <WorkspaceBreadcrumb ariaLabel={name}>
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">{name}</h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
      </WorkspacePageHeader>
      {state._tag === "refused" ? (
        <AvalonWorkNotice {...avalonWorkOnlyOwner("lists")} />
      ) : state._tag === "offline" ? (
        <AvalonWorkNotice {...avalonWorkOffline("lists")} />
      ) : state._tag === "failed" ? (
        <AvalonLoadFailed
          what={AVALON_WORK_LOAD_FAILED}
          cause={null}
          onRetry={() => {
            retryAvalonAccess(props.environmentId);
            appAtomRegistry.refresh(avalonWorkLiveAtom(target));
          }}
          className="mx-auto w-full max-w-5xl p-4"
        />
      ) : state._tag === "loading" ? (
        <div className="mx-auto w-full max-w-5xl p-4" role="status" aria-label={`Loading ${name}`}>
          <AvalonWorkRowSkeletons />
        </div>
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1">
          {/* Keep the list mounted so returning restores its filters and scroll position. */}
          <div
            className={
              fullPage
                ? "hidden"
                : props.openKey === null
                  ? "flex min-h-0 min-w-0 flex-1 flex-col"
                  : "flex min-h-0 w-96 shrink-0 flex-col border-e border-border"
            }
          >
            <AvalonWorkListPage
              {...target}
              list={props.list}
              live={state.live}
              stale={state.stale}
              directory={directory}
              initial={AVALON_LIST_DEFAULT_FILTER}
              openKey={props.openKey}
              onOpenKey={props.onOpenKey}
              onGone={props.onGone}
              titled
            />
          </div>
          {props.openKey === null ? null : (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <AvalonWorkItemSheet
                key={props.openKey}
                {...target}
                itemKey={props.openKey}
                frame={beside ? "pane" : "page"}
                directory={directory}
                changes={changes}
                choices={clientsOn ? choices : null}
                onOpenKey={props.onOpenKey}
                onOpenClient={props.onOpenClient}
                onOpenProject={props.onOpenProject}
                onOpenDoc={props.onOpenDoc}
                onClose={close}
              />
            </div>
          )}
        </div>
      )}
    </>
  );
}
