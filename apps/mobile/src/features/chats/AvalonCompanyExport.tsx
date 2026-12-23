import {
  AVALON_COMPANY,
  AVALON_COMPANY_SETTINGS,
} from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { useAvalonCompanyExport } from "./state/useAvalonMoney";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

/** Download everything, in the web's words, under Company details on the phone. */
export function AvalonCompanyExportSection(props: AvalonWorkTarget) {
  const m = useMessages();
  const exported = useAvalonCompanyExport(props);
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
    <ListSection title={AVALON_COMPANY.export.title} footer={AVALON_COMPANY_SETTINGS.exportDetail}>
      <ListActionRow
        icon="tray.and.arrow.down"
        label={AVALON_COMPANY_SETTINGS.exportRow}
        {...(preparing ? { description: AVALON_COMPANY.export.preparing } : {})}
        loading={preparing}
        onPress={() =>
          Dialog.confirm({
            title: AVALON_COMPANY_SETTINGS.exportRow,
            message: `${m(AVALON_COMPANY.export.detail)}\n\n${m(AVALON_COMPANY.export.leaves)}`,
            confirmText: AVALON_COMPANY.export.share,
            onConfirm: () => void download(),
          })
        }
      />
      {problem === null ? null : <Notice message={problem} tone="danger" />}
    </ListSection>
  );
}
