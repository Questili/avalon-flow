import type { AvalonWaitCalls } from "@t3tools/client-runtime/avalon/engine/waitSteps";
import type { AvalonEngineRow } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineQuickAddOption } from "@t3tools/contracts/avalonEngineSearch";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { useNowMinuteMs } from "../useAvalonClock";
import { useAvalonCompanyCountry, useAvalonHomeCurrency } from "../useAvalonCompany";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "../useAvalonWork";
import { LiveListRead, type EngineHost } from "./engineHost";
import { EngineQuickAddForm } from "./EngineQuickAddDialog";

/** The form that answers a wait, opened over Home: a payment, begun with what is still owed. */
export default function EngineWaitForm(props: {
  readonly target: AvalonWorkTarget;
  readonly form: AvalonEngineQuickAddOption;
  readonly about: AvalonEngineRow | undefined;
  readonly calls: Pick<AvalonWaitCalls, "may" | "act">;
  readonly online: boolean;
  readonly onClose: () => void;
}) {
  const { target, form, about, online, onClose } = props;
  const { may, act } = props.calls;
  const navigate = useNavigate();
  const { names } = useAvalonWorkDirectory(target, true);
  const home = useAvalonHomeCurrency(target);
  const country = useAvalonCompanyCountry(target);
  const now = useNowMinuteMs();
  const [saves, setSaves] = useState(0);
  const host: EngineHost = {
    target,
    me: names.me ?? "",
    people: [...names.people].map(([id, name]) => ({ id, name })),
    zone: names.zone ?? undefined,
    now,
    currency: home,
    country,
    online,
    may,
    ListRead: LiveListRead,
    act: async (...sent) => {
      const answer = await act(...sent);
      if (answer._tag === "done") setSaves((count) => count + 1);
      return answer;
    },
    saves,
    open: (row) => {
      onClose();
      if (row !== null)
        void navigate({
          to: "/avalon/$environmentId/$orgId/engine/$space",
          params: { ...target, space: form.space },
          search: { record: row.id },
        });
    },
  };
  return <EngineQuickAddForm option={form} about={about} host={host} onClose={onClose} />;
}
