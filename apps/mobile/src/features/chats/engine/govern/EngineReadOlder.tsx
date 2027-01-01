import { avalonBillSenderToday } from "@t3tools/client-runtime/avalon/avalonBillSenders";
import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import { avalonMailSinceDay } from "@t3tools/client-runtime/avalon/engine/mailPlan";
import { useMessages } from "gt-react-native";
import { useState } from "react";

import { AppText as Text } from "../../../../components/ui/AppText";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListSection } from "../../../../components/ui/ListSection";
import { Sheet } from "../../../../components/ui/Sheet";
import { SheetScrollView } from "../../../../components/ui/SheetScrollView";
import { AvalonDayField } from "../../components/AvalonDayField";
import { useAvalonSheetDiscard } from "../../components/AvalonWorkPieces";

/** The day older mail is read from, today at the latest. */
export function EngineMailSince(props: {
  readonly day: string;
  readonly now: number;
  readonly disabled?: boolean;
  readonly onDay: (day: string) => void;
}) {
  const m = useMessages();
  const now = new Date(props.now);
  return (
    <AvalonDayField
      label={m(AVALON_ENGINE_MAIL_COPY.olderSince)}
      day={props.day}
      zone={null}
      now={now}
      none={null}
      choices={[]}
      latest={avalonBillSenderToday(now)}
      disabled={props.disabled ?? false}
      onPick={(day) => props.onDay(day ?? props.day)}
    />
  );
}

/** Reads one sender's older mail too, for one that is already on. */
export function EngineReadOlder(props: {
  readonly address: string;
  readonly onRead: (day: string) => void;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const [now] = useState(() => Date.now());
  const [initial] = useState(() => avalonMailSinceDay(now));
  const [day, setDay] = useState(initial);
  const discard = useAvalonSheetDiscard(day !== initial);
  return (
    <Sheet
      title={m(AVALON_ENGINE_MAIL_COPY.readOlderFrom(props.address))}
      {...discard}
      onClose={props.onClose}
    >
      <SheetScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {m(AVALON_ENGINE_MAIL_COPY.readOlderDetail)}
        </Text>
        <ListSection>
          <EngineMailSince day={day} now={now} onDay={setDay} />
          <ListActionRow
            tone="accent"
            label={m(AVALON_ENGINE_MAIL_COPY.readOlder)}
            onPress={() => {
              props.onClose();
              props.onRead(day);
            }}
          />
        </ListSection>
      </SheetScrollView>
    </Sheet>
  );
}
