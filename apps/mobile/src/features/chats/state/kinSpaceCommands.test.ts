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
  kinExportClientsCommand,
  kinImportClientsCommand,
  kinMoneyCommandReady,
  kinMoneyFormCommand,
  kinMoneyGoalsNeeded,
  kinMoneyListsNeeded,
  kinMoneyOwnerReady,
  kinMoneyPageCommand,
  kinNewClientCommand,
  kinNewDealCommand,
  kinNewProspectCommand,
  kinSpaceAddBar,
  kinSpaceCommandAdd,
  kinSpaceCommandsOf,
  kinSpaceDedupeAdds,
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
  scope: { all: true, leads: [] },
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
    const client = {
      target,
      clientsOn: true,
      ownerLevel: true,
      viewOwnerLevel: true,
      canCreate: true,
      named: identity,
    };
    expect(kinNewClientCommand(client)).toEqual({
      command: "newClient",
      label: "New client",
      icon: "plus",
      requiresConnection: true,
      action: { _tag: "navigate", screen: "KinClientForm", params: target },
    });
    expect(kinNewClientCommand({ ...client, named: asPatients })?.label).toBe("New patient");
    expect(kinNewClientCommand({ ...client, ownerLevel: false, viewOwnerLevel: false })).toBeNull();
    expect(kinNewClientCommand({ ...client, viewOwnerLevel: false })).toBeNull();
    expect(kinNewClientCommand({ ...client, clientsOn: false })).toBeNull();
    expect(kinNewClientCommand({ ...client, canCreate: false })).toBeNull();

    const files = {
      target,
      clientsOn: true,
      ownerLevel: true,
      viewOwnerLevel: true,
      canImport: true,
      named: asPatients,
    };
    expect(kinImportClientsCommand(files)).toEqual({
      command: "importClients",
      label: "Import patients",
      icon: "tray.and.arrow.down",
      requiresConnection: true,
      action: { _tag: "navigate", screen: "KinImport", params: target },
    });
    expect(
      kinImportClientsCommand({
        ...files,
        ownerLevel: false,
        viewOwnerLevel: false,
        named: identity,
      }),
    ).toBeNull();
    expect(kinImportClientsCommand({ ...files, clientsOn: false, named: identity })).toBeNull();
    expect(kinImportClientsCommand({ ...files, canImport: false, named: identity })).toBeNull();

    const exportInput = {
      target,
      clientsOn: true,
      ownerLevel: true,
      viewOwnerLevel: true,
      canExport: true,
      named: asPatients,
    };
    expect(kinExportClientsCommand(exportInput)).toEqual({
      command: "exportClients",
      label: "Export patients",
      icon: "square.and.arrow.up",
      requiresConnection: true,
      action: { _tag: "exportClients", ...target },
    });
    expect(kinExportClientsCommand({ ...exportInput, ownerLevel: false })).toBeNull();
    expect(kinExportClientsCommand({ ...exportInput, viewOwnerLevel: false })).toBeNull();
    expect(kinExportClientsCommand({ ...exportInput, clientsOn: false })).toBeNull();
    expect(kinExportClientsCommand({ ...exportInput, canExport: false })).toBeNull();
  });

  it("allows teammates with Clients on to open canonical newProspect and newDeal forms, and fails closed otherwise", () => {
    const prospect = { target, clientsOn: true, seesClients: true, canCreate: true };
    expect(kinNewProspectCommand(prospect)).toEqual({
      command: "newProspect",
      label: "New prospect",
      icon: "plus",
      requiresConnection: true,
      action: {
        _tag: "navigate",
        screen: "KinClientForm",
        params: { ...target, prospect: true },
      },
    });
    expect(kinNewProspectCommand({ ...prospect, seesClients: null })).toBeNull();
    expect(kinNewProspectCommand({ ...prospect, clientsOn: false })).toBeNull();
    expect(kinNewProspectCommand({ ...prospect, canCreate: false })).toBeNull();

    const deal = { target, dealsOn: true, seesClients: true, canAddDeal: true };
    expect(kinNewDealCommand(deal)).toEqual({
      command: "newDeal",
      label: "New deal",
      icon: "plus",
      requiresConnection: true,
      action: { _tag: "navigate", screen: "KinDealNew", params: target },
    });
    expect(kinNewDealCommand({ ...deal, dealsOn: false })).toBeNull();
    expect(kinNewDealCommand({ ...deal, seesClients: false })).toBeNull();
    expect(kinNewDealCommand({ ...deal, canAddDeal: false })).toBeNull();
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
    expect(
      kinMoneyPageCommand({
        target,
        command: "moneyDates",
        access: countryNeeded,
        viewOwnerLevel: true,
        canDates: true,
      }),
    ).toEqual({
      command: "moneyDates",
      label: "All dates",
      icon: "calendar.badge.clock",
      requiresConnection: false,
      action: { _tag: "navigate", screen: "KinDates", params: target },
    });
    expect(
      kinMoneyPageCommand({
        target,
        command: "moneyDates",
        access: allowedMoney(),
        viewOwnerLevel: true,
        canDates: false,
      }),
    ).toBeNull();
    expect(
      kinMoneyPageCommand({
        target,
        command: "moneyDates",
        access: allowedMoney({ ownerLevel: false }),
        viewOwnerLevel: true,
        canDates: true,
      }),
    ).toBeNull();

    // Other Money pages open their canonical screens and stay blocked on countryNeeded or non-owner.
    const base = {
      target,
      access: allowedMoney(),
      viewOwnerLevel: true,
      canDates: true,
      canReadBills: true,
      lists,
      goals: readyGoals,
    };
    expect(kinMoneyPageCommand({ ...base, command: "moneySubscriptions" })).toEqual({
      command: "moneySubscriptions",
      label: "Subscriptions",
      icon: "arrow.triangle.2.circlepath",
      requiresConnection: false,
      action: { _tag: "navigate", screen: "KinSubscriptions", params: target },
    });
    expect(kinMoneyPageCommand({ ...base, command: "moneyBills" })).toEqual({
      command: "moneyBills",
      label: "Scanned bills",
      icon: "doc.text",
      requiresConnection: false,
      action: { _tag: "navigate", screen: "KinBills", params: target },
    });
    expect(kinMoneyPageCommand({ ...base, command: "moneyBills", canReadBills: false })).toBeNull();
    expect(kinMoneyPageCommand({ ...base, command: "moneyMonth" })).toEqual({
      command: "moneyMonth",
      label: "This month",
      icon: "banknote",
      requiresConnection: false,
      action: { _tag: "navigate", screen: "KinMoneyPage", params: { ...target, page: "month" } },
    });
    expect(kinMoneyPageCommand({ ...base, command: "moneyOutlook" })).toEqual({
      command: "moneyOutlook",
      label: "Next 30 days",
      icon: "clock",
      requiresConnection: false,
      action: { _tag: "navigate", screen: "KinMoneyPage", params: { ...target, page: "outlook" } },
    });
    expect(kinMoneyPageCommand({ ...base, command: "moneyReports" })).toEqual({
      command: "moneyReports",
      label: "Reports",
      icon: "chart.bar.xaxis",
      requiresConnection: false,
      action: { _tag: "navigate", screen: "KinMoneyPage", params: { ...target, page: "setup" } },
    });
    expect(kinMoneyPageCommand({ ...base, command: "moneyInvoices" })).toEqual({
      command: "moneyInvoices",
      label: "Invoices",
      icon: "doc.text",
      requiresConnection: false,
      action: {
        _tag: "navigate",
        screen: "KinList",
        params: {
          ...target,
          list: "invoices",
          filter: JSON.stringify(KIN_LIST_DEFAULT_FILTER),
        },
      },
    });
    expect(kinMoneyPageCommand({ ...base, command: "moneyQuotes" })).toEqual({
      command: "moneyQuotes",
      label: "Quotes",
      icon: "doc",
      requiresConnection: false,
      action: {
        _tag: "navigate",
        screen: "KinList",
        params: {
          ...target,
          list: "quotes",
          filter: JSON.stringify(KIN_LIST_DEFAULT_FILTER),
        },
      },
    });
    expect(kinMoneyPageCommand({ ...base, command: "moneyGoals" })).toEqual({
      command: "moneyGoals",
      label: "Goals",
      icon: "target",
      requiresConnection: false,
      action: { _tag: "navigate", screen: "KinMoneyPage", params: { ...target, page: "setup" } },
    });

    // Invoices and Quotes obey the invoices section and list presence.
    expect(
      kinMoneyPageCommand({ ...base, command: "moneyInvoices", access: invoicesOff }),
    ).toBeNull();
    expect(
      kinMoneyPageCommand({ ...base, command: "moneyQuotes", access: invoicesOff }),
    ).toBeNull();
    expect(kinMoneyPageCommand({ ...base, command: "moneyInvoices", lists: [] })).toBeNull();
    expect(kinMoneyPageCommand({ ...base, command: "moneyQuotes", lists: [] })).toBeNull();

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

    for (const command of [
      "moneySubscriptions",
      "moneyBills",
      "moneyMonth",
      "moneyOutlook",
      "moneyReports",
      "moneyInvoices",
      "moneyQuotes",
      "moneyGoals",
    ] as const) {
      expect(kinMoneyPageCommand({ ...base, command, access: countryNeeded })).toBeNull();
      expect(kinMoneyPageCommand({ ...base, command, viewOwnerLevel: false })).toBeNull();
      expect(
        kinMoneyPageCommand({ ...base, command, access: allowedMoney({ ownerLevel: false }) }),
      ).toBeNull();
    }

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
    const exportSpec = kinExportClientsCommand({
      target,
      clientsOn: true,
      ownerLevel: true,
      viewOwnerLevel: true,
      canExport: true,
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
