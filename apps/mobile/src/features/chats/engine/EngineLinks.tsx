import {
  KIN_OUTSIDE_COPY,
  kinDoorKey,
  kinDoorLasts,
  kinLinkFacts,
  makeKinEngineOutsideHooks,
} from "@t3tools/client-runtime/kin/engine/outside";
import { useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import { tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { shareLink } from "../components/shareLink";
import { kinHaptics } from "../kinHaptics";
import { kinHookApp } from "../state/kinHookApp";
import type { KinWorkTarget } from "../state/useKinWork";
import { engineLocale } from "./enginePage";
import { GovernGap, GovernNotice } from "./govern/EngineGovernParts";
import { governBlocked } from "./govern/governState";
import { engineDefinitions } from "./useKinEngine";

const { useKinEngineOutside } = makeKinEngineOutsideHooks(kinHookApp, { engineDefinitions });
const SHEET_CONTENT = {
  paddingHorizontal: 16,
  paddingTop: 16,
  paddingBottom: 24,
  gap: 24,
} as const;

/** Links that let people with no account take part: made here, seen here and taken back here. */
export function EngineLinksSheet(props: {
  readonly target: KinWorkTarget;
  readonly space: string;
  /** Links for this record. Without it, all this Space has out. */
  readonly record?: string | undefined;
  readonly zone: string | null;
  readonly online: boolean;
  readonly onClose: () => void;
}) {
  const { target, online } = props;
  const m = useMessages();
  const language = useLocale();
  const { state, refresh, may, made, busy, problem, clear, make, takeBack } = useKinEngineOutside(
    target,
    props,
    language,
  );
  const [copied, setCopied] = useState<string | null>(null);
  const blocked = governBlocked({ online, may, busy });
  const answer = (done: boolean) => (done ? kinHaptics.success() : kinHaptics.error());
  const at = { zone: props.zone ?? undefined, locale: engineLocale(language) };
  return (
    <Sheet title={m(KIN_OUTSIDE_COPY.title)} onClose={props.onClose}>
      <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
        {state._tag !== "ready" ? (
          <GovernGap target={target} state={state} online={online} onRetry={refresh} />
        ) : (
          <>
            <GovernNotice online={online} may={may} problem={problem} onDismiss={clear} />
            {state.value.reachable ? null : <Notice message={m(KIN_OUTSIDE_COPY.unreachable)} />}
            {state.value.doors.map((door) => {
              const link = made?.from === kinDoorKey(door) ? made : null;
              return (
                <View key={kinDoorKey(door)} className="gap-3">
                  <ListSection
                    title={door.label}
                    footer={
                      link === null
                        ? `${door.says} ${kinDoorLasts(door, m)}`
                        : m(KIN_OUTSIDE_COPY.once)
                    }
                  >
                    {link === null ? (
                      <ListActionRow
                        icon="link"
                        tone="accent"
                        label={m(KIN_OUTSIDE_COPY.make)}
                        accessibilityLabel={`${m(KIN_OUTSIDE_COPY.make)}: ${door.label}`}
                        disabled={blocked || state.value.reachable !== true}
                        onPress={() => void make(door).then((done) => answer(done !== null))}
                      />
                    ) : (
                      <View className="px-4 py-3">
                        <Text textRole="body" selectable className="text-foreground">
                          {link.url}
                        </Text>
                      </View>
                    )}
                  </ListSection>
                  {link === null ? null : (
                    <>
                      <Button
                        fullWidth
                        tone="primary"
                        icon="square.and.arrow.up"
                        label={m(KIN_OUTSIDE_COPY.share)}
                        onPress={() => void shareLink(link.url)}
                      />
                      <Button
                        fullWidth
                        tone="secondary"
                        icon={copied === link.link.id ? "checkmark" : "doc.on.doc"}
                        label={m(
                          copied === link.link.id ? KIN_OUTSIDE_COPY.copied : KIN_OUTSIDE_COPY.copy,
                        )}
                        onPress={() =>
                          void tryCopyTextWithHaptic(link.url, { target: "link" }).then((done) =>
                            setCopied(done ? link.link.id : null),
                          )
                        }
                      />
                    </>
                  )}
                </View>
              );
            })}
            <ListSection title={m(KIN_OUTSIDE_COPY.out)}>
              {state.value.links.length === 0 ? (
                <ListRowLayout label={m(KIN_OUTSIDE_COPY.none)} />
              ) : (
                state.value.links.flatMap((link) => {
                  const name = [link.label, link.record?.title].filter(Boolean).join(" · ");
                  return [
                    <ListRowLayout
                      key={link.id}
                      label={name}
                      description={kinLinkFacts(link, at, m)}
                    />,
                    <ListActionRow
                      key={`${link.id}:back`}
                      tone="danger"
                      label={m(KIN_OUTSIDE_COPY.takeBack)}
                      accessibilityLabel={`${m(KIN_OUTSIDE_COPY.takeBack)}: ${name}`}
                      disabled={blocked}
                      onPress={() => void takeBack(link.id).then(answer)}
                    />,
                  ];
                })
              )}
            </ListSection>
          </>
        )}
      </SheetScrollView>
    </Sheet>
  );
}
