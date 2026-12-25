import { StackActions } from "@react-navigation/native";
import * as Linking from "expo-linking";
import { getMessages, msg } from "gt-react-native";
import { Platform } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  avalonSharedFileFromSystem,
  avalonSharedFileLanding,
  avalonSharedPayloadLanding,
  type AvalonSharedFile,
} from "./state/avalonSharedFile";
import { systemInboxes } from "./state/avalonSharedFileCopy";
import { avalonHostAtom } from "./state/useAvalonHost";

const AVALON_SHARED_FILE_ALERT = {
  noAvalon: msg("Connect this phone to your company's Avalon Flow, then share the file again."),
  notFile: msg("Avalon Flow takes files, not text or links. Share the file itself."),
};

/** A failed probe is not a decision about the file. Wait for a company without consuming it. */
function land(files: ReadonlyArray<AvalonSharedFile>): () => void {
  let settled = false;
  let notified = false;
  const unsubscribe = appAtomRegistry.subscribe(
    avalonHostAtom,
    (host) => {
      if (settled || host._tag === "searching") return;
      if (
        host._tag === "host" &&
        (host.probe._tag === "pending" || (host.probe._tag === "error" && host.probe.transient))
      )
        return;
      if (host._tag === "none" && host.unreachable) return;
      const org =
        host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs.orgs[0] : undefined;
      if (host._tag !== "host" || org === undefined) {
        if (!notified)
          void getMessages().then((m) => Dialog.alert(m(AVALON_SHARED_FILE_ALERT.noAvalon)));
        notified = true;
        return;
      }
      settled = true;
      // The first answer can come before subscribe returns.
      void Promise.resolve().then(() => unsubscribe());
      whenRootNavigationReady(() =>
        rootNavigationRef.dispatch(
          StackActions.push("AvalonSharedFile", {
            environmentId: String(host.environmentId),
            orgId: String(org.orgId),
            batch: { id: uuidv4(), files },
          }),
        ),
      );
    },
    { immediate: true },
  );
  return unsubscribe;
}

async function sharedOnAndroid() {
  const { getSharedPayloads } = await import("expo-sharing");
  const landing = avalonSharedPayloadLanding(getSharedPayloads());
  if (landing !== "notFile") return landing;
  Dialog.alert((await getMessages())(AVALON_SHARED_FILE_ALERT.notFile));
  return null;
}

/** Files shared into Avalon from another app: iOS's "Open in Avalon", Android's Share and Open with. */
export function startAvalonSharedFileInbox(): () => void {
  const waits = new Set<() => void>();
  let stopped = false;
  const take = async (url: string | null) => {
    if (url === null) return;
    if (Platform.OS === "android" && url.includes("://expo-sharing")) {
      const files = await sharedOnAndroid();
      if (files !== null && !stopped) waits.add(land(files));
      return;
    }
    const offered = avalonSharedFileLanding({ uri: url });
    if (offered === null) return;
    const place = { os: Platform.OS, inboxes: await systemInboxes() };
    if (!avalonSharedFileFromSystem(url, place)) return;
    if (Platform.OS === "ios") {
      const { File } = await import("expo-file-system");
      if (!new File(url).exists) return;
    }
    if (!stopped) waits.add(land([offered.file]));
  };
  void Linking.getInitialURL().then(take);
  const subscription = Linking.addEventListener("url", (event) => void take(event.url));
  return () => {
    stopped = true;
    subscription.remove();
    for (const stop of waits) stop();
  };
}
