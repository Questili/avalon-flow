import { useAtomValue } from "@effect/atom-react";
import { kinIsDealKey } from "@t3tools/client-runtime/kin/kinDeals";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import { kinInMoney, type KinListOpen } from "@t3tools/client-runtime/kin/kinMoney";
import { kinSpaceBoundAction } from "@t3tools/client-runtime/kin/kinSpaceRecordActions";
import { kinTasksNarrowedTo } from "@t3tools/client-runtime/kin/kinTasksList";
import {
  kinWorkEntryKind,
  kinWorkHostClients,
  kinWorkHostEdits,
  type KinWorkDraft,
  type KinWorkFilter,
  type KinWorkRef,
} from "@t3tools/client-runtime/kin/kinWork";
import type { KinRecordKey, KinSpaceRecordSlot } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { MenuItem } from "../../components/ui/menu";
import { kinClient } from "../kinClient";
import { openKinDoc } from "../KinFilePreview";
import { KinLazy } from "../KinLazy";
import { KinLoadingLine } from "../KinPageLine";
import { KinDealNewDialog, KinWorkNewDialog } from "../kinPlacePanels";
import {
  KIN_PLACE_PATH,
  KIN_PROSPECTS_SPACE,
  KIN_SPACE_DEAL_PAGE,
  KIN_SPACE_PATH,
  kinRecordPlace,
} from "../kinPlaces";
import { KinWorkClientPage } from "../KinWorkClients";
import { KinWorkItemSheet } from "../KinWorkItemSheet";
import { KinWorkProjectPage } from "../KinWorkProjects";
import { useKinSeesClients } from "../useKinOwnerLevel";
import { useKinSectionOn } from "../useKinShell";
import {
  useKinWork,
  useKinWorkChanges,
  useKinWorkChoices,
  useKinWorkDirectory,
  type KinWorkTarget,
} from "../useKinWork";
import type { Kit } from "./kit";
import { useRecordRemove } from "./RecordBlock";

/** Where the native pages send a person from a record, by the record, never to a fixed list. */
function useRecordGo(target: KinWorkTarget) {
  const navigate = useNavigate();
  const params = { environmentId: target.environmentId, orgId: target.orgId };
  const record = (kind: "task" | "client" | "project" | "entry", key: KinRecordKey) =>
    void navigate({
      ...kinRecordPlace({ kind, key }),
      params,
      state: { kinRecordPushed: true },
    });
  const narrowed = (space: "tasks" | "projects", state: Record<string, unknown>) =>
    void navigate({ to: KIN_SPACE_PATH, params: { ...params, space }, state });
  const deal = (key: KinRecordKey) =>
    void navigate({
      to: KIN_SPACE_PATH,
      params: { ...params, space: KIN_PROSPECTS_SPACE },
      search: { page: KIN_SPACE_DEAL_PAGE, open: key },
      state: { kinRecordPushed: true },
    });
  return {
    // A task or any list's entry opens where its kind lives, as a link to it does.
    task: (key: KinRecordKey) =>
      kinIsDealKey(key)
        ? deal(key)
        : record(kinWorkEntryKind(key).place === "Money" ? "entry" : "task", key),
    deal,
    party: (key: KinRecordKey) => record("client", key),
    project: (key: KinRecordKey) => record("project", key),
    doc: (key: KinRecordKey) =>
      void openKinDoc(
        target,
        key,
        () => void navigate({ ...kinRecordPlace({ kind: "doc", key }), params }),
      ),
    tasksOf: (narrow: KinWorkFilter) => narrowed("tasks", { kinTasksNarrow: narrow }),
    projectsOf: (party: KinWorkRef) => narrowed("projects", { kinProjectsParty: party }),
    list: (open: KinListOpen) =>
      void navigate({
        to: KIN_PLACE_PATH[kinInMoney({ list: open.list }) ? "money" : "tasks"],
        params,
        search: { list: open.list },
        state: { kinMoneyList: open, kinDepth: 1 },
      }),
  };
}

type Adding =
  | { readonly type: "task"; readonly draft: KinWorkDraft }
  | { readonly type: "deal"; readonly party: KinWorkRef }
  | null;

/**
 * A record page's own actions: the same governed task, entry, invoice, project or client panel
 * the record's home draws, on the record the reader opened. Who may do what is the panel's own.
 */
export function SpaceRecordActions(props: {
  readonly kit: Kit;
  readonly slot: KinSpaceRecordSlot;
}) {
  const { kit } = props;
  const bound = kinSpaceBoundAction(props.kit, props.slot);
  if (!bound) return null;
  const { resolved, scope } = bound;
  return (
    <section className="flex min-w-0 flex-col max-sm:-mx-4" data-kin-record-actions={resolved.slot}>
      <RecordPanel key={scope} kit={kit} slot={resolved.slot} recordKey={resolved.key} />
    </section>
  );
}

function RecordPanel(props: {
  readonly kit: Kit;
  readonly slot: KinSpaceRecordSlot;
  readonly recordKey: KinRecordKey;
}) {
  const { kit, slot, recordKey } = props;
  const { target } = kit;
  const { environmentId } = target;
  const go = useRecordGo(target);
  const state = useKinWork(target);
  const ready = state._tag === "ready";
  const summary = ready ? state.live.summary : null;
  const hostClients = kinWorkHostClients(summary);
  const clientsOn = useKinSectionOn(environmentId, "clients");
  const dealsOn = useKinSectionOn(environmentId, "deals");
  const seesClients = useKinSeesClients(environmentId);
  const pickers = hostClients && clientsOn;
  const canAdd = useAtomValue(kinClient.workCreate.permissionAtom(environmentId)) && ready;
  const canChangeTasks = useAtomValue(kinClient.workUpdate.permissionAtom(environmentId));
  const mayChange = useAtomValue(kinClient.spaceChange.permissionAtom(environmentId));
  const removal = useRecordRemove(
    kit,
    "clients",
    slot === "clientActions" && mayChange
      ? kit.view.opened?.find((one) => one.list === "clients" && one.row.key === recordKey)?.row
      : undefined,
  );
  const directory = useKinWorkDirectory(target, true);
  const changes = useKinWorkChanges(target);
  const [adding, setAdding] = useState<Adding>(null);
  const choices = useKinWorkChoices(target, ready && hostClients);
  const taskChoices = useKinWorkChoices(target, ready && hostClients && adding !== null, true);
  const close = kit.close ?? (() => {});
  const addTask = canAdd ? (draft: KinWorkDraft) => setAdding({ type: "task", draft }) : null;

  const panel =
    slot === "taskActions" || slot === "invoiceActions" || slot === "entryActions" ? (
      <KinWorkItemSheet
        {...target}
        itemKey={recordKey}
        // The record page's own title row carries the close.
        frame="page"
        directory={directory}
        changes={changes}
        choices={pickers ? choices : null}
        onOpenKey={go.task}
        onOpenClient={go.party}
        onOpenProject={go.project}
        onOpenDoc={go.doc}
        onClose={close}
      />
    ) : !ready || !hostClients ? null : slot === "projectActions" ? (
      <KinWorkProjectPage
        {...target}
        projectKey={recordKey}
        live={state.live}
        stale={state.stale}
        directory={directory}
        changes={changes}
        choices={choices}
        openKey={null}
        onOpenTask={go.task}
        onOpenClient={go.party}
        onOpenProject={go.project}
        onOpenDoc={go.doc}
        onSeeWaiting={(project) =>
          go.tasksOf(kinTasksNarrowedTo({ party: null, project }, "waiting"))
        }
        onSeeTasks={(project, view) =>
          go.tasksOf(kinTasksNarrowedTo({ party: null, project }, view))
        }
        onAddTask={addTask}
        onOpenList={go.list}
      />
    ) : (
      <KinWorkClientPage
        {...target}
        clientKey={recordKey}
        removeAction={
          removal ? (
            <MenuItem
              variant="destructive"
              disabled={removal.removing}
              onClick={() => void removal.remove()}
            >
              {kit.m(KIN_SPACE_COPY.remove)}
            </MenuItem>
          ) : null
        }
        directory={directory}
        changes={changes}
        choices={choices}
        canChangeTasks={canChangeTasks && kinWorkHostEdits(summary)}
        onOpenTask={go.task}
        onOpenClient={go.party}
        onOpenProject={go.project}
        onOpenDoc={go.doc}
        onSeeAllProjects={go.projectsOf}
        onSeeAll={(party) => go.tasksOf(kinTasksNarrowedTo({ party, project: null }))}
        onAddTask={addTask}
        onOpenList={go.list}
        onNewDeal={
          pickers && seesClients && dealsOn ? (party) => setAdding({ type: "deal", party }) : null
        }
      />
    );

  return (
    <>
      {panel}
      <KinLazy line fallback={<KinLoadingLine />} onDismiss={() => setAdding(null)}>
        {adding?.type === "task" ? (
          <KinWorkNewDialog
            {...target}
            directory={directory}
            choices={pickers ? taskChoices : null}
            start={adding.draft}
            // Added from the record, it shows on the record: the page stays put.
            onAdded={() => setAdding(null)}
            onClose={() => setAdding(null)}
          />
        ) : adding?.type === "deal" ? (
          <KinDealNewDialog
            {...target}
            party={adding.party}
            choices={choices}
            directory={directory}
            onAdded={(deal) => {
              setAdding(null);
              go.deal(deal);
            }}
            onClose={() => setAdding(null)}
          />
        ) : null}
      </KinLazy>
    </>
  );
}
