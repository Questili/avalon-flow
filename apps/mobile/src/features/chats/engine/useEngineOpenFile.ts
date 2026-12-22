import { StackActions, useNavigation } from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { KIN_CHECK_CONNECTION } from "@t3tools/client-runtime/kin/kinAnswers";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { ChatAttachmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { downloadAndShareAttachment } from "../../../lib/attachmentDownload";
import { assetEnvironment } from "../../../state/assets";
import { usePreparedConnection } from "../../../state/session";
import { useAtomQueryRunner } from "../../../state/use-atom-query-runner";
import type { KinWorkTarget } from "../state/useKinWork";

/** Opens a record's file: one from Files on its own screen, any other through the share sheet. */
export function useEngineOpenFile(target: KinWorkTarget) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    refresh: true,
    reportFailure: false,
  });
  const prepared = usePreparedConnection(target.environmentId);
  const httpBaseUrl = Option.isSome(prepared) ? prepared.value.httpBaseUrl : null;
  return (id: string, name: string) => {
    if (/^F-[1-9]\d{0,9}$/.test(id)) {
      navigation.dispatch(StackActions.push("KinFile", { ...target, file: id, name }));
      return;
    }
    if (httpBaseUrl === null) {
      Dialog.alert(gt`Could not open file`, m(KIN_CHECK_CONNECTION));
      return;
    }
    void (async () => {
      const mimeType = /\.pdf$/i.test(name) ? "application/pdf" : "application/octet-stream";
      const result = await createAssetUrl({
        environmentId: target.environmentId,
        input: {
          resource: {
            _tag: "attachment",
            attachmentId: ChatAttachmentId.make(id),
            fileName: name,
            mimeType,
          },
        },
      });
      if (result._tag === "Failure") {
        const message =
          errorDisplayMessage(squashAtomCommandFailure(result), m) ?? gt`The file is unavailable.`;
        Dialog.alert(gt`Could not open file`, message);
        return;
      }
      const url = resolveAssetUrl(httpBaseUrl, result.value.relativeUrl);
      if (url === null) {
        Dialog.alert(gt`Could not open file`, gt`The file could not be opened.`);
        return;
      }
      const shared = await settlePromise(() =>
        downloadAndShareAttachment({
          url,
          attachment: { name, mimeType },
          signal: new AbortController().signal,
        }),
      );
      if (shared._tag === "Failure") {
        const message =
          errorDisplayMessage(squashAtomCommandFailure(shared), m) ?? gt`The file is unavailable.`;
        Dialog.alert(gt`Could not open file`, message);
      }
    })();
  };
}
