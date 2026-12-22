import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonSpaceCommandParty } from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  AVALON_SPACE_COMMANDS,
  type AvalonSpaceCommand,
  type AvalonSpacePage,
} from "@t3tools/contracts";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { useAvalonTasksAdd } from "./AvalonTasksList";
import { useAvalonProjectsAdd } from "./AvalonWorkLists";
import { useAvalonMoneyAccess } from "./AvalonWorkMoney";
import { useAvalonIsOwnerLevel, useAvalonSeesClients } from "./state/avalonChatOnly";
import { avalonClient } from "./state/avalonClient";
import {
  avalonAddBillsCommand,
  avalonBillsReaderTarget,
  avalonMoneyFormCommand,
  avalonMoneyGoalsNeeded,
  avalonMoneyListsNeeded,
  avalonMoneyPageCommand,
  avalonOwnerClientCommand,
  avalonPipelineCommand,
  avalonSpaceCommandAdd,
  avalonSpaceDedupeAdds,
  type AvalonSpaceAdd,
  type AvalonSpaceCommandSpec,
  type OwnerClientCommand,
} from "./state/avalonSpaceCommands";
import type { AvalonSpaceKit } from "./state/avalonSpaceKit";
import { useAvalonGoals } from "./state/useAvalonAttention";
import { useAvalonBillReader } from "./state/useAvalonBills";
import { useAvalonHostAt } from "./state/useAvalonHost";
import { avalonListsOf, useAvalonLists } from "./state/useAvalonMoney";
import { useAvalonOpenBillsChat } from "./state/useAvalonOpenChat";
import { useAvalonSectionNamed, useAvalonSectionOn } from "./state/useAvalonShell";

/**
 * The commands a page places, as entries of the bar's add. Each keeps its own gates and opens its
 * canonical form, screen or callback; a layout supplies neither the label nor any arguments.
 */
export function useAvalonSpaceCommandAdds(
  kit: AvalonSpaceKit,
  commands: readonly AvalonSpaceCommand[],
  page: AvalonSpacePage | undefined,
): AvalonSpaceAdd[] {
  const navigation = useNavigation();
  const { target, view } = kit;
  const { environmentId } = target;
  const placed = commands.length ? environmentId : null;
  const clientsOn = useAvalonSectionOn(placed, "clients");
  const dealsOn = useAvalonSectionOn(placed, "deals");
  const seesClients = useAvalonSeesClients(placed);
  const ownerLevel = useAvalonIsOwnerLevel(environmentId);
  const named = useAvalonSectionNamed(environmentId);
  const connected = avalonHostLink(useAvalonHostAt(environmentId)) === "connected";
  const party = avalonSpaceCommandParty(kit, page, clientsOn && seesClients === true);
  const newTask = useAvalonTasksAdd(target, { party, project: null });
  const newProject = useAvalonProjectsAdd(target, party);
  const canCreateClient = useAtomValue(avalonClient.workClientCreate.permissionAtom(environmentId));
  const canAddDeal = useAtomValue(avalonClient.workDealCreate.permissionAtom(environmentId));
  const canImport = useAtomValue(avalonClient.importApply.permissionAtom(environmentId));
  const canDates = useAtomValue(avalonClient.workDates.permissionAtom(environmentId));
  const canReadBills = useAtomValue(avalonClient.billsRead.permissionAtom(environmentId));
  const access = useAvalonMoneyAccess(target);
  const moneyPermitted = {
    newInvoice: useAtomValue(avalonClient.workNewInvoice.permissionAtom(environmentId)),
    newExpense: useAtomValue(avalonClient.workNewExpense.permissionAtom(environmentId)),
    newReceipt: useAtomValue(avalonClient.makeReceipt.permissionAtom(environmentId)),
    exchangeRates: useAtomValue(avalonClient.companyRead.permissionAtom(environmentId)),
  };
  const canBills = useAtomValue(avalonClient.billsAdd.permissionAtom(environmentId));
  const viewOwnerLevel = view.ownerLevel;
  const reader = useAvalonBillReader(
    commands.includes("addBills")
      ? avalonBillsReaderTarget({ target, access, viewOwnerLevel, canBills })
      : null,
  );
  const moneyLists = avalonListsOf(
    useAvalonLists(target, {
      enabled: avalonMoneyListsNeeded({ commands, access, viewOwnerLevel }),
      money: true,
    }),
  );
  const moneyGoals = useAvalonGoals(target, {
    enabled: avalonMoneyGoalsNeeded({ commands, access, viewOwnerLevel }),
    money: true,
  });
  const ownerClient = (command: OwnerClientCommand, permitted: boolean) =>
    avalonOwnerClientCommand({
      command,
      target,
      clientsOn,
      ownerLevel,
      viewOwnerLevel,
      permitted,
      named,
    });
  const openBills = useAvalonOpenBillsChat();
  // A menu closes on its tap, and the entry stays greyed until the chat opens or fails.
  const [opening, setOpening] = useState(false);
  const pressBills = (action: Extract<AvalonSpaceCommandSpec["action"], { _tag: "openBills" }>) => {
    if (opening || !connected) return;
    setOpening(true);
    void openBills(action.environmentId, action.orgId, action.agentId)
      .catch(() => kit.m(AVALON_SPACE_COPY.drawFailed))
      .then((problem) => {
        setOpening(false);
        if (problem !== null) Dialog.alert(problem);
      });
  };

  const fromSpec = (spec: AvalonSpaceCommandSpec | null): AvalonSpaceAdd | null => {
    if (spec === null) return null;
    const { action } = spec;
    switch (action._tag) {
      case "openBills":
        return avalonSpaceCommandAdd(spec, {
          connected,
          busy: opening,
          onPress: () => pressBills(action),
        });
      case "navigate":
        return avalonSpaceCommandAdd(spec, {
          connected,
          onPress: () => {
            switch (action.screen) {
              case "AvalonClientForm":
                return navigation.navigate("AvalonClientForm", action.params);
              case "AvalonDealNew":
                return navigation.navigate("AvalonDealNew", action.params);
              case "AvalonImport":
                return navigation.navigate("AvalonImport", action.params);
              case "AvalonInvoiceNew":
                return navigation.navigate("AvalonInvoiceNew", action.params);
              case "AvalonExpenseNew":
                return navigation.navigate("AvalonExpenseNew", action.params);
              case "AvalonReceiptNew":
                return navigation.navigate("AvalonReceiptNew", action.params);
              case "AvalonRates":
                return navigation.navigate("AvalonRates", action.params);
              case "AvalonDates":
                return navigation.navigate("AvalonDates", action.params);
              case "AvalonSubscriptions":
                return navigation.navigate("AvalonSubscriptions", action.params);
              case "AvalonBills":
                return navigation.navigate("AvalonBills", action.params);
              case "AvalonMoneyPage":
                return navigation.navigate("AvalonMoneyPage", action.params);
              case "AvalonList":
                return navigation.navigate("AvalonList", action.params);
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

  const one = (command: AvalonSpaceCommand): AvalonSpaceAdd | null => {
    switch (command) {
      case "newTask":
        return newTask === null
          ? null
          : avalonSpaceCommandAdd(
              {
                command,
                label: AVALON_SPACE_COMMANDS.newTask,
                icon: newTask.icon,
                requiresConnection: true,
              },
              { connected, busy: newTask.disabled === true, onPress: newTask.onPress },
            );
      case "newProject":
        return !clientsOn || newProject === null
          ? null
          : avalonSpaceCommandAdd(
              {
                command,
                label: AVALON_SPACE_COMMANDS.newProject,
                icon: "plus",
                requiresConnection: true,
              },
              { connected, onPress: newProject.onPress },
            );
      case "newClient":
        return fromSpec(ownerClient(command, canCreateClient));
      case "newProspect":
        return fromSpec(
          avalonPipelineCommand({
            command,
            target,
            enabled: clientsOn,
            seesClients,
            permitted: canCreateClient,
          }),
        );
      case "newDeal":
        return fromSpec(
          avalonPipelineCommand({
            command,
            target,
            enabled: dealsOn && clientsOn,
            seesClients,
            permitted: canAddDeal,
          }),
        );
      case "importClients":
        return fromSpec(ownerClient(command, canImport));
      case "newInvoice":
      case "newExpense":
      case "newReceipt":
      case "exchangeRates":
        return fromSpec(
          avalonMoneyFormCommand({
            command,
            target,
            access,
            viewOwnerLevel,
            permitted: moneyPermitted[command],
          }),
        );
      case "addBills":
        return fromSpec(
          avalonAddBillsCommand({ target, access, viewOwnerLevel, canBills, reader }),
        );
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
          avalonMoneyPageCommand({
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
  return avalonSpaceDedupeAdds(commands.flatMap((command) => one(command) ?? []));
}
