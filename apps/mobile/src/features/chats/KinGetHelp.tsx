import { useAtomValue } from "@effect/atom-react";
import { kinAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { KIN_HELP_COPY, kinHelpContact, kinHelpDetails } from "@t3tools/client-runtime/kin/kinHelp";
import type { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import Constants from "expo-constants";
import * as Clipboard from "expo-clipboard";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform } from "react-native";

import { connectionAtomRuntime } from "../../connection/runtime";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { kinClient } from "./state/kinClient";

const noStatus: ReturnType<typeof kinClient.hostStatusList> = Atom.make(AsyncResult.initial());
const noHelp: ReturnType<typeof kinClient.appHelp> = Atom.make(AsyncResult.initial());
const noAccess: ReturnType<typeof kinAccessAtom> = Atom.make(null);

/** Settings' Get help, for everyone signed in: the host's support contact and Copy details. */
export function KinGetHelp(props: {
  readonly environmentId: EnvironmentId | null;
  readonly orgId: KinOrgId | null;
}) {
  const m = useMessages();
  const gt = useGT();
  const { environmentId, orgId } = props;
  const helpRead = useAtomValue(
    environmentId === null ? noHelp : kinClient.appHelp({ environmentId, input: {} }),
  );
  const help = AsyncResult.isSuccess(helpRead) ? helpRead.value : null;
  const access = useAtomValue(
    environmentId === null ? noAccess : kinAccessAtom(connectionAtomRuntime, environmentId),
  );
  // The owner level, or a teammate handed the company, reads the status, as Settings does.
  const statusAllowed = useAtomValue(kinClient.hostStatusRead.permissionAtom(environmentId));
  const statusRead = useAtomValue(
    !statusAllowed || environmentId === null || orgId === null
      ? noStatus
      : kinClient.hostStatusList({ environmentId, input: { orgId } }),
  );
  const contact = kinHelpContact(help);
  const mailto = contact?.mailto ?? null;
  const page = contact?.url ?? null;
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  const copy = () =>
    void Clipboard.setStringAsync(
      kinHelpDetails({
        surface: Platform.OS === "ios" ? "iOS" : "Android",
        appVersion: Constants.expoConfig?.version ?? "",
        appCommit: process.env.EXPO_PUBLIC_KIN_BUILD_COMMIT,
        help,
        access,
        status: AsyncResult.isSuccess(statusRead) ? statusRead.value : null,
      }),
    ).then(
      () => setCopied("copied"),
      () => setCopied("failed"),
    );
  return (
    <SettingsSection
      title={m(KIN_HELP_COPY.title)}
      footer={m(contact === null ? KIN_HELP_COPY.noContact : KIN_HELP_COPY.withContact)}
    >
      {mailto === null || contact?.email == null ? null : (
        <SettingsRow
          icon="envelope"
          label={contact.email}
          onPress={() => void tryOpenExternalUrl(mailto)}
        />
      )}
      {page === null ? null : (
        <SettingsRow
          labelWholeWords
          icon="safari"
          label={m(KIN_HELP_COPY.openPage)}
          onPress={() => void tryOpenExternalUrl(page)}
        />
      )}
      <SettingsRow icon="doc.text" label={gt`Legal`} fullScreenTarget="SettingsLegal" />
      <SettingsRow
        labelWholeWords
        icon="doc.on.doc"
        label={m(KIN_HELP_COPY.copy)}
        {...(copied === null
          ? {}
          : {
              value: m(copied === "copied" ? KIN_HELP_COPY.copied : KIN_HELP_COPY.copyFailed),
              valuePosition: "below" as const,
            })}
        onPress={copy}
      />
    </SettingsSection>
  );
}
