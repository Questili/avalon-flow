import {
  AVALON_ENGINE_CHANGE_COPY,
  avalonWentBackSays,
} from "@t3tools/client-runtime/avalon/engine/changeCopy";
import { avalonVersionsLikeLive } from "@t3tools/client-runtime/avalon/engine/governClient";
import { formatAvalonWhen, type AvalonEngineVersion } from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";

import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { Notice } from "../../../../components/ui/Notice";
import { AvalonStatusChip } from "../../components/AvalonStatusChip";
import { avalonHaptics } from "../../avalonHaptics";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { engineLocale } from "../enginePage";
import { EngineGovernLooks } from "./EngineGovernLooks";
import { GovernBullets, GovernGap, GovernNotice } from "./EngineGovernParts";
import { EngineNewerReady } from "./EngineNewerReady";
import { governBlocked } from "./governState";
import type { useAvalonEngineVersions } from "./useAvalonEngineGovern";

const SAYS_SHOWN = 3;

/** Every version of a Space, newest first, who put each live and when, and the way back to one. */
export function EngineGovernVersions(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly spaceName: string;
  readonly online: boolean;
  readonly state: ReturnType<typeof useAvalonEngineVersions>;
  /** The answer is said at the top. */
  readonly onAnswer: () => void;
}) {
  const { online, state } = props;
  const { versions, refresh, may, busy, problem, clear, goBack } = state;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const [asked, setAsked] = useState<number | null>(null);
  const [went, setWent] = useState<{
    readonly version: number;
    readonly was: number;
    readonly say: string;
  } | null>(null);

  if (versions._tag !== "ready")
    return <GovernGap target={props.target} state={versions} online={online} onRetry={refresh} />;

  const all = versions.value.versions;
  const live = all.find((one) => one.live);
  const like = avalonVersionsLikeLive(all);
  const going = busy ? asked : (versions.value.going ?? null);
  const blocked = governBlocked({ online, may, busy: going !== null });

  const run = async (version: number, over: number, say: string) => {
    clear();
    setWent(null);
    setAsked(version);
    const done = await goBack(version, over);
    refresh();
    props.onAnswer();
    if (done === null) return avalonHaptics.error();
    if (done._tag === "asks") return;
    avalonHaptics.success();
    const says = avalonWentBackSays(m, done.says);
    setWent({ version: done.version, was: done.was, say: `${say}\n${says}`.trim() });
  };

  return (
    <>
      <GovernNotice online={online} may={may} problem={problem} onDismiss={clear} />
      {going === null ? null : (
        <Notice icon="clock" message={m(AVALON_ENGINE_CHANGE_COPY.goingBack(going))} />
      )}
      {went === null || live?.version !== went.version ? null : (
        <Notice
          icon="checkmark.circle"
          message={went.say}
          action={{
            label: gt`Undo`,
            pending: blocked,
            onPress: () =>
              void run(
                went.was,
                went.version,
                m(AVALON_ENGINE_CHANGE_COPY.asItWas(props.spaceName)),
              ),
          }}
        />
      )}
      <EngineNewerReady
        target={props.target}
        space={props.space}
        online={online}
        onProblem={props.onAnswer}
      />
      <EngineGovernLooks target={props.target} space={props.space} online={online} />
      {all.length === 0 ? (
        <ListSection>
          <ListRowLayout label={gt`No versions yet.`} disabled />
        </ListSection>
      ) : (
        all.map((one) => (
          <VersionCard
            key={one.version}
            version={one}
            likeLive={like.has(one.version)}
            locale={locale}
            blocked={blocked || live === undefined}
            loading={going === one.version}
            // Why the last try changed nothing, for an owner who left, or another one.
            refused={
              problem === null && !busy && versions.value.refused?.version === one.version
                ? versions.value.refused.say
                : null
            }
            onGoBack={() => {
              if (live !== undefined)
                void run(
                  one.version,
                  live.version,
                  m(AVALON_ENGINE_CHANGE_COPY.wentBack(one.version)),
                );
            }}
          />
        ))
      )}
    </>
  );
}

function VersionCard(props: {
  readonly version: AvalonEngineVersion;
  readonly likeLive: boolean;
  readonly locale: string;
  readonly blocked: boolean;
  readonly loading: boolean;
  readonly refused: string | null;
  readonly onGoBack: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const { version: one } = props;
  const when = formatAvalonWhen(one.at, "dateTimeYear", {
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
        <ListRowLayout label={m(AVALON_ENGINE_CHANGE_COPY.wentBack(one.backTo))} />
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
      {props.refused === null ? null : <ListRowLayout label={props.refused} />}
      {one.live ? null : props.likeLive ? (
        <ListRowLayout label={m(AVALON_ENGINE_CHANGE_COPY.sameAsLive)} disabled />
      ) : (
        <ListActionRow
          tone="accent"
          icon="arrow.uturn.backward"
          label={m(AVALON_ENGINE_CHANGE_COPY.goBack(one.version))}
          disabled={props.blocked}
          loading={props.loading}
          onPress={props.onGoBack}
        />
      )}
    </ListSection>
  );
}
