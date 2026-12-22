import { useAtomValue } from "@effect/atom-react";
import { avalonChatListRows } from "@t3tools/client-runtime/avalon/avalonChatListRows";
import {
  type AvalonInboxState,
  selectAvalonInboxView,
} from "@t3tools/client-runtime/avalon/avalonInboxModel";
import {
  avalonPlaceSpace,
  avalonSpaceDestinations,
  avalonSpaceFolded,
  avalonSpaceName,
  avalonPrimarySpace,
  type AvalonDestination,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import type { AvalonPlaces } from "@t3tools/client-runtime/avalon/avalonPlaces";
import { avalonDirectory } from "@t3tools/client-runtime/avalon/avalonScreenState";
import type { AvalonSynced } from "@t3tools/client-runtime/avalon/avalonStreams";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import type { EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg, useGT, useMessages } from "gt-react";
import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_IMPORT } from "@t3tools/client-runtime/avalon/avalonImport";
import { AVALON_MONEY_FORMS } from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import { AVALON_WORK_NEW } from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonSeesClients } from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  CalendarClockIcon,
  CalendarDaysIcon,
  FilePlusIcon,
  FileUpIcon,
  ContactRoundIcon,
  FolderIcon,
  SquareKanbanIcon,
  FolderKanbanIcon,
  ListChecksIcon,
  ListPlusIcon,
  type LucideIcon,
  MessagesSquareIcon,
  ReceiptIcon,
  ScanTextIcon,
  WalletIcon,
} from "lucide-react";

import { type CommandPaletteActionItem, ITEM_ICON_CLASS } from "../components/CommandPalette.logic";
import { toastManager } from "../components/ui/toast";
import { AvalonAvatar } from "./AvalonAvatar";
import { AvalonWorkStateIcon } from "./AvalonWorkStateIcon";
import { avalonDestinationLink } from "./avalonListSwitch";
import { AVALON_PLACE_PATH, AVALON_PROSPECTS_SPACE, AVALON_SPACE_PATH } from "./avalonPlaces";
import { useAvalonBillReader, useAvalonCanScanBills } from "./useAvalonBills";
import { useAvalonAccessMeAt } from "./useAvalonOwnerLevel";
import { avalonClient } from "./avalonClient";
import { useAvalonOpenBillsChat } from "./useAvalonOpenBillsChat";
import { avalonScheduled } from "./useAvalonScheduled";
import { avalonHostKeptTarget, useAvalonHost } from "./useAvalonHost";
import { avalonOwnerLevelHereAtom, avalonPlacesAtom } from "./avalonPlacesAtom";
import { useAvalonSectionOn, useAvalonShell } from "./useAvalonShell";
import { avalonSectionNamed } from "@t3tools/client-runtime/avalon/avalonShell";

const PLACE: Record<
  AvalonDestination,
  {
    readonly title: string;
    readonly icon: LucideIcon;
    readonly words: ReadonlyArray<string>;
  }
> = {
  chats: {
    title: msg("Chats: your agents, rooms and people"),
    icon: MessagesSquareIcon,
    words: ["chats", "conversations", "messages", "inbox", "agents", "rooms", "people"],
  },
  tasks: {
    title: msg("Tasks: what's open and who has it"),
    icon: ListChecksIcon,
    words: ["work", "tasks", "tracker", "tickets", "assign", "late", "due", "agents", "leads"],
  },
  money: {
    title: msg("Money: who owes you, what came in and what went out"),
    icon: WalletIcon,
    words: ["money", "invoices", "expenses", "owed", "overdue", "received", "spent", "receivables"],
  },
  clients: {
    title: msg("Clients: who you work for, their projects and contacts"),
    icon: ContactRoundIcon,
    words: ["clients", "vendors", "crm", "contacts", "owe", "obligations"],
  },
  files: {
    title: msg("Files: every document and file, in its folder"),
    icon: FolderIcon,
    words: [
      "files",
      "folders",
      "docs",
      "documents",
      "notes",
      "plans",
      "proposals",
      "pdf",
      "upload",
      "playbooks",
    ],
  },
};

const noPlacesAtom = Atom.make<AvalonPlaces | null>(null);
const noOwnerAtom = Atom.make(false);
const noSpacesAtom: ReturnType<typeof avalonClient.spacesList> = Atom.make(AsyncResult.initial());
const PROSPECTS_WORDS = ["deals", "pipeline", "prospects", "won", "lost", "sales", "leads"];
const PROJECTS_WORDS = ["projects", "status", "health", "blocked", "at risk", "late"];

/**
 * One row per place this person's menu shows, with its shortcut, then the other words for where
 * things are (Projects, Lists, Dates), each only beside the place that holds it.
 */
export function useAvalonPlaceRows(): ReadonlyArray<CommandPaletteActionItem> {
  const navigate = useNavigate();
  const target = avalonHostKeptTarget(useAvalonHost());
  // T3's palette tests answer every atom with [], so the places may be absent there.
  const shown = useAtomValue(target === null ? noPlacesAtom : avalonPlacesAtom(target));
  // The owner level's, as the host has it: the same gate the host applies to the call.
  const canImport = useAtomValue(
    avalonClient.importApply.permissionAtom(target?.environmentId ?? null),
  );
  const canSchedule = useAtomValue(
    avalonScheduled.listRead.permissionAtom(target?.environmentId ?? null),
  );
  const dealsOn = useAvalonSectionOn(target?.environmentId ?? null, "deals");
  const ownerLevel = useAtomValue(
    target === null ? noOwnerAtom : avalonOwnerLevelHereAtom(target.environmentId),
  );
  const me = useAvalonAccessMeAt(target?.environmentId ?? null);
  const seesClients = ownerLevel || avalonSeesClients(me);
  // Every space they can open, docked or not: an undocked Prospects is still where deals live.
  const directory = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        target === null
          ? noSpacesAtom
          : avalonClient.spacesList({
              environmentId: target.environmentId,
              input: { orgId: target.orgId },
            }),
      ),
    ),
  );
  const spaces = directory?.spaces ?? [];
  const shell = useAvalonShell(target?.environmentId ?? null);
  const m = useMessages();
  const named = (text: string) => avalonSectionNamed(shell, text);
  const destinations = avalonSpaceDestinations(shown?.destinations ?? [], directory, seesClients);
  if (target === null || destinations.length === 0) return [];
  const row = (
    value: string,
    title: string,
    Icon: LucideIcon,
    words: ReadonlyArray<string>,
    run: () => Promise<void>,
  ): CommandPaletteActionItem => ({
    kind: "action",
    value: `action:avalon-${value}`,
    searchTerms: ["avalon", ...words],
    title,
    icon: <Icon className={ITEM_ICON_CLASS} />,
    run,
  });
  const has = (place: AvalonDestination) => destinations.includes(place);
  const mod = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl+";
  return [
    ...destinations.map((destination, index) => {
      const opens = avalonPlaceSpace(spaces, destination, seesClients);
      const run = async () => {
        await navigate(
          avalonDestinationLink(destination, target, false, null, opens?.space ?? null),
        );
      };
      const shortcut = { description: `${mod}${index + 1}` };
      // Clients standing as the Projects Space is that Space's row, on Clients' shortcut.
      if (opens !== null && opens.space !== destination)
        return {
          ...row(
            destination,
            opens.name ?? opens.space,
            FolderKanbanIcon,
            ["go", "open", "space", opens.name ?? opens.space, ...PROJECTS_WORDS],
            run,
          ),
          ...shortcut,
        };
      const spaceName = spaces.find((space) => space.id === opens?.space)?.name;
      return {
        ...row(
          destination,
          opens?.name ?? named(m(PLACE[destination].title)),
          PLACE[destination].icon,
          // The company's own word for Clients finds it too.
          [
            "go",
            "open",
            ...(spaceName === undefined ? [] : ["space", spaceName]),
            ...PLACE[destination].words.map(named),
            ...PLACE[destination].words,
          ],
          run,
        ),
        ...shortcut,
      };
    }),
    ...spaces
      .filter(
        (space) =>
          (space.archived || !avalonPrimarySpace(space.id)) &&
          !avalonSpaceFolded(space, destinations, seesClients),
      )
      .map((space) => {
        const name = avalonSpaceName(space, shell);
        return row(
          `space-${space.id}`,
          name,
          SquareKanbanIcon,
          ["space", name, ...(space.id === AVALON_PROSPECTS_SPACE ? PROSPECTS_WORDS : [])],
          async () => {
            await navigate({ to: AVALON_SPACE_PATH, params: { ...target, space: space.id } });
          },
        );
      }),
    ...(canSchedule
      ? [
          row(
            "scheduled",
            "Scheduled: reminders and repeating agent runs",
            CalendarClockIcon,
            [
              "scheduled",
              "reminders",
              "remind",
              "recurring",
              "repeat",
              "routine",
              "pause",
              "run now",
            ],
            async () => {
              await navigate({ to: "/avalon/$environmentId/$orgId/scheduled", params: target });
            },
          ),
        ]
      : []),
    // Clients' Projects tab, only where its address keeps it: no Projects Space, and Clients
    // drawn by its own page rather than its Space.
    ...(has("clients") &&
    !spaces.some((space) => space.id === "projects" && !space.archived) &&
    avalonPlaceSpace(spaces, "clients", seesClients) === null
      ? [
          row(
            "projects",
            "Projects: how each one is going",
            FolderKanbanIcon,
            PROJECTS_WORDS,
            async () => {
              await navigate({
                to: AVALON_PLACE_PATH.clients,
                params: target,
                search: { tab: "projects" },
              });
            },
          ),
        ]
      : []),
    ...(has("clients") && canImport
      ? [
          row(
            "import",
            named(
              dealsOn
                ? `${AVALON_IMPORT.entry}: bring clients, contacts and deals in from a spreadsheet`
                : `${AVALON_IMPORT.entry}: bring clients and contacts in from a spreadsheet`,
            ),
            FileUpIcon,
            [
              "import",
              "csv",
              "spreadsheet",
              "upload",
              "excel",
              "crm",
              "contacts",
              ...(dealsOn ? ["deals"] : []),
              "bring in",
            ],
            async () => {
              await navigate({
                to: AVALON_PLACE_PATH.clients,
                params: target,
                search: { open: "import" },
              });
            },
          ),
        ]
      : []),
    // Everyone with Work reads their calendars on Dates; its Money dates stay with Money.
    ...(has("tasks")
      ? [
          row(
            "dates",
            has("money") ? "Dates: everything due, across every list" : "Dates: your calendars",
            CalendarDaysIcon,
            ["dates", "calendar", "due", "agenda", "renewals", "gst", "filing"],
            async () => {
              await navigate({
                to: AVALON_PLACE_PATH.money,
                params: target,
                search: { dates: true },
              });
            },
          ),
        ]
      : []),
  ];
}

/**
 * What this person may start from anywhere: a task, and Money's invoice, expense and bills, each
 * behind the gate its own button has on its page, and only while that page would open the form.
 * `overAvalon` is whether Avalon's pages are on screen, where New's shortcut is the new task's.
 */
export function useAvalonCreateRows(overAvalon: boolean): ReadonlyArray<CommandPaletteActionItem> {
  const navigate = useNavigate();
  const host = useAvalonHost();
  const target = avalonHostKeptTarget(host);
  const environmentId = target?.environmentId ?? null;
  // Tasks opens its form only while the host is linked (`AvalonPlaceView`).
  const hostLinked = avalonHostLink(host) === "connected";
  // Money records nothing until a new company's country is chosen (`AvalonMoneyActions`).
  const countryNeeded = useAvalonAccessMeAt(environmentId)?.countryNeeded === true;
  const shown = useAtomValue(target === null ? noPlacesAtom : avalonPlacesAtom(target));
  const canTask = useAtomValue(avalonClient.workCreate.permissionAtom(environmentId));
  const invoicesOn = useAvalonSectionOn(environmentId, "invoices");
  const canInvoice = useAtomValue(avalonClient.workNewInvoice.permissionAtom(environmentId));
  const canExpense = useAtomValue(avalonClient.workNewExpense.permissionAtom(environmentId));
  // T3's palette tests answer every atom with [], so the places may be absent there.
  const destinations = shown?.destinations ?? [];
  const money = destinations.includes("money") && !countryNeeded;
  // Bills are added in the chat with the agent that reads them.
  const bills = money ? target : null;
  const canBills = useAvalonCanScanBills(bills);
  const reader = useAvalonBillReader(bills);
  const openBills = useAvalonOpenBillsChat();
  if (target === null || destinations.length === 0) return [];
  const row = (
    value: string,
    title: string,
    Icon: LucideIcon,
    words: ReadonlyArray<string>,
    run: () => Promise<void>,
  ): CommandPaletteActionItem => ({
    kind: "action",
    value: `action:avalon-new-${value}`,
    searchTerms: ["avalon", "new", "add", "create", ...words],
    title,
    icon: <Icon className={ITEM_ICON_CLASS} />,
    run,
  });
  return [
    ...(canTask && hostLinked && destinations.includes("tasks")
      ? [
          {
            ...row("task", AVALON_WORK_NEW, ListPlusIcon, ["task", "todo", "work", "ticket"], () =>
              navigate({ to: AVALON_PLACE_PATH.tasks, params: target, search: { open: "new" } }),
            ),
            // Over the coding threads the same keys start a thread, and its row shows them.
            ...(overAvalon ? { shortcutCommand: "chat.new" as const } : {}),
          },
        ]
      : []),
    ...(money && canInvoice && invoicesOn
      ? [
          row(
            "invoice",
            AVALON_MONEY_FORMS.invoice.title,
            FilePlusIcon,
            ["invoice", "bill a client"],
            () =>
              navigate({
                to: AVALON_PLACE_PATH.money,
                params: target,
                search: { open: "invoice" },
              }),
          ),
        ]
      : []),
    ...(money && canExpense
      ? [
          row(
            "expense",
            AVALON_MONEY_FORMS.expense.title,
            ReceiptIcon,
            ["expense", "spent", "cost"],
            () =>
              navigate({
                to: AVALON_PLACE_PATH.money,
                params: target,
                search: { open: "expense" },
              }),
          ),
        ]
      : []),
    ...(canBills && reader != null
      ? [
          row(
            "bills",
            AVALON_BILLS.add,
            ScanTextIcon,
            ["bills", "add bills", "scan", "receipts", "photos", "pdf"],
            async () => {
              const problem = await openBills(target.environmentId, target.orgId, reader.agentId);
              if (problem !== null) toastManager.add({ type: "error", title: problem });
            },
          ),
        ]
      : []),
  ];
}

const noInboxAtom = Atom.make(AsyncResult.initial<AvalonSynced<AvalonInboxState>, unknown>()).pipe(
  Atom.withLabel("avalon:palette-no-inbox"),
);

/** This person's own chats, by the names their Chats list shows, read only while they search. */
export function useAvalonChatRows(
  environmentId: EnvironmentId | null,
  searching: boolean,
): ReadonlyArray<CommandPaletteActionItem> {
  const navigate = useNavigate();
  const host = useAvalonHost();
  const gt = useGT();
  const taskChat = gt({ context: "command palette: a chat about a task" })`Task chat`;
  const inbox = useAtomValue(
    environmentId === null || !searching
      ? noInboxAtom
      : avalonClient.inbox({ environmentId, input: {} }),
  );
  if (environmentId === null || inbox._tag !== "Success") return [];
  const rows = avalonChatListRows(selectAvalonInboxView(inbox.value.value), avalonDirectory(host));
  return rows.flatMap(({ chat, view }) =>
    view.title === null
      ? []
      : [
          {
            kind: "action" as const,
            value: `action:avalon-chat:${chat.chatId}`,
            searchTerms: chat.task === undefined ? [view.title] : [view.title, chat.task.key],
            title: view.title,
            description: chat.task === undefined ? "Chat" : taskChat,
            icon:
              chat.task === undefined ? (
                <AvalonAvatar avatar={view.avatar} size="xs" />
              ) : (
                <AvalonWorkStateIcon state={chat.task.state} />
              ),
            run: async () => {
              await navigate({
                to: "/avalon/$environmentId/$orgId/$chatId",
                params: {
                  environmentId,
                  orgId: chat.orgId,
                  chatId: chat.chatId,
                },
              });
            },
          },
        ],
  );
}
