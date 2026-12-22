import { useAtomValue } from "@effect/atom-react";
import { kinChatListRows } from "@t3tools/client-runtime/kin/kinChatListRows";
import { type KinInboxState, selectKinInboxView } from "@t3tools/client-runtime/kin/kinInboxModel";
import {
  kinPlaceSpace,
  kinSpaceDestinations,
  kinSpaceFolded,
  kinSpaceName,
  kinPrimarySpace,
  type KinDestination,
} from "@t3tools/client-runtime/kin/kinNavigation";
import type { KinPlaces } from "@t3tools/client-runtime/kin/kinPlaces";
import { kinDirectory } from "@t3tools/client-runtime/kin/kinScreenState";
import type { KinSynced } from "@t3tools/client-runtime/kin/kinStreams";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import type { EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg, useGT, useMessages } from "gt-react";
import { KIN_BILLS } from "@t3tools/client-runtime/kin/kinBills";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { KIN_IMPORT } from "@t3tools/client-runtime/kin/kinImport";
import { KIN_MONEY_FORMS } from "@t3tools/client-runtime/kin/kinMoneyForms";
import { KIN_WORK_NEW } from "@t3tools/client-runtime/kin/kinWork";
import { kinSeesClients } from "@t3tools/client-runtime/kin/kinWorkClients";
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
import { KinAvatar } from "./KinAvatar";
import { KinWorkStateIcon } from "./KinWorkStateIcon";
import { kinEngineShownAtom } from "./engine/kinEngineHooks";
import { kinDestinationLink } from "./kinListSwitch";
import { KIN_PLACE_PATH, KIN_PROSPECTS_SPACE, KIN_SPACE_PATH } from "./kinPlaces";
import { useKinBillReader, useKinCanScanBills } from "./useKinBills";
import { useKinAccessMeAt } from "./useKinOwnerLevel";
import { kinClient } from "./kinClient";
import { useKinOpenBillsChat } from "./useKinOpenBillsChat";
import { kinScheduled } from "./useKinScheduled";
import { kinSpaceLucide } from "./kinSpaceIcon";
import { kinHostKeptTarget, useKinHost } from "./useKinHost";
import { kinOwnerLevelHereAtom, kinPlacesAtom } from "./kinPlacesAtom";
import { useKinSectionOn, useKinShell } from "./useKinShell";
import { kinSectionNamed } from "@t3tools/client-runtime/kin/kinShell";

const PLACE: Record<
  KinDestination,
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

const noPlacesAtom = Atom.make<KinPlaces | null>(null);
const noOwnerAtom = Atom.make(false);
const noEngineAtom: ReturnType<typeof kinEngineShownAtom> = Atom.make({ spaces: [], drafts: [] });
const noSpacesAtom: ReturnType<typeof kinClient.spacesList> = Atom.make(AsyncResult.initial());
const PROSPECTS_WORDS = ["deals", "pipeline", "prospects", "won", "lost", "sales", "leads"];
const PROJECTS_WORDS = ["projects", "status", "health", "blocked", "at risk", "late"];

/**
 * One row per place this person's menu shows, with its shortcut, then the other words for where
 * things are (Projects, Lists, Dates), each only beside the place that holds it.
 */
export function useKinPlaceRows(): ReadonlyArray<CommandPaletteActionItem> {
  const navigate = useNavigate();
  const target = kinHostKeptTarget(useKinHost());
  // T3's palette tests answer every atom with [], so the places may be absent there.
  const shown = useAtomValue(target === null ? noPlacesAtom : kinPlacesAtom(target));
  // The owner level's, as the host has it: the same gate the host applies to the call.
  const canImport = useAtomValue(
    kinClient.importApply.permissionAtom(target?.environmentId ?? null),
  );
  const canSchedule = useAtomValue(
    kinScheduled.listRead.permissionAtom(target?.environmentId ?? null),
  );
  const dealsOn = useKinSectionOn(target?.environmentId ?? null, "deals");
  const ownerLevel = useAtomValue(
    target === null ? noOwnerAtom : kinOwnerLevelHereAtom(target.environmentId),
  );
  const me = useKinAccessMeAt(target?.environmentId ?? null);
  const seesClients = ownerLevel || kinSeesClients(me);
  // Every space they can open, docked or not: an undocked Prospects is still where deals live.
  const directory = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        target === null
          ? noSpacesAtom
          : kinClient.spacesList({
              environmentId: target.environmentId,
              input: { orgId: target.orgId },
            }),
      ),
    ),
  );
  const spaces = directory?.spaces ?? [];
  const engine = useAtomValue(target === null ? noEngineAtom : kinEngineShownAtom(target));
  const gt = useGT();
  const shell = useKinShell(target?.environmentId ?? null);
  const m = useMessages();
  const named = (text: string) => kinSectionNamed(shell, text);
  const destinations = kinSpaceDestinations(shown?.destinations ?? [], directory, seesClients);
  if (target === null || destinations.length === 0) return [];
  const row = (
    value: string,
    title: string,
    Icon: LucideIcon,
    words: ReadonlyArray<string>,
    run: () => Promise<void>,
  ): CommandPaletteActionItem => ({
    kind: "action",
    value: `action:kin-${value}`,
    searchTerms: ["kin", ...words],
    title,
    icon: <Icon className={ITEM_ICON_CLASS} />,
    run,
  });
  const has = (place: KinDestination) => destinations.includes(place);
  const mod = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl+";
  return [
    ...destinations.map((destination, index) => {
      const opens = kinPlaceSpace(spaces, destination, seesClients);
      const run = async () => {
        await navigate(kinDestinationLink(destination, target, false, null, opens?.space ?? null));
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
          (space.archived || !kinPrimarySpace(space.id)) &&
          !kinSpaceFolded(space, destinations, seesClients),
      )
      .map((space) => {
        const name = kinSpaceName(space, shell);
        return row(
          `space-${space.id}`,
          name,
          SquareKanbanIcon,
          ["space", name, ...(space.id === KIN_PROSPECTS_SPACE ? PROSPECTS_WORDS : [])],
          async () => {
            await navigate({ to: KIN_SPACE_PATH, params: { ...target, space: space.id } });
          },
        );
      }),
    ...(engine.spaces ?? []).map((space) =>
      row(
        `engine-${space.space}`,
        space.name,
        kinSpaceLucide(space.space),
        ["go", "open", "space", space.name, ...space.kinds.map((kind) => kind.many)],
        async () => {
          await navigate({
            to: "/kin/$environmentId/$orgId/engine/$space",
            params: { ...target, space: space.space },
          });
        },
      ),
    ),
    ...(engine.drafts ?? []).map((draft) =>
      row(
        `engine-draft-${draft.draftId}`,
        gt`${draft.name} (draft)`,
        kinSpaceLucide(draft.draftId),
        ["draft", "space", draft.name],
        async () => {
          await navigate({
            to: "/kin/$environmentId/$orgId/engine/$space/draft",
            params: { ...target, space: draft.draftId },
          });
        },
      ),
    ),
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
              await navigate({ to: "/kin/$environmentId/$orgId/scheduled", params: target });
            },
          ),
        ]
      : []),
    // Clients' Projects tab, only where its address keeps it: no Projects Space, and Clients
    // drawn by its own page rather than its Space.
    ...(has("clients") &&
    !spaces.some((space) => space.id === "projects" && !space.archived) &&
    kinPlaceSpace(spaces, "clients", seesClients) === null
      ? [
          row(
            "projects",
            "Projects: how each one is going",
            FolderKanbanIcon,
            PROJECTS_WORDS,
            async () => {
              await navigate({
                to: KIN_PLACE_PATH.clients,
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
                ? `${KIN_IMPORT.entry}: bring clients, contacts and deals in from a spreadsheet`
                : `${KIN_IMPORT.entry}: bring clients and contacts in from a spreadsheet`,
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
                to: KIN_PLACE_PATH.clients,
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
              await navigate({ to: KIN_PLACE_PATH.money, params: target, search: { dates: true } });
            },
          ),
        ]
      : []),
  ];
}

/**
 * What this person may start from anywhere: a task, and Money's invoice, expense and bills, each
 * behind the gate its own button has on its page, and only while that page would open the form.
 * `overKin` is whether Kin's pages are on screen, where New's shortcut is the new task's.
 */
export function useKinCreateRows(overKin: boolean): ReadonlyArray<CommandPaletteActionItem> {
  const navigate = useNavigate();
  const host = useKinHost();
  const target = kinHostKeptTarget(host);
  const environmentId = target?.environmentId ?? null;
  // Tasks opens its form only while the host is linked (`KinPlaceView`).
  const hostLinked = kinHostLink(host) === "connected";
  // Money records nothing until a new company's country is chosen (`KinMoneyActions`).
  const countryNeeded = useKinAccessMeAt(environmentId)?.countryNeeded === true;
  const shown = useAtomValue(target === null ? noPlacesAtom : kinPlacesAtom(target));
  const canTask = useAtomValue(kinClient.workCreate.permissionAtom(environmentId));
  const invoicesOn = useKinSectionOn(environmentId, "invoices");
  const canInvoice = useAtomValue(kinClient.workNewInvoice.permissionAtom(environmentId));
  const canExpense = useAtomValue(kinClient.workNewExpense.permissionAtom(environmentId));
  // T3's palette tests answer every atom with [], so the places may be absent there.
  const destinations = shown?.destinations ?? [];
  const money = destinations.includes("money") && !countryNeeded;
  // Bills are added in the chat with the agent that reads them.
  const bills = money ? target : null;
  const canBills = useKinCanScanBills(bills);
  const reader = useKinBillReader(bills);
  const openBills = useKinOpenBillsChat();
  if (target === null || destinations.length === 0) return [];
  const row = (
    value: string,
    title: string,
    Icon: LucideIcon,
    words: ReadonlyArray<string>,
    run: () => Promise<void>,
  ): CommandPaletteActionItem => ({
    kind: "action",
    value: `action:kin-new-${value}`,
    searchTerms: ["kin", "new", "add", "create", ...words],
    title,
    icon: <Icon className={ITEM_ICON_CLASS} />,
    run,
  });
  return [
    ...(canTask && hostLinked && destinations.includes("tasks")
      ? [
          {
            ...row("task", KIN_WORK_NEW, ListPlusIcon, ["task", "todo", "work", "ticket"], () =>
              navigate({ to: KIN_PLACE_PATH.tasks, params: target, search: { open: "new" } }),
            ),
            // Over the coding threads the same keys start a thread, and its row shows them.
            ...(overKin ? { shortcutCommand: "chat.new" as const } : {}),
          },
        ]
      : []),
    ...(money && canInvoice && invoicesOn
      ? [
          row(
            "invoice",
            KIN_MONEY_FORMS.invoice.title,
            FilePlusIcon,
            ["invoice", "bill a client"],
            () =>
              navigate({ to: KIN_PLACE_PATH.money, params: target, search: { open: "invoice" } }),
          ),
        ]
      : []),
    ...(money && canExpense
      ? [
          row(
            "expense",
            KIN_MONEY_FORMS.expense.title,
            ReceiptIcon,
            ["expense", "spent", "cost"],
            () =>
              navigate({ to: KIN_PLACE_PATH.money, params: target, search: { open: "expense" } }),
          ),
        ]
      : []),
    ...(canBills && reader != null
      ? [
          row(
            "bills",
            KIN_BILLS.add,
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

const noInboxAtom = Atom.make(AsyncResult.initial<KinSynced<KinInboxState>, unknown>()).pipe(
  Atom.withLabel("kin:palette-no-inbox"),
);

/** This person's own chats, by the names their Chats list shows, read only while they search. */
export function useKinChatRows(
  environmentId: EnvironmentId | null,
  searching: boolean,
): ReadonlyArray<CommandPaletteActionItem> {
  const navigate = useNavigate();
  const host = useKinHost();
  const gt = useGT();
  const taskChat = gt({ context: "command palette: a chat about a task" })`Task chat`;
  const inbox = useAtomValue(
    environmentId === null || !searching
      ? noInboxAtom
      : kinClient.inbox({ environmentId, input: {} }),
  );
  if (environmentId === null || inbox._tag !== "Success") return [];
  const rows = kinChatListRows(selectKinInboxView(inbox.value.value), kinDirectory(host));
  return rows.flatMap(({ chat, view }) =>
    view.title === null
      ? []
      : [
          {
            kind: "action" as const,
            value: `action:kin-chat:${chat.chatId}`,
            searchTerms: chat.task === undefined ? [view.title] : [view.title, chat.task.key],
            title: view.title,
            description: chat.task === undefined ? "Chat" : taskChat,
            icon:
              chat.task === undefined ? (
                <KinAvatar avatar={view.avatar} size="xs" />
              ) : (
                <KinWorkStateIcon state={chat.task.state} />
              ),
            run: async () => {
              await navigate({
                to: "/kin/$environmentId/$orgId/$chatId",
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
