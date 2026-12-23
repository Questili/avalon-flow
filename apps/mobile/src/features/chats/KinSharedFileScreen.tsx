import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { KIN_IMPORT_FILE, kinImportFileName } from "@t3tools/client-runtime/kin/engine/importFile";
import { KIN_FILE_SEND } from "@t3tools/client-runtime/kin/kinFileSend";
import { KIN_FILES } from "@t3tools/client-runtime/kin/kinFiles";
import { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react-native";
import { useState } from "react";

import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { KinSendToChatSheet, useKinFileSendMaxBytes } from "./components/KinSendToChatSheet";
import { KinWorkFrame } from "./components/KinWorkPieces";
import { useEngineMayImport } from "./engine/KinEngineImportScreen";
import { KIN_SHARED_FILE } from "./state/kinSharedFile";
import { useKinSharedFileHold } from "./state/kinSharedFileCopy";
import { kinClient } from "./state/kinClient";
import { kinDraftKey } from "./state/kinDraftKey";
import { kinDeviceAttachmentSteps } from "./state/kinDeviceAttachmentSteps";
import { kinSharedFileLanding } from "./state/kinSharedFile";
import { kinStageLocalFile } from "./state/kinStageInBox";
import { kinFiles, useKinFilesChanges } from "./state/useKinFiles";

export type KinSharedFileParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly file: string;
  readonly fileName: string;
  readonly fileType: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);

/**
 * A file another app shared into Kin: save it to Files, send it to a chat, or open it on the
 * import screen that reads its type. The system's copy goes once it is left without being handed on.
 */
export function KinSharedFileScreen({ route }: StaticScreenProps<KinSharedFileParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const { file, fileName, fileType } = route.params;
  const handedOn = useKinSharedFileHold(file);
  const close = () => navigation.goBack();
  if (environmentId === null || orgId === null)
    return (
      <KinWorkFrame title={m(KIN_SHARED_FILE.title)} form onClose={close}>
        <EmptyState
          variant="plain"
          title={m(KIN_FILES.viewerGone)}
          detail={m(KIN_FILES.viewerGoneDetail)}
        />
      </KinWorkFrame>
    );
  const handOn = (screen: "KinFileMove" | "KinBillsAdd", params: object) => {
    handedOn();
    navigation.dispatch(StackActions.replace(screen, params));
  };
  return (
    <KinSharedFileOffers
      environmentId={environmentId}
      orgId={orgId}
      shared={{ uri: file, name: fileName, mimeType: fileType }}
      onClose={close}
      onHandOn={handOn}
    />
  );
}

function KinSharedFileOffers(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly shared: { readonly uri: string; readonly name: string; readonly mimeType: string };
  readonly onClose: () => void;
  readonly onHandOn: (screen: "KinFileMove" | "KinBillsAdd", params: object) => void;
}) {
  const navigation = useNavigation();
  const m = useMessages();
  const { environmentId, orgId, shared } = props;
  const target = { environmentId, orgId };
  const canPost = useAtomValue(kinClient.send.permissionAtom(environmentId));
  const { canChange } = useKinFilesChanges(target, m);
  // Saving starts where a file with no other home is filed: Unfiled, else the top.
  const top = useAtomValue(kinFiles.list({ environmentId, input: { orgId } }));
  const unfiled = AsyncResult.isSuccess(top)
    ? top.value.items.find((item) => item.role === "unfiled")
    : undefined;
  const [sending, setSending] = useState(false);
  const rows = kinImportFileName(shared);
  const canImport = useEngineMayImport(environmentId);
  const offers = kinSharedFileLanding(shared)?.offers ?? [];
  const base = { environmentId: String(environmentId), orgId: String(orgId) };
  const sharedParams = { file: shared.uri, fileName: shared.name, fileType: shared.mimeType };
  const failed = m(KIN_FILES.uploadFailed);
  const maxBytes = useKinFileSendMaxBytes(environmentId);

  return (
    <KinWorkFrame title={m(KIN_SHARED_FILE.title)} form onClose={props.onClose}>
      <Text textRole="body" numberOfLines={2} ellipsizeMode="middle" className="px-1">
        {shared.name}
      </Text>
      <ListSection>
        {offers.includes("files") && canChange ? (
          <ListRow
            icon="folder"
            label={m(KIN_SHARED_FILE.save)}
            onPress={() =>
              props.onHandOn("KinFileMove", {
                ...base,
                mode: "save",
                id: "",
                name: shared.name,
                parent: unfiled?.id ?? "",
                file: shared.uri,
                fileType: shared.mimeType,
              })
            }
          />
        ) : null}
        {offers.includes("chat") && canPost ? (
          <ListRow
            icon="bubble.left"
            label={m(KIN_FILE_SEND.title)}
            onPress={() => setSending(true)}
          />
        ) : null}
        {rows === null || !canImport ? null : (
          <ListRow
            icon="tray.and.arrow.down"
            label={m(KIN_IMPORT_FILE.action)}
            onPress={() =>
              // This screen stays under the import and holds the system's copy for it.
              navigation.navigate("KinEngineImportTo", {
                ...base,
                name: rows,
                file: { from: "phone", uri: shared.uri },
              })
            }
          />
        )}
        {offers.includes("KinBillsAdd") ? (
          <ListRow
            icon="doc.text"
            label={m(KIN_SHARED_FILE.scanBills)}
            onPress={() => props.onHandOn("KinBillsAdd", { ...base, ...sharedParams })}
          />
        ) : null}
      </ListSection>
      {sending ? (
        <KinSendToChatSheet
          environmentId={environmentId}
          orgId={orgId}
          subject={shared.name}
          onClose={() => setSending(false)}
          // A full box is said on the sheet, which stays: nothing left, so the system's copy stays.
          send={(chat) =>
            kinStageLocalFile(
              {
                file: { ...shared, sizeBytes: null },
                maxBytes,
                failed,
                resolve: m,
                draftKey: kinDraftKey(environmentId, orgId, chat.chatId),
                full: m(KIN_FILE_SEND.full),
              },
              kinDeviceAttachmentSteps,
            )
          }
          // The landing gives way to the chat; leaving it lets the system's copy go.
          onSent={(chatId) =>
            navigation.dispatch(StackActions.replace("KinChat", { ...base, chatId }))
          }
        />
      ) : null}
    </KinWorkFrame>
  );
}
