import { useAtomValue } from "@effect/atom-react";
import { kinRowCurrency } from "@t3tools/client-runtime/kin/engine/forms";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";

import { toastKinDone } from "../kinUndoToast";
import { useNowMinuteMs } from "../useKinClock";
import { useKinHostAt } from "../useKinHost";
import { useKinCompanyCountry, useKinHomeCurrency } from "../useKinCompany";
import { useKinWorkDirectory } from "../useKinWork";
import { LiveListRead, useKinEngineAct, type EngineHost } from "./engineHost";
import { EngineFormDialog } from "./EngineFormDialog";
import {
  closeKinEngineQuickAdd,
  kinEngineQuickAddAtom,
  type KinEngineQuickAddRequest,
} from "./engineSearchHooks";

/** Mounts the quick-add dialog when opened from the command palette anywhere in Avalon Flow. */
export function EngineQuickAddHost() {
  const request = useAtomValue(kinEngineQuickAddAtom);
  if (request === null) return null;
  return (
    <EngineQuickAddDialog
      key={`${request.option.space}:${request.option.kind}:${request.about?.id ?? ""}`}
      request={request}
    />
  );
}

function EngineQuickAddDialog(props: { readonly request: KinEngineQuickAddRequest }) {
  const { target, option, about } = props.request;
  const { doable: can, space } = option;
  const gt = useGT();
  const navigate = useNavigate();
  const { names } = useKinWorkDirectory(target, true);
  const { may, act } = useKinEngineAct(target);
  const homeCurrency = useKinHomeCurrency(target);
  const country = useKinCompanyCountry(target);
  const [saves, setSaves] = useState(0);
  const online = kinHostLink(useKinHostAt(target.environmentId)) === "connected";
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
      closeKinEngineQuickAdd();
      if (row !== null) {
        void navigate({
          to: "/kin/$environmentId/$orgId/engine/$space",
          params: { environmentId: target.environmentId, orgId: target.orgId, space },
          search: { record: row.id },
        });
      }
    },
  };
  const currency = kinRowCurrency(about) ?? homeCurrency;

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
        if (made === undefined) toastKinDone(option.one, gt`Added.`);
        else host.open(made);
      }}
      onClose={closeKinEngineQuickAdd}
    />
  );
}
