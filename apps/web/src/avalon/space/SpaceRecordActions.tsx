import { useAtomValue } from "@effect/atom-react";
import { avalonIsDealKey } from "@t3tools/client-runtime/avalon/avalonDeals";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { avalonInMoney, type AvalonListOpen } from "@t3tools/client-runtime/avalon/avalonMoney";
import { avalonSpaceBoundAction } from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import { avalonTasksNarrowedTo } from "@t3tools/client-runtime/avalon/avalonTasksList";
import {
  avalonWorkEntryKind,
  avalonWorkHostClients,
  avalonWorkHostEdits,
  type AvalonWorkDraft,
  type AvalonWorkFilter,
  type AvalonWorkRef,
} from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonRecordKey, AvalonSpaceRecordSlot } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { MenuItem } from "../../components/ui/menu";
import { avalonClient } from "../avalonClient";
import { openAvalonDoc } from "../AvalonFilePreview";
import { AvalonLazy } from "../AvalonLazy";
import { AvalonLoadingLine } from "../AvalonPageLine";
import { AvalonDealNewDialog, AvalonWorkNewDialog } from "../avalonPlacePanels";
import {
  AVALON_PLACE_PATH,
  AVALON_PROSPECTS_SPACE,
  AVALON_SPACE_DEAL_PAGE,
  AVALON_SPACE_PATH,
  avalonRecordPlace,
} from "../avalonPlaces";
import { AvalonWorkClientPage } from "../AvalonWorkClients";
import { AvalonWorkItemSheet } from "../AvalonWorkItemSheet";
import { AvalonWorkProjectPage } from "../AvalonWorkProjects";
import { useAvalonSeesClients } from "../useAvalonOwnerLevel";
import { useAvalonSectionOn } from "../useAvalonShell";
import {
  useAvalonWork,
  useAvalonWorkChanges,
  useAvalonWorkChoices,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "../useAvalonWork";
import type { Kit } from "./kit";
import { useRecordRemove } from "./RecordBlock";

/** Where the native pages send a person from a record, by the record, never to a fixed list. */
function useRecordGo(target: AvalonWorkTarget) {
  const navigate = useNavigate();
  const params = { environmentId: target.environmentId, orgId: target.orgId };
  const record = (kind: "task" | "client" | "project" | "entry", key: AvalonRecordKey) =>
    void navigate({
      ...avalonRecordPlace({ kind, key }),
      params,
      state: { avalonRecordPushed: true },
    });
  const narrowed = (space: "tasks" | "projects", state: Record<string, unknown>) =>
    void navigate({ to: AVALON_SPACE_PATH, params: { ...params, space }, state });
  const deal = (key: AvalonRecordKey) =>
    void navigate({
      to: AVALON_SPACE_PATH,
      params: { ...params, space: AVALON_PROSPECTS_SPACE },
      search: { page: AVALON_SPACE_DEAL_PAGE, open: key },
      state: { avalonRecordPushed: true },
    });
  return {
    // A task or any list's entry opens where its kind lives, as a link to it does.
    task: (key: AvalonRecordKey) =>
      avalonIsDealKey(key)
        ? deal(key)
        : record(avalonWorkEntryKind(key).place === "Money" ? "entry" : "task", key),
    deal,
    party: (key: AvalonRecordKey) => record("client", key),
    project: (key: AvalonRecordKey) => record("project", key),
    doc: (key: AvalonRecordKey) =>
      void openAvalonDoc(
        target,
        key,
        () => void navigate({ ...avalonRecordPlace({ kind: "doc", key }), params }),
      ),
    tasksOf: (narrow: AvalonWorkFilter) => narrowed("tasks", { avalonTasksNarrow: narrow }),
    projectsOf: (party: AvalonWorkRef) => narrowed("projects", { avalonProjectsParty: party }),
    list: (open: AvalonListOpen) =>
      void navigate({
        to: AVALON_PLACE_PATH[avalonInMoney({ list: open.list }) ? "money" : "tasks"],
        params,
        search: { list: open.list },
        state: { avalonMoneyList: open, avalonDepth: 1 },
      }),
  };
}

type Adding =
  | { readonly type: "task"; readonly draft: AvalonWorkDraft }
  | { readonly type: "deal"; readonly party: AvalonWorkRef }
  | null;

/**
 * A record page's own actions: the same governed task, entry, invoice, project or client panel
 * the record's home draws, on the record the reader opened. Who may do what is the panel's own.
 */
export function SpaceRecordActions(props: {
  readonly kit: Kit;
  readonly slot: AvalonSpaceRecordSlot;
}) {
  const { kit } = props;
  const bound = avalonSpaceBoundAction(props.kit, props.slot);
  if (!bound) return null;
  const { resolved, scope } = bound;
  return (
    <section
      className="flex min-w-0 flex-col max-sm:-mx-4"
      data-avalon-record-actions={resolved.slot}
    >
      <RecordPanel key={scope} kit={kit} slot={resolved.slot} recordKey={resolved.key} />
    </section>
  );
}

function RecordPanel(props: {
  readonly kit: Kit;
  readonly slot: AvalonSpaceRecordSlot;
  readonly recordKey: AvalonRecordKey;
}) {
  const { kit, slot, recordKey } = props;
  const { target } = kit;
  const { environmentId } = target;
  const go = useRecordGo(target);
  const state = useAvalonWork(target);
  const ready = state._tag === "ready";
  const summary = ready ? state.live.summary : null;
  const hostClients = avalonWorkHostClients(summary);
  const clientsOn = useAvalonSectionOn(environmentId, "clients");
  const dealsOn = useAvalonSectionOn(environmentId, "deals");
  const seesClients = useAvalonSeesClients(environmentId);
  const pickers = hostClients && clientsOn;
  const canAdd = useAtomValue(avalonClient.workCreate.permissionAtom(environmentId)) && ready;
  const canChangeTasks = useAtomValue(avalonClient.workUpdate.permissionAtom(environmentId));
  const mayChange = useAtomValue(avalonClient.spaceChange.permissionAtom(environmentId));
  const removal = useRecordRemove(
    kit,
    "clients",
    slot === "clientActions" && mayChange
      ? kit.view.opened?.find((one) => one.list === "clients" && one.row.key === recordKey)?.row
      : undefined,
  );
  const directory = useAvalonWorkDirectory(target, true);
  const changes = useAvalonWorkChanges(target);
  const [adding, setAdding] = useState<Adding>(null);
  const choices = useAvalonWorkChoices(target, ready && hostClients);
  const taskChoices = useAvalonWorkChoices(target, ready && hostClients && adding !== null, true);
  const close = kit.close ?? (() => {});
  const addTask = canAdd ? (draft: AvalonWorkDraft) => setAdding({ type: "task", draft }) : null;

  const panel =
    slot === "taskActions" || slot === "invoiceActions" || slot === "entryActions" ? (
      <AvalonWorkItemSheet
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
      <AvalonWorkProjectPage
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
          go.tasksOf(avalonTasksNarrowedTo({ party: null, project }, "waiting"))
        }
        onSeeTasks={(project, view) =>
          go.tasksOf(avalonTasksNarrowedTo({ party: null, project }, view))
        }
        onAddTask={addTask}
        onOpenList={go.list}
      />
    ) : (
      <AvalonWorkClientPage
        {...target}
        clientKey={recordKey}
        removeAction={
          removal ? (
            <MenuItem
              variant="destructive"
              disabled={removal.removing}
              onClick={() => void removal.remove()}
            >
              {kit.m(AVALON_SPACE_COPY.remove)}
            </MenuItem>
          ) : null
        }
        directory={directory}
        changes={changes}
        choices={choices}
        canChangeTasks={canChangeTasks && avalonWorkHostEdits(summary)}
        onOpenTask={go.task}
        onOpenClient={go.party}
        onOpenProject={go.project}
        onOpenDoc={go.doc}
        onSeeAllProjects={go.projectsOf}
        onSeeAll={(party) => go.tasksOf(avalonTasksNarrowedTo({ party, project: null }))}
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
      <AvalonLazy line fallback={<AvalonLoadingLine />} onDismiss={() => setAdding(null)}>
        {adding?.type === "task" ? (
          <AvalonWorkNewDialog
            {...target}
            directory={directory}
            choices={pickers ? taskChoices : null}
            start={adding.draft}
            // Added from the record, it shows on the record: the page stays put.
            onAdded={() => setAdding(null)}
            onClose={() => setAdding(null)}
          />
        ) : adding?.type === "deal" ? (
          <AvalonDealNewDialog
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
      </AvalonLazy>
    </>
  );
}
