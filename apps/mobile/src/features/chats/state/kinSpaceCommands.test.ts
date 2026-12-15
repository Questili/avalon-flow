import { kinSpaceMoneyParts } from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import { kinSpaceCommandParty } from "@t3tools/client-runtime/kin/kinSpaceRecordActions";
import { KIN_LIST_DEFAULT_FILTER } from "@t3tools/client-runtime/kin/kinLists";
import { kinExportClientsInput } from "@t3tools/client-runtime/kin/kinWorkClients";
import {
  EnvironmentId,
  KIN_SPACE_COMMANDS,
  KinAgentId,
  KinListId,
  KinOrgId,
  KinRecordKey,
  type KinSpacePage,
  kinSpaceIsCommand,
  kinSpaceIsNativeSlot,
  type KinListDefinition,
  type KinSpaceCommand,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import type { KinMoneyAccess } from "../KinWorkMoney";
import {
  kinAddBillsCommand,
  kinBillsReaderTarget,
  kinMoneyCommandReady,
  kinMoneyFormCommand,
  kinMoneyGoalsNeeded,
  kinMoneyListsNeeded,
  kinMoneyOwnerReady,
  kinMoneyPageCommand,
  kinOwnerClientCommand,
  kinPipelineCommand,
  kinSpaceAddBar,
  kinSpaceCommandAdd,
  kinSpaceCommandsOf,
  kinSpaceDedupeAdds,
  kinSpaceSearchAll,
} from "./kinSpaceCommands";

const target = {
  environmentId: EnvironmentId.make("env-1"),
  orgId: KinOrgId.make("org-1"),
};

const allowedMoney = (
  patch: Partial<Extract<KinMoneyAccess, { readonly _tag: "allowed" }>> = {},
): KinMoneyAccess => ({
  _tag: "allowed",
  ownerLevel: true,
  shell: undefined,
  countryNeeded: false,
  scope: { all: true, leads: [], money: true },
  ...patch,
});

const listDef = (id: string): KinListDefinition => ({
  list: KinListId.make(id),
  name: id,
  builtIn: true,
  prefix: id.slice(0, 3).toUpperCase(),
  states: ["open", "done"],
  stateLabels: { open: "Open", done: "Done" },
  defaultState: "open",
  categories: [],
  fields: [],
  sensitive: false,
  amount: true,
  currency: "USD",
  archivedAt: null,
  rev: 1,
  open: 0,
});

const identity = (text: string) => text;
const asPatients = (text: string) =>
  text.replace(/\bclients\b/g, "patients").replace(/\bclient\b/g, "patient");

describe("kinSpaceCommands", () => {
  it("prefills only from the active visible client record, with no clientActions slot required", () => {
    const openKey = KinRecordKey.make("C-7");
    const title = "Invented Bakery";
    const slot = { type: "slot", id: "follow-up", slot: "newTask" } as const;
    const page: KinSpacePage = {
      id: "account",
      param: "key",
      blocks: [
        {
          type: "container",
          id: "details",
          blocks: [{ type: "record", id: "customer", list: "clients", fields: ["title"] }],
        },
        slot,
      ],
    };
    const other: KinSpacePage = {
      id: "another",
      param: "key",
      blocks: [{ ...slot, id: "unrelated" }],
    };
    const view = {
      me: "person:owner",
      body: { name: "Accounts", version: 1 as const, pages: [page, other] },
      opened: [
        {
          list: "clients" as const,
          row: { key: openKey, rev: 1, values: { title }, can: { edit: false, remove: false } },
        },
      ],
    };
    const kit = { view, param: openKey, openKey };
    expect(kinSpaceCommandParty(kit, page, true)).toEqual({ key: openKey, title });
    expect(kinSpaceCommandParty(kit, other, true)).toBeNull();
    expect(kinSpaceCommandParty(kit, page, false)).toBeNull();
    expect(kinSpaceCommandParty({ ...kit, param: "C-8" }, page, true)).toBeNull();
    expect(kinSpaceCommandParty({ ...kit, view: { ...view, opened: [] } }, page, true)).toBeNull();
    expect(kinSpaceCommandParty({ ...kit, view: { ...view, me: "" } }, page, true)).toBeNull();
    const hidden = { ...page, blocks: [{ ...page.blocks[0]!, hidden: true }, slot] };
    expect(
      kinSpaceCommandParty(
        { ...kit, view: { ...view, body: { ...view.body, pages: [hidden] } } },
        hidden,
        true,
      ),
    ).toBeNull();
  });

  it("keeps all 21 command IDs separate from native slots and Money home subscriptions", () => {
    const commands = Object.keys(KIN_SPACE_COMMANDS) as Array<KinSpaceCommand>;
    expect(commands).toEqual([
      "newTask",
      "newProject",
      "newClient",
      "newProspect",
      "newDeal",
      "importClients",
      "newInvoice",
      "newExpense",
      "newReceipt",
      "addBills",
      "exchangeRates",
      "exportClients",
      "moneyDates",
      "moneySubscriptions",
      "moneyBills",
      "moneyMonth",
      "moneyOutlook",
      "moneyReports",
      "moneyInvoices",
      "moneyQuotes",
      "moneyGoals",
    ]);
    for (const command of commands) {
      expect(kinSpaceIsCommand(command)).toBe(true);
      expect(kinSpaceIsNativeSlot(command)).toBe(false);
    }
    const blocks = commands.map((slot) => ({ type: "slot" as const, id: slot, slot }));
    expect([...kinSpaceMoneyParts(blocks, true)]).toEqual([]);
    expect([...kinSpaceMoneyParts(blocks, false)]).toEqual([]);
  });

  it("gates newClient, importClients and exportClients to owners with Clients on and respects renamed Clients", () => {
    const base = {
      target,
      clientsOn: true,
      ownerLevel: true,
      viewOwnerLevel: true,
      permitted: true,
      named: identity,
    };
    for (const [command, label, renamed, icon, action] of [
      [
        "newClient",
        "New client",
        "New patient",
        "plus",
        { _tag: "navigate", screen: "KinClientForm", params: target },
      ],
      [
        "importClients",
        "Import clients",
        "Import patients",
        "tray.and.arrow.down",
        { _tag: "navigate", screen: "KinImport", params: target },
      ],
      [
        "exportClients",
        "Export clients",
        "Export patients",
        "square.and.arrow.up",
        { _tag: "exportClients", ...target },
      ],
    ] as const) {
      expect(kinOwnerClientCommand({ ...base, command })).toEqual({
        command,
        label,
        icon,
        requiresConnection: true,
        action,
      });
      expect(kinOwnerClientCommand({ ...base, command, named: asPatients })?.label).toBe(renamed);
      for (const deny of [
        { ownerLevel: false, viewOwnerLevel: false },
        { ownerLevel: false },
        { viewOwnerLevel: false },
        { clientsOn: false },
        { permitted: false },
      ]) {
        expect(kinOwnerClientCommand({ ...base, command, ...deny })).toBeNull();
      }
    }
  });

  it("allows teammates with Clients on to open canonical newProspect and newDeal forms, and fails closed otherwise", () => {
    const base = { target, enabled: true, seesClients: true, permitted: true };
    for (const [command, label, action] of [
      [
        "newProspect",
        "New prospect",
        { _tag: "navigate", screen: "KinClientForm", params: { ...target, prospect: true } },
      ],
      ["newDeal", "New deal", { _tag: "navigate", screen: "KinDealNew", params: target }],
    ] as const) {
      expect(kinPipelineCommand({ ...base, command })).toEqual({
        command,
        label,
        icon: "plus",
        requiresConnection: true,
        action,
      });
      for (const deny of [
        { enabled: false },
        { seesClients: null },
        { seesClients: false },
        { permitted: false },
      ]) {
        expect(kinPipelineCommand({ ...base, command, ...deny })).toBeNull();
      }
    }
  });

  it("gates all Money write commands on allowed owner access without countryNeeded, and suppresses bill-reader reads when disallowed", () => {
    const blockedStates: ReadonlyArray<KinMoneyAccess> = [
      { _tag: "workRefused" },
      { _tag: "sectionOff", notice: { title: "Off", detail: "Off" } },
      { _tag: "refused" },
      { _tag: "failed", cause: new Error("boom") },
      { _tag: "pending" },
      allowedMoney({ ownerLevel: false }),
      allowedMoney({ countryNeeded: true }),
    ];
    for (const access of blockedStates) {
      expect(kinMoneyCommandReady(access, true)).toBeNull();
      expect(
        kinBillsReaderTarget({ target, access, viewOwnerLevel: true, canBills: true }),
      ).toBeNull();
    }
    expect(kinMoneyCommandReady(allowedMoney(), false)).toBeNull();

    const money = { target, access: allowedMoney(), viewOwnerLevel: true, permitted: true };
    for (const [command, screen, icon, label] of [
      ["newInvoice", "KinInvoiceNew", "doc.text", "New invoice"],
      ["newExpense", "KinExpenseNew", "tag", "New expense"],
      ["newReceipt", "KinReceiptNew", "doc.text", "New receipt"],
      ["exchangeRates", "KinRates", "arrow.left.arrow.right", "Exchange rates"],
    ] as const) {
      expect(kinMoneyFormCommand({ ...money, command })).toEqual({
        command,
        label,
        icon,
        requiresConnection: true,
        action: { _tag: "navigate", screen, params: target },
      });
      expect(kinMoneyFormCommand({ ...money, command, permitted: false })).toBeNull();
      for (const access of blockedStates)
        expect(kinMoneyFormCommand({ ...money, command, access })).toBeNull();
    }
    expect(
      kinMoneyFormCommand({
        ...money,
        command: "newInvoice",
        access: allowedMoney({ shell: { rev: 1, sections: [{ id: "invoices", on: false }] } }),
      }),
    ).toBeNull();

    const agentId = KinAgentId.make("bills-agent");
    expect(
      kinBillsReaderTarget({
        target,
        access: allowedMoney(),
        viewOwnerLevel: true,
        canBills: false,
      }),
    ).toBeNull();
    expect(
      kinBillsReaderTarget({
        target,
        access: allowedMoney(),
        viewOwnerLevel: true,
        canBills: true,
      }),
    ).toEqual(target);
    expect(
      kinAddBillsCommand({
        target,
        access: allowedMoney(),
        viewOwnerLevel: true,
        canBills: true,
        reader: null,
      }),
    ).toBeNull();
    expect(
      kinAddBillsCommand({
        target,
        access: allowedMoney(),
        viewOwnerLevel: true,
        canBills: true,
        reader: { agentId },
      }),
    ).toEqual({
      command: "addBills",
      label: "Add bills",
      icon: "photo",
      requiresConnection: true,
      action: { _tag: "openBills", ...target, agentId },
    });
  });

  it("gates all 9 Money navigation commands to owner-level canonical targets and suppresses unauthorized reads", () => {
    const invoicesOff = allowedMoney({
      shell: { rev: 1, sections: [{ id: "invoices", on: false }] },
    });
    const countryNeeded = allowedMoney({ countryNeeded: true });
    const lists = [listDef("invoices"), listDef("quotes")];
    const readyGoals = { ready: true, count: 1, canSave: false };

    // All dates stays available while country setup waits, matching Money's home.
    expect(kinMoneyOwnerReady(countryNeeded, true)).toEqual(countryNeeded);
    expect(kinMoneyOwnerReady(countryNeeded, false)).toBeNull();

    const base = {
      target,
      access: allowedMoney(),
      viewOwnerLevel: true,
      canDates: true,
      canReadBills: true,
      lists,
      goals: readyGoals,
    };
    const listFilter = JSON.stringify(KIN_LIST_DEFAULT_FILTER);
    const pages = [
      [
        "moneyDates",
        "All dates",
        "calendar.badge.clock",
        { _tag: "navigate", screen: "KinDates", params: target },
        true,
      ],
      [
        "moneySubscriptions",
        "Subscriptions",
        "arrow.triangle.2.circlepath",
        { _tag: "navigate", screen: "KinSubscriptions", params: target },
        false,
      ],
      [
        "moneyBills",
        "Scanned bills",
        "doc.text",
        { _tag: "navigate", screen: "KinBills", params: target },
        false,
      ],
      [
        "moneyMonth",
        "This month",
        "banknote",
        { _tag: "navigate", screen: "KinMoneyPage", params: { ...target, page: "month" } },
        false,
      ],
      [
        "moneyOutlook",
        "Next 30 days",
        "clock",
        { _tag: "navigate", screen: "KinMoneyPage", params: { ...target, page: "outlook" } },
        false,
      ],
      [
        "moneyReports",
        "Reports",
        "chart.bar.xaxis",
        { _tag: "navigate", screen: "KinMoneyPage", params: { ...target, page: "setup" } },
        false,
      ],
      [
        "moneyInvoices",
        "Invoices",
        "doc.text",
        {
          _tag: "navigate",
          screen: "KinList",
          params: { ...target, list: "invoices", filter: listFilter },
        },
        false,
      ],
      [
        "moneyQuotes",
        "Quotes",
        "doc",
        {
          _tag: "navigate",
          screen: "KinList",
          params: { ...target, list: "quotes", filter: listFilter },
        },
        false,
      ],
      [
        "moneyGoals",
        "Goals",
        "target",
        { _tag: "navigate", screen: "KinMoneyPage", params: { ...target, page: "setup" } },
        false,
      ],
    ] as const;

    for (const [command, label, icon, action, allowsCountryNeeded] of pages) {
      const expected = { command, label, icon, requiresConnection: false, action };
      expect(kinMoneyPageCommand({ ...base, command })).toEqual(expected);
      expect(kinMoneyPageCommand({ ...base, command, access: countryNeeded })).toEqual(
        allowsCountryNeeded ? expected : null,
      );
      expect(kinMoneyPageCommand({ ...base, command, viewOwnerLevel: false })).toBeNull();
      expect(
        kinMoneyPageCommand({ ...base, command, access: allowedMoney({ ownerLevel: false }) }),
      ).toBeNull();
    }
    expect(kinMoneyPageCommand({ ...base, command: "moneyDates", canDates: false })).toBeNull();
    expect(kinMoneyPageCommand({ ...base, command: "moneyBills", canReadBills: false })).toBeNull();

    // Invoices and Quotes obey the invoices section and list presence.
    for (const command of ["moneyInvoices", "moneyQuotes"] as const) {
      expect(kinMoneyPageCommand({ ...base, command, access: invoicesOff })).toBeNull();
      expect(kinMoneyPageCommand({ ...base, command, lists: [] })).toBeNull();
    }

    // Goals requires ready state and either existing goals or permission to save a new one.
    expect(
      kinMoneyPageCommand({
        ...base,
        command: "moneyGoals",
        goals: { ready: false, count: 1, canSave: true },
      }),
    ).toBeNull();
    expect(
      kinMoneyPageCommand({
        ...base,
        command: "moneyGoals",
        goals: { ready: true, count: 0, canSave: false },
      }),
    ).toBeNull();
    expect(
      kinMoneyPageCommand({
        ...base,
        command: "moneyGoals",
        goals: { ready: true, count: 0, canSave: true },
      }),
    ).not.toBeNull();

    // Conditional reads stay off when commands aren't placed, disallowed, or invoices is off.
    expect(
      kinMoneyListsNeeded({
        commands: ["moneyReports"],
        access: allowedMoney(),
        viewOwnerLevel: true,
      }),
    ).toBe(false);
    expect(
      kinMoneyListsNeeded({
        commands: ["moneyInvoices"],
        access: invoicesOff,
        viewOwnerLevel: true,
      }),
    ).toBe(false);
    expect(
      kinMoneyListsNeeded({
        commands: ["moneyQuotes"],
        access: allowedMoney(),
        viewOwnerLevel: false,
      }),
    ).toBe(false);
    expect(
      kinMoneyListsNeeded({
        commands: ["moneyQuotes"],
        access: allowedMoney(),
        viewOwnerLevel: true,
      }),
    ).toBe(true);
    expect(
      kinMoneyGoalsNeeded({
        commands: ["moneyReports"],
        access: allowedMoney(),
        viewOwnerLevel: true,
      }),
    ).toBe(false);
    expect(
      kinMoneyGoalsNeeded({
        commands: ["moneyGoals"],
        access: countryNeeded,
        viewOwnerLevel: true,
      }),
    ).toBe(false);
    expect(
      kinMoneyGoalsNeeded({
        commands: ["moneyGoals"],
        access: allowedMoney(),
        viewOwnerLevel: true,
      }),
    ).toBe(true);
  });

  it("offers Search your work in the bar of a page that keeps its own search, to whoever may search", () => {
    const onPress = vi.fn();
    expect(kinSpaceSearchAll({ ownSearch: true, canSearch: true, onPress })).toEqual({
      accessibilityLabel: "Search",
      icon: "magnifyingglass",
      onPress,
    });
    // A page without its own search, such as Tasks or Clients, already has one; nobody else gets it.
    expect(kinSpaceSearchAll({ ownSearch: false, canSearch: true, onPress })).toBeNull();
    expect(kinSpaceSearchAll({ ownSearch: true, canSearch: false, onPress })).toBeNull();
  });

  it("gathers every placed command and deduplicates action, register and command adds cleanly", () => {
    const parts = [
      { type: "slot" as const, id: "a", slot: "newTask" },
      {
        type: "container" as const,
        id: "row",
        direction: "row" as const,
        blocks: [
          { type: "slot" as const, id: "b", slot: "newInvoice" },
          { type: "slot" as const, id: "c", slot: "newTask" },
          { type: "slot" as const, id: "d", slot: "addBills", hidden: true },
          { type: "slot" as const, id: "f", slot: "exportClients" },
          { type: "slot" as const, id: "g", slot: "moneyReports" },
        ],
      },
      { type: "slot" as const, id: "e", slot: "dealFilters" },
    ];
    expect(kinSpaceCommandsOf(parts)).toEqual([
      "newTask",
      "newInvoice",
      "exportClients",
      "moneyReports",
    ]);

    const onPress = () => {};
    const task = { id: "newTask", title: "New task", onPress };
    expect(kinSpaceAddBar([], "Add", true)).toEqual({ actions: [], menus: [] });
    expect(kinSpaceAddBar([{ ...task, disabled: true }], "Add", true)).toEqual({
      actions: [
        { accessibilityLabel: "New task", icon: "plus", primary: true, disabled: true, onPress },
      ],
      menus: [],
    });
    // A single direct non-plus command keeps its own icon in the bar.
    expect(
      kinSpaceAddBar(
        [{ id: "exportClients", title: "Export clients", icon: "square.and.arrow.up", onPress }],
        "Add",
        true,
      ),
    ).toEqual({
      actions: [
        {
          accessibilityLabel: "Export clients",
          icon: "square.and.arrow.up",
          primary: true,
          onPress,
        },
      ],
      menus: [],
    });
    // Action, register and command adds targeting the same form collapse to one item.
    const dealAction = {
      id: "action:start-deal",
      same: "newDeal",
      title: "Start deal",
      icon: "plus" as const,
      onPress,
    };
    const dealCommand = {
      id: "newDeal",
      same: "newDeal",
      title: "New deal",
      icon: "plus" as const,
      onPress,
    };
    const entryAction = {
      id: "action:add-lead",
      same: "entry:leads",
      title: "Add lead",
      icon: "plus" as const,
      onPress,
    };
    const registerAdd = {
      id: "entry:leads",
      title: "Leads",
      icon: "plus" as const,
      onPress,
    };
    const refusedAction = {
      id: "action:broken-deal",
      title: "Broken deal",
      why: "Can't run",
      onPress,
    };
    expect(
      kinSpaceDedupeAdds([
        dealAction,
        dealCommand,
        entryAction,
        registerAdd,
        refusedAction,
        { id: "moneyReports", same: "moneyReports", title: "Reports", onPress },
        { id: "moneyReports", same: "moneyReports", title: "Reports", onPress },
      ]).map((one) => one.id),
    ).toEqual(["action:start-deal", "action:add-lead", "action:broken-deal", "moneyReports"]);
    // Two duplicates of the same runnable form collapse into a single direct action button.
    expect(kinSpaceAddBar([dealAction, dealCommand], "Add", true)).toEqual({
      actions: [{ accessibilityLabel: "Start deal", icon: "plus", primary: true, onPress }],
      menus: [],
    });
    // Beside a home's own add, or when the one add is refused, it stays a menu that says why.
    for (const bar of [
      kinSpaceAddBar([task], "Add", false),
      kinSpaceAddBar([{ ...task, why: "Not here" }], "Add", true),
    ]) {
      expect(bar.actions).toEqual([]);
      expect(bar.menus).toHaveLength(1);
      expect(bar.menus[0]).toMatchObject({ title: "Add", icon: "plus", primary: true });
    }
    const menu = kinSpaceAddBar(
      [task, { id: "x", title: "Lead", why: "Can't run", onPress }],
      "Add",
      true,
    ).menus[0];
    expect(menu?.items).toEqual([
      { id: "newTask", title: "New task", onPress },
      { id: "x", title: "Lead", subtitle: "Can't run", disabled: true, onPress },
    ]);
  });

  it("disables write/export commands offline and while busy, keeps read-only Money page links enabled, and builds export query from viewer filter", () => {
    const run = vi.fn();
    const exportSpec = kinOwnerClientCommand({
      command: "exportClients",
      target,
      clientsOn: true,
      ownerLevel: true,
      viewOwnerLevel: true,
      permitted: true,
      named: identity,
    })!;
    const offlineExport = kinSpaceCommandAdd(exportSpec, { connected: false, onPress: run });
    expect(offlineExport.disabled).toBe(true);
    expect(offlineExport.same).toBe("exportClients");
    offlineExport.onPress();
    expect(run).not.toHaveBeenCalled();

    const busyExport = kinSpaceCommandAdd(exportSpec, {
      connected: true,
      busy: true,
      onPress: run,
    });
    expect(busyExport.disabled).toBe(true);
    busyExport.onPress();
    expect(run).not.toHaveBeenCalled();

    const readyExport = kinSpaceCommandAdd(exportSpec, { connected: true, onPress: run });
    expect(readyExport.disabled).toBeUndefined();
    readyExport.onPress();
    expect(run).toHaveBeenCalledTimes(1);

    const reportsSpec = kinMoneyPageCommand({
      target,
      command: "moneyReports",
      access: allowedMoney(),
      viewOwnerLevel: true,
    })!;
    const offlineReports = kinSpaceCommandAdd(reportsSpec, { connected: false, onPress: run });
    expect(offlineReports.disabled).toBeUndefined();
    offlineReports.onPress();
    expect(run).toHaveBeenCalledTimes(2);

    expect(
      kinExportClientsInput({
        orgId: target.orgId,
        chosen: { show: "open", lookedAfter: "anyone", tag: "vip" },
        prospectsElsewhere: true,
      }),
    ).toEqual({
      orgId: target.orgId,
      parties: { withoutProspects: true, tag: "vip" },
    });
    expect(
      kinExportClientsInput({
        orgId: target.orgId,
        chosen: null,
        prospectsElsewhere: false,
      }),
    ).toEqual({
      orgId: target.orgId,
      parties: {},
    });
  });
});
