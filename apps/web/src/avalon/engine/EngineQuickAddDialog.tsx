import { useAtomValue } from "@effect/atom-react";
import { avalonRowCurrency } from "@t3tools/client-runtime/avalon/engine/forms";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";

import { toastAvalonDone } from "../avalonUndoToast";
import { useNowMinuteMs } from "../useAvalonClock";
import { useAvalonHostAt } from "../useAvalonHost";
import { useAvalonCompanyCountry, useAvalonHomeCurrency } from "../useAvalonCompany";
import { useAvalonWorkDirectory } from "../useAvalonWork";
import { LiveListRead, useAvalonEngineAct, type EngineHost } from "./engineHost";
import { EngineFormDialog } from "./EngineFormDialog";
import {
  closeAvalonEngineQuickAdd,
  avalonEngineQuickAddAtom,
  type AvalonEngineQuickAddRequest,
} from "./engineSearchHooks";

/** Mounts the quick-add dialog when opened from the command palette anywhere in Avalon Flow. */
export function EngineQuickAddHost() {
  const request = useAtomValue(avalonEngineQuickAddAtom);
  if (request === null) return null;
  return (
    <EngineQuickAddDialog
      key={`${request.target.environmentId}:${request.option.space}:${request.option.kind}:${request.about?.id ?? ""}`}
      request={request}
    />
  );
}

function EngineQuickAddDialog(props: { readonly request: AvalonEngineQuickAddRequest }) {
  const { target, option, about } = props.request;
  const { doable: can, space } = option;
  const gt = useGT();
  const navigate = useNavigate();
  const { names } = useAvalonWorkDirectory(target, true);
  const { may, act } = useAvalonEngineAct(target);
  const homeCurrency = useAvalonHomeCurrency(target);
  const country = useAvalonCompanyCountry(target);
  const [saves, setSaves] = useState(0);
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const now = useNowMinuteMs();
  const host: EngineHost = {
    target,
    me: names.me ?? "",
    people: [...names.people].map(([id, name]) => ({ id, name })),
    zone: names.zone ?? undefined,
    now,
    currency: homeCurrency,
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
      closeAvalonEngineQuickAdd();
      if (row !== null) {
        void navigate({
          to: "/avalon/$environmentId/$orgId/engine/$space",
          params: { environmentId: target.environmentId, orgId: target.orgId, space },
          search: { record: row.id },
        });
      }
    },
  };
  const currency = avalonRowCurrency(about) ?? homeCurrency;

  return (
    <EngineFormDialog
      can={can}
      row={undefined}
      host={host}
      space={space}
      about={about}
      currency={currency}
      description={
        option.prefilled.length > 0
          ? `${option.spaceName} · ${option.prefilled.join(", ")}`
          : option.spaceName
      }
      onDone={(answer) => {
        const made =
          can.holds !== undefined && answer._tag === "done"
            ? answer.wrote.find((one) => one.kind === can.kind)
            : undefined;
        if (made === undefined) toastAvalonDone(option.one, gt`Added.`);
        else host.open(made);
      }}
      onClose={closeAvalonEngineQuickAdd}
    />
  );
}
