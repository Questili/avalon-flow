import { AVALON_TAP_FAILED } from "@t3tools/client-runtime/avalon/react/avalonTap";
import { useAtomValue } from "@effect/atom-react";
import { avalonAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import {
  AVALON_HELP_COPY,
  avalonHelpContact,
  avalonHelpDetails,
} from "@t3tools/client-runtime/avalon/avalonHelp";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import Constants from "expo-constants";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform } from "react-native";

import { connectionAtomRuntime } from "../../connection/runtime";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { avalonClient } from "./state/avalonClient";
import { avalonOpenLink } from "./state/avalonTaps";

const noStatus: ReturnType<typeof avalonClient.hostStatusList> = Atom.make(AsyncResult.initial());
const noHelp: ReturnType<typeof avalonClient.appHelp> = Atom.make(AsyncResult.initial());
const noAccess: ReturnType<typeof avalonAccessAtom> = Atom.make(null);

/** Settings' Get help, for everyone signed in: the host's support contact and Copy details. */
export function AvalonGetHelp(props: {
  readonly environmentId: EnvironmentId | null;
  readonly orgId: AvalonOrgId | null;
}) {
  const m = useMessages();
  const gt = useGT();
  const { environmentId, orgId } = props;
  const helpRead = useAtomValue(
    environmentId === null ? noHelp : avalonClient.appHelp({ environmentId, input: {} }),
  );
  const help = AsyncResult.isSuccess(helpRead) ? helpRead.value : null;
  const access = useAtomValue(
    environmentId === null ? noAccess : avalonAccessAtom(connectionAtomRuntime, environmentId),
  );
  // The owner level, or a teammate handed the company, reads the status, as Settings does.
  const statusAllowed = useAtomValue(avalonClient.hostStatusRead.permissionAtom(environmentId));
  const statusRead = useAtomValue(
    !statusAllowed || environmentId === null || orgId === null
      ? noStatus
      : avalonClient.hostStatusList({ environmentId, input: { orgId } }),
  );
  const contact = avalonHelpContact(help);
  const mailto = contact?.mailto ?? null;
  const address = contact?.email ?? null;
  const page = contact?.url ?? null;
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  const copy = () =>
    void tryCopyTextWithHaptic(
      avalonHelpDetails({
        surface: Platform.OS === "ios" ? "iOS" : "Android",
        appVersion: Constants.expoConfig?.version ?? "",
        appCommit: process.env.EXPO_PUBLIC_AVALON_BUILD_COMMIT,
        help,
        access,
        status: AsyncResult.isSuccess(statusRead) ? statusRead.value : null,
      }),
      { target: "help-details" },
    ).then((ok) => setCopied(ok ? "copied" : "failed"));
  return (
    <SettingsSection
      title={m(AVALON_HELP_COPY.title)}
      footer={m(contact === null ? AVALON_HELP_COPY.noContact : AVALON_HELP_COPY.withContact)}
    >
      {mailto === null || address === null ? null : (
        <SettingsRow
          icon="envelope"
          label={address}
          onPress={() => void avalonOpenLink(mailto, AVALON_TAP_FAILED.mail(address))}
        />
      )}
      {page === null ? null : (
        <SettingsRow
          labelWholeWords
          icon="safari"
          label={m(AVALON_HELP_COPY.openPage)}
          onPress={() => void avalonOpenLink(page)}
        />
      )}
      <SettingsRow icon="doc.text" label={gt`Legal`} fullScreenTarget="SettingsLegal" />
      <SettingsRow
        labelWholeWords
        icon="doc.on.doc"
        label={m(AVALON_HELP_COPY.copy)}
        {...(copied === null
          ? {}
          : {
              value: m(copied === "copied" ? AVALON_HELP_COPY.copied : AVALON_HELP_COPY.copyFailed),
              valuePosition: "below" as const,
            })}
        onPress={copy}
      />
    </SettingsSection>
  );
}
