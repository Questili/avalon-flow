import { kinSectionOn } from "@t3tools/client-runtime/kin/kinShell";
import {
  KIN_SPACE_COMMANDS,
  type EnvironmentId,
  type KinAgentId,
  type KinOrgId,
  type KinSpaceCommand,
} from "@t3tools/contracts";

import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import type { KinMoneyAccess } from "../KinWorkMoney";

export interface KinSpaceCommandTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
}

export type KinSpaceCommandAction =
  | {
      readonly _tag: "navigate";
      readonly screen: "KinClientForm";
      readonly params: {
        readonly environmentId: EnvironmentId;
        readonly orgId: KinOrgId;
        readonly prospect?: true;
      };
    }
  | {
      readonly _tag: "navigate";
      readonly screen: "KinDealNew";
      readonly params: { readonly environmentId: EnvironmentId; readonly orgId: KinOrgId };
    }
  | {
      readonly _tag: "navigate";
      readonly screen: "KinImport";
      readonly params: { readonly environmentId: EnvironmentId; readonly orgId: KinOrgId };
    }
  | {
      readonly _tag: "navigate";
      readonly screen: "KinInvoiceNew" | "KinExpenseNew" | "KinReceiptNew" | "KinRates";
      readonly params: { readonly environmentId: string; readonly orgId: string };
    }
  | {
      readonly _tag: "openBills";
      readonly environmentId: EnvironmentId;
      readonly orgId: KinOrgId;
      readonly agentId: KinAgentId;
    };

export interface KinSpaceCommandSpec {
  readonly command: KinSpaceCommand;
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly action: KinSpaceCommandAction;
}

const moneyRouteParams = (target: KinSpaceCommandTarget) => ({
  environmentId: String(target.environmentId),
  orgId: String(target.orgId),
});

export function kinMoneyCommandReady(
  access: KinMoneyAccess,
  viewOwnerLevel: boolean | undefined,
): Extract<KinMoneyAccess, { readonly _tag: "allowed" }> | null {
  if (
    viewOwnerLevel === false ||
    access._tag !== "allowed" ||
    access.countryNeeded ||
    !access.ownerLevel
  )
    return null;
  return access;
}

export function kinNewClientCommand(input: {
  readonly target: KinSpaceCommandTarget;
  readonly clientsOn: boolean;
  readonly ownerLevel: boolean;
  readonly viewOwnerLevel: boolean | undefined;
  readonly canCreate: boolean;
  readonly named: (text: string) => string;
}): KinSpaceCommandSpec | null {
  if (!input.clientsOn || !input.ownerLevel || input.viewOwnerLevel === false || !input.canCreate)
    return null;
  return {
    command: "newClient",
    label: input.named(KIN_SPACE_COMMANDS.newClient),
    icon: "plus",
    action: {
      _tag: "navigate",
      screen: "KinClientForm",
      params: { environmentId: input.target.environmentId, orgId: input.target.orgId },
    },
  };
}

export function kinNewProspectCommand(input: {
  readonly target: KinSpaceCommandTarget;
  readonly clientsOn: boolean;
  readonly seesClients: boolean | null;
  readonly canCreate: boolean;
}): KinSpaceCommandSpec | null {
  if (!input.clientsOn || input.seesClients !== true || !input.canCreate) return null;
  return {
    command: "newProspect",
    label: KIN_SPACE_COMMANDS.newProspect,
    icon: "plus",
    action: {
      _tag: "navigate",
      screen: "KinClientForm",
      params: {
        environmentId: input.target.environmentId,
        orgId: input.target.orgId,
        prospect: true,
      },
    },
  };
}

export function kinNewDealCommand(input: {
  readonly target: KinSpaceCommandTarget;
  readonly dealsOn: boolean;
  readonly seesClients: boolean | null;
  readonly canAddDeal: boolean;
}): KinSpaceCommandSpec | null {
  if (!input.dealsOn || input.seesClients !== true || !input.canAddDeal) return null;
  return {
    command: "newDeal",
    label: KIN_SPACE_COMMANDS.newDeal,
    icon: "plus",
    action: {
      _tag: "navigate",
      screen: "KinDealNew",
      params: { environmentId: input.target.environmentId, orgId: input.target.orgId },
    },
  };
}

export function kinImportClientsCommand(input: {
  readonly target: KinSpaceCommandTarget;
  readonly clientsOn: boolean;
  readonly ownerLevel: boolean;
  readonly viewOwnerLevel: boolean | undefined;
  readonly canImport: boolean;
  readonly named: (text: string) => string;
}): KinSpaceCommandSpec | null {
  if (!input.clientsOn || !input.ownerLevel || input.viewOwnerLevel === false || !input.canImport)
    return null;
  return {
    command: "importClients",
    label: input.named(KIN_SPACE_COMMANDS.importClients),
    icon: "tray.and.arrow.down",
    action: {
      _tag: "navigate",
      screen: "KinImport",
      params: { environmentId: input.target.environmentId, orgId: input.target.orgId },
    },
  };
}

const MONEY_FORMS = {
  newInvoice: { screen: "KinInvoiceNew", icon: "doc.text" },
  newExpense: { screen: "KinExpenseNew", icon: "tag" },
  newReceipt: { screen: "KinReceiptNew", icon: "doc.text" },
  exchangeRates: { screen: "KinRates", icon: "arrow.left.arrow.right" },
} as const;
export type MoneyFormCommand = keyof typeof MONEY_FORMS;

export function kinMoneyFormCommand(input: {
  readonly target: KinSpaceCommandTarget;
  readonly command: MoneyFormCommand;
  readonly access: KinMoneyAccess;
  readonly viewOwnerLevel: boolean | undefined;
  readonly permitted: boolean;
}): KinSpaceCommandSpec | null {
  const { command, target } = input;
  const ready = kinMoneyCommandReady(input.access, input.viewOwnerLevel);
  if (!ready || !input.permitted) return null;
  if (command === "newInvoice" && !kinSectionOn(ready.shell, "invoices")) return null;
  const { icon, screen } = MONEY_FORMS[command];
  return {
    command,
    icon,
    label: KIN_SPACE_COMMANDS[command],
    action: { _tag: "navigate", screen, params: moneyRouteParams(target) },
  };
}

export function kinBillsReaderTarget(input: {
  readonly target: KinSpaceCommandTarget;
  readonly access: KinMoneyAccess;
  readonly viewOwnerLevel: boolean | undefined;
  readonly canBills: boolean;
}): KinSpaceCommandTarget | null {
  return input.canBills && kinMoneyCommandReady(input.access, input.viewOwnerLevel) !== null
    ? input.target
    : null;
}

export function kinAddBillsCommand(input: {
  readonly target: KinSpaceCommandTarget;
  readonly access: KinMoneyAccess;
  readonly viewOwnerLevel: boolean | undefined;
  readonly canBills: boolean;
  readonly reader: { readonly agentId: KinAgentId } | null | undefined;
}): KinSpaceCommandSpec | null {
  if (kinBillsReaderTarget(input) === null || input.reader == null) return null;
  return {
    command: "addBills",
    label: KIN_SPACE_COMMANDS.addBills,
    icon: "photo",
    action: {
      _tag: "openBills",
      environmentId: input.target.environmentId,
      orgId: input.target.orgId,
      agentId: input.reader.agentId,
    },
  };
}
