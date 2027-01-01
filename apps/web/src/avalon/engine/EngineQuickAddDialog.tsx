import { useAtomValue } from "@effect/atom-react";
import { avalonAdded } from "@t3tools/client-runtime/avalon/engine/added";
import { avalonRowCurrency } from "@t3tools/client-runtime/avalon/engine/forms";
import { useAvalonTaskAccess } from "@t3tools/client-runtime/avalon/engine/taskAccess";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { toastAvalonDone, toastAvalonUndo } from "../avalonUndoToast";
import { useNowMinuteMs } from "../useAvalonClock";
import { useAvalonHostAt } from "../useAvalonHost";
import { useAvalonCompanyCountry, useAvalonHomeCurrency } from "../useAvalonCompany";
import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import { useAvalonWorkDirectory } from "../useAvalonWork";
import { useAvalonTaskAccessCalls } from "./avalonEngineGovernHooks";
import { ENGINE_UNDO_FOR, engineTakeBack, engineUndoHow, engineUndoPlace } from "./engineAddUndo";
import { EngineGiveAccessDialog } from "./EngineGiveAccessDialog";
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
  const { space } = option;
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
    act: async (commands, uploads, undoes) => {
      const answer = await act(commands, uploads, undoes);
      if (answer._tag === "done") setSaves((count) => count + 1);
      return answer;
    },
    saves,
    letIn: useAvalonTaskAccessCalls(target, useAvalonOwnerLevel(target.environmentId)),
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
  return (
    <EngineQuickAddForm
      option={option}
      about={about}
      host={host}
      onClose={closeAvalonEngineQuickAdd}
    />
  );
}

/** The form of what is quick-added, and what is said once it is. */
export function EngineQuickAddForm(props: {
  readonly option: AvalonEngineQuickAddRequest["option"];
  readonly about: AvalonEngineQuickAddRequest["about"];
  readonly host: EngineHost;
  readonly onClose: () => void;
}) {
  const { option, about, host } = props;
  const { doable: can, space } = option;
  const gt = useGT();
  const m = useMessages();
  const currency = avalonRowCurrency(about) ?? host.currency;
  const place = engineUndoPlace(host);
  const access = useAvalonTaskAccess(host.letIn, host.me);
  const act: EngineHost["act"] = (commands, uploads, undoes) =>
    access.save(commands, () => host.act(commands, uploads, undoes));
  if (access.leaving) return <EngineGiveAccessDialog access={access} />;

  return (
    <EngineFormDialog
      can={can}
      row={undefined}
      // Without `saved` the form takes its records for a draft's, and reads nothing of one picked on it.
      host={{ ...host, act, saved: () => host.saved?.() }}
      space={space}
      about={about}
      currency={currency}
      description={
        option.prefilled.length > 0
          ? `${option.spaceName} · ${option.prefilled.join(", ")}`
          : option.spaceName
      }
      onDone={(answer, [command]) => {
        const added = avalonAdded(command, answer);
        if (added === undefined) return toastAvalonDone(gt`Added`, null);
        if (can.holds !== undefined) return host.open(added.made);
        toastAvalonUndo({
          title: gt`Added`,
          timeout: ENGINE_UNDO_FOR,
          undone: gt`Removed`,
          undo: async () => {
            const { why, also } = await engineTakeBack(host, added, m);
            return engineUndoHow(why, also);
          },
          place,
        });
      }}
      onClose={() => access.leave(props.onClose)}
    />
  );
}
