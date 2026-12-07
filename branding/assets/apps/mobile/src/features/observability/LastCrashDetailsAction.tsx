import { useGT } from "gt-react-native";
import { useState } from "react";

import { ListActionRow } from "../../components/ui/ListActionRow";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { SettingsSection } from "../settings/components/SettingsSection";
import { readLastPhoneCrash } from "./localCrashDetails";

export function LastCrashDetailsAction() {
  const gt = useGT();
  const [report] = useState(readLastPhoneCrash);
  const [copied, setCopied] = useState(false);
  if (!report) return null;

  const copyDetails = async () => {
    if (await tryCopyTextWithHaptic(report, { target: "crash details" })) setCopied(true);
  };
  return (
    <SettingsSection title={gt`Diagnostics`}>
      <ListActionRow
        icon={copied ? "checkmark" : "doc.on.doc"}
        label={copied ? gt`Copied` : gt`Copy details`}
        onPress={() => void copyDetails()}
      />
    </SettingsSection>
  );
}
