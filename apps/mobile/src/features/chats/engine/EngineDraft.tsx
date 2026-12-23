import type {
  AvalonEngineCheckProgress,
  AvalonEngineDraftView,
  AvalonEnginePublishCard,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { Button } from "../../../components/ui/Button";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { Progress } from "../../../components/ui/Progress";
import { EngineCan } from "./EngineCan";
import { engineIcon } from "./engineIcon";

export interface EngineDraftProps {
  readonly draft: AvalonEngineDraftView;
  readonly progress: AvalonEngineCheckProgress | null;
  /** A check is under way, whoever started it. */
  readonly checking: boolean;
  readonly busy: boolean;
  /** Why the last try didn't go through. */
  readonly problem: string | null;
  readonly onCheck: () => void;
  readonly onPublish: (card: AvalonEnginePublishCard, answer: string | undefined) => void;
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
  const { draft, progress, checking } = props;
  const working = progress?._tag === "working" ? progress : null;
  const report = progress?._tag === "finished" ? progress.report : draft.report;
  const problems =
    report !== undefined && report.problems.length > 0 ? report.problems : draft.problems;
  if (draft.live === true)
    return (
      <Notice
        icon="checkmark.circle"
        message={gt`This is live. People who may open it will find it in All Spaces.`}
        action={{ label: gt`Open it`, onPress: props.onOpenLive }}
      />
    );
  const passed = report?.result === "passed";
  const again = report?.result === "unfinished";
  const said = working?.say ?? gt`Starting`;
  return (
    <View className="gap-5">
      <Notice
        icon={engineIcon(draft.icon)}
        message={
          draft.over === null
            ? gt`This is a draft. Nobody is using it yet, and its records are made up.`
            : gt`This is a draft with made-up records. Everyone still uses the live one.`
        }
      />
      {props.problem === null ? null : <Notice tone="danger" message={props.problem} />}
      {checking ? (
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
      ) : problems.length > 0 ? (
        <>
          <ListSection title={gt`Fix these before it goes live`}>
            {problems.map((one) => (
              <ListRowLayout
                key={`${one.place}/${one.say}`}
                label={one.say}
                {...(one.steps?.length ? { description: one.steps.join("\n") } : {})}
              />
            ))}
          </ListSection>
          <Button
            fullWidth
            tone="secondary"
            label={gt`Check again`}
            disabled={props.busy}
            onPress={props.onCheck}
          />
        </>
      ) : draft.card !== null ? (
        <EnginePublish
          key={draft.card.checkId}
          card={draft.card}
          first={draft.over === null}
          busy={props.busy}
          onConnect={props.onConnect}
          onPublish={props.onPublish}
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
                    ? gt`So this can't go live yet. Try it again.`
                    : gt`We try everything people could do in it and look for mistakes. This can take a few minutes.`
              }
            />
          </ListSection>
          <Button
            fullWidth
            tone="primary"
            label={passed ? gt`Read it` : again ? gt`Check again` : gt`Check it`}
            disabled={props.busy}
            onPress={props.onCheck}
          />
        </>
      )}
    </View>
  );
}

/** What an owner reads before the tap: who can see it first, then what changes. */
function EnginePublish(props: {
  readonly card: AvalonEnginePublishCard;
  readonly first: boolean;
  readonly busy: boolean;
  readonly onConnect: () => void;
  readonly onPublish: EngineDraftProps["onPublish"];
}) {
  const gt = useGT();
  const { card } = props;
  const [answer, setAnswer] = useState<string | undefined>();
  const waits = card.question !== undefined && answer === undefined;
  return (
    <>
      <ListSection title={card.name}>
        {card.lines.map((line) => (
          <ListRowLayout key={line} label={line} />
        ))}
      </ListSection>
      {card.question === undefined ? null : (
        <ListSection title={card.question.ask}>
          {card.question.answers.map((one) => (
            <ListChoiceRow
              key={one}
              label={one}
              selected={answer === one}
              disabled={props.busy}
              onPress={() => setAnswer(one)}
            />
          ))}
        </ListSection>
      )}
      {card.can === undefined ? null : <EngineCan can={card.can} onConnect={props.onConnect} />}
      <Button
        fullWidth
        tone="primary"
        label={props.first ? gt`Start using ${card.name}` : gt`Put this version live`}
        accessibilityHint={waits ? gt`Answer the question first.` : undefined}
        disabled={waits}
        loading={props.busy}
        onPress={() => props.onPublish(card, answer)}
      />
    </>
  );
}
