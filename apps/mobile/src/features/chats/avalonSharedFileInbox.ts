import { StackActions } from "@react-navigation/native";
import * as Linking from "expo-linking";
import { getMessages, msg } from "gt-react-native";
import { Platform } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  avalonSharedFileFromSystem,
  avalonSharedFileLanding,
  avalonSharedPayloadLanding,
  type AvalonSharedFileLanding,
} from "./state/avalonSharedFile";
import { forgetAvalonSharedFile, systemInboxes } from "./state/avalonSharedFileCopy";
import { avalonHostAtom } from "./state/useAvalonHost";

const AVALON_SHARED_FILE_ALERT = {
  noAvalon: msg("Connect this phone to your company's Avalon Flow, then share the file again."),
  notFile: msg("Avalon Flow takes files, not text or links. Share the file itself."),
};

/** Copies left by an app closed mid-import, all but the one this launch opens. */
async function clearSystemCopies(keep: string | null) {
  if (Platform.OS !== "ios") return;
  try {
    const { Directory, Paths } = await import("expo-file-system");
    const tmp = new Directory(Paths.document.uri.replace(/Documents\/?$/, "tmp"));
    const inboxes = [
      new Directory(Paths.document, "Inbox"),
      ...(tmp.exists ? tmp.list() : []).filter(
        (entry) => entry instanceof Directory && entry.name.endsWith("-Inbox"),
      ),
    ];
    for (const inbox of inboxes)
      if (inbox.exists && inbox instanceof Directory)
        for (const entry of inbox.list()) if (entry.uri !== keep) entry.delete();
  } catch (cause) {
    console.warn("Clearing files shared into Avalon failed", cause);
  }
}

async function stillThere(uri: string) {
  if (!uri.startsWith("file:")) return true;
  const { File } = await import("expo-file-system");
  return new File(uri).exists;
}

/**
 * Opens a shared file on its landing (Files, a chat, or the import screen that reads it) once Avalon
 * knows its host. With no Avalon or no company
 * here, says so and keeps nothing.
 */
function land(landing: AvalonSharedFileLanding): () => void {
  let settled = false;
  const unsubscribe = appAtomRegistry.subscribe(
    avalonHostAtom,
    (host) => {
      if (settled || host._tag === "searching") return;
      if (host._tag === "host" && host.probe._tag === "pending") return;
      settled = true;
      // The first answer can come before `subscribe` returns.
      void Promise.resolve().then(() => unsubscribe());
      const org =
        host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs.orgs[0] : undefined;
      if (host._tag !== "host" || org === undefined) {
        void getMessages().then((m) => Dialog.alert(m(AVALON_SHARED_FILE_ALERT.noAvalon)));
        void forgetAvalonSharedFile(landing.file.uri);
        return;
      }
      whenRootNavigationReady(() =>
        rootNavigationRef.dispatch(
          // A push, so a second file shared while one waits gets its own screen.
          StackActions.push("AvalonSharedFile", {
            environmentId: String(host.environmentId),
            orgId: String(org.orgId),
            file: landing.file.uri,
            fileName: landing.file.name,
            fileType: landing.file.mimeType,
          }),
        ),
      );
    },
    { immediate: true },
  );
  return unsubscribe;
}

/** Android's SEND arrives as `<scheme>://expo-sharing` with the file in expo-sharing's payloads. */
async function sharedOnAndroid() {
  const { clearSharedPayloads, getSharedPayloads } = await import("expo-sharing");
  const landing = avalonSharedPayloadLanding(getSharedPayloads());
  clearSharedPayloads();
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
    const offered = url.includes("://expo-sharing")
      ? await sharedOnAndroid()
      : avalonSharedFileLanding({ uri: url });
    const place = { os: Platform.OS, inboxes: await systemInboxes() };
    const landing =
      offered !== null && avalonSharedFileFromSystem(offered.file.uri, place) ? offered : null;
    // A reload reads the launch link again; its file is gone once its import ended.
    if (landing === null || stopped || !(await stillThere(landing.file.uri))) return;
    waits.add(land(landing));
  };
  void Linking.getInitialURL().then(async (url) => {
    await clearSystemCopies(url);
    await take(url);
  });
  const subscription = Linking.addEventListener("url", (event) => void take(event.url));
  return () => {
    stopped = true;
    subscription.remove();
    for (const stop of waits) stop();
  };
}
