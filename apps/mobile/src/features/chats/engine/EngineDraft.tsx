import {
  avalonAnswerMismatch,
  avalonDraftChanges,
  avalonDraftClarify,
  avalonDraftFixAll,
  avalonDraftFixOne,
  avalonDraftPlace,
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
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { Progress } from "../../../components/ui/Progress";
import { AvalonWorkTextField } from "../components/AvalonWorkPieces";
import { EngineCan } from "./EngineCan";
import { engineIcon } from "./engineIcon";
import { engineLocale } from "./enginePage";
import { EngineRulesByChat } from "./EngineRulesByChat";
import type { EngineAskChief } from "./useEngineBuild";

/** What the owner has answered and noted on one publish card, kept while they look round the draft. */
export interface EngineCardSaid {
  readonly checkId: string;
  readonly answer?: string;
  readonly why: string;
}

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
  readonly zone: string | null;
  readonly said: EngineCardSaid | null;
  readonly onSaid: (said: EngineCardSaid) => void;
  readonly onCheck: () => void;
  readonly onPublish: (
    card: AvalonEnginePublishCard,
    answer: string | undefined,
    why: string | undefined,
  ) => void;
  readonly onOpenLive: () => void;
  /** Opens Connections, for an app this Space needs. */
  readonly onConnect: () => void;
}

/**
 * What a draft says about itself, above its own page of made-up records. Publishing is offered only
 * on the host's own card, which exists only for the exact version a finished check passed.
 */
export function EngineDraft(props: EngineDraftProps) {
  const gt = useGT();
  const locale = engineLocale(useLocale());
  const { checking, chief, draft, progress, studio, viewers } = props;
  const { report, problems } = avalonDraftStanding(draft, progress);
  if (draft.live === true)
    return (
      <Notice
        icon="checkmark.circle"
        message={gt`This is live. People who may open it will find it in All Spaces.`}
        action={{ label: gt`Open it`, onPress: props.onOpenLive }}
      />
    );
  const blocked = props.busy || !props.online;
  const passed = report?.result === "passed";
  const again = report?.result === "unfinished";
  const [viewer] = viewers;
  const facts = [
    studio?.savedBy == null
      ? null
      : studio.savedAt > 0
        ? gt`Last changed by ${{ name: studio.savedBy.name }}, ${{ when: formatAvalonWhen(studio.savedAt, "dateTime", { zone: props.zone ?? undefined, locale }) }}.`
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
              ? gt`This would bring back version ${{ version: draft.backTo }}. Its records are made up, and everyone still uses the live one.`
              : draft.over === null
                ? gt`This is a draft. Nobody is using it yet, and its records are made up.`
                : gt`This is a draft with made-up records. Everyone still uses the live one.`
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
        <Changes key={draft.rev} isNew={draft.over === null} studio={studio} />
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
        <EnginePublish
          {...props}
          key={draft.card.checkId}
          card={draft.card}
          name={draft.name ?? draft.card.name}
          first={draft.over === null}
          tried={report?.states}
        />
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
                  ? gt`Read who will see it and what it does, then put it live.`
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
    </View>
  );
}

const CHANGES_SHOWN = 3;

/** What is different, in the host's words: since the last draft first, then against the live one. */
function Changes(props: { readonly isNew: boolean; readonly studio: AvalonEngineDraftStudio }) {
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
          last.length > 0
            ? gt`Changed since the last draft`
            : props.isNew
              ? gt`What this Space includes`
              : gt`What changes from the live one`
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
        <ListSection
          title={props.isNew ? gt`Also in this Space` : gt`Also different from the live one`}
        >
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
  const said = working?.say ?? gt`Starting`;
  return (
    <ListSection
      title={gt`Checking it`}
      footer={gt`This can take a few minutes. You can leave, and it carries on.`}
    >
      <ListRowLayout
        label={said}
        meta={
          <Progress
            label={said}
            value={working === null || working.of === 0 ? 0 : working.done / working.of}
          />
        }
      />
    </ListSection>
  );
}

const FITS_SHOWN = 3;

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
  const { blocked, chief, name, problems } = props;
  return (
    <View className="gap-3">
      {problems.map((one, at) => (
        <ListSection
          // oxlint-disable-next-line react/no-array-index-key -- identical problems at the same place can repeat
          key={`${at}/${one.place}/${one.say}`}
          title={
            at === 0 ? gt`Fix these before it goes live: ${{ count: problems.length }}` : undefined
          }
        >
          <ListRowLayout
            label={one.say}
            description={[
              gt`In: ${{ place: avalonDraftPlace(m, one.place) }}`,
              ...(one.steps?.length ? [gt`How it goes wrong:`, ...one.steps] : []),
              ...(one.fits.length === 0
                ? []
                : [gt`What fits here: ${{ fits: one.fits.slice(0, FITS_SHOWN).join(", ") }}`]),
            ].join("\n")}
          />
          {chief === null || problems.length === 1 ? null : (
            <ListActionRow
              icon="wrench.and.screwdriver"
              tone="accent"
              label={gt`Ask to fix this`}
              disabled={blocked || chief.busy}
              onPress={() => chief.ask(avalonDraftFixOne(m, name, one))}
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
          onPress={() => chief.ask(avalonDraftFixAll(m, name, problems))}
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

/** What an owner reads before the tap: who can see it first, then what changes. */
function EnginePublish(
  props: EngineDraftProps & {
    readonly card: AvalonEnginePublishCard;
    readonly name: string;
    readonly first: boolean;
    /** How many situations the check tried. */
    readonly tried: number | undefined;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const locale = engineLocale(useLocale());
  const { busy, card, chief, first, mayPublish, online, problem } = props;
  const { part, question } = card;
  const last = part === undefined || part.at === part.of;
  const said =
    props.said?.checkId === card.checkId ? props.said : { checkId: card.checkId, why: "" };
  const waits = question !== undefined && said.answer === undefined;
  const { tried } = props;
  return (
    <>
      <ListSection
        title={
          part === undefined
            ? card.name
            : gt`${{ name: card.name }}, step ${{ at: part.at }} of ${{ of: part.of }}`
        }
        footer={
          tried === undefined || tried === 0
            ? gt`Tried with amounts and days right at its rules' limits.`
            : gt`Tried in ${{ count: tried.toLocaleString(locale) }} situations, with amounts and days right at its rules' limits.`
        }
      >
        {card.lines.map((line) => (
          <ListRowLayout key={line} label={line} />
        ))}
      </ListSection>
      {question === undefined ? null : (
        <ListSection title={question.ask}>
          {question.answers.map((one) => (
            <ListChoiceRow
              key={one}
              label={one}
              selected={said.answer === one}
              disabled={busy}
              onPress={() => props.onSaid({ ...said, answer: one })}
            />
          ))}
        </ListSection>
      )}
      {card.can === undefined ? null : <EngineCan can={card.can} onConnect={props.onConnect} />}
      {first || !last ? null : (
        <ListSection footer={gt`You don't have to. It shows beside this version later.`}>
          <AvalonWorkTextField
            label={gt`Why this change`}
            value={said.why}
            maxLength={NOTE_MAX}
            wraps
            disabled={busy || !mayPublish}
            onChangeText={(why) => props.onSaid({ ...said, why })}
          />
        </ListSection>
      )}
      {problem === null ? null : (
        <Notice
          tone="danger"
          message={problem}
          {...(chief !== null && question !== undefined && avalonAnswerMismatch(problem)
            ? {
                action: {
                  label: gt`Tell Chief of staff`,
                  pending: chief.busy,
                  onPress: () =>
                    chief.ask(avalonDraftClarify(m, props.name, question.ask, said.answer)),
                },
              }
            : {})}
        />
      )}
      <View className="gap-2">
        <Button
          fullWidth
          tone="primary"
          label={
            !last
              ? gt`Go to step ${{ next: (part?.at ?? 1) + 1 }}`
              : first
                ? gt`Start using ${card.name}`
                : gt`Put this version live`
          }
          disabled={waits || !online || !mayPublish}
          loading={busy}
          onPress={() => props.onPublish(card, said.answer, said.why.trim() || undefined)}
        />
        {!mayPublish || waits ? (
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {mayPublish
              ? gt`Answer the question first.`
              : gt`Use a phone where you signed in as an owner to publish.`}
          </Text>
        ) : null}
      </View>
    </>
  );
}
