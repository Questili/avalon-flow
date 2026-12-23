import { avalonSectionOn } from "@t3tools/client-runtime/avalon/avalonShell";
import {
  avalonSpaceMoneyPageTarget,
  type AvalonSpaceMoneyPageCommand,
} from "@t3tools/client-runtime/avalon/avalonSpaceAdd";
import {
  AVALON_SPACE_COMMANDS,
  avalonSpaceCommandRow,
  avalonSpaceIsCommand,
  type EnvironmentId,
  type AvalonAgentId,
  type AvalonListDefinition,
  type AvalonOrgId,
  type AvalonSpaceBlock,
  type AvalonSpaceCommand,
} from "@t3tools/contracts";

import type { AppBarAction, AppBarMenu } from "../../../components/ui/AppBar.types";
import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import type { AvalonMoneyAccess } from "../AvalonWorkMoney";

export interface AvalonSpaceCommandTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}

export type AvalonSpaceCommandAction =
  | {
      readonly _tag: "navigate";
      readonly screen: "AvalonClientForm";
      readonly params: {
        readonly environmentId: EnvironmentId;
        readonly orgId: AvalonOrgId;
        readonly prospect?: true;
      };
    }
  | {
      readonly _tag: "navigate";
      readonly screen: "AvalonDealNew" | "AvalonImport";
      readonly params: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId };
    }
  | {
      readonly _tag: "navigate";
      readonly screen:
        | "AvalonInvoiceNew"
        | "AvalonExpenseNew"
        | "AvalonReceiptNew"
        | "AvalonRates"
        | "AvalonDates"
        | "AvalonSubscriptions"
        | "AvalonBills";
      readonly params: { readonly environmentId: string; readonly orgId: string };
    }
  | {
      readonly _tag: "navigate";
      readonly screen: "AvalonMoneyPage";
      readonly params: {
        readonly environmentId: string;
        readonly orgId: string;
        readonly page: "month" | "outlook" | "setup";
      };
    }
  | {
      readonly _tag: "navigate";
      readonly screen: "AvalonList";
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
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
    };

export interface AvalonSpaceCommandSpec {
  readonly command: AvalonSpaceCommand;
  readonly label: string;
  readonly icon: AppSymbolName;
  /** True for forms and host actions that cannot run offline; false for read-only page links. */
  readonly requiresConnection: boolean;
  readonly action: AvalonSpaceCommandAction;
}

const moneyRouteParams = (target: AvalonSpaceCommandTarget) => ({
  environmentId: String(target.environmentId),
  orgId: String(target.orgId),
});

export function avalonMoneyOwnerReady(
  access: AvalonMoneyAccess,
  viewOwnerLevel: boolean | undefined,
): Extract<AvalonMoneyAccess, { readonly _tag: "allowed" }> | null {
  if (viewOwnerLevel === false || access._tag !== "allowed" || !access.ownerLevel) return null;
  return access;
}

export function avalonMoneyCommandReady(
  access: AvalonMoneyAccess,
  viewOwnerLevel: boolean | undefined,
): Extract<AvalonMoneyAccess, { readonly _tag: "allowed" }> | null {
  const allowed = avalonMoneyOwnerReady(access, viewOwnerLevel);
  if (allowed === null || allowed.countryNeeded) return null;
  return allowed;
}

const OWNER_CLIENT_COMMANDS = {
  newClient: {
    icon: "plus",
    action: (params: AvalonSpaceCommandTarget): AvalonSpaceCommandAction => ({
      _tag: "navigate",
      screen: "AvalonClientForm",
      params,
    }),
  },
  importClients: {
    icon: "tray.and.arrow.down",
    action: (params: AvalonSpaceCommandTarget): AvalonSpaceCommandAction => ({
      _tag: "navigate",
      screen: "AvalonImport",
      params,
    }),
  },
} as const;
export type OwnerClientCommand = keyof typeof OWNER_CLIENT_COMMANDS;

export function avalonOwnerClientCommand(input: {
  readonly target: AvalonSpaceCommandTarget;
  readonly command: OwnerClientCommand;
  readonly clientsOn: boolean;
  readonly ownerLevel: boolean;
  readonly viewOwnerLevel: boolean | undefined;
  readonly permitted: boolean;
  readonly named: (text: string) => string;
}): AvalonSpaceCommandSpec | null {
  if (!input.clientsOn || !input.ownerLevel || input.viewOwnerLevel === false || !input.permitted)
    return null;
  const { icon, action } = OWNER_CLIENT_COMMANDS[input.command];
  return {
    command: input.command,
    label: input.named(AVALON_SPACE_COMMANDS[input.command]),
    icon,
    requiresConnection: true,
    action: action({ environmentId: input.target.environmentId, orgId: input.target.orgId }),
  };
}

export type PipelineCommand = "newProspect" | "newDeal";

export function avalonPipelineCommand(input: {
  readonly target: AvalonSpaceCommandTarget;
  readonly command: PipelineCommand;
  readonly enabled: boolean;
  readonly seesClients: boolean | null;
  readonly permitted: boolean;
}): AvalonSpaceCommandSpec | null {
  if (!input.enabled || input.seesClients !== true || !input.permitted) return null;
  const params = { environmentId: input.target.environmentId, orgId: input.target.orgId };
  return {
    command: input.command,
    label: AVALON_SPACE_COMMANDS[input.command],
    icon: "plus",
    requiresConnection: true,
    action:
      input.command === "newProspect"
        ? { _tag: "navigate", screen: "AvalonClientForm", params: { ...params, prospect: true } }
        : { _tag: "navigate", screen: "AvalonDealNew", params },
  };
}

const MONEY_FORMS = {
  newInvoice: { screen: "AvalonInvoiceNew", icon: "doc.text" },
  newExpense: { screen: "AvalonExpenseNew", icon: "tag" },
  newReceipt: { screen: "AvalonReceiptNew", icon: "doc.text" },
  exchangeRates: { screen: "AvalonRates", icon: "arrow.left.arrow.right" },
} as const;
export type MoneyFormCommand = keyof typeof MONEY_FORMS;

export function avalonMoneyFormCommand(input: {
  readonly target: AvalonSpaceCommandTarget;
  readonly command: MoneyFormCommand;
  readonly access: AvalonMoneyAccess;
  readonly viewOwnerLevel: boolean | undefined;
  readonly permitted: boolean;
}): AvalonSpaceCommandSpec | null {
  const { command, target } = input;
  const ready = avalonMoneyCommandReady(input.access, input.viewOwnerLevel);
  if (!ready || !input.permitted) return null;
  if (command === "newInvoice" && !avalonSectionOn(ready.shell, "invoices")) return null;
  const { icon, screen } = MONEY_FORMS[command];
  return {
    command,
    icon,
    label: AVALON_SPACE_COMMANDS[command],
    requiresConnection: true,
    action: { _tag: "navigate", screen, params: moneyRouteParams(target) },
  };
}

export function avalonBillsReaderTarget(input: {
  readonly target: AvalonSpaceCommandTarget;
  readonly access: AvalonMoneyAccess;
  readonly viewOwnerLevel: boolean | undefined;
  readonly canBills: boolean;
}): AvalonSpaceCommandTarget | null {
  return input.canBills && avalonMoneyCommandReady(input.access, input.viewOwnerLevel) !== null
    ? input.target
    : null;
}

export function avalonAddBillsCommand(input: {
  readonly target: AvalonSpaceCommandTarget;
  readonly access: AvalonMoneyAccess;
  readonly viewOwnerLevel: boolean | undefined;
  readonly canBills: boolean;
  readonly reader: { readonly agentId: AvalonAgentId } | null | undefined;
}): AvalonSpaceCommandSpec | null {
  if (avalonBillsReaderTarget(input) === null || input.reader == null) return null;
  return {
    command: "addBills",
    label: AVALON_SPACE_COMMANDS.addBills,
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

export type MoneyPageCommand = AvalonSpaceMoneyPageCommand;

const MONEY_PAGE_META = {
  moneyDates: { icon: "calendar.badge.clock", screen: "AvalonDates" },
  moneySubscriptions: { icon: "arrow.triangle.2.circlepath", screen: "AvalonSubscriptions" },
  moneyBills: { icon: "doc.text", screen: "AvalonBills" },
  moneyMonth: { icon: "banknote", screen: "AvalonMoneyPage", page: "month" },
  moneyOutlook: { icon: "clock", screen: "AvalonMoneyPage", page: "outlook" },
  moneyReports: { icon: "chart.bar.xaxis", screen: "AvalonMoneyPage", page: "setup" },
  // Goals live in Reports on mobile, matching web's Reports target.
  moneyGoals: { icon: "target", screen: "AvalonMoneyPage", page: "setup" },
} as const;

export function avalonMoneyListsNeeded(input: {
  readonly commands: readonly AvalonSpaceCommand[];
  readonly access: AvalonMoneyAccess;
  readonly viewOwnerLevel: boolean | undefined;
}): boolean {
  if (!input.commands.includes("moneyInvoices") && !input.commands.includes("moneyQuotes"))
    return false;
  const ready = avalonMoneyCommandReady(input.access, input.viewOwnerLevel);
  return ready !== null && avalonSectionOn(ready.shell, "invoices");
}

export function avalonMoneyGoalsNeeded(input: {
  readonly commands: readonly AvalonSpaceCommand[];
  readonly access: AvalonMoneyAccess;
  readonly viewOwnerLevel: boolean | undefined;
}): boolean {
  return (
    input.commands.includes("moneyGoals") &&
    avalonMoneyCommandReady(input.access, input.viewOwnerLevel) !== null
  );
}

export function avalonMoneyPageCommand(input: {
  readonly target: AvalonSpaceCommandTarget;
  readonly command: MoneyPageCommand;
  readonly access: AvalonMoneyAccess;
  readonly viewOwnerLevel: boolean | undefined;
  readonly canDates?: boolean;
  readonly canReadBills?: boolean;
  readonly lists?: ReadonlyArray<AvalonListDefinition>;
  readonly goals?: { readonly ready: boolean; readonly count: number; readonly canSave: boolean };
}): AvalonSpaceCommandSpec | null {
  const owner = avalonMoneyOwnerReady(input.access, input.viewOwnerLevel);
  if (owner === null) return null;
  const resolved = avalonSpaceMoneyPageTarget({
    command: input.command,
    ownerLevel: true,
    countryNeeded: owner.countryNeeded,
    shell: owner.shell,
    canDates: input.canDates,
    canReadBills: input.canReadBills,
    lists: input.lists,
    goals: input.goals,
  });
  if (resolved === null) return null;
  const params = moneyRouteParams(input.target);
  if (resolved.kind === "list") {
    return {
      command: input.command,
      label: AVALON_SPACE_COMMANDS[input.command],
      icon: input.command === "moneyInvoices" ? "doc.text" : "doc",
      requiresConnection: false,
      action: {
        _tag: "navigate",
        screen: "AvalonList",
        params: {
          ...params,
          list: resolved.open.list,
          filter: JSON.stringify(resolved.open.filter),
        },
      },
    };
  }
  const meta = MONEY_PAGE_META[resolved.command];
  return {
    command: input.command,
    label: AVALON_SPACE_COMMANDS[input.command],
    icon: meta.icon,
    requiresConnection: false,
    action:
      meta.screen === "AvalonMoneyPage"
        ? { _tag: "navigate", screen: meta.screen, params: { ...params, page: meta.page } }
        : { _tag: "navigate", screen: meta.screen, params },
  };
}

/** One way to add from a Space page, gathered into the bar's single add. */
export interface AvalonSpaceAdd {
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

/** Turns a resolved command spec into a bar entry with consistent offline/busy gating and dedupe key. */
export function avalonSpaceCommandAdd(
  spec: Pick<AvalonSpaceCommandSpec, "command" | "label" | "icon" | "requiresConnection">,
  options: {
    readonly connected: boolean;
    readonly busy?: boolean;
    readonly onPress: () => void;
  },
): AvalonSpaceAdd {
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
export function avalonSpaceDedupeAdds(adds: readonly AvalonSpaceAdd[]): AvalonSpaceAdd[] {
  const seen = new Set<string>();
  const out: AvalonSpaceAdd[] = [];
  for (const add of adds) {
    const key = add.same ?? add.id;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(add);
  }
  return out;
}

/** The commands a page places, once each in page order, whether alone or in a command row. */
export function avalonSpaceCommandsOf(parts: readonly AvalonSpaceBlock[]): AvalonSpaceCommand[] {
  const out = new Set<AvalonSpaceCommand>();
  for (const part of parts) {
    if (part.hidden) continue;
    if (part.type === "slot" && avalonSpaceIsCommand(part.slot)) out.add(part.slot);
    if (part.type === "container" && avalonSpaceCommandRow(part))
      for (const child of part.blocks)
        if (!child.hidden && child.type === "slot" && avalonSpaceIsCommand(child.slot))
          out.add(child.slot);
  }
  return [...out];
}

/** A page's command row draws nothing in the body: its commands are in the bar's add. */
export const avalonSpaceIsCommandPart = (part: AvalonSpaceBlock) =>
  (part.type === "slot" && avalonSpaceIsCommand(part.slot)) ||
  (part.type === "container" && avalonSpaceCommandRow(part));

/**
 * The bar's one add: a plain button for a single runnable add, otherwise one menu labelled
 * `label`. `direct: false` keeps even one add in a menu, beside a home's own add button.
 */
export function avalonSpaceAddBar(
  adds: readonly AvalonSpaceAdd[],
  label: string,
  direct: boolean,
): { readonly actions: AppBarAction[]; readonly menus: AppBarMenu[] } {
  const unique = avalonSpaceDedupeAdds(adds);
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
