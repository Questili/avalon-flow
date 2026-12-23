import {
  AVALON_SCHEDULED,
  avalonScheduledDraftProblem,
  avalonScheduledZoneNote,
  type AvalonScheduledDraft,
} from "@t3tools/client-runtime/avalon/avalonScheduled";
import { AVALON_WEEKDAYS } from "@t3tools/client-runtime/avalon/avalonCheckIns";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { AvalonWorkTextField } from "./components/AvalonWorkPieces";
import { AvalonClockRow } from "./AvalonCheckIns";

/** Title, time, days and words; the agent, the chat and any pause stay as they are. */
export function AvalonScheduledEditView(props: {
  readonly draft: AvalonScheduledDraft;
  readonly zone: string;
  readonly around: boolean;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly onChange: (draft: AvalonScheduledDraft) => void;
  readonly onDismissProblem: () => void;
  readonly onCancel: () => void;
  readonly onSave: () => void;
}) {
  const m = useMessages();
  const { draft } = props;
  const edit = (patch: Partial<AvalonScheduledDraft>) => props.onChange({ ...draft, ...patch });
  const notReady = avalonScheduledDraftProblem(draft, m);
  return (
    <>
      <ListSection title={m(AVALON_SCHEDULED.editTitle)}>
        <AvalonWorkTextField
          label={m(AVALON_SCHEDULED.editTitleField)}
          value={draft.title}
          maxLength={200}
          disabled={props.busy}
          onChangeText={(title) => edit({ title })}
        />
      </ListSection>
      <ListSection footer={avalonScheduledZoneNote(props.zone, m)}>
        <AvalonClockRow
          label={m(AVALON_SCHEDULED.editTime)}
          around={props.around}
          at={draft.at}
          disabled={props.busy}
          onPick={(at) => edit({ at })}
        />
      </ListSection>
      <ListSection title={m(AVALON_SCHEDULED.editDays)}>
        {AVALON_WEEKDAYS.map(({ day, short }) => (
          <ListChoiceRow
            key={day}
            label={short}
            selected={draft.days.includes(day)}
            disabled={props.busy}
            onPress={() =>
              edit({
                days: draft.days.includes(day)
                  ? draft.days.filter((each) => each !== day)
                  : [...draft.days, day],
              })
            }
          />
        ))}
      </ListSection>
      <ListSection>
        <AvalonWorkTextField
          label={m(AVALON_SCHEDULED.editWords)}
          value={draft.words}
          maxLength={8000}
          multiline
          disabled={props.busy}
          onChangeText={(words) => edit({ words })}
        />
      </ListSection>
      {notReady === null ? null : (
        <Text textRole="footnote" className="px-1 text-foreground-muted">
          {notReady}
        </Text>
      )}
      {props.problem === null ? null : (
        <Notice tone="danger" message={props.problem} onDismiss={props.onDismissProblem} />
      )}
      <View className="flex-row flex-wrap gap-2">
        <Button
          tone="primary"
          label={m(AVALON_SCHEDULED.save)}
          disabled={props.busy || notReady !== null}
          onPress={props.onSave}
        />
        <Button
          tone="secondary"
          label={m(AVALON_SCHEDULED.cancel)}
          disabled={props.busy}
          onPress={props.onCancel}
        />
      </View>
    </>
  );
}
