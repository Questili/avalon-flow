import { AVALON_ENGINE_CHANGE_COPY as COPY } from "@t3tools/client-runtime/avalon/engine/changeCopy";
import {
  avalonChangeCard,
  type AvalonChangeGroup,
} from "@t3tools/client-runtime/avalon/engine/changeCard";
import {
  avalonChangeCounts,
  avalonChangeFold,
} from "@t3tools/client-runtime/avalon/engine/changeCounts";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import type { AvalonEnginePublishCard } from "@t3tools/contracts/avalonEngine";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { Progress } from "../../../components/ui/Progress";
import { AvalonBadge } from "../components/AvalonMarks";
import { Menu } from "../components/AvalonMenu";
import { AVALON_ACTION_ICONS } from "../components/avalonMenus";
import { AvalonWorkTextField } from "../components/AvalonWorkPieces";
import { AvalonCardPresses } from "../widgets/AvalonCardPresses";
import { EngineNeedRow } from "./EngineNeedRow";

/** The ways out of a change that waits; a new Space has its own on its page. */
export interface EngineChangeOuts {
  /** Who made it, where that is someone else. */
  readonly by: string | null;
  readonly onClose: () => void;
  readonly starter?: boolean;
  readonly onKeep?: (() => void) | undefined;
  readonly askProblem?: string | null;
  readonly onAsk?: (() => void) | undefined;
  /** Null where this phone may not. */
  readonly onDiscard: (() => void) | null;
}

/** Read as one text, so no line is a row of its own. */
export function EngineChangeLines(props: { readonly lines: ReadonlyArray<string> }) {
  if (props.lines.length === 0) return null;
  return (
    <View className="gap-1.5 px-4 py-3">
      {props.lines.map((line) => (
        <Text key={line} textRole="body" className="text-foreground">
          {line}
        </Text>
      ))}
    </View>
  );
}

const COUNT_LOOK = {
  new: { icon: "plus", tone: "ok" },
  changed: { icon: "pencil", tone: "neutral" },
  access: { icon: "exclamationmark.triangle", tone: "warning" },
  automatic: { icon: "bolt.circle", tone: "neutral" },
} as const;

/** How much of each sort the change holds, before any of its lines is read. */
function ChangeCounts(props: { readonly card: AvalonEnginePublishCard }) {
  const m = useMessages();
  const counts = avalonChangeCounts(m, props.card);
  if (counts.length === 0) return null;
  return (
    <View className="flex-row flex-wrap gap-2 px-2">
      {counts.map(({ kind, label }) => (
        <AvalonBadge key={kind} {...COUNT_LOOK[kind]} label={label} />
      ))}
    </View>
  );
}

function ChangeGroups(props: { readonly groups: ReadonlyArray<AvalonChangeGroup> }) {
  return props.groups.map((group) => <ChangeGroup key={group.title} group={group} />);
}

function ChangeGroup({ group }: { readonly group: AvalonChangeGroup }) {
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const { access, first, rest } = avalonChangeFold(m, group);
  return (
    <ListSection
      {...(group.title === null ? {} : { title: group.title })}
      {...(access
        ? {
            titleIcon: (
              <SymbolView
                name="exclamationmark.triangle"
                size={14}
                tintColorClassName="accent-warning-foreground"
                type="monochrome"
              />
            ),
          }
        : {})}
    >
      <EngineChangeLines lines={open ? group.lines : first} />
      {rest === 0 ? null : (
        <AvalonCardPresses row={open ? "whole" : "start"}>
          <ListActionRow
            tone="accent"
            icon={open ? "chevron.up" : "chevron.down"}
            label={open ? gt`Show less` : gt`Show ${{ count: rest }} more`}
            onPress={() => setOpen(!open)}
          />
        </AvalonCardPresses>
      )}
    </ListSection>
  );
}

function ChangeHeading(props: { readonly title: string; readonly by: string | null | undefined }) {
  return (
    <View className="gap-0.5 px-2">
      <Text accessibilityRole="header" textRole="headline" className="text-foreground">
        {props.title}
      </Text>
      {props.by == null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {props.by}
        </Text>
      )}
    </View>
  );
}

function EngineChangeBar(props: {
  readonly outs: EngineChangeOuts | null;
  readonly blocked: boolean;
  readonly ready?: boolean;
  readonly checking?: boolean;
  readonly onWhy?: (() => void) | undefined;
  /** Names the act that stands first in the row, and what it acts on; null with none. */
  readonly act: string | null;
  /** The act. */
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const { outs, onWhy, blocked } = props;
  const starts = outs?.starter === true && props.checking !== true;
  const row = [props.act, starts && (outs.onKeep ? "keep" : "close")].join("\n");
  if (outs && (outs.starter || props.checking))
    return (
      <AvalonCardPresses row={row} className="gap-2">
        {props.children}
        {!props.checking && outs.onKeep ? (
          <Button tone="outline" label={m(COPY.keep)} disabled={blocked} onPress={outs.onKeep} />
        ) : null}
        {!props.ready || !outs.onKeep ? (
          <Button tone="outline" label={m(AVALON_SPACE_COPY.close)} onPress={outs.onClose} />
        ) : null}
        {outs.askProblem ? <Notice tone="danger" message={outs.askProblem} /> : null}
        {!props.checking && outs.onAsk ? (
          <Button tone="text" label={m(COPY.workOut)} disabled={blocked} onPress={outs.onAsk} />
        ) : null}
      </AvalonCardPresses>
    );
  const attributes = { disabled: blocked };
  const actions = [
    ...(onWhy === undefined
      ? []
      : [{ id: "why", title: m(COPY.sayWhy), image: AVALON_ACTION_ICONS.edit, attributes }]),
    ...(outs === null || outs.onDiscard === null
      ? []
      : [
          {
            id: "discard",
            title: m(COPY.discardDraft),
            image: AVALON_ACTION_ICONS.remove,
            attributes: { ...attributes, destructive: true },
          },
        ]),
  ];
  return (
    <AvalonCardPresses row={row} className="flex-row flex-wrap items-center gap-2">
      {props.children}
      {outs === null ? null : (
        <>
          <Button
            size="compact"
            tone="outline"
            label={m(AVALON_SPACE_COPY.close)}
            onPress={outs.onClose}
          />
          {actions.length === 0 ? null : (
            <Menu
              accessible
              accessibilityRole="button"
              accessibilityLabel={gt`More`}
              actions={actions}
              onPressAction={({ nativeEvent }) =>
                nativeEvent.event === "why" ? onWhy?.() : outs.onDiscard?.()
              }
            >
              <View className="size-11 items-center justify-center android:size-12">
                <SymbolView
                  name="ellipsis"
                  size={18}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
              </View>
            </Menu>
          )}
        </>
      )}
    </AvalonCardPresses>
  );
}

/** A change nobody can put live yet, under the same title and over the same ways out as its card. */
export function EngineChangeWaits(props: {
  readonly outs: EngineChangeOuts;
  readonly online: boolean;
  readonly busy: boolean;
  readonly say: string;
  /** How far the host is with trying it, from 0 to 1. */
  readonly checked?: number | undefined;
  /** The one way on, if any. */
  readonly act?: { readonly label: string; readonly run: () => void } | undefined;
}) {
  const m = useMessages();
  const { act, checked, online } = props;
  return (
    <View className="gap-4">
      <View className="gap-3 px-2">
        <Text accessibilityLiveRegion="polite" textRole="body" className="text-foreground-muted">
          {online ? props.say : m(AVALON_ENGINE_PAGE_COPY.needsAConnection)}
        </Text>
        {online && checked !== undefined ? <Progress value={checked} label={props.say} /> : null}
      </View>
      <EngineChangeBar
        act={act?.label ?? null}
        checking={checked !== undefined}
        outs={props.outs}
        blocked={props.busy || !online}
      >
        {act === undefined ? null : (
          <Button
            size="compact"
            tone="primary"
            label={act.label}
            disabled={!online}
            loading={props.busy}
            onPress={act.run}
          />
        )}
      </EngineChangeBar>
    </View>
  );
}

const NOTE_MAX = 200;

/** What an owner reads before the tap: what is new, what goes, who can do more, and the rest folded. */
export function EnginePublish(props: {
  readonly card: AvalonEnginePublishCard;
  readonly busy: boolean;
  readonly online: boolean;
  /** Whether this phone may publish Spaces. */
  readonly mayPublish: boolean;
  /** Why the last try didn't go through. */
  readonly problem: string | null;
  /** It is no longer the card they tapped. */
  readonly moved?: boolean;
  readonly outs?: EngineChangeOuts;
  /** Opens Connections, for an app this Space needs. */
  readonly onConnect: () => void;
  readonly onPublish: (card: AvalonEnginePublishCard, why: string | undefined) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { busy, card, mayPublish, online, outs = null, problem } = props;
  const [why, setWhy] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const { title, act, groups, more } = avalonChangeCard(m, card);
  return (
    <View className="gap-4">
      {outs === null ? (
        <ChangeHeading title={title} by={null} />
      ) : outs.by ? (
        <Text textRole="footnote">{outs.by}</Text>
      ) : null}
      {props.moved === true ? <Notice message={m(COPY.moved)} /> : null}
      <ChangeCounts card={card} />
      <ChangeGroups groups={groups} />
      {card.connects.length === 0 ? null : (
        <ListSection>
          {card.connects.map((need) => (
            <EngineNeedRow key={need.need} need={need} onConnect={props.onConnect} />
          ))}
        </ListSection>
      )}
      {more.length === 0 ? null : (
        <ListSection>
          <ListActionRow
            icon={open ? "chevron.down" : "chevron.right"}
            label={m(COPY.all)}
            onPress={() => setOpen(!open)}
          />
        </ListSection>
      )}
      {open ? <ChangeGroups groups={more} /> : null}
      {why === null ? null : (
        <ListSection>
          <AvalonWorkTextField
            label={m(COPY.why)}
            value={why}
            maxLength={NOTE_MAX}
            wraps
            autoFocus
            disabled={busy || !mayPublish}
            onChangeText={setWhy}
          />
        </ListSection>
      )}
      {problem === null ? null : <Notice tone="danger" message={problem} />}
      {online && mayPublish ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {online
            ? gt`Use a phone where you signed in as an owner to publish.`
            : m(AVALON_ENGINE_PAGE_COPY.needsAConnection)}
        </Text>
      )}
      <EngineChangeBar
        ready
        act={`${card.checkId} ${act}`}
        outs={outs}
        blocked={busy || !online}
        onWhy={mayPublish && why === null ? () => setWhy("") : undefined}
      >
        <Button
          size={outs?.starter ? "default" : "compact"}
          tone="primary"
          label={act}
          disabled={!online || !mayPublish}
          loading={busy}
          onPress={() => props.onPublish(card, why?.trim() || undefined)}
        />
      </EngineChangeBar>
    </View>
  );
}
