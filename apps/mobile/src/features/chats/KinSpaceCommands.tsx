import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import { useKinHostAt } from "./state/useKinHost";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { KIN_SPACE_COMMANDS, type KinSpaceCommand } from "@t3tools/contracts";
import { useRef, useState } from "react";

import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { useKinTasksAdd } from "./KinTasksList";
import { useKinProjectsAdd } from "./KinWorkLists";
import { useKinMoneyAccess } from "./KinWorkMoney";
import { useKinIsOwnerLevel, useKinSeesClients } from "./state/kinChatOnly";
import { kinClient } from "./state/kinClient";
import {
  kinAddBillsCommand,
  kinBillsReaderTarget,
  kinMoneyFormCommand,
  type MoneyFormCommand,
  kinImportClientsCommand,
  kinNewClientCommand,
  kinNewDealCommand,
  kinNewProspectCommand,
  type KinSpaceCommandSpec,
} from "./state/kinSpaceCommands";
import type { KinSpaceKit } from "./state/kinSpaceKit";
import { useKinBillReader } from "./state/useKinBills";
import { useKinOpenBillsChat } from "./state/useKinOpenChat";
import { useKinSectionNamed, useKinSectionOn } from "./state/useKinShell";
import type { KinWorkTarget } from "./state/useKinWork";

const NO_TASK_NARROW = { party: null, project: null } as const;

/**
 * Individually composable Space command slots. Each command mounts only its own permission gates
 * and opens its canonical form or callback directly, never using layout text as the label.
 */
export function KinSpaceCommandSlot({
  kit,
  command,
}: {
  readonly kit: KinSpaceKit;
  readonly command: KinSpaceCommand;
}) {
  switch (command) {
    case "newTask":
      return <NewTaskCommand target={kit.target} />;
    case "newProject":
      return <NewProjectCommand target={kit.target} />;
    case "newClient":
      return <NewClientCommand kit={kit} />;
    case "newProspect":
      return <NewProspectCommand target={kit.target} />;
    case "newDeal":
      return <NewDealCommand target={kit.target} />;
    case "importClients":
      return <ImportClientsCommand kit={kit} />;
    case "newInvoice":
    case "newExpense":
    case "newReceipt":
    case "exchangeRates":
      return <MoneyForm kit={kit} command={command} />;
    case "addBills":
      return <AddBillsCommand kit={kit} />;
  }
}

function CommandNavigateButton({ spec }: { readonly spec: KinSpaceCommandSpec | null }) {
  const navigation = useNavigation();
  if (spec === null || spec.action._tag !== "navigate") return null;
  const { action } = spec;
  const open = () => {
    switch (action.screen) {
      case "KinClientForm":
        navigation.navigate("KinClientForm", action.params);
        return;
      case "KinDealNew":
        navigation.navigate("KinDealNew", action.params);
        return;
      case "KinImport":
        navigation.navigate("KinImport", action.params);
        return;
      case "KinInvoiceNew":
        navigation.navigate("KinInvoiceNew", action.params);
        return;
      case "KinExpenseNew":
        navigation.navigate("KinExpenseNew", action.params);
        return;
      case "KinReceiptNew":
        navigation.navigate("KinReceiptNew", action.params);
        return;
      case "KinRates":
        navigation.navigate("KinRates", action.params);
        return;
    }
  };
  return <Button tone="secondary" icon={spec.icon} label={spec.label} onPress={open} />;
}

function NewTaskCommand({ target }: { readonly target: KinWorkTarget }) {
  const action = useKinTasksAdd(target, NO_TASK_NARROW);
  if (action === null) return null;
  return (
    <Button
      tone="secondary"
      icon={action.icon}
      label={KIN_SPACE_COMMANDS.newTask}
      disabled={action.disabled === true}
      onPress={action.onPress}
    />
  );
}

function NewProjectCommand({ target }: { readonly target: KinWorkTarget }) {
  const clientsOn = useKinSectionOn(target.environmentId, "clients");
  const action = useKinProjectsAdd(target);
  const connected = kinHostLink(useKinHostAt(target.environmentId)) === "connected";
  if (!clientsOn || action === null) return null;
  return (
    <Button
      tone="secondary"
      icon="plus"
      label={KIN_SPACE_COMMANDS.newProject}
      disabled={!connected}
      onPress={action.onPress}
    />
  );
}

function NewClientCommand({ kit }: { readonly kit: KinSpaceKit }) {
  const { environmentId } = kit.target;
  const spec = kinNewClientCommand({
    target: kit.target,
    clientsOn: useKinSectionOn(environmentId, "clients"),
    ownerLevel: useKinIsOwnerLevel(environmentId),
    viewOwnerLevel: kit.view.ownerLevel,
    canCreate: useAtomValue(kinClient.workClientCreate.permissionAtom(environmentId)),
    named: useKinSectionNamed(environmentId),
  });
  return <CommandNavigateButton spec={spec} />;
}

function NewProspectCommand({ target }: { readonly target: KinWorkTarget }) {
  const { environmentId } = target;
  const spec = kinNewProspectCommand({
    target,
    clientsOn: useKinSectionOn(environmentId, "clients"),
    seesClients: useKinSeesClients(environmentId),
    canCreate: useAtomValue(kinClient.workClientCreate.permissionAtom(environmentId)),
  });
  return <CommandNavigateButton spec={spec} />;
}

function NewDealCommand({ target }: { readonly target: KinWorkTarget }) {
  const { environmentId } = target;
  const clientsOn = useKinSectionOn(environmentId, "clients");
  const spec = kinNewDealCommand({
    target,
    dealsOn: useKinSectionOn(environmentId, "deals") && clientsOn,
    seesClients: useKinSeesClients(environmentId),
    canAddDeal: useAtomValue(kinClient.workDealCreate.permissionAtom(environmentId)),
  });
  return <CommandNavigateButton spec={spec} />;
}

function ImportClientsCommand({ kit }: { readonly kit: KinSpaceKit }) {
  const { environmentId } = kit.target;
  const spec = kinImportClientsCommand({
    target: kit.target,
    clientsOn: useKinSectionOn(environmentId, "clients"),
    ownerLevel: useKinIsOwnerLevel(environmentId),
    viewOwnerLevel: kit.view.ownerLevel,
    canImport: useAtomValue(kinClient.importApply.permissionAtom(environmentId)),
    named: useKinSectionNamed(environmentId),
  });
  return <CommandNavigateButton spec={spec} />;
}

function MoneyForm({
  kit,
  command,
}: {
  readonly kit: KinSpaceKit;
  readonly command: MoneyFormCommand;
}) {
  const permission = {
    newInvoice: kinClient.workNewInvoice,
    newExpense: kinClient.workNewExpense,
    newReceipt: kinClient.makeReceipt,
    exchangeRates: kinClient.companyRead,
  }[command];
  const spec = kinMoneyFormCommand({
    command,
    target: kit.target,
    access: useKinMoneyAccess(kit.target),
    viewOwnerLevel: kit.view.ownerLevel,
    permitted: useAtomValue(permission.permissionAtom(kit.target.environmentId)),
  });
  return <CommandNavigateButton spec={spec} />;
}

function AddBillsCommand({ kit }: { readonly kit: KinSpaceKit }) {
  const access = useKinMoneyAccess(kit.target);
  const canBills = useAtomValue(kinClient.billsAdd.permissionAtom(kit.target.environmentId));
  const readerTarget = kinBillsReaderTarget({
    target: kit.target,
    access,
    viewOwnerLevel: kit.view.ownerLevel,
    canBills,
  });
  const reader = useKinBillReader(readerTarget);
  const openBills = useKinOpenBillsChat();
  const openingRef = useRef(false);
  const [opening, setOpening] = useState(false);
  const spec = kinAddBillsCommand({
    target: kit.target,
    access,
    viewOwnerLevel: kit.view.ownerLevel,
    canBills,
    reader,
  });
  if (spec === null || spec.action._tag !== "openBills") return null;
  const { action } = spec;
  const open = async () => {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    const problem = await openBills(action.environmentId, action.orgId, action.agentId).catch(() =>
      kit.m(KIN_SPACE_COPY.drawFailed),
    );
    openingRef.current = false;
    setOpening(false);
    if (problem !== null) Dialog.alert(problem);
  };
  return (
    <Button
      tone="secondary"
      icon={spec.icon}
      label={spec.label}
      loading={opening}
      onPress={() => void open()}
    />
  );
}
