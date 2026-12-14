import { KIN_LIST_DEFAULT_FILTER } from "@t3tools/client-runtime/kin/kinLists";
import { kinContactListOfClients } from "@t3tools/client-runtime/kin/kinMarketing";
import { KIN_QUOTES_LIST } from "@t3tools/client-runtime/kin/kinMoneyAnswers";
import { kinMoneyTabs } from "@t3tools/client-runtime/kin/kinMoneyHome";
import { kinSectionOn } from "@t3tools/client-runtime/kin/kinShell";
import {
  KIN_CLIENTS_DEFAULT_FILTER,
  kinClientsQuery,
  type KinClientsFilter,
} from "@t3tools/client-runtime/kin/kinWorkClients";
import {
  KIN_SPACE_COMMANDS,
  kinSpaceCommandRow,
  kinSpaceIsCommand,
  type EnvironmentId,
  type KinAgentId,
  type KinContactListInput,
  type KinListDefinition,
  type KinOrgId,
  type KinSpaceBlock,
  type KinSpaceCommand,
} from "@t3tools/contracts";

import type { AppBarAction, AppBarMenu } from "../../../components/ui/AppBar.types";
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
      readonly screen:
        | "KinInvoiceNew"
        | "KinExpenseNew"
        | "KinReceiptNew"
        | "KinRates"
        | "KinDates"
        | "KinSubscriptions"
        | "KinBills";
      readonly params: { readonly environmentId: string; readonly orgId: string };
    }
  | {
      readonly _tag: "navigate";
      readonly screen: "KinMoneyPage";
      readonly params: {
        readonly environmentId: string;
        readonly orgId: string;
        readonly page: "month" | "outlook" | "setup";
      };
    }
  | {
      readonly _tag: "navigate";
      readonly screen: "KinList";
      readonly params: {
        readonly environmentId: string;
        readonly orgId: string;
        readonly list: string;
        readonly filter: string;
      };
    }
  | {
      readonly _tag: "openBills";
      readonly environmentId: EnvironmentId;
      readonly orgId: KinOrgId;
      readonly agentId: KinAgentId;
    }
  | {
      readonly _tag: "exportClients";
      readonly environmentId: EnvironmentId;
      readonly orgId: KinOrgId;
    };

export interface KinSpaceCommandSpec {
  readonly command: KinSpaceCommand;
  readonly label: string;
  readonly icon: AppSymbolName;
  /** True for forms and host actions that cannot run offline; false for read-only page links. */
  readonly requiresConnection: boolean;
  readonly action: KinSpaceCommandAction;
}

const moneyRouteParams = (target: KinSpaceCommandTarget) => ({
  environmentId: String(target.environmentId),
  orgId: String(target.orgId),
});

export function kinMoneyOwnerReady(
  access: KinMoneyAccess,
  viewOwnerLevel: boolean | undefined,
): Extract<KinMoneyAccess, { readonly _tag: "allowed" }> | null {
  if (viewOwnerLevel === false || access._tag !== "allowed" || !access.ownerLevel) return null;
  return access;
}

export function kinMoneyCommandReady(
  access: KinMoneyAccess,
  viewOwnerLevel: boolean | undefined,
): Extract<KinMoneyAccess, { readonly _tag: "allowed" }> | null {
  const allowed = kinMoneyOwnerReady(access, viewOwnerLevel);
  if (allowed === null || allowed.countryNeeded) return null;
  return allowed;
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
    requiresConnection: true,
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
    requiresConnection: true,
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
    requiresConnection: true,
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
    requiresConnection: true,
    action: {
      _tag: "navigate",
      screen: "KinImport",
      params: { environmentId: input.target.environmentId, orgId: input.target.orgId },
    },
  };
}

export function kinExportClientsCommand(input: {
  readonly target: KinSpaceCommandTarget;
  readonly clientsOn: boolean;
  readonly ownerLevel: boolean;
  readonly viewOwnerLevel: boolean | undefined;
  readonly canExport: boolean;
  readonly named: (text: string) => string;
}): KinSpaceCommandSpec | null {
  if (!input.clientsOn || !input.ownerLevel || input.viewOwnerLevel === false || !input.canExport)
    return null;
  return {
    command: "exportClients",
    label: input.named(KIN_SPACE_COMMANDS.exportClients),
    icon: "square.and.arrow.up",
    requiresConnection: true,
    action: {
      _tag: "exportClients",
      environmentId: input.target.environmentId,
      orgId: input.target.orgId,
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
    requiresConnection: true,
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
    requiresConnection: true,
    action: {
      _tag: "openBills",
      environmentId: input.target.environmentId,
      orgId: input.target.orgId,
      agentId: input.reader.agentId,
    },
  };
}

export type MoneyPageCommand =
  | "moneyDates"
  | "moneySubscriptions"
  | "moneyBills"
  | "moneyMonth"
  | "moneyOutlook"
  | "moneyReports"
  | "moneyInvoices"
  | "moneyQuotes"
  | "moneyGoals";

export function kinMoneyListsNeeded(input: {
  readonly commands: readonly KinSpaceCommand[];
  readonly access: KinMoneyAccess;
  readonly viewOwnerLevel: boolean | undefined;
}): boolean {
  if (!input.commands.includes("moneyInvoices") && !input.commands.includes("moneyQuotes"))
    return false;
  const ready = kinMoneyCommandReady(input.access, input.viewOwnerLevel);
  return ready !== null && kinSectionOn(ready.shell, "invoices");
}

export function kinMoneyGoalsNeeded(input: {
  readonly commands: readonly KinSpaceCommand[];
  readonly access: KinMoneyAccess;
  readonly viewOwnerLevel: boolean | undefined;
}): boolean {
  return (
    input.commands.includes("moneyGoals") &&
    kinMoneyCommandReady(input.access, input.viewOwnerLevel) !== null
  );
}

export function kinMoneyPageCommand(input: {
  readonly target: KinSpaceCommandTarget;
  readonly command: MoneyPageCommand;
  readonly access: KinMoneyAccess;
  readonly viewOwnerLevel: boolean | undefined;
  readonly canDates?: boolean;
  readonly canReadBills?: boolean;
  readonly lists?: ReadonlyArray<KinListDefinition>;
  readonly goals?: { readonly ready: boolean; readonly count: number; readonly canSave: boolean };
}): KinSpaceCommandSpec | null {
  const { command, target } = input;
  if (command === "moneyDates") {
    if (kinMoneyOwnerReady(input.access, input.viewOwnerLevel) === null || !input.canDates)
      return null;
    return {
      command,
      label: KIN_SPACE_COMMANDS[command],
      icon: "calendar.badge.clock",
      requiresConnection: false,
      action: { _tag: "navigate", screen: "KinDates", params: moneyRouteParams(target) },
    };
  }
  const ready = kinMoneyCommandReady(input.access, input.viewOwnerLevel);
  if (ready === null) return null;
  switch (command) {
    case "moneySubscriptions":
      return {
        command,
        label: KIN_SPACE_COMMANDS[command],
        icon: "arrow.triangle.2.circlepath",
        requiresConnection: false,
        action: { _tag: "navigate", screen: "KinSubscriptions", params: moneyRouteParams(target) },
      };
    case "moneyBills":
      if (!input.canReadBills) return null;
      return {
        command,
        label: KIN_SPACE_COMMANDS[command],
        icon: "doc.text",
        requiresConnection: false,
        action: { _tag: "navigate", screen: "KinBills", params: moneyRouteParams(target) },
      };
    case "moneyMonth":
      return {
        command,
        label: KIN_SPACE_COMMANDS[command],
        icon: "banknote",
        requiresConnection: false,
        action: {
          _tag: "navigate",
          screen: "KinMoneyPage",
          params: { ...moneyRouteParams(target), page: "month" },
        },
      };
    case "moneyOutlook":
      return {
        command,
        label: KIN_SPACE_COMMANDS[command],
        icon: "clock",
        requiresConnection: false,
        action: {
          _tag: "navigate",
          screen: "KinMoneyPage",
          params: { ...moneyRouteParams(target), page: "outlook" },
        },
      };
    case "moneyReports":
      return {
        command,
        label: KIN_SPACE_COMMANDS[command],
        icon: "chart.bar.xaxis",
        requiresConnection: false,
        action: {
          _tag: "navigate",
          screen: "KinMoneyPage",
          params: { ...moneyRouteParams(target), page: "setup" },
        },
      };
    case "moneyGoals":
      // Goals live in Reports on mobile, matching web's Reports target.
      if (!input.goals?.ready || (input.goals.count === 0 && !input.goals.canSave)) return null;
      return {
        command,
        label: KIN_SPACE_COMMANDS[command],
        icon: "target",
        requiresConnection: false,
        action: {
          _tag: "navigate",
          screen: "KinMoneyPage",
          params: { ...moneyRouteParams(target), page: "setup" },
        },
      };
    case "moneyInvoices": {
      const invoicesOn = kinSectionOn(ready.shell, "invoices");
      const open = kinMoneyTabs(input.lists ?? [], invoicesOn).find(
        (tab) => tab.id === "invoices",
      )?.open;
      if (!open) return null;
      return {
        command,
        label: KIN_SPACE_COMMANDS[command],
        icon: "doc.text",
        requiresConnection: false,
        action: {
          _tag: "navigate",
          screen: "KinList",
          params: {
            ...moneyRouteParams(target),
            list: open.list,
            filter: JSON.stringify(open.filter),
          },
        },
      };
    }
    case "moneyQuotes": {
      const invoicesOn = kinSectionOn(ready.shell, "invoices");
      const lists = input.lists ?? [];
      if (!invoicesOn || !lists.some((one) => one.list === KIN_QUOTES_LIST)) return null;
      return {
        command,
        label: KIN_SPACE_COMMANDS[command],
        icon: "doc",
        requiresConnection: false,
        action: {
          _tag: "navigate",
          screen: "KinList",
          params: {
            ...moneyRouteParams(target),
            list: KIN_QUOTES_LIST,
            filter: JSON.stringify(KIN_LIST_DEFAULT_FILTER),
          },
        },
      };
    }
  }
}

/** One way to add from a Space page, gathered into the bar's single add. */
export interface KinSpaceAdd {
  readonly id: string;
  /** Shared identity across actions, register adds and commands that open the same form. */
  readonly same?: string;
  readonly title: string;
  readonly icon?: AppSymbolName;
  readonly disabled?: boolean;
  /** Why it can't run; the add stays listed, greyed, so the reason is still read out. */
  readonly why?: string;
  readonly onPress: () => void;
}

/** Builds the contact-export request from this viewer's last Clients filter and Prospects dock state. */
export function kinExportClientsInput(input: {
  readonly orgId: KinOrgId;
  readonly chosen: Omit<KinClientsFilter, "text"> | null;
  readonly prospectsElsewhere: boolean;
}): KinContactListInput {
  return kinContactListOfClients(
    kinClientsQuery(
      input.orgId,
      { ...(input.chosen ?? KIN_CLIENTS_DEFAULT_FILTER), text: "" },
      { prospectsElsewhere: input.prospectsElsewhere },
    ),
  );
}

/** Turns a resolved command spec into a bar entry with consistent offline/busy gating and dedupe key. */
export function kinSpaceCommandAdd(
  spec: KinSpaceCommandSpec,
  options: {
    readonly connected: boolean;
    readonly busy?: boolean;
    readonly onPress: () => void;
  },
): KinSpaceAdd {
  const disabled = (spec.requiresConnection && !options.connected) || options.busy === true;
  return {
    id: spec.command,
    same: spec.command,
    title: spec.label,
    icon: spec.icon,
    ...(disabled ? { disabled: true } : {}),
    onPress: () => {
      if (disabled) return;
      options.onPress();
    },
  };
}

/** Keeps each distinct add once in order; adds sharing `same` (or `id`) collapse to the first. */
export function kinSpaceDedupeAdds(adds: readonly KinSpaceAdd[]): KinSpaceAdd[] {
  const seen = new Set<string>();
  const out: KinSpaceAdd[] = [];
  for (const add of adds) {
    const key = add.same ?? add.id;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(add);
  }
  return out;
}

/** The commands a page places, once each in page order, whether alone or in a command row. */
export function kinSpaceCommandsOf(parts: readonly KinSpaceBlock[]): KinSpaceCommand[] {
  const out = new Set<KinSpaceCommand>();
  for (const part of parts) {
    if (part.hidden) continue;
    if (part.type === "slot" && kinSpaceIsCommand(part.slot)) out.add(part.slot);
    if (part.type === "container" && kinSpaceCommandRow(part))
      for (const child of part.blocks)
        if (!child.hidden && child.type === "slot" && kinSpaceIsCommand(child.slot))
          out.add(child.slot);
  }
  return [...out];
}

/** A page's command row draws nothing in the body: its commands are in the bar's add. */
export const kinSpaceIsCommandPart = (part: KinSpaceBlock) =>
  (part.type === "slot" && kinSpaceIsCommand(part.slot)) ||
  (part.type === "container" && kinSpaceCommandRow(part));

/**
 * The bar's one add: a plain button for a single runnable add, otherwise one menu labelled
 * `label`. `direct: false` keeps even one add in a menu, beside a home's own add button.
 */
export function kinSpaceAddBar(
  adds: readonly KinSpaceAdd[],
  label: string,
  direct: boolean,
): { readonly actions: AppBarAction[]; readonly menus: AppBarMenu[] } {
  const unique = kinSpaceDedupeAdds(adds);
  const [only] = unique;
  if (!only) return { actions: [], menus: [] };
  if (direct && unique.length === 1 && only.why === undefined)
    return {
      actions: [
        {
          accessibilityLabel: only.title,
          icon: only.icon ?? "plus",
          primary: true,
          ...(only.disabled ? { disabled: true } : {}),
          onPress: only.onPress,
        },
      ],
      menus: [],
    };
  return {
    actions: [],
    menus: [
      {
        title: label,
        icon: "plus",
        primary: true,
        items: unique.map((add) => ({
          id: add.id,
          title: add.title,
          ...(typeof add.icon === "string" ? { icon: add.icon } : {}),
          ...(add.why === undefined ? {} : { subtitle: add.why }),
          ...(add.disabled || add.why !== undefined ? { disabled: true } : {}),
          onPress: add.onPress,
        })),
      },
    ],
  };
}
