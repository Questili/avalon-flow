import { useAtomValue } from "@effect/atom-react";
import { KIN_DEALS } from "@t3tools/client-runtime/kin/kinDeals";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { KIN_IMPORT } from "@t3tools/client-runtime/kin/kinImport";
import { kinPlaceInPlace } from "@t3tools/client-runtime/kin/kinNavigation";
import { kinSectionNamed, kinSectionOffNotice } from "@t3tools/client-runtime/kin/kinShell";
import { kinSpaceCommandParty } from "@t3tools/client-runtime/kin/kinSpaceRecordActions";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import {
  KIN_WORK_NEW,
  kinWorkDraftFor,
  kinWorkHostClients,
} from "@t3tools/client-runtime/kin/kinWork";
import { KIN_CLIENTS, KIN_PROJECTS } from "@t3tools/client-runtime/kin/kinWorkClients";
import { KIN_WORK_FORM_COPY } from "@t3tools/client-runtime/kin/kinWorkForms";
import { KIN_SPACE_COMMANDS, type KinSpaceCommand, type KinSpaceSlot } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { PlusIcon, UploadIcon, XIcon, type LucideIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { kinClient } from "../kinClient";
import { kinLazy, KinLazy } from "../KinLazy";
import { KinLoadingLine } from "../KinPageLine";
import {
  KinClientDialog,
  KinImportView,
  KinProjectDialog,
  KinWorkNewDialog,
} from "../kinPlacePanels";
import { KIN_PROSPECTS_SPACE, KIN_SPACE_DEAL_PAGE, KIN_SPACE_PATH } from "../kinPlaces";
import { KinWorkRowSkeletons } from "../KinWorkParts";
import { useKinHostAt } from "../useKinHost";
import { useKinOpensClients, useKinOwnerLevel, useKinSeesClients } from "../useKinOwnerLevel";
import { useKinDestinations } from "../useKinPlaces";
import { useKinSectionOn, useKinShell } from "../useKinShell";
import {
  useKinWork,
  useKinWorkChoices,
  useKinWorkDirectory,
  type KinWorkTarget,
} from "../useKinWork";
import { ClientsExport } from "./ClientsExport";
import type { Kit } from "./kit";
import { useSpaceAdd, useSpaceAddsLifted } from "./SpaceAdds";
import { dealPageOf, SpaceNewDeal } from "./SpaceDeal";
import { SpaceSurface } from "./surfaces";
import { WORK_HOME_PAGE } from "./WorkHome";

const SpaceMoneyCommand = kinLazy(() =>
  import("./SpaceMoneyCommand").then(({ SpaceMoneyCommand }) => ({ default: SpaceMoneyCommand })),
);
const SpaceMoneyForm = kinLazy(() =>
  import("./SpaceMoneyCommand").then(({ SpaceMoneyForm }) => ({ default: SpaceMoneyForm })),
);

const MONEY_COMMANDS = [
  "newInvoice",
  "newExpense",
  "newReceipt",
  "addBills",
  "exchangeRates",
  "moneyDates",
  "moneySubscriptions",
  "moneyBills",
  "moneyMonth",
  "moneyOutlook",
  "moneyReports",
  "moneyInvoices",
  "moneyQuotes",
  "moneyGoals",
] as const satisfies ReadonlyArray<KinSpaceCommand>;
export type SpaceMoneyCommandName = (typeof MONEY_COMMANDS)[number];
const isMoney = (command: KinSpaceCommand): command is SpaceMoneyCommandName =>
  (MONEY_COMMANDS as ReadonlyArray<string>).includes(command);

/**
 * One control a person's own screen offers, placed by a layout: the same button opening the same
 * form, shown only to whoever that screen shows it to. Opening it never submits anything, and a
 * saved record opens in this Space where it can.
 */
export function SpaceCommand(props: {
  readonly block: KinSpaceSlot;
  readonly kit: Kit;
  readonly command: KinSpaceCommand;
}) {
  const { kit, command } = props;
  return (
    <section
      className="flex min-w-0 flex-wrap items-center gap-2 empty:hidden has-[[data-kin-command-panel]]:basis-full"
      data-kin-block={props.block.id}
      data-kin-command={command}
    >
      {isMoney(command) ? (
        <KinLazy fallback={null}>
          <SpaceMoneyCommand kit={kit} command={command} />
        </KinLazy>
      ) : command === "newTask" ? (
        <NewTask kit={kit} block={props.block} />
      ) : command === "newProject" ? (
        <NewProject kit={kit} block={props.block} />
      ) : command === "newDeal" ? (
        <NewDeal kit={kit} />
      ) : command === "importClients" ? (
        <ImportClients kit={kit} />
      ) : command === "exportClients" ? (
        <ExportClients kit={kit} />
      ) : (
        <NewClient kit={kit} start={command === "newClient" ? "client" : "prospect"} />
      )}
    </section>
  );
}

/**
 * A command's button. On a Space's home the header's add button carries it instead; elsewhere it
 * is outlined, so the page's own main action stays the one filled button.
 */
export function SpaceCommandButton(props: {
  readonly label: string;
  readonly icon?: LucideIcon;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  /** The command, so the same form placed twice is offered once. */
  readonly same: string;
}) {
  const Icon = props.icon ?? PlusIcon;
  const lifted = useSpaceAdd({
    label: props.label,
    icon: props.icon,
    disabled: props.disabled,
    run: props.onClick,
    same: props.same,
  });
  if (lifted) return null;
  return (
    <Button size="sm" variant="outline" disabled={props.disabled} onClick={props.onClick}>
      <Icon />
      {props.label}
    </Button>
  );
}

/** Nothing can be saved without the host, so a command waits greyed, as the homes' Add does. */
export function useSpaceCommandConnected(target: KinWorkTarget) {
  return kinHostLink(useKinHostAt(target.environmentId)) === "connected";
}

/** Work's stream as the homes gate on it: answered, and whether the host keeps clients. */
function useWorkGate(target: KinWorkTarget) {
  const state = useKinWork(target);
  const ready = state._tag === "ready";
  const hostClients = kinWorkHostClients(ready ? state.live.summary : null);
  const clientsOn = useKinSectionOn(target.environmentId, "clients");
  return { ready, hostClients, pickers: hostClients && clientsOn };
}

/** Whether Clients' own screen would offer its adds: the same refusals ClientsHome draws. */
function useClientsGate(target: KinWorkTarget) {
  const work = useWorkGate(target);
  const { environmentId } = target;
  const { destinations, known } = useKinDestinations(target);
  const shell = useKinShell(environmentId);
  const ownerLevel = useKinOwnerLevel(environmentId);
  const seesClients = useKinSeesClients(environmentId);
  const placeRefused =
    kinPlaceInPlace({ held: "clients", tabs: destinations, known }) === "refused";
  const open =
    work.ready &&
    work.pickers &&
    seesClients &&
    !placeRefused &&
    kinSectionOffNotice(shell, "clients", ownerLevel) === null;
  return { ...work, open, ownerLevel, seesClients, shell };
}

/**
 * The form an address asks a composed Space for (⌘N, the palette, an old Tasks or Money address):
 * the one its command opens, behind the same gate, drawn once whatever the layout holds. Closing
 * it leaves the address; a saved record takes its place there, so Back never reopens it.
 */
export function SpaceFormIntent(props: {
  readonly kit: Kit;
  readonly form: "new" | "invoice" | "expense";
  readonly onClose: () => void;
}) {
  const { kit, form, onClose } = props;
  return form === "new" ? (
    <NewTaskForm kit={kit} onClose={onClose} onSaved={() => {}} />
  ) : (
    <KinLazy fallback={null}>
      <SpaceMoneyForm kit={kit} form={form} onClose={onClose} />
    </KinLazy>
  );
}

function useCanAddTask(target: KinWorkTarget) {
  const { ready } = useWorkGate(target);
  return useAtomValue(kinClient.workCreate.permissionAtom(target.environmentId)) && ready;
}

function NewTask(props: { readonly kit: Kit; readonly block: KinSpaceSlot }) {
  const { kit } = props;
  const [open, setOpen] = useState(false);
  const connected = useSpaceCommandConnected(kit.target);
  if (!useCanAddTask(kit.target)) return null;
  const close = () => setOpen(false);
  return (
    <>
      <SpaceCommandButton
        label={KIN_WORK_NEW}
        same="newTask"
        disabled={!connected}
        onClick={() => setOpen(true)}
      />
      {open ? <NewTaskForm kit={kit} block={props.block} onClose={close} onSaved={close} /> : null}
    </>
  );
}

/** A shortcut starts blank; a command on a client record starts with that client. */
function NewTaskForm(props: {
  readonly block?: KinSpaceSlot;
  readonly kit: Kit;
  readonly onClose: () => void;
  /** Before the saved task opens, which takes an address's form out by itself. */
  readonly onSaved: () => void;
}) {
  const { kit } = props;
  const { target } = kit;
  const connected = useSpaceCommandConnected(target);
  const { hostClients, pickers } = useWorkGate(target);
  const seesClients = useKinSeesClients(target.environmentId);
  const canAdd = useCanAddTask(target);
  const directory = useKinWorkDirectory(target, true);
  const choices = useKinWorkChoices(target, hostClients, true);
  return (
    <KinLazy line fallback={<KinLoadingLine />} onDismiss={props.onClose}>
      {canAdd && connected ? (
        <KinWorkNewDialog
          {...target}
          directory={directory}
          choices={pickers ? choices : null}
          start={kinWorkDraftFor({
            party: kinSpaceCommandParty(kit, props.block, pickers && seesClients),
          })}
          onAdded={(key) => {
            props.onSaved();
            kit.open(WORK_HOME_PAGE.tasks, key);
          }}
          onClose={props.onClose}
        />
      ) : null}
    </KinLazy>
  );
}

function NewProject(props: { readonly kit: Kit; readonly block: KinSpaceSlot }) {
  const { kit } = props;
  const { target } = kit;
  const { environmentId } = target;
  const [open, setOpen] = useState(false);
  const connected = useSpaceCommandConnected(target);
  const { ready, hostClients, pickers } = useWorkGate(target);
  const opensClients = useKinOpensClients(environmentId);
  const seesClients = useKinSeesClients(environmentId);
  const canAdd =
    useAtomValue(kinClient.workProjectCreate.permissionAtom(environmentId)) &&
    ready &&
    pickers &&
    opensClients;
  const directory = useKinWorkDirectory(target, open);
  const choices = useKinWorkChoices(target, open && hostClients);
  if (!canAdd) return null;
  const opened = (key: Parameters<Kit["open"]>[1]) => {
    setOpen(false);
    kit.open(WORK_HOME_PAGE.projects, key);
  };
  return (
    <>
      <SpaceCommandButton
        label={KIN_PROJECTS.add}
        same="newProject"
        disabled={!connected}
        onClick={() => setOpen(true)}
      />
      <KinLazy line fallback={<KinLoadingLine />} onDismiss={() => setOpen(false)}>
        {open ? (
          <KinProjectDialog
            {...target}
            editing={null}
            party={kinSpaceCommandParty(kit, props.block, pickers && seesClients)}
            choices={choices}
            directory={directory}
            onSaved={opened}
            onOpenExisting={opened}
            onClose={() => setOpen(false)}
          />
        ) : null}
      </KinLazy>
    </>
  );
}

/** A client, or a prospect: Clients' own Add, where a teammate's add is always a prospect. */
function NewClient(props: { readonly kit: Kit; readonly start: "client" | "prospect" }) {
  const { kit, start } = props;
  const { target } = kit;
  const [open, setOpen] = useState(false);
  const connected = useSpaceCommandConnected(target);
  const gate = useClientsGate(target);
  const permitted = useAtomValue(kinClient.workClientCreate.permissionAtom(target.environmentId));
  const named = (text: string) => kinSectionNamed(gate.shell, text);
  const canAdd = gate.open && permitted && (start === "prospect" || gate.ownerLevel);
  if (!canAdd) return null;
  const label =
    start === "client"
      ? named(KIN_CLIENTS.add)
      : gate.ownerLevel
        ? KIN_WORK_FORM_COPY.party.prospectTitle
        : named(KIN_CLIENTS.addProspect);
  const opened = (key: Parameters<Kit["open"]>[1]) => {
    setOpen(false);
    kit.open("client", key);
  };
  return (
    <>
      <SpaceCommandButton
        label={label}
        same={start === "client" ? "newClient" : "newProspect"}
        disabled={!connected}
        onClick={() => setOpen(true)}
      />
      <KinLazy line fallback={<KinLoadingLine />} onDismiss={() => setOpen(false)}>
        {open ? (
          <KinClientDialog
            {...target}
            editing={null}
            start={start}
            onSaved={opened}
            onOpenExisting={opened}
            onClose={() => setOpen(false)}
          />
        ) : null}
      </KinLazy>
    </>
  );
}

function NewDeal(props: { readonly kit: Kit }) {
  const { kit } = props;
  const { target } = kit;
  const gate = useClientsGate(target);
  const dealsOn = useKinSectionOn(target.environmentId, "deals");
  const connected = useSpaceCommandConnected(target);
  const canDeal = useAtomValue(kinClient.workDealCreate.permissionAtom(target.environmentId));
  if (!gate.open || !dealsOn || !canDeal) return null;
  return (
    <SpaceNewDeal
      kit={kit}
      label={KIN_DEALS.newDeal}
      disabled={!connected}
      primary={false}
      // A deal opens over any Space, so one with no deal page of its own still shows it.
      opens={dealPageOf(kit.view.body) ?? KIN_SPACE_DEAL_PAGE}
    />
  );
}

/** Clients' import, drawn in the command's place while it runs; closing it leaves it, as Back does. */
function ImportClients(props: { readonly kit: Kit }) {
  const { kit } = props;
  const { target } = kit;
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const connected = useSpaceCommandConnected(target);
  const gate = useClientsGate(target);
  const dealsOn = useKinSectionOn(target.environmentId, "deals");
  const directory = useKinWorkDirectory(target, open);
  const canImport = useAtomValue(kinClient.importApply.permissionAtom(target.environmentId));
  const { lifted } = useSpaceAddsLifted();
  if (!gate.open || !gate.ownerLevel || !canImport) return null;
  if (!open)
    return (
      <SpaceCommandButton
        label={KIN_IMPORT.entry}
        same="importClients"
        icon={UploadIcon}
        disabled={!connected}
        onClick={() => setOpen(true)}
      />
    );
  return (
    <SpaceSurface
      className="flex w-full min-w-0 flex-col overflow-hidden"
      data-kin-command-panel=""
      // Opened from the header's add button, it is drawn where the layout puts the command.
      ref={lifted ? (node) => node?.scrollIntoView({ block: "nearest" }) : undefined}
      role="region"
      aria-label={KIN_IMPORT.entry}
    >
      <div className="flex items-center gap-2 px-4 pt-3">
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{KIN_IMPORT.entry}</h3>
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={kit.m(KIN_SPACE_COPY.close)}
          onClick={() => setOpen(false)}
        >
          <XIcon />
        </Button>
      </div>
      <KinLazy fallback={<KinWorkRowSkeletons />} onDismiss={() => setOpen(false)}>
        <KinImportView
          {...target}
          directory={directory.names}
          onOpenDeals={
            gate.seesClients && dealsOn
              ? () =>
                  void navigate({
                    to: KIN_SPACE_PATH,
                    params: { ...target, space: KIN_PROSPECTS_SPACE },
                  })
              : null
          }
        />
      </KinLazy>
    </SpaceSurface>
  );
}

/** Clients' Export where a layout puts it, for whoever Clients' home offers it to; one per header. */
function ExportClients(props: { readonly kit: Kit }) {
  const { target } = props.kit;
  const connected = useSpaceCommandConnected(target);
  const gate = useClientsGate(target);
  const allowed = gate.open && gate.ownerLevel;
  const directory = useKinWorkDirectory(target, allowed);
  if (!allowed) return null;
  return (
    <ClientsExport
      target={target}
      me={directory.names.me}
      label={KIN_SPACE_COMMANDS.exportClients}
      disabled={!connected}
    />
  );
}
