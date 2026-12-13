import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import { useKinHostAt } from "./state/useKinHost";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { KIN_SPACE_COMMANDS, type KinSpaceCommand } from "@t3tools/contracts";
import { useState } from "react";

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
  kinImportClientsCommand,
  kinNewClientCommand,
  kinNewDealCommand,
  kinNewProspectCommand,
  type KinSpaceAdd,
  type KinSpaceCommandSpec,
} from "./state/kinSpaceCommands";
import type { KinSpaceKit } from "./state/kinSpaceKit";
import { useKinBillReader } from "./state/useKinBills";
import { useKinOpenBillsChat } from "./state/useKinOpenChat";
import { useKinSectionNamed, useKinSectionOn } from "./state/useKinShell";

const NO_TASK_NARROW = { party: null, project: null } as const;

/**
 * The commands a page places, as entries of the bar's add. Each keeps its own gates and opens its
 * canonical form or callback; a layout supplies neither the label nor any arguments.
 */
export function useKinSpaceCommandAdds(
  kit: KinSpaceKit,
  commands: readonly KinSpaceCommand[],
): KinSpaceAdd[] {
  const navigation = useNavigation();
  const { target, view } = kit;
  const { environmentId } = target;
  const placed = commands.length ? environmentId : null;
  const clientsOn = useKinSectionOn(placed, "clients");
  const dealsOn = useKinSectionOn(placed, "deals");
  const seesClients = useKinSeesClients(placed);
  const ownerLevel = useKinIsOwnerLevel(environmentId);
  const named = useKinSectionNamed(environmentId);
  const connected = kinHostLink(useKinHostAt(environmentId)) === "connected";
  const newTask = useKinTasksAdd(target, NO_TASK_NARROW);
  const newProject = useKinProjectsAdd(target);
  const canCreateClient = useAtomValue(kinClient.workClientCreate.permissionAtom(environmentId));
  const canAddDeal = useAtomValue(kinClient.workDealCreate.permissionAtom(environmentId));
  const canImport = useAtomValue(kinClient.importApply.permissionAtom(environmentId));
  const access = useKinMoneyAccess(target);
  const moneyPermitted = {
    newInvoice: useAtomValue(kinClient.workNewInvoice.permissionAtom(environmentId)),
    newExpense: useAtomValue(kinClient.workNewExpense.permissionAtom(environmentId)),
    newReceipt: useAtomValue(kinClient.makeReceipt.permissionAtom(environmentId)),
    exchangeRates: useAtomValue(kinClient.companyRead.permissionAtom(environmentId)),
  };
  const canBills = useAtomValue(kinClient.billsAdd.permissionAtom(environmentId));
  const viewOwnerLevel = view.ownerLevel;
  const reader = useKinBillReader(
    commands.includes("addBills")
      ? kinBillsReaderTarget({ target, access, viewOwnerLevel, canBills })
      : null,
  );
  const openBills = useKinOpenBillsChat();
  // A menu closes on its tap, and the entry stays greyed until the chat opens or fails.
  const [opening, setOpening] = useState(false);
  const pressBills = (action: Extract<KinSpaceCommandSpec["action"], { _tag: "openBills" }>) => {
    if (opening) return;
    setOpening(true);
    void openBills(action.environmentId, action.orgId, action.agentId)
      .catch(() => kit.m(KIN_SPACE_COPY.drawFailed))
      .then((problem) => {
        setOpening(false);
        if (problem !== null) Dialog.alert(problem);
      });
  };

  const fromSpec = (spec: KinSpaceCommandSpec | null): KinSpaceAdd | null => {
    if (spec === null) return null;
    const { action } = spec;
    const add = { id: spec.command, title: spec.label, icon: spec.icon };
    switch (action._tag) {
      case "openBills":
        return {
          ...add,
          disabled: opening,
          onPress: () => pressBills(action),
        };
      case "navigate":
        return {
          ...add,
          onPress: () => {
            switch (action.screen) {
              case "KinClientForm":
                return navigation.navigate("KinClientForm", action.params);
              case "KinDealNew":
                return navigation.navigate("KinDealNew", action.params);
              case "KinImport":
                return navigation.navigate("KinImport", action.params);
              case "KinInvoiceNew":
                return navigation.navigate("KinInvoiceNew", action.params);
              case "KinExpenseNew":
                return navigation.navigate("KinExpenseNew", action.params);
              case "KinReceiptNew":
                return navigation.navigate("KinReceiptNew", action.params);
              case "KinRates":
                return navigation.navigate("KinRates", action.params);
            }
          },
        };
    }
  };

  const one = (command: KinSpaceCommand): KinSpaceAdd | null => {
    switch (command) {
      case "newTask":
        return newTask === null
          ? null
          : {
              id: command,
              title: KIN_SPACE_COMMANDS.newTask,
              icon: newTask.icon,
              disabled: newTask.disabled === true,
              onPress: newTask.onPress,
            };
      case "newProject":
        return !clientsOn || newProject === null
          ? null
          : {
              id: command,
              title: KIN_SPACE_COMMANDS.newProject,
              icon: "plus",
              disabled: !connected,
              onPress: newProject.onPress,
            };
      case "newClient":
        return fromSpec(
          kinNewClientCommand({
            target,
            clientsOn,
            ownerLevel,
            viewOwnerLevel,
            canCreate: canCreateClient,
            named,
          }),
        );
      case "newProspect":
        return fromSpec(
          kinNewProspectCommand({ target, clientsOn, seesClients, canCreate: canCreateClient }),
        );
      case "newDeal":
        return fromSpec(
          kinNewDealCommand({ target, dealsOn: dealsOn && clientsOn, seesClients, canAddDeal }),
        );
      case "importClients":
        return fromSpec(
          kinImportClientsCommand({
            target,
            clientsOn,
            ownerLevel,
            viewOwnerLevel,
            canImport,
            named,
          }),
        );
      case "newInvoice":
      case "newExpense":
      case "newReceipt":
      case "exchangeRates":
        return fromSpec(
          kinMoneyFormCommand({
            command,
            target,
            access,
            viewOwnerLevel,
            permitted: moneyPermitted[command],
          }),
        );
      case "addBills":
        return fromSpec(kinAddBillsCommand({ target, access, viewOwnerLevel, canBills, reader }));
    }
  };
  return commands.flatMap((command) => one(command) ?? []);
}
