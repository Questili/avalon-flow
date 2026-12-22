import { useAtomValue } from "@effect/atom-react";
import { AVALON_DEALS } from "@t3tools/client-runtime/avalon/avalonDeals";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_IMPORT } from "@t3tools/client-runtime/avalon/avalonImport";
import { avalonPlaceInPlace } from "@t3tools/client-runtime/avalon/avalonNavigation";
import {
  avalonSectionNamed,
  avalonSectionOffNotice,
} from "@t3tools/client-runtime/avalon/avalonShell";
import { avalonSpaceCommandParty } from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  AVALON_WORK_NEW,
  avalonWorkDraftFor,
  avalonWorkHostClients,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { AVALON_CLIENTS, AVALON_PROJECTS } from "@t3tools/client-runtime/avalon/avalonWorkClients";
import { AVALON_WORK_FORM_COPY } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonSpaceCommand, AvalonSpaceSlot } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { PlusIcon, UploadIcon, XIcon, type LucideIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { avalonClient } from "../avalonClient";
import { avalonLazy, AvalonLazy } from "../AvalonLazy";
import { AvalonLoadingLine } from "../AvalonPageLine";
import {
  AvalonClientDialog,
  AvalonImportView,
  AvalonProjectDialog,
  AvalonWorkNewDialog,
} from "../avalonPlacePanels";
import { AVALON_PROSPECTS_SPACE, AVALON_SPACE_DEAL_PAGE, AVALON_SPACE_PATH } from "../avalonPlaces";
import { AvalonWorkRowSkeletons } from "../AvalonWorkParts";
import { useAvalonHostAt } from "../useAvalonHost";
import {
  useAvalonOpensClients,
  useAvalonOwnerLevel,
  useAvalonSeesClients,
} from "../useAvalonOwnerLevel";
import { useAvalonDestinations } from "../useAvalonPlaces";
import { useAvalonSectionOn, useAvalonShell } from "../useAvalonShell";
import {
  useAvalonWork,
  useAvalonWorkChoices,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "../useAvalonWork";
import type { Kit } from "./kit";
import { useSpaceAdd, useSpaceAddsLifted } from "./SpaceAdds";
import { dealPageOf, SpaceNewDeal } from "./SpaceDeal";
import { SpaceSurface } from "./surfaces";
import { WORK_HOME_PAGE } from "./WorkHome";

const SpaceMoneyCommand = avalonLazy(() =>
  import("./SpaceMoneyCommand").then(({ SpaceMoneyCommand }) => ({ default: SpaceMoneyCommand })),
);
const SpaceMoneyForm = avalonLazy(() =>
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
] as const satisfies ReadonlyArray<AvalonSpaceCommand>;
export type SpaceMoneyCommandName = (typeof MONEY_COMMANDS)[number];
const isMoney = (command: AvalonSpaceCommand): command is SpaceMoneyCommandName =>
  (MONEY_COMMANDS as ReadonlyArray<string>).includes(command);

/**
 * One control a person's own screen offers, placed by a layout: the same button opening the same
 * form, shown only to whoever that screen shows it to. Opening it never submits anything, and a
 * saved record opens in this Space where it can.
 */
export function SpaceCommand(props: {
  readonly block: AvalonSpaceSlot;
  readonly kit: Kit;
  readonly command: AvalonSpaceCommand;
}) {
  const { kit, command } = props;
  return (
    <section
      className="flex min-w-0 flex-wrap items-center gap-2 empty:hidden has-[[data-avalon-command-panel]]:basis-full"
      data-avalon-block={props.block.id}
      data-avalon-command={command}
    >
      {isMoney(command) ? (
        <AvalonLazy fallback={null}>
          <SpaceMoneyCommand kit={kit} command={command} />
        </AvalonLazy>
      ) : command === "newTask" ? (
        <NewTask kit={kit} block={props.block} />
      ) : command === "newProject" ? (
        <NewProject kit={kit} block={props.block} />
      ) : command === "newDeal" ? (
        <NewDeal kit={kit} />
      ) : command === "importClients" ? (
        <ImportClients kit={kit} />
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
export function useSpaceCommandConnected(target: AvalonWorkTarget) {
  return avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
}

/** Work's stream as the homes gate on it: answered, and whether the host keeps clients. */
function useWorkGate(target: AvalonWorkTarget) {
  const state = useAvalonWork(target);
  const ready = state._tag === "ready";
  const hostClients = avalonWorkHostClients(ready ? state.live.summary : null);
  const clientsOn = useAvalonSectionOn(target.environmentId, "clients");
  return { ready, hostClients, pickers: hostClients && clientsOn };
}

/** Whether Clients' own screen would offer its adds: the same refusals ClientsHome draws. */
function useClientsGate(target: AvalonWorkTarget) {
  const work = useWorkGate(target);
  const { environmentId } = target;
  const { destinations, known } = useAvalonDestinations(target);
  const shell = useAvalonShell(environmentId);
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const seesClients = useAvalonSeesClients(environmentId);
  const placeRefused =
    avalonPlaceInPlace({ held: "clients", tabs: destinations, known }) === "refused";
  const open =
    work.ready &&
    work.pickers &&
    seesClients &&
    !placeRefused &&
    avalonSectionOffNotice(shell, "clients", ownerLevel) === null;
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
    <AvalonLazy fallback={null}>
      <SpaceMoneyForm kit={kit} form={form} onClose={onClose} />
    </AvalonLazy>
  );
}

function useCanAddTask(target: AvalonWorkTarget) {
  const { ready } = useWorkGate(target);
  return useAtomValue(avalonClient.workCreate.permissionAtom(target.environmentId)) && ready;
}

function NewTask(props: { readonly kit: Kit; readonly block: AvalonSpaceSlot }) {
  const { kit } = props;
  const [open, setOpen] = useState(false);
  const connected = useSpaceCommandConnected(kit.target);
  if (!useCanAddTask(kit.target)) return null;
  const close = () => setOpen(false);
  return (
    <>
      <SpaceCommandButton
        label={AVALON_WORK_NEW}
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
  readonly block?: AvalonSpaceSlot;
  readonly kit: Kit;
  readonly onClose: () => void;
  /** Before the saved task opens, which takes an address's form out by itself. */
  readonly onSaved: () => void;
}) {
  const { kit } = props;
  const { target } = kit;
  const connected = useSpaceCommandConnected(target);
  const { hostClients, pickers } = useWorkGate(target);
  const seesClients = useAvalonSeesClients(target.environmentId);
  const canAdd = useCanAddTask(target);
  const directory = useAvalonWorkDirectory(target, true);
  const choices = useAvalonWorkChoices(target, hostClients, true);
  return (
    <AvalonLazy line fallback={<AvalonLoadingLine />} onDismiss={props.onClose}>
      {canAdd && connected ? (
        <AvalonWorkNewDialog
          {...target}
          directory={directory}
          choices={pickers ? choices : null}
          start={avalonWorkDraftFor({
            party: avalonSpaceCommandParty(kit, props.block, pickers && seesClients),
          })}
          onAdded={(key) => {
            props.onSaved();
            kit.open(WORK_HOME_PAGE.tasks, key);
          }}
          onClose={props.onClose}
        />
      ) : null}
    </AvalonLazy>
  );
}

function NewProject(props: { readonly kit: Kit; readonly block: AvalonSpaceSlot }) {
  const { kit } = props;
  const { target } = kit;
  const { environmentId } = target;
  const [open, setOpen] = useState(false);
  const connected = useSpaceCommandConnected(target);
  const { ready, hostClients, pickers } = useWorkGate(target);
  const opensClients = useAvalonOpensClients(environmentId);
  const seesClients = useAvalonSeesClients(environmentId);
  const canAdd =
    useAtomValue(avalonClient.workProjectCreate.permissionAtom(environmentId)) &&
    ready &&
    pickers &&
    opensClients;
  const directory = useAvalonWorkDirectory(target, open);
  const choices = useAvalonWorkChoices(target, open && hostClients);
  if (!canAdd) return null;
  const opened = (key: Parameters<Kit["open"]>[1]) => {
    setOpen(false);
    kit.open(WORK_HOME_PAGE.projects, key);
  };
  return (
    <>
      <SpaceCommandButton
        label={AVALON_PROJECTS.add}
        same="newProject"
        disabled={!connected}
        onClick={() => setOpen(true)}
      />
      <AvalonLazy line fallback={<AvalonLoadingLine />} onDismiss={() => setOpen(false)}>
        {open ? (
          <AvalonProjectDialog
            {...target}
            editing={null}
            party={avalonSpaceCommandParty(kit, props.block, pickers && seesClients)}
            choices={choices}
            directory={directory}
            onSaved={opened}
            onOpenExisting={opened}
            onClose={() => setOpen(false)}
          />
        ) : null}
      </AvalonLazy>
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
  const permitted = useAtomValue(
    avalonClient.workClientCreate.permissionAtom(target.environmentId),
  );
  const named = (text: string) => avalonSectionNamed(gate.shell, text);
  const canAdd = gate.open && permitted && (start === "prospect" || gate.ownerLevel);
  if (!canAdd) return null;
  const label =
    start === "client"
      ? named(AVALON_CLIENTS.add)
      : gate.ownerLevel
        ? AVALON_WORK_FORM_COPY.party.prospectTitle
        : named(AVALON_CLIENTS.addProspect);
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
      <AvalonLazy line fallback={<AvalonLoadingLine />} onDismiss={() => setOpen(false)}>
        {open ? (
          <AvalonClientDialog
            {...target}
            editing={null}
            start={start}
            onSaved={opened}
            onOpenExisting={opened}
            onClose={() => setOpen(false)}
          />
        ) : null}
      </AvalonLazy>
    </>
  );
}

function NewDeal(props: { readonly kit: Kit }) {
  const { kit } = props;
  const { target } = kit;
  const gate = useClientsGate(target);
  const dealsOn = useAvalonSectionOn(target.environmentId, "deals");
  const connected = useSpaceCommandConnected(target);
  const canDeal = useAtomValue(avalonClient.workDealCreate.permissionAtom(target.environmentId));
  if (!gate.open || !dealsOn || !canDeal) return null;
  return (
    <SpaceNewDeal
      kit={kit}
      label={AVALON_DEALS.newDeal}
      disabled={!connected}
      primary={false}
      // A deal opens over any Space, so one with no deal page of its own still shows it.
      opens={dealPageOf(kit.view.body) ?? AVALON_SPACE_DEAL_PAGE}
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
  const dealsOn = useAvalonSectionOn(target.environmentId, "deals");
  const directory = useAvalonWorkDirectory(target, open);
  const canImport = useAtomValue(avalonClient.importApply.permissionAtom(target.environmentId));
  const { lifted } = useSpaceAddsLifted();
  if (!gate.open || !gate.ownerLevel || !canImport) return null;
  if (!open)
    return (
      <SpaceCommandButton
        label={AVALON_IMPORT.entry}
        same="importClients"
        icon={UploadIcon}
        disabled={!connected}
        onClick={() => setOpen(true)}
      />
    );
  return (
    <SpaceSurface
      className="flex w-full min-w-0 flex-col overflow-hidden"
      data-avalon-command-panel=""
      // Opened from the header's add button, it is drawn where the layout puts the command.
      ref={lifted ? (node) => node?.scrollIntoView({ block: "nearest" }) : undefined}
      role="region"
      aria-label={AVALON_IMPORT.entry}
    >
      <div className="flex items-center gap-2 px-4 pt-3">
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{AVALON_IMPORT.entry}</h3>
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={kit.m(AVALON_SPACE_COPY.close)}
          onClick={() => setOpen(false)}
        >
          <XIcon />
        </Button>
      </div>
      <AvalonLazy fallback={<AvalonWorkRowSkeletons />} onDismiss={() => setOpen(false)}>
        <AvalonImportView
          {...target}
          directory={directory.names}
          onOpenDeals={
            gate.seesClients && dealsOn
              ? () =>
                  void navigate({
                    to: AVALON_SPACE_PATH,
                    params: { ...target, space: AVALON_PROSPECTS_SPACE },
                  })
              : null
          }
        />
      </AvalonLazy>
    </SpaceSurface>
  );
}
