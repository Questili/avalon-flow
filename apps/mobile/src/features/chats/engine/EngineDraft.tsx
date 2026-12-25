import { AVALON_ENGINE_CHANGE_COPY } from "@t3tools/client-runtime/avalon/engine/changeCopy";
import { AVALON_READY_MADE_COPY } from "@t3tools/client-runtime/avalon/engine/readyMade";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import {
  AVALON_DRAFT_DISCARD,
  AVALON_DRAFT_WRONG,
  avalonDraftFixAsk,
  avalonDraftIsWrong,
} from "@t3tools/client-runtime/avalon/engine/drafts";
import {
  formatAvalonWhen,
  type AvalonEngineDraftStudio,
  type AvalonEngineDraftView,
  type AvalonEnginePublishCard,
} from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { AvalonWorkTextField } from "../components/AvalonWorkPieces";
import { engineIcon } from "./engineIcon";
import { EngineNeedRow } from "./EngineNeedRow";
import { engineLocale } from "./enginePage";
import { EngineRulesByChat } from "./EngineRulesByChat";
import type { EngineAskChief } from "./useEngineBuild";

export interface EngineDraftProps {
  readonly draft: AvalonEngineDraftView;
  /** Who changed it and what; null until the host has said. */
  readonly studio: AvalonEngineDraftStudio | null;
  /** Others looking at it now. */
  readonly viewers: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  /** Said when someone else changed it while it was open here. */
  readonly changed: string | null;
  readonly onChangedRead: () => void;
  /** A check is under way, whoever started it. */
  readonly checking: boolean;
  readonly busy: boolean;
  readonly online: boolean;
  /** Whether this phone may publish Spaces. */
  readonly mayPublish: boolean;
  /** Why the last try didn't go through. */
  readonly problem: string | null;
  /** Null when the company has no Chief of staff to ask. */
  readonly chief: EngineAskChief | null;
  readonly onPublish: (card: AvalonEnginePublishCard, why: string | undefined) => void;
  readonly onOpenLive: () => void;
  /** Opens Connections, for an app this Space needs. */
  readonly onConnect: () => void;
  /** Throws the draft away; null where this phone may not. */
  readonly onDiscard: (() => void) | null;
}

/**
 * What a Space nobody uses yet says about itself, above its own page of made-up records. Publishing is offered only
 * on the host's own card, which exists only for the exact version a finished check passed.
 */
export function EngineDraft(props: EngineDraftProps) {
  const gt = useGT();
  const m = useMessages();
  const locale = engineLocale(useLocale());
  const { checking, chief, draft, studio, viewers } = props;

  if (draft.live === true)
    return (
      <Notice
        icon="checkmark.circle"
        message={m(AVALON_ENGINE_PAGE_COPY.liveInAllSpaces)}
        action={{ label: gt`Open it`, onPress: props.onOpenLive }}
      />
    );
  const blocked = props.busy || !props.online;
  const { onDiscard } = props;
  const [viewer] = viewers;
  const facts = [
    studio?.savedBy == null
      ? null
      : studio.savedAt > 0
        ? gt`Last changed by ${{ name: studio.savedBy.name }}, ${{ when: formatAvalonWhen(studio.savedAt, "dateTime", { locale }) }}.`
        : gt`Last changed by ${{ name: studio.savedBy.name }}.`,
    viewer === undefined
      ? null
      : viewers.length === 1
        ? gt`${{ name: viewer.name }} is also looking.`
        : gt`${{ count: viewers.length }} others are also looking.`,
  ].filter((line) => line !== null);
  return (
    <View className="gap-5">
      <View className="gap-2">
        <Notice
          icon={engineIcon(draft.icon)}
          message={
            draft.backTo !== undefined
              ? gt`This would bring back version ${{ version: draft.backTo }}.`
              : gt`Not live yet. Nobody is using it.`
          }
        />
        {facts.length === 0 ? null : (
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {facts.join(" ")}
          </Text>
        )}
      </View>
      {props.changed === null ? null : (
        <Notice message={props.changed} onDismiss={props.onChangedRead} />
      )}
      {props.online ? null : <Notice message={m(AVALON_ENGINE_PAGE_COPY.needsAConnection)} />}
      {studio === null ? null : <Changes key={draft.rev} lines={studio.sinceLast} />}
      {props.problem === null || draft.card !== null ? null : (
        <Notice tone="danger" message={props.problem} />
      )}
      {checking ? (
        <Notice message={m(AVALON_READY_MADE_COPY.adding)} />
      ) : draft.card !== null ? (
        <EnginePublish {...props} key={draft.card.checkId} card={draft.card} />
      ) : avalonDraftIsWrong(draft) ? (
        <EngineDraftWrong name={draft.name ?? draft.draftId} chief={chief} online={props.online} />
      ) : null}
      <EngineRulesByChat
        name={draft.name ?? draft.draftId}
        draft
        chief={chief}
        online={props.online}
      />
      {onDiscard === null ? null : (
        <ListSection>
          <ListActionRow
            icon="trash"
            tone="danger"
            label={m(AVALON_DRAFT_DISCARD.action)}
            disabled={blocked}
            onPress={() =>
              void Dialog.confirm({
                title: m(AVALON_DRAFT_DISCARD.title),
                message: m(AVALON_DRAFT_DISCARD.detail),
                confirmText: m(AVALON_DRAFT_DISCARD.action),
                destructive: true,
                onConfirm: onDiscard,
              })
            }
          />
        </ListSection>
      )}
    </View>
  );
}

/** A draft its check turned down, and the one way on: the agent reads why and fixes it. */
export function EngineDraftWrong(props: {
  readonly name: string;
  readonly chief: EngineAskChief | null;
  readonly online: boolean;
}) {
  const m = useMessages();
  const { chief, name } = props;
  return (
    <Notice
      message={m(AVALON_DRAFT_WRONG)}
      {...(chief === null
        ? {}
        : {
            action: {
              label: m(AVALON_READY_MADE_COPY.send),
              onPress: () => chief.ask(avalonDraftFixAsk(m, name)),
              pending: chief.busy || !props.online,
            },
          })}
    />
  );
}

/** What people will notice, worst first: read as one text, so no line is a row of its own. */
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

const CHANGES_SHOWN = 3;

/** What the last save changed, in the host's words. */
function Changes(props: { readonly lines: ReadonlyArray<string> }) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  const { lines } = props;
  if (lines.length === 0) return null;
  const shown = all ? lines : lines.slice(0, CHANGES_SHOWN);
  const more = lines.length - shown.length;
  return (
    <ListSection title={gt`What the last save changed`}>
      <EngineChangeLines lines={shown} />
      {more === 0 ? null : (
        <ListActionRow
          tone="accent"
          label={gt`Show ${{ count: more }} more`}
          onPress={() => setAll(true)}
        />
      )}
    </ListSection>
  );
}

const NOTE_MAX = 200;

/** What an owner reads before the tap: who can open it, or what people will notice. */
export function EnginePublish(
  props: Pick<
    EngineDraftProps,
    "busy" | "mayPublish" | "online" | "problem" | "onConnect" | "onPublish"
  > & { readonly card: AvalonEnginePublishCard },
) {
  const gt = useGT();
  const m = useMessages();
  const { busy, card, mayPublish, online, problem } = props;
  const [why, setWhy] = useState("");
  return (
    <>
      <ListSection
        title={
          card.backTo !== undefined
            ? m(AVALON_ENGINE_PAGE_COPY.goBackToOf(card.backTo, card.name))
            : card.isNew
              ? gt`Publish ${{ name: card.name }}?`
              : m(AVALON_ENGINE_CHANGE_COPY.title)
        }
      >
        <EngineChangeLines lines={card.lines} />
        {card.connects.map((need) => (
          <EngineNeedRow key={need.need} need={need} onConnect={props.onConnect} />
        ))}
      </ListSection>
      {card.itself.length === 0 ? null : (
        <ListSection title={gt`What it does in your name`}>
          <EngineChangeLines lines={card.itself} />
        </ListSection>
      )}
      {card.isNew ? null : (
        <ListSection>
          <AvalonWorkTextField
            label={gt`Why this change (optional)`}
            value={why}
            maxLength={NOTE_MAX}
            wraps
            disabled={busy || !mayPublish}
            onChangeText={setWhy}
          />
        </ListSection>
      )}
      {problem === null ? null : <Notice tone="danger" message={problem} />}
      <View className="gap-2">
        <Button
          fullWidth
          tone="primary"
          label={card.backTo === undefined ? gt`Publish` : gt`Go back`}
          disabled={!online || !mayPublish}
          loading={busy}
          onPress={() => props.onPublish(card, why.trim() || undefined)}
        />
        {mayPublish ? null : (
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {gt`Use a phone where you signed in as an owner to publish.`}
          </Text>
        )}
      </View>
    </>
  );
}
