import {
  KIN_SCHEDULED,
  kinScheduledDraftProblem,
  kinScheduledZoneNote,
  type KinScheduledDraft,
} from "@t3tools/client-runtime/kin/kinScheduled";
import { KIN_WEEKDAYS } from "@t3tools/client-runtime/kin/kinCheckIns";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { KinWorkTextField } from "./components/KinWorkPieces";
import { KinClockRow } from "./KinCheckIns";

/** Title, time, days and words; the agent, the chat and any pause stay as they are. */
export function KinScheduledEditView(props: {
  readonly draft: KinScheduledDraft;
  readonly zone: string;
  readonly around: boolean;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly onChange: (draft: KinScheduledDraft) => void;
  readonly onDismissProblem: () => void;
  readonly onCancel: () => void;
  readonly onSave: () => void;
}) {
  const m = useMessages();
  const { draft } = props;
  const edit = (patch: Partial<KinScheduledDraft>) => props.onChange({ ...draft, ...patch });
  const notReady = kinScheduledDraftProblem(draft, m);
  return (
    <>
      <ListSection title={m(KIN_SCHEDULED.editTitle)}>
        <KinWorkTextField
          label={m(KIN_SCHEDULED.editTitleField)}
          value={draft.title}
          maxLength={200}
          disabled={props.busy}
          onChangeText={(title) => edit({ title })}
        />
      </ListSection>
      <ListSection footer={kinScheduledZoneNote(props.zone, m)}>
        <KinClockRow
          label={m(KIN_SCHEDULED.editTime)}
          around={props.around}
          at={draft.at}
          disabled={props.busy}
          onPick={(at) => edit({ at })}
        />
      </ListSection>
      <ListSection title={m(KIN_SCHEDULED.editDays)}>
        {KIN_WEEKDAYS.map(({ day, short }) => (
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
        <KinWorkTextField
          label={m(KIN_SCHEDULED.editWords)}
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
          label={m(KIN_SCHEDULED.save)}
          disabled={props.busy || notReady !== null}
          onPress={props.onSave}
        />
        <Button
          tone="secondary"
          label={m(KIN_SCHEDULED.cancel)}
          disabled={props.busy}
          onPress={props.onCancel}
        />
      </View>
    </>
  );
}
