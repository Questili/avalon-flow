import { KIN_COMPANY, KIN_COMPANY_SETTINGS } from "@t3tools/client-runtime/kin/kinCompanyProfile";
import { useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { useKinCompanyExport } from "./state/useKinMoney";
import type { KinWorkTarget } from "./state/useKinWork";

/** Download everything, in the web's words, under Company details on the phone. */
export function KinCompanyExportSection(props: KinWorkTarget) {
  const m = useMessages();
  const exported = useKinCompanyExport(props);
  const [preparing, setPreparing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const scope = useRef(new AbortController());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving the screen cancels the download
  useEffect(() => {
    if (scope.current.signal.aborted) scope.current = new AbortController();
    const current = scope.current;
    return () => current.abort();
  }, []);
  if (!exported.allowed) return null;

  const download = async () => {
    setPreparing(true);
    setProblem(null);
    const said = await exported.save(scope.current.signal);
    setPreparing(false);
    setProblem(said);
  };

  return (
    <ListSection title={KIN_COMPANY.export.title} footer={KIN_COMPANY_SETTINGS.exportDetail}>
      <ListActionRow
        icon="tray.and.arrow.down"
        label={KIN_COMPANY_SETTINGS.exportRow}
        {...(preparing ? { description: KIN_COMPANY.export.preparing } : {})}
        loading={preparing}
        onPress={() =>
          Dialog.confirm({
            title: KIN_COMPANY_SETTINGS.exportRow,
            message: `${KIN_COMPANY.export.detail.map((part) => m(part)).join(" ")}\n\n${m(KIN_COMPANY.export.leaves)}`,
            confirmText: KIN_COMPANY.export.share,
            onConfirm: () => void download(),
          })
        }
      />
      {problem === null ? null : <Notice message={problem} tone="danger" />}
    </ListSection>
  );
}
