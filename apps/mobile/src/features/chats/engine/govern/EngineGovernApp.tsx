import { avalonHostWhen } from "@t3tools/client-runtime/avalon/avalonHostCare";
import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import {
  AVALON_ENGINE_SYNC_COPY as COPY,
  avalonSourceLines,
  avalonSyncEvery,
} from "@t3tools/client-runtime/avalon/engine/syncCopy";
import type { AvalonSyncActs } from "@t3tools/client-runtime/avalon/engine/syncHooks";
import type { AvalonEngineAppLink, AvalonEngineSync } from "@t3tools/contracts/avalonEngineSync";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import * as Dialog from "../../../../components/ui/Dialog";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRow } from "../../../../components/ui/ListRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { ListToggleRow } from "../../../../components/ui/ListToggleRow";
import { useNowMinuteMs } from "../../../../lib/clock";
import { avalonHaptics } from "../../avalonHaptics";
import { AvalonWorkTextField, useAvalonAskBeforeDiscard } from "../../components/AvalonWorkPieces";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { useAvalonSyncs } from "../engineSyncHooks";
import { GovernGap, GovernNotice, GovernPage } from "./EngineGovernParts";
import { governBlocked } from "./governState";

interface Part {
  readonly space: string;
  readonly name: string;
}

/** Which connected app fills this Space, how that goes, and the link to it. */
export function EngineGovernApp(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly spaceName: string;
  /** A Space that only gathers others keeps no records an app could fill. */
  readonly gathers: boolean;
  readonly online: boolean;
  /** The Spaces inside this one, each filled on its own. */
  readonly parts: ReadonlyArray<Part>;
  readonly onPart: (part: Part) => void;
  /** Opens how one is set up, or a new one. */
  readonly onEdit: (sync: string) => void;
}) {
  const { target, online, parts } = props;
  const m = useMessages();
  const { syncs, refresh, ...acts } = useAvalonSyncs(target, props.space);
  const blocked = governBlocked({ ...acts, online });
  return (
    <GovernPage title={m(COPY.tab)} spaceName={props.spaceName} refresh={refresh}>
      {(onProblem) => {
        const said = (done: unknown) => {
          if (done !== null) return avalonHaptics.success();
          avalonHaptics.error();
          onProblem();
        };
        const inside =
          parts.length === 0 ? null : (
            <ListSection title={m(AVALON_ENGINE_MANAGE_COPY.oneSpaceAtATime)}>
              {parts.map((one) => (
                <ListRow key={one.space} label={one.name} onPress={() => props.onPart(one)} />
              ))}
            </ListSection>
          );
        if (props.gathers) return inside;
        if (syncs._tag !== "ready")
          return <GovernGap target={target} state={syncs} online={online} onRetry={refresh} />;
        const read = syncs.value;
        const kept = new Set(read.syncs.map((one) => one.plan.kind));
        const isFree = read.kinds.some((one) => one.no === undefined && !kept.has(one.kind));
        const [stuck] = read.kinds.flatMap((one) => one.no ?? []);
        const edit = (sync: string) => {
          acts.clear();
          props.onEdit(sync);
        };
        return (
          <>
            <GovernNotice
              online={online}
              may={acts.may}
              problem={acts.problem}
              onDismiss={acts.clear}
            />
            <Text textRole="footnote" className="px-2 text-foreground-muted">
              {m(COPY.intro)}
            </Text>
            {read.syncs.map((sync) => (
              <SyncSection
                key={sync.syncId}
                sync={sync}
                acts={acts}
                blocked={blocked}
                onEdit={() => edit(sync.syncId)}
                onSaid={said}
              />
            ))}
            {read.services.length === 0 ? (
              <ListSection>
                <ListRowLayout label={m(COPY.noApps)} disabled />
              </ListSection>
            ) : isFree ? (
              <ListSection>
                <ListActionRow
                  icon="plus"
                  tone="accent"
                  label={m(COPY.setUp)}
                  disabled={blocked}
                  onPress={() => edit("new")}
                />
              </ListSection>
            ) : read.syncs.length === 0 && stuck !== undefined ? (
              <ListSection>
                <ListRowLayout label={stuck} disabled />
              </ListSection>
            ) : null}
            <AppLink
              key={`${read.link?.name ?? ""}:${read.link?.url ?? ""}`}
              link={read.link}
              acts={acts}
              blocked={blocked}
              onSaid={said}
            />
            {inside}
          </>
        );
      }}
    </GovernPage>
  );
}

function SyncSection(props: {
  readonly sync: AvalonEngineSync;
  readonly acts: AvalonSyncActs;
  readonly blocked: boolean;
  readonly onEdit: () => void;
  readonly onSaid: (done: unknown) => void;
}) {
  const { sync, acts, blocked, onSaid } = props;
  const gt = useGT();
  const m = useMessages();
  const now = useNowMinuteMs();
  const [isOpen, setOpen] = useState(false);
  const { label, last, state } = sync;
  const [line] = avalonSourceLines(
    [
      {
        ...sync,
        kind: sync.plan.kind,
        state:
          state !== "on"
            ? state
            : sync.readAt === undefined
              ? "first"
              : sync.why === undefined
                ? "current"
                : "late",
        fields: [],
        leftCount: 0,
      },
    ],
    now,
    avalonHostWhen(now),
    m,
  );
  const turn = (to: "on" | "paused" | "ended" | "removed") =>
    void acts.turn({ syncId: sync.syncId, to }).then(onSaid);
  const details = [
    m(COPY.kept(sync.here)),
    ...(state === "on" ? [m(avalonSyncEvery(sync.plan.every))] : []),
  ].join(" · ");
  return (
    <ListSection
      title={sync.kindLabel}
      {...(last === undefined || state !== "on"
        ? {}
        : { footer: m(COPY.lastRead(last.added + last.back, last.changed, last.gone)) })}
    >
      {state === "ended" ? (
        <ListRowLayout label={label} description={m(COPY.ended)} />
      ) : (
        <ListToggleRow
          label={label}
          description={details}
          value={state === "on"}
          disabled={blocked}
          onValueChange={(on) => turn(on ? "on" : "paused")}
        />
      )}
      {line === undefined ? null : (
        <ListRowLayout
          {...(line.tone === "late" && state === "on"
            ? { icon: "exclamationmark.triangle" as const }
            : {})}
          label={line.text}
        />
      )}
      {sync.leftCount === 0 ? null : (
        <ListActionRow
          tone="accent"
          label={m(COPY.differ(sync.leftCount))}
          onPress={() => setOpen(!isOpen)}
        />
      )}
      {isOpen
        ? sync.left.map((one) => (
            <ListRowLayout key={one.id} label={one.id} description={one.say} />
          ))
        : null}
      {state === "on" ? (
        <ListActionRow
          icon="arrow.clockwise"
          tone="accent"
          label={m(sync.reading === true ? COPY.reading : COPY.readNow)}
          disabled={blocked || sync.reading === true}
          onPress={() => void acts.readNow(sync.syncId).then(onSaid)}
        />
      ) : null}
      <ListActionRow
        icon="pencil"
        tone="accent"
        label={m(state === "ended" ? COPY.setUpAgain : COPY.change)}
        disabled={blocked}
        onPress={props.onEdit}
      />
      {state === "ended" ? null : (
        <ListActionRow
          icon="cable.connector"
          tone="accent"
          label={m(COPY.disconnect)}
          disabled={blocked}
          onPress={() =>
            void Dialog.confirm({
              title: m(COPY.disconnectTitle(label)),
              message: m(COPY.disconnectDetail),
              confirmText: m(COPY.disconnect),
              cancelText: gt`Cancel`,
              onConfirm: () => turn("ended"),
            })
          }
        />
      )}
      <ListActionRow
        icon="trash"
        tone="danger"
        label={m(COPY.takeOut)}
        disabled={blocked}
        onPress={() =>
          void Dialog.confirm({
            title: m(COPY.takeOutTitle(label)),
            message: m(COPY.takeOutDetail(sync.away)),
            confirmText: m(COPY.takeOut),
            cancelText: gt`Cancel`,
            destructive: true,
            onConfirm: () => turn("removed"),
          })
        }
      />
    </ListSection>
  );
}

/** The app's own address, which this Space's menu then opens. */
function AppLink(props: {
  readonly link: AvalonEngineAppLink | undefined;
  readonly acts: AvalonSyncActs;
  readonly blocked: boolean;
  readonly onSaid: (done: unknown) => void;
}) {
  const { link, acts, blocked } = props;
  const m = useMessages();
  const [name, setName] = useState(link?.name ?? "");
  const [url, setUrl] = useState(link?.url ?? "");
  const next = { name: name.trim(), url: url.trim() };
  const isSame = next.name === (link?.name ?? "") && next.url === (link?.url ?? "");
  useAvalonAskBeforeDiscard(!isSame && !acts.busy);
  return (
    <View className="gap-3">
      <ListSection title={m(COPY.link)} footer={m(COPY.linkHint)}>
        <AvalonWorkTextField
          label={m(COPY.linkName)}
          value={name}
          maxLength={60}
          disabled={blocked}
          onChangeText={setName}
        />
        <AvalonWorkTextField
          label={m(COPY.linkUrl)}
          value={url}
          placeholder="https://"
          keyboard="plain"
          maxLength={2000}
          disabled={blocked}
          onChangeText={setUrl}
        />
        {link === undefined ? null : (
          <ListActionRow
            icon="trash"
            tone="danger"
            label={m(COPY.removeLink)}
            disabled={blocked}
            onPress={() => void acts.link(null).then(props.onSaid)}
          />
        )}
      </ListSection>
      {isSame ? null : (
        <Button
          fullWidth
          tone="secondary"
          label={m(COPY.save)}
          disabled={blocked || next.name === "" || !/^https?:\/\/\S+$/i.test(next.url)}
          onPress={() => void acts.link(next).then(props.onSaid)}
        />
      )}
    </View>
  );
}
