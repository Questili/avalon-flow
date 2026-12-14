import { StackActions } from "@react-navigation/native";
import * as Linking from "expo-linking";
import { msg } from "gt-react-native";
import { useEffect, useState } from "react";
import { Platform } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  kinSharedFileFromSystem,
  kinSharedFileHold,
  kinSharedFileLanding,
  kinSharedFileSystemCopy,
  kinSharedPayloadLanding,
  type KinSharedFileLanding,
} from "./state/kinSharedFile";
import { kinHostAtom } from "./state/useKinHost";

const KIN_SHARED_FILE_ALERT = {
  noKin: msg("Connect this phone to your company's Avalon Flow, then share the file again."),
  notFile: msg("Avalon Flow takes files, not text or links. Share the file itself."),
};

/** iOS copies a file opened in Kin into an Inbox (tmp/<bundle>-Inbox, once Documents/Inbox). */
async function systemInboxes(): Promise<ReadonlyArray<string>> {
  if (Platform.OS !== "ios") return [];
  const [{ Paths }, { applicationId }] = await Promise.all([
    import("expo-file-system"),
    import("expo-application"),
  ]);
  const documents = Paths.document.uri.replace(/\/$/, "");
  const tmp = documents.replace(/Documents$/, "tmp");
  return [`${documents}/Inbox`, ...(applicationId ? [`${tmp}/${applicationId}-Inbox`] : [])];
}

/** Removes the system's copy of a shared file once it is saved, staged, imported or left. */
export async function forgetKinSharedFile(uri: string): Promise<void> {
  try {
    if (!kinSharedFileSystemCopy(uri, await systemInboxes())) return;
    const { File } = await import("expo-file-system");
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch (cause) {
    console.warn("Removing a file shared into Kin failed", cause);
  }
}

/** Holds a shared file while a screen has it; the answer marks it handed on to another screen. */
export function useKinSharedFileHold(uri: string | null): () => void {
  const [hold] = useState(() => kinSharedFileHold(uri, forgetKinSharedFile));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the system's copy of a shared file goes when its screen closes without handing it on
  useEffect(() => hold.leave, [hold]);
  return hold.handOn;
}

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
    console.warn("Clearing files shared into Kin failed", cause);
  }
}

async function stillThere(uri: string) {
  if (!uri.startsWith("file:")) return true;
  const { File } = await import("expo-file-system");
  return new File(uri).exists;
}

/**
 * Opens a shared file on its landing (Files, a chat, or the import screen that reads it) once Kin
 * knows its host. With no Kin or no company
 * here, says so and keeps nothing.
 */
function land(landing: KinSharedFileLanding): () => void {
  let settled = false;
  const unsubscribe = appAtomRegistry.subscribe(
    kinHostAtom,
    (host) => {
      if (settled || host._tag === "searching") return;
      if (host._tag === "host" && host.probe._tag === "pending") return;
      settled = true;
      // The first answer can come before `subscribe` returns.
      void Promise.resolve().then(() => unsubscribe());
      const org =
        host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs.orgs[0] : undefined;
      if (host._tag !== "host" || org === undefined) {
        Dialog.alert(m(KIN_SHARED_FILE_ALERT.noKin));
        void forgetKinSharedFile(landing.file.uri);
        return;
      }
      whenRootNavigationReady(() =>
        rootNavigationRef.dispatch(
          // A push, so a second file shared while one waits gets its own screen.
          StackActions.push("KinSharedFile", {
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
  const landing = kinSharedPayloadLanding(getSharedPayloads());
  clearSharedPayloads();
  if (landing !== "notFile") return landing;
  Dialog.alert(m(KIN_SHARED_FILE_ALERT.notFile));
  return null;
}

/** Files shared into Kin from another app: iOS's "Open in Kin", Android's Share and Open with. */
export function startKinSharedFileInbox(): () => void {
  const waits = new Set<() => void>();
  let stopped = false;
  const take = async (url: string | null) => {
    if (url === null) return;
    const offered = url.includes("://expo-sharing")
      ? await sharedOnAndroid()
      : kinSharedFileLanding({ uri: url });
    const place = { os: Platform.OS, inboxes: await systemInboxes() };
    const landing =
      offered !== null && kinSharedFileFromSystem(offered.file.uri, place) ? offered : null;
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
