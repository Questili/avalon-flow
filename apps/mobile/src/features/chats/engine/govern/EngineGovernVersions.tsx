import {
  formatAvalonWhen,
  type AvalonEngineDraftView,
  type AvalonEngineVersion,
} from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import * as Dialog from "../../../../components/ui/Dialog";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { Notice } from "../../../../components/ui/Notice";
import { AvalonStatusChip } from "../../components/AvalonStatusChip";
import { avalonHaptics } from "../../avalonHaptics";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { engineLocale } from "../enginePage";
import { GovernBullets, GovernGap, GovernNotice } from "./EngineGovernParts";
import {
  governBlocked,
  governBulletLines,
  governGoBackOutcome,
  governIsDraftClash,
  governVersionRowState,
} from "./governState";
import {
  useEngineDraftWaits,
  useOpenEngineDraft,
  type useAvalonEngineVersions,
} from "./useAvalonEngineGovern";

const SAYS_SHOWN = 3;

/** Every version of a Space, newest first, who put each live and when, and the way back to one. */
export function EngineGovernVersions(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly zone: string | null;
  readonly online: boolean;
  readonly state: ReturnType<typeof useAvalonEngineVersions>;
  readonly onProblem: () => void;
}) {
  const { target, space, online, state } = props;
  const { versions, refresh, may, busy, problem, clear, goBack } = state;
  const gt = useGT();
  const locale = useLocale();
  const waits = useEngineDraftWaits(target, space);
  const openDraft = useOpenEngineDraft(target);
  const [pendingVersion, setPendingVersion] = useState<number | null>(null);
  const [lastVersion, setLastVersion] = useState<number | null>(null);
  const [misfits, setMisfits] = useState<{
    readonly version: number;
    readonly draft: AvalonEngineDraftView;
  } | null>(null);

  if (versions._tag !== "ready")
    return <GovernGap target={target} state={versions} online={online} onRetry={refresh} />;

  const all = versions.value.versions;
  const live = all.find((one) => one.live);
  const blocked = governBlocked({ online, may, busy });

  const runGoBack = async (version: number, overDraft: boolean) => {
    if (busy) return;
    setMisfits(null);
    setPendingVersion(version);
    setLastVersion(version);
    const outcome = governGoBackOutcome(await goBack(version, overDraft));
    setPendingVersion(null);
    refresh();
    if (outcome._tag === "failed") {
      avalonHaptics.error();
      props.onProblem();
      return;
    }
    if (outcome._tag === "misfits") {
      avalonHaptics.warning();
      setMisfits({ version, draft: outcome.draft });
      props.onProblem();
      return;
    }
    avalonHaptics.success();
    openDraft(space, outcome.draftId, "push");
  };

  const askGoBack = (one: AvalonEngineVersion, forceReplace = false) => {
    const replacing = forceReplace || waits;
    const bullets = [
      gt`Today's records are kept. If some don't fit that version, you're told which before anything changes.`,
      gt`No version is lost, so you can come forward again.`,
      ...(replacing ? [gt`The draft that is waiting now will be replaced.`] : []),
    ];
    void Dialog.confirm({
      title: gt`Go back to version ${{ version: one.version }}?`,
      message: governBulletLines(
        gt`This makes a draft of it. Everyone keeps using version ${{ live: live?.version ?? 0 }} until the draft is checked and you put it live.`,
        bullets,
      ),
      confirmText: gt`Make the draft`,
      onConfirm: () => void runGoBack(one.version, replacing),
    });
  };

  const draftClashTarget =
    lastVersion !== null && governIsDraftClash(problem)
      ? all.find((one) => one.version === lastVersion)
      : undefined;

  return (
    <>
      <GovernNotice
        online={online}
        may={may}
        problem={problem}
        onDismiss={clear}
        {...(draftClashTarget === undefined || blocked
          ? {}
          : {
              problemAction: {
                label: gt`Replace draft`,
                pending: busy,
                onPress: () => askGoBack(draftClashTarget, true),
              },
            })}
      />
      {misfits === null ? null : (
        <View className="gap-3">
          <Notice
            tone="danger"
            icon="exclamationmark.triangle"
            message={gt`Version ${{ version: misfits.version }} doesn't fit today's records. Nothing has changed for anyone. Fix these first, then go back again.`}
          />
          <ListSection title={gt`Doesn't fit version ${{ version: misfits.version }}`}>
            {misfits.draft.problems.map((one) => (
              <ListRowLayout key={`${one.place}:${one.say}`} label={one.say} />
            ))}
          </ListSection>
          <Button
            fullWidth
            tone="secondary"
            label={gt`Open the draft`}
            onPress={() => openDraft(space, misfits.draft.draftId, "push")}
          />
        </View>
      )}
      {all.length === 0 ? (
        <ListSection>
          <ListRowLayout label={gt`No versions yet.`} disabled />
        </ListSection>
      ) : (
        all.map((one) => (
          <VersionCard
            key={one.version}
            version={one}
            rowState={governVersionRowState(one, live)}
            zone={props.zone}
            locale={locale}
            blocked={blocked}
            loading={busy && pendingVersion === one.version}
            onGoBack={() => {
              clear();
              askGoBack(one);
            }}
          />
        ))
      )}
      {all.length > 1 ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {gt`When this Space changes, you can come back here to undo it.`}
        </Text>
      )}
    </>
  );
}

function VersionCard(props: {
  readonly version: AvalonEngineVersion;
  readonly rowState: ReturnType<typeof governVersionRowState>;
  readonly zone: string | null;
  readonly locale: string;
  readonly blocked: boolean;
  readonly loading: boolean;
  readonly onGoBack: () => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const { version: one, rowState } = props;
  const when = formatAvalonWhen(one.at, "dateTimeYear", {
    zone: props.zone ?? undefined,
    locale: engineLocale(props.locale),
  });
  const rest = one.says.length - SAYS_SHOWN;
  const shownSays = expanded ? one.says : one.says.slice(0, SAYS_SHOWN);

  return (
    <ListSection
      title={gt`Version ${{ version: one.version }}`}
      {...(one.live
        ? {
            trailing: (
              <AvalonStatusChip
                tone="success"
                label={gt({ context: "badge, the version people use now" })`Live`}
              />
            ),
          }
        : {})}
    >
      <ListRowLayout label={gt`Published by ${{ name: one.by.name }}`} description={when} />
      {one.backTo === undefined ? null : (
        <ListRowLayout label={gt`Went back to version ${{ version: one.backTo }}.`} />
      )}
      {one.why === undefined ? null : <ListRowLayout label={one.why} />}
      {shownSays.length === 0 ? null : <GovernBullets lines={shownSays} />}
      {rest <= 0 ? null : (
        <ListActionRow
          tone="accent"
          icon={expanded ? "chevron.up" : "chevron.down"}
          label={expanded ? gt`Show less` : gt`Show ${{ count: rest }} more`}
          onPress={() => setExpanded(!expanded)}
        />
      )}
      {rowState === "live" ? null : rowState === "same_as_live" ? (
        <ListRowLayout label={gt`This is what is live now.`} disabled />
      ) : (
        <ListActionRow
          tone="accent"
          icon="arrow.uturn.backward"
          label={gt`Go back to version ${{ version: one.version }}`}
          disabled={props.blocked}
          loading={props.loading}
          onPress={props.onGoBack}
        />
      )}
    </ListSection>
  );
}
