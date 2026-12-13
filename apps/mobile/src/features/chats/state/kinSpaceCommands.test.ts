import {
  EnvironmentId,
  KIN_SPACE_COMMANDS,
  KinAgentId,
  KinOrgId,
  kinSpaceIsCommand,
  kinSpaceIsNativeSlot,
  type KinSpaceCommand,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { KinMoneyAccess } from "../KinWorkMoney";
import {
  kinSpaceAddBar,
  kinSpaceCommandsOf,
  kinAddBillsCommand,
  kinBillsReaderTarget,
  kinMoneyFormCommand,
  kinImportClientsCommand,
  kinMoneyCommandReady,
  kinNewClientCommand,
  kinNewDealCommand,
  kinNewProspectCommand,
} from "./kinSpaceCommands";
import { kinSpaceMoneyParts } from "./kinSpaceKit";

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

const identity = (text: string) => text;
const asPatients = (text: string) =>
  text.replace(/\bclients\b/g, "patients").replace(/\bclient\b/g, "patient");

describe("kinSpaceCommands", () => {
  it("keeps all 11 command IDs separate from native slots and Money home subscriptions", () => {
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
    ]);
    for (const command of commands) {
      expect(kinSpaceIsCommand(command)).toBe(true);
      expect(kinSpaceIsNativeSlot(command)).toBe(false);
    }
    const blocks = commands.map((slot) => ({ type: "slot" as const, id: slot, slot }));
    expect([...kinSpaceMoneyParts(blocks, true)]).toEqual([]);
    expect([...kinSpaceMoneyParts(blocks, false)]).toEqual([]);
  });

  it("gates newClient and importClients to owners with Clients on and respects renamed Clients", () => {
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
  });

  it("allows teammates with Clients on to open canonical newProspect and newDeal forms, and fails closed otherwise", () => {
    const prospect = { target, clientsOn: true, seesClients: true, canCreate: true };
    expect(kinNewProspectCommand(prospect)).toEqual({
      command: "newProspect",
      label: "New prospect",
      icon: "plus",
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
      action: { _tag: "navigate", screen: "KinDealNew", params: target },
    });
    expect(kinNewDealCommand({ ...deal, dealsOn: false })).toBeNull();
    expect(kinNewDealCommand({ ...deal, seesClients: false })).toBeNull();
    expect(kinNewDealCommand({ ...deal, canAddDeal: false })).toBeNull();
  });

  it("gates all Money commands on allowed owner access without countryNeeded, never falls back to AI for expense, and suppresses bill-reader reads when disallowed", () => {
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
      action: { _tag: "openBills", ...target, agentId },
    });
  });

  it("gathers every placed command into one add: a button for one, a labelled menu otherwise", () => {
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
        ],
      },
      { type: "slot" as const, id: "e", slot: "dealFilters" },
    ];
    expect(kinSpaceCommandsOf(parts)).toEqual(["newTask", "newInvoice"]);

    const onPress = () => {};
    const task = { id: "newTask", title: "New task", onPress };
    expect(kinSpaceAddBar([], "Add", true)).toEqual({ actions: [], menus: [] });
    expect(kinSpaceAddBar([{ ...task, disabled: true }], "Add", true)).toEqual({
      actions: [
        { accessibilityLabel: "New task", icon: "plus", primary: true, disabled: true, onPress },
      ],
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
});
