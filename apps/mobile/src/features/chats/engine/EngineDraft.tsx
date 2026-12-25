import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import {
  AVALON_DRAFT_DISCARD,
  avalonDraftChanges,
  avalonDraftFixAll,
  avalonDraftFixOne,
  avalonDraftProblems,
  avalonDraftStanding,
  type AvalonEngineProblem,
} from "@t3tools/client-runtime/avalon/engine/drafts";
import {
  formatAvalonWhen,
  type AvalonEngineCheckProgress,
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
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { Progress } from "../../../components/ui/Progress";
import { resolveProgress } from "../../../components/ui/Progress.types";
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
  readonly progress: AvalonEngineCheckProgress | null;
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
  readonly onCheck: () => void;
  readonly onPublish: (card: AvalonEnginePublishCard, why: string | undefined) => void;
  readonly onOpenLive: () => void;
  /** Opens Connections, for an app this Space needs. */
  readonly onConnect: () => void;
  /** Throws the draft away; null where this phone may not. */
  readonly onDiscard: (() => void) | null;
}

/**
 * What a draft says about itself, above its own page of made-up records. Publishing is offered only
 * on the host's own card, which exists only for the exact version a finished check passed.
 */
export function EngineDraft(props: EngineDraftProps) {
  const gt = useGT();
  const m = useMessages();
  const locale = engineLocale(useLocale());
  const { checking, chief, draft, progress, studio, viewers } = props;
  const { report, problems } = avalonDraftStanding(draft, progress);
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
  const passed = report?.result === "passed";
  const again = report?.result === "unfinished";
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
              ? gt`This would bring back version ${{ version: draft.backTo }}. Everyone still uses the live one.`
              : draft.over === null
                ? gt`This is a draft. Nobody is using it yet.`
                : gt`This is a draft. Everyone still uses the live one.`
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
      {props.online ? null : (
        <Notice message={gt`You're offline. Connect to check or publish this draft.`} />
      )}
      {studio === null ? null : (
        <Changes
          key={draft.rev}
          // The card to publish it says how it differs from the live one itself.
          studio={draft.card === null ? studio : { ...studio, sinceLive: [] }}
        />
      )}
      {props.problem === null || draft.card !== null ? null : (
        <Notice tone="danger" message={props.problem} />
      )}
      {checking ? (
        <Checking progress={progress} />
      ) : problems.length > 0 ? (
        <Problems
          name={draft.name ?? gt`Draft`}
          problems={problems}
          blocked={blocked}
          chief={chief}
          onCheck={props.onCheck}
        />
      ) : draft.card !== null ? (
        <EnginePublish {...props} key={draft.card.checkId} card={draft.card} />
      ) : (
        <>
          <ListSection>
            <ListRowLayout
              label={
                passed
                  ? gt`It passed its check`
                  : again
                    ? gt`The check didn't finish`
                    : gt`Check it before it goes live`
              }
              description={
                passed
                  ? undefined
                  : again
                    ? [gt`So this can't go live yet. Try it again.`, ...report.unchecked].join("\n")
                    : gt`We try everything people could do in it and look for mistakes. This can take a few minutes.`
              }
            />
          </ListSection>
          <Button
            fullWidth
            tone="primary"
            label={passed ? gt`Read it` : again ? gt`Check again` : gt`Check it`}
            disabled={blocked}
            onPress={props.onCheck}
          />
        </>
      )}
      <EngineRulesByChat name={draft.name ?? gt`Draft`} draft chief={chief} online={props.online} />
      {onDiscard === null ? null : (
        <ListSection>
          <ListActionRow
            icon="trash"
            tone="danger"
            label={m(AVALON_DRAFT_DISCARD.action)}
            disabled={blocked}
            onPress={() =>
              void Dialog.confirm({
                title: m(
                  draft.over === null
                    ? AVALON_DRAFT_DISCARD.title
                    : AVALON_DRAFT_DISCARD.titleChanges,
                ),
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

const CHANGES_SHOWN = 3;

/** What is different, in the host's words: since the last draft first, then against the live one. */
function Changes(props: { readonly studio: AvalonEngineDraftStudio }) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  const { besides, last } = avalonDraftChanges(props.studio);
  const count = last.length + besides.length;
  if (count === 0) return null;
  const lead = last.length > 0 ? last : besides;
  const rest = last.length > 0 ? besides : [];
  const shown = all ? lead : lead.slice(0, CHANGES_SHOWN);
  const more = count - shown.length;
  return (
    <>
      <ListSection
        title={
          last.length > 0 ? gt`Changed since the last draft` : gt`What changes from the live one`
        }
      >
        {shown.map((line) => (
          <ListRowLayout key={line} label={line} />
        ))}
        {all || more === 0 ? null : (
          <ListActionRow
            tone="accent"
            label={gt`Show ${{ count: more }} more`}
            onPress={() => setAll(true)}
          />
        )}
      </ListSection>
      {all && rest.length > 0 ? (
        <ListSection title={gt`Also different from the live one`}>
          {rest.map((line) => (
            <ListRowLayout key={line} label={line} />
          ))}
        </ListSection>
      ) : null}
    </>
  );
}

function Checking(props: { readonly progress: AvalonEngineCheckProgress | null }) {
  const gt = useGT();
  const working = props.progress?._tag === "working" ? props.progress : null;
  const label = gt`Checking it`;
  const value = working === null || working.of === 0 ? 0 : working.done / working.of;
  const progress = resolveProgress({ value });
  return (
    <ListSection footer={gt`You can leave, and it carries on.`}>
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={label}
        accessibilityValue={
          progress === undefined ? undefined : { min: 0, max: 100, now: progress.now }
        }
        accessibilityState={{ busy: progress === undefined }}
      >
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <ListRowLayout label={label} meta={<Progress value={value} />} />
        </View>
      </View>
    </ListSection>
  );
}

/** What keeps a draft from going live, each with how it happens, and handing them to an agent. */
function Problems(props: {
  readonly name: string;
  readonly problems: ReadonlyArray<AvalonEngineProblem>;
  readonly blocked: boolean;
  readonly chief: EngineAskChief | null;
  readonly onCheck: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { blocked, chief, name } = props;
  const problems = avalonDraftProblems(m, props.problems);
  return (
    <View className="gap-3">
      {problems.map((one, at) => (
        <ListSection
          // oxlint-disable-next-line react/no-array-index-key -- identical problems at the same place can repeat
          key={`${at}/${one.where}/${one.say}`}
          title={
            at === 0 ? gt`Fix these before it goes live: ${{ count: problems.length }}` : undefined
          }
        >
          <ListRowLayout
            label={one.say}
            description={[
              gt`In: ${{ place: one.where }}`,
              ...(one.steps.length ? [gt`How it goes wrong:`, ...one.steps] : []),
              ...(one.fits.length === 0
                ? []
                : [gt`What fits here: ${{ fits: one.fits.join(", ") }}`]),
            ].join("\n")}
          />
          {chief === null || problems.length === 1 ? null : (
            <ListActionRow
              icon="wrench.and.screwdriver"
              tone="accent"
              label={gt`Ask to fix this`}
              disabled={blocked || chief.busy}
              onPress={() => chief.ask(avalonDraftFixOne(m, name, one.problem))}
            />
          )}
        </ListSection>
      ))}
      {chief === null ? null : (
        <Button
          fullWidth
          tone="primary"
          label={problems.length === 1 ? gt`Ask to fix this` : gt`Ask to fix all of them`}
          loading={chief.busy}
          disabled={blocked || chief.busy}
          onPress={() => chief.ask(avalonDraftFixAll(m, name, props.problems))}
        />
      )}
      <Button
        fullWidth
        tone="secondary"
        label={gt`Check again`}
        disabled={blocked}
        onPress={props.onCheck}
      />
    </View>
  );
}

const NOTE_MAX = 200;

/** What an owner reads before the tap: who can open it, or what people will notice. */
function EnginePublish(props: EngineDraftProps & { readonly card: AvalonEnginePublishCard }) {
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
              : gt`Update ${{ name: card.name }}?`
        }
      >
        {card.lines.map((line) => (
          <ListRowLayout key={line} label={line} />
        ))}
        {card.connects.map((need) => (
          <EngineNeedRow key={need.need} need={need} onConnect={props.onConnect} />
        ))}
      </ListSection>
      {card.itself.length === 0 ? null : (
        <ListSection title={gt`What it does in your name`}>
          {card.itself.map((line) => (
            <ListRowLayout key={line} label={line} />
          ))}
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
          label={card.backTo !== undefined ? gt`Go back` : card.isNew ? gt`Publish` : gt`Update`}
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
