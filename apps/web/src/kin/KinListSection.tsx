import { KIN_LIST_DEFAULT_FILTER } from "@t3tools/client-runtime/kin/kinLists";
import {
  KIN_WORK_LOAD_FAILED,
  kinWorkOffline,
  kinWorkOnlyOwner,
} from "@t3tools/client-runtime/kin/kinWork";
import type { KinListId, KinRecordKey } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useRef } from "react";
import { ArrowLeftIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { retryKinAccess } from "./kinClient";
import { KinWorkItemSheet } from "./KinWorkItemSheet";
import { KinWorkListPage } from "./KinWorkLists";
import { KinLoadFailed, KinWorkNotice, KinWorkRowSkeletons } from "./KinWorkParts";
import { useKinChatOpensIn } from "./useKinChatOpensIn";
import { kinListsOf, useKinLists } from "./useKinMoney";
import { useKinSectionOn } from "./useKinShell";
import {
  kinWorkLiveAtom,
  useKinWork,
  useKinWorkChanges,
  useKinWorkChoices,
  useKinWorkDirectory,
  type KinWorkTarget,
} from "./useKinWork";

/** Where a list section's page sends what it can't show itself. */
export interface KinListSectionGo {
  readonly onOpenKey: (key: KinRecordKey | null) => void;
  readonly onOpenClient: (key: KinRecordKey) => void;
  readonly onOpenProject: (key: KinRecordKey) => void;
  readonly onOpenDoc: (key: KinRecordKey) => void;
  /** The list is gone: to Lists, where the company's lists are. */
  readonly onGone: () => void;
}

/**
 * A company list shown as a section. The list's own rules decide who reads it, as under Lists.
 */
export function KinListSectionPage(
  props: KinWorkTarget &
    KinListSectionGo & {
      readonly list: KinListId;
      readonly openKey: KinRecordKey | null;
    },
) {
  const gt = useGT();
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const wide = useMediaQuery("lg");
  const beside = useKinChatOpensIn(target) === "side" && wide;
  const fullPage = props.openKey !== null && !beside;
  const close = () => props.onOpenKey(null);
  const previous = useRef(props.openKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Back or Escape returns keyboard focus to the row.
  useEffect(() => {
    const key = previous.current;
    previous.current = props.openKey;
    if (key && !props.openKey)
      document.querySelector<HTMLElement>(`[data-kin-row="${key}"]`)?.focus();
  }, [props.openKey]);
  const state = useKinWork(target);
  const ready = state._tag === "ready";
  const directory = useKinWorkDirectory(target, ready);
  const changes = useKinWorkChanges(target);
  const clientsOn = useKinSectionOn(props.environmentId, "clients");
  const choices = useKinWorkChoices(target, ready && clientsOn);
  const lists = useKinLists(target, { enabled: ready, archived: true });
  const name = kinListsOf(lists).find((def) => def.list === props.list)?.name ?? "List";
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
        <KinWorkNotice {...kinWorkOnlyOwner("lists")} />
      ) : state._tag === "offline" ? (
        <KinWorkNotice {...kinWorkOffline("lists")} />
      ) : state._tag === "failed" ? (
        <KinLoadFailed
          what={KIN_WORK_LOAD_FAILED}
          cause={null}
          onRetry={() => {
            retryKinAccess(props.environmentId);
            appAtomRegistry.refresh(kinWorkLiveAtom(target));
          }}
          className="mx-auto w-full max-w-5xl p-4"
        />
      ) : state._tag === "loading" ? (
        <div className="mx-auto w-full max-w-5xl p-4" role="status" aria-label={`Loading ${name}`}>
          <KinWorkRowSkeletons />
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
            <KinWorkListPage
              {...target}
              list={props.list}
              live={state.live}
              stale={state.stale}
              directory={directory}
              initial={KIN_LIST_DEFAULT_FILTER}
              openKey={props.openKey}
              onOpenKey={props.onOpenKey}
              onGone={props.onGone}
              titled
            />
          </div>
          {props.openKey === null ? null : (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <KinWorkItemSheet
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
