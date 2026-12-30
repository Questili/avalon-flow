import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_COMPANY,
  AVALON_COMPANY_TEXT,
} from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import {
  AvalonGateView,
  AvalonWorkFrame,
  AvalonWorkLoading,
  AvalonWorkStaleNotice,
} from "./components/AvalonWorkPieces";
import { avalonClient } from "./state/avalonClient";
import { useAvalonGate } from "./state/useAvalonHost";
import { useAvalonCompanyFile } from "./state/useAvalonMoney";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonCompanyTextParams = {
  readonly environmentId: string;
  readonly orgId: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

/** Company details → Show as text: the company written out, to read or copy. */
export function AvalonCompanyTextScreen({ route }: StaticScreenProps<AvalonCompanyTextParams>) {
  const m = useMessages();
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  return (
    <AvalonWorkFrame title={m(AVALON_COMPANY_TEXT.title)} onBack={() => navigation.goBack()}>
      {environmentId === null || orgId === null ? (
        <EmptyState variant="plain" {...AVALON_COMPANY.noAvalon} />
      ) : (
        <CompanyText environmentId={environmentId} orgId={orgId} />
      )}
    </AvalonWorkFrame>
  );
}

function CompanyText(props: AvalonWorkTarget) {
  const m = useMessages();
  const gate = useAvalonGate(
    avalonClient.companyRead.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  const { state, refresh } = useAvalonCompanyFile(props, gate === null);
  const [copied, setCopied] = useState<boolean | null>(null);
  const title = m(AVALON_COMPANY_TEXT.title);
  if (gate !== null || state._tag === "refused")
    return (
      <AvalonGateView
        gate={gate ?? "refused"}
        refused={{
          title: m(AVALON_COMPANY_TEXT.refused.title),
          detail: m(AVALON_COMPANY_TEXT.refused.detail),
        }}
        label={title}
      />
    );
  if (state._tag === "loading") return <AvalonWorkLoading label={m(AVALON_COMPANY_TEXT.loading)} />;
  if (state._tag !== "ready")
    return (
      <AvalonLoadFailed
        title={m(AVALON_COMPANY_TEXT.loadFailed)}
        cause={state._tag === "failed" ? state.cause : null}
        onRetry={refresh}
      />
    );
  const { text } = state.value;
  return (
    <>
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {m(AVALON_COMPANY_TEXT.careful)}
      </Text>
      {state.stale ? (
        <AvalonWorkStaleNotice environmentId={props.environmentId} onRetry={refresh} />
      ) : null}
      <ListSection>
        <ListActionRow
          icon="doc.on.doc"
          label={m(copied === true ? AVALON_COMPANY_TEXT.copied : AVALON_COMPANY_TEXT.copy)}
          onPress={() =>
            void tryCopyTextWithHaptic(text, { target: "company text" }).then(setCopied)
          }
        />
        {copied === false ? (
          <Notice message={m(AVALON_COMPANY_TEXT.copyFailed)} tone="danger" />
        ) : null}
      </ListSection>
      <ListSection>
        <View className="px-4 py-3">
          <Text textRole="footnote" selectable className="font-mono text-foreground">
            {text}
          </Text>
        </View>
      </ListSection>
    </>
  );
}
