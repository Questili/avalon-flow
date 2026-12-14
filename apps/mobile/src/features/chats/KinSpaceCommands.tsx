import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { kinSpaceCommandParty } from "@t3tools/client-runtime/kin/kinSpaceRecordActions";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinClientsChosenAtom,
  kinClientsChosenKey,
  kinExportClientsInput,
} from "@t3tools/client-runtime/kin/kinWorkClients";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { KIN_SPACE_COMMANDS, type KinSpaceCommand, type KinSpacePage } from "@t3tools/contracts";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { appAtomRegistry } from "../../state/atom-registry";
import { useKinExportList } from "./KinMarketing";
import { useKinTasksAdd } from "./KinTasksList";
import { useKinProjectsAdd } from "./KinWorkLists";
import { useKinMoneyAccess } from "./KinWorkMoney";
import { useKinIsOwnerLevel, useKinSeesClients } from "./state/kinChatOnly";
import { kinClient } from "./state/kinClient";
import {
  kinAddBillsCommand,
  kinBillsReaderTarget,
  kinExportClientsCommand,
  kinImportClientsCommand,
  kinMoneyFormCommand,
  kinMoneyGoalsNeeded,
  kinMoneyListsNeeded,
  kinMoneyPageCommand,
  kinNewClientCommand,
  kinNewDealCommand,
  kinNewProspectCommand,
  kinSpaceCommandAdd,
  kinSpaceDedupeAdds,
  type KinSpaceAdd,
  type KinSpaceCommandSpec,
} from "./state/kinSpaceCommands";
import type { KinSpaceKit } from "./state/kinSpaceKit";
import { useKinGoals } from "./state/useKinAttention";
import { useKinBillReader } from "./state/useKinBills";
import { useKinHostAt } from "./state/useKinHost";
import { kinListsOf, useKinLists } from "./state/useKinMoney";
import { useKinOpenBillsChat } from "./state/useKinOpenChat";
import { useKinSectionNamed, useKinSectionOn } from "./state/useKinShell";
import { useKinProspectsHome } from "./state/useKinSpaces";
import { useKinWorkDirectory } from "./state/useKinWork";

/**
 * The commands a page places, as entries of the bar's add. Each keeps its own gates and opens its
 * canonical form, screen or callback; a layout supplies neither the label nor any arguments.
 */
export function useKinSpaceCommandAdds(
  kit: KinSpaceKit,
  commands: readonly KinSpaceCommand[],
  page: KinSpacePage | undefined,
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
  const party = kinSpaceCommandParty(kit, page, clientsOn && seesClients === true);
  const newTask = useKinTasksAdd(target, { party, project: null });
  const newProject = useKinProjectsAdd(target, party);
  const canCreateClient = useAtomValue(kinClient.workClientCreate.permissionAtom(environmentId));
  const canAddDeal = useAtomValue(kinClient.workDealCreate.permissionAtom(environmentId));
  const canImport = useAtomValue(kinClient.importApply.permissionAtom(environmentId));
  const canExport = useAtomValue(kinClient.workContactsExport.permissionAtom(environmentId));
  const canDates = useAtomValue(kinClient.workDates.permissionAtom(environmentId));
  const canReadBills = useAtomValue(kinClient.billsRead.permissionAtom(environmentId));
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
  const moneyLists = kinListsOf(
    useKinLists(target, {
      enabled: kinMoneyListsNeeded({ commands, access, viewOwnerLevel }),
      money: true,
    }),
  );
  const moneyGoals = useKinGoals(target, {
    enabled: kinMoneyGoalsNeeded({ commands, access, viewOwnerLevel }),
    money: true,
  });
  const exportClientsSpec = commands.includes("exportClients")
    ? kinExportClientsCommand({
        target,
        clientsOn,
        ownerLevel,
        viewOwnerLevel,
        canExport,
        named,
      })
    : null;
  const directory = useKinWorkDirectory(target, exportClientsSpec !== null);
  const prospectsHome = useKinProspectsHome(target);
  const exporter = useKinExportList(target);
  const openBills = useKinOpenBillsChat();
  // A menu closes on its tap, and the entry stays greyed until the chat opens or fails.
  const [opening, setOpening] = useState(false);
  const pressBills = (action: Extract<KinSpaceCommandSpec["action"], { _tag: "openBills" }>) => {
    if (opening || !connected) return;
    setOpening(true);
    void openBills(action.environmentId, action.orgId, action.agentId)
      .catch(() => kit.m(KIN_SPACE_COPY.drawFailed))
      .then((problem) => {
        setOpening(false);
        if (problem !== null) Dialog.alert(problem);
      });
  };
  const pressExportClients = () => {
    if (exporter.state === "busy" || !connected) return;
    const chosen = appAtomRegistry.get(
      kinClientsChosenAtom(kinClientsChosenKey(environmentId, directory.names.me)),
    );
    void exporter
      .run(
        kinExportClientsInput({
          orgId: target.orgId,
          chosen,
          prospectsElsewhere: prospectsHome === true,
        }),
      )
      .then((failure) => {
        if (failure) Dialog.alert(failure);
      });
  };

  const fromSpec = (spec: KinSpaceCommandSpec | null): KinSpaceAdd | null => {
    if (spec === null) return null;
    const { action } = spec;
    switch (action._tag) {
      case "openBills":
        return kinSpaceCommandAdd(spec, {
          connected,
          busy: opening,
          onPress: () => pressBills(action),
        });
      case "exportClients":
        return kinSpaceCommandAdd(spec, {
          connected,
          busy: exporter.state === "busy",
          onPress: pressExportClients,
        });
      case "navigate":
        return kinSpaceCommandAdd(spec, {
          connected,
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
              case "KinDates":
                return navigation.navigate("KinDates", action.params);
              case "KinSubscriptions":
                return navigation.navigate("KinSubscriptions", action.params);
              case "KinBills":
                return navigation.navigate("KinBills", action.params);
              case "KinMoneyPage":
                return navigation.navigate("KinMoneyPage", action.params);
              case "KinList":
                return navigation.navigate("KinList", action.params);
            }
          },
        });
    }
  };

  const goalsGate = {
    ready: moneyGoals.state._tag === "ready",
    count: moneyGoals.state._tag === "ready" ? moneyGoals.state.value.goals.length : 0,
    canSave: moneyGoals.canSave,
  };

  const one = (command: KinSpaceCommand): KinSpaceAdd | null => {
    switch (command) {
      case "newTask":
        return newTask === null
          ? null
          : {
              id: command,
              same: command,
              title: KIN_SPACE_COMMANDS.newTask,
              icon: newTask.icon,
              disabled: newTask.disabled === true || !connected,
              onPress: () => {
                if (newTask.disabled === true || !connected) return;
                newTask.onPress();
              },
            };
      case "newProject":
        return !clientsOn || newProject === null
          ? null
          : {
              id: command,
              same: command,
              title: KIN_SPACE_COMMANDS.newProject,
              icon: "plus",
              disabled: !connected,
              onPress: () => {
                if (!connected) return;
                newProject.onPress();
              },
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
      case "exportClients":
        return fromSpec(exportClientsSpec);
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
      case "moneyDates":
      case "moneySubscriptions":
      case "moneyBills":
      case "moneyMonth":
      case "moneyOutlook":
      case "moneyReports":
      case "moneyInvoices":
      case "moneyQuotes":
      case "moneyGoals":
        return fromSpec(
          kinMoneyPageCommand({
            command,
            target,
            access,
            viewOwnerLevel,
            canDates,
            canReadBills,
            lists: moneyLists,
            goals: goalsGate,
          }),
        );
    }
  };
  return kinSpaceDedupeAdds(commands.flatMap((command) => one(command) ?? []));
}
