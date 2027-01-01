import {
  AVALON_ENGINE_CHANGE_COPY,
  avalonWentBackSays,
} from "@t3tools/client-runtime/avalon/engine/changeCopy";
import {
  avalonGoingBackSays,
  avalonVersionsLikeLive,
} from "@t3tools/client-runtime/avalon/engine/governClient";
import type { AvalonEngineVersion } from "@t3tools/contracts/avalonEngine";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { Notice } from "../../../../components/ui/Notice";
import { Sheet } from "../../../../components/ui/Sheet";
import { SheetScrollView } from "../../../../components/ui/SheetScrollView";
import { AvalonTimelineRail } from "../../components/AvalonManageMarks";
import { AvalonBadge } from "../../components/AvalonMarks";
import { avalonHaptics } from "../../avalonHaptics";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { engineLocale } from "../enginePage";
import { EngineGovernLooks } from "./EngineGovernLooks";
import { GovernBullets, GovernGap, GovernNotice } from "./EngineGovernParts";
import { EngineNewerReady } from "./EngineNewerReady";
import { governBlocked } from "./governState";
import { useAvalonEngineNewer, type useAvalonEngineVersions } from "./useAvalonEngineGovern";

const SAYS_SHOWN = 2;
const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

/** As it was when they were asked: one that went live since is refused, never undone unseen. */
type GoingBack = ReturnType<typeof avalonGoingBackSays> & {
  readonly version: number;
  readonly over: number;
  readonly waits: boolean;
};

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
  const { waits } = useAvalonEngineNewer(props.target, props.space);
  const [asking, setAsking] = useState<GoingBack | null>(null);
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
      <EngineNewerReady target={props.target} space={props.space} online={online} />
      <EngineGovernLooks target={props.target} space={props.space} online={online} />
      {all.length === 0 ? (
        <ListSection>
          <ListRowLayout label={gt`No versions yet.`} disabled />
        </ListSection>
      ) : (
        <ListSection>
          {all.map((one, at) => (
            <VersionStop
              key={one.version}
              first={at === 0}
              last={at === all.length - 1}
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
                  setAsking({
                    ...avalonGoingBackSays(all, one.version),
                    version: one.version,
                    over: live.version,
                    waits,
                  });
              }}
            />
          ))}
        </ListSection>
      )}
      {asking === null ? null : (
        <GoBackSheet
          going={asking}
          spaceName={props.spaceName}
          blocked={blocked}
          onClosed={(isYes) => {
            setAsking(null);
            if (isYes)
              void run(
                asking.version,
                asking.over,
                m(AVALON_ENGINE_CHANGE_COPY.wentBack(asking.version)),
              );
          }}
        />
      )}
    </>
  );
}

/** What going back does, and for whom, before it does. */
function GoBackSheet(props: {
  readonly going: GoingBack;
  readonly spaceName: string;
  readonly blocked: boolean;
  /** Once it has left the screen, so what comes next can be shown. */
  readonly onClosed: (isYes: boolean) => void;
}) {
  const { going } = props;
  const m = useMessages();
  const [open, setOpen] = useState(true);
  const isYes = useRef(false);
  return (
    <Sheet
      title={m(AVALON_ENGINE_CHANGE_COPY.goBack(going.version))}
      open={open}
      onClose={() => {
        const said = isYes.current;
        isYes.current = false;
        props.onClosed(said);
      }}
    >
      <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
        <Text textRole="body" className="px-2">
          {m(AVALON_ENGINE_CHANGE_COPY.goBackForAll(props.spaceName))}
        </Text>
        <GoingBackSays title={m(AVALON_ENGINE_CHANGE_COPY.goBackUndoes)} says={going.undone} />
        <GoingBackSays title={m(AVALON_ENGINE_CHANGE_COPY.goBackRedoes)} says={going.redone} />
        {going.waits ? (
          <Notice icon="clock" message={m(AVALON_ENGINE_CHANGE_COPY.goBackWaits)} />
        ) : null}
        <Button
          fullWidth
          label={m(AVALON_ENGINE_CHANGE_COPY.goBack(going.version))}
          disabled={props.blocked || !open}
          onPress={() => {
            isYes.current = true;
            setOpen(false);
          }}
        />
      </SheetScrollView>
    </Sheet>
  );
}

function GoingBackSays(props: { readonly title: string; readonly says: ReadonlyArray<string> }) {
  return props.says.length === 0 ? null : (
    <ListSection title={props.title}>
      <GovernBullets lines={props.says} />
    </ListSection>
  );
}

/** One stop on the line of versions, newest at the top, the live one filled in. */
function VersionStop(props: {
  readonly first: boolean;
  readonly last: boolean;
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
    <View className="flex-row gap-3 px-4">
      <AvalonTimelineRail first={props.first} last={props.last} filled={one.live} />
      <View className="min-w-0 flex-1 gap-1.5 py-3">
        <View className="flex-row flex-wrap items-center gap-2">
          <Text accessibilityRole="header" textRole="body" className="font-t3-medium">
            {gt`Version ${{ version: one.version }}`}
          </Text>
          {one.live ? (
            <AvalonBadge
              tone="ok"
              label={gt({ context: "badge, the version people use now" })`Live`}
            />
          ) : null}
        </View>
        <Text textRole="footnote" className="text-foreground-muted">
          {`${one.by.name} · ${when}`}
        </Text>
        {one.backTo === undefined ? null : (
          <Text textRole="footnote">{m(AVALON_ENGINE_CHANGE_COPY.wentBack(one.backTo))}</Text>
        )}
        {one.why === undefined ? null : <Text textRole="footnote">{one.why}</Text>}
        {shownSays.map((line) => (
          <Text key={line} textRole="footnote" className="text-foreground-muted">
            {`• ${line}`}
          </Text>
        ))}
        {props.refused === null ? null : (
          <Text textRole="footnote" className="text-warning-foreground">
            {props.refused}
          </Text>
        )}
        {one.live || !props.likeLive ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {m(AVALON_ENGINE_CHANGE_COPY.sameAsLive)}
          </Text>
        )}
        {rest <= 0 && (one.live || props.likeLive) ? null : (
          <View className="flex-row flex-wrap items-center gap-2 pt-1">
            {one.live || props.likeLive ? null : (
              <Button
                size="compact"
                tone="outline"
                icon="arrow.uturn.backward"
                label={m(AVALON_ENGINE_CHANGE_COPY.goBack(one.version))}
                disabled={props.blocked}
                loading={props.loading}
                onPress={props.onGoBack}
              />
            )}
            {rest <= 0 ? null : (
              <Button
                size="compact"
                tone="text"
                label={expanded ? gt`Show less` : gt`Show ${{ count: rest }} more`}
                onPress={() => setExpanded(!expanded)}
              />
            )}
          </View>
        )}
      </View>
    </View>
  );
}
