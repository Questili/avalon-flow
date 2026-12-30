import { avalonBillSenderToday } from "@t3tools/client-runtime/avalon/avalonBillSenders";
import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import {
  avalonMailSince,
  avalonMailSinceDay,
  type AvalonMailActs,
} from "@t3tools/client-runtime/avalon/engine/mailPlan";
import type { AvalonEngineFeed } from "@t3tools/contracts/avalonEngineFeeds";
import { useMessages } from "gt-react";
import { useState } from "react";

import { Input } from "../../components/ui/input";
import { AvalonSettingsFormDialog } from "../settings/AvalonSettingsControls";

/** The day older mail is read from, today at the latest. */
export function EngineMailSince(props: {
  readonly day: string;
  readonly now: number;
  readonly disabled?: boolean;
  readonly onDay: (day: string) => void;
}) {
  const m = useMessages();
  return (
    <label className="flex flex-col gap-1.5 pb-1 text-sm text-foreground">
      {m(AVALON_ENGINE_MAIL_COPY.olderSince)}
      <Input
        type="date"
        required
        max={avalonBillSenderToday(props.now)}
        value={props.day}
        disabled={props.disabled}
        onChange={(event) => props.onDay(event.target.value)}
      />
    </label>
  );
}

/** Reads one sender's older mail too, for one that is already on. */
export function EngineReadOlder(props: {
  readonly feed: AvalonEngineFeed;
  readonly acts: Pick<AvalonMailActs, "turn" | "busy">;
  readonly onClose: () => void;
}) {
  const { feed, acts, onClose } = props;
  const m = useMessages();
  const [now] = useState(() => Date.now());
  const [initial] = useState(() => avalonMailSinceDay(now));
  const [day, setDay] = useState(initial);
  return (
    <AvalonSettingsFormDialog
      title={m(AVALON_ENGINE_MAIL_COPY.readOlderFrom(feed.plan.address))}
      description={m(AVALON_ENGINE_MAIL_COPY.readOlderDetail)}
      submitLabel={m(AVALON_ENGINE_MAIL_COPY.readOlder)}
      busy={acts.busy}
      typed={day !== initial}
      onSubmit={() => {
        if (day === "") return;
        onClose();
        void acts.turn({
          feedId: feed.feedId,
          to: "on",
          mark: feed.mark,
          ...avalonMailSince(day),
        });
      }}
      onClose={onClose}
    >
      <EngineMailSince day={day} now={now} disabled={acts.busy} onDay={setDay} />
    </AvalonSettingsFormDialog>
  );
}
