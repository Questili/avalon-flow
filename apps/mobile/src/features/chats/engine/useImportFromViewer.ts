import { useNavigation, useNavigationState } from "@react-navigation/native";
import {
  AVALON_IMPORT_FILE,
  avalonImportFileName,
} from "@t3tools/client-runtime/avalon/engine/importFile";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react-native";

import { AVALON_ACTION_ICONS } from "../components/avalonMenus";
import type { UseViewerActions } from "../state/avalonViewerActions";
import { useEngineMayImport } from "./importCalls";

/** What the open file's menu adds for a file sent in a chat: importing its rows. */
export const useImportFromViewer: UseViewerActions = (params) => {
  const m = useMessages();
  const navigation = useNavigation();
  const orgId = useNavigationState((state) => {
    const chat = state?.routes[state.index - 1];
    return chat?.name === "AvalonChat" ? (chat.params as { readonly orgId: string }).orgId : null;
  });
  const environmentId = params.environmentId ?? "";
  const mayImport = useEngineMayImport(EnvironmentId.make(environmentId || "none"));
  const name = avalonImportFileName(params);
  if (orgId === null || params.draftKey !== undefined || !mayImport || name === null) return [];
  return [
    {
      id: "avalon-import",
      title: m(AVALON_IMPORT_FILE.action),
      icon: AVALON_ACTION_ICONS.import,
      onPress: () =>
        navigation.navigate("AvalonEngineImportTo", {
          environmentId,
          orgId,
          name,
          file: { from: "chat", id: params.attachmentId, type: params.mimeType },
        }),
    },
  ];
};
