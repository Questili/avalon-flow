import type { KinEngineCheckProgress, KinEngineDraftView } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { Button } from "../../../components/ui/Button";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { Progress } from "../../../components/ui/Progress";

export interface EngineDraftProps {
  readonly draft: KinEngineDraftView;
  /** The check while it runs, and what it found. */
  readonly check: KinEngineCheckProgress | null;
  readonly checking: boolean;
  readonly problem: string | null;
  readonly publishing: boolean;
  readonly onCheck: () => void;
  readonly onPublish: (checkId: string, answer: string | undefined) => void;
}

/**
 * Over a draft's page: that nothing in it is real, how the check is going, and the host's own card.
 * Publishing is offered only for the exact version the finished check passed.
 */
export function EngineDraft(props: EngineDraftProps) {
  const gt = useGT();
  const { draft, check } = props;
  const [answer, setAnswer] = useState<string | null>(null);
  const report = check?._tag === "finished" ? check.report : null;
  const problems = report?.problems.length ? report.problems : draft.problems;
  const { card } = draft;
  const ready =
    card !== null && problems.length === 0 && (report === null || report.result === "passed");
  const unanswered = card?.question !== undefined && answer === null;
  return (
    <View className="gap-5">
      <Notice
        icon="pencil"
        message={
          draft.over === null
            ? gt`This is a draft. Everything in it is made up, and nothing here is saved.`
            : gt`This is a draft of a change. What people use now stays as it is until you publish.`
        }
      />
      {check?._tag === "working" ? (
        <ListSection title={gt`Checking`}>
          <ListRowLayout
            label={check.say}
            meta={
              <Progress label={check.say} value={check.of === 0 ? 0 : check.done / check.of} />
            }
          />
        </ListSection>
      ) : null}
      {problems.length > 0 ? (
        <ListSection title={gt`Needs fixing first`}>
          {problems.map((problem) => (
            <ListRowLayout
              key={`${problem.place}/${problem.say}`}
              label={problem.say}
              {...(problem.steps?.length ? { description: problem.steps.join("\n") } : {})}
            />
          ))}
        </ListSection>
      ) : null}
      {report?.result === "unfinished" ? (
        <Notice message={gt`The check ran out of time, so this can't be published yet.`} />
      ) : null}
      {props.problem === null ? null : <Notice tone="danger" message={props.problem} />}
      {ready ? (
        <>
          <ListSection title={gt`Publish ${{ space: card.name }}`}>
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
                  disabled={props.publishing}
                  onPress={() => setAnswer(one)}
                />
              ))}
            </ListSection>
          )}
          <Button
            fullWidth
            tone="primary"
            label={gt`Publish ${{ space: card.name }}`}
            accessibilityHint={unanswered ? gt`Answer the question above first` : undefined}
            disabled={unanswered}
            loading={props.publishing}
            onPress={() => props.onPublish(card.checkId, answer ?? undefined)}
          />
        </>
      ) : problems.length === 0 && check?._tag !== "working" ? (
        <Button
          fullWidth
          tone="secondary"
          label={gt`Check this draft`}
          loading={props.checking}
          onPress={props.onCheck}
        />
      ) : null}
    </View>
  );
}
