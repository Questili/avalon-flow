import { avalonUndoLeft } from "@t3tools/client-runtime/avalon/engine/copy";
import { avalonAddUndo, avalonRowCurrency } from "@t3tools/client-runtime/avalon/engine/forms";
import type { AvalonWaitCalls } from "@t3tools/client-runtime/avalon/engine/waitSteps";
import type { AvalonEngineQuickAddOption, AvalonEngineRow } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { toastAvalonUndo } from "../avalonUndoToast";
import { useNowMinuteMs } from "../useAvalonClock";
import { useAvalonCompanyCountry, useAvalonHomeCurrency } from "../useAvalonCompany";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "../useAvalonWork";
import { EngineFormDialog } from "./EngineFormDialog";
import { LiveListRead, type EngineHost } from "./engineHost";

const UNDO_FOR = 15_000;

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
  const gt = useGT();
  const m = useMessages();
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
    act: async (commands, uploads) => {
      const answer = await act(commands, uploads);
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
  return (
    <EngineFormDialog
      can={form.doable}
      row={undefined}
      host={host}
      space={form.space}
      about={about}
      currency={avalonRowCurrency(about) ?? home}
      description={[form.spaceName, form.prefilled.join(", ")].filter(Boolean).join(" · ")}
      onDone={(answer, [command]) => {
        if (answer._tag !== "done" || command === undefined) return;
        const back = avalonAddUndo(command, answer);
        toastAvalonUndo({
          title: gt`Added`,
          timeout: UNDO_FOR,
          undone: gt`Removed`,
          undo:
            back.length === 0
              ? null
              : async () => {
                  const said = await act(back, undefined, answer.seq);
                  if (said._tag !== "done") return said._tag === "same" ? null : said.say;
                  const detail = avalonUndoLeft(said, m);
                  return detail === null ? null : { detail };
                },
        });
      }}
      onClose={onClose}
    />
  );
}
