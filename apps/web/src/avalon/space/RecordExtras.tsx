import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonSpaceDraftRow,
  avalonSpaceDraftValues,
} from "@t3tools/client-runtime/avalon/avalonSpaceChildren";
import {
  avalonSpaceActionInputFields,
  avalonSpaceMissingInputs,
  type AvalonRegisterCommands,
  type avalonSpaceRecordExtras,
} from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import { AVALON_UI_COPY } from "@t3tools/client-runtime/avalon/avalonUiRuntime";
import { useAvalonRegisterAction } from "@t3tools/client-runtime/avalon/react/avalonRegisterAction";
import type { AvalonSpaceValues } from "@t3tools/contracts";
import { useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { AvalonChangeReview } from "../AvalonChangeReview";
import { avalonHookApp } from "../avalonHookApp";
import type { Kit } from "./kit";
import { RecordChildTable } from "./RecordChildTable";
import { RecordCollab } from "./RecordCollab";
import { RecordProperties } from "./RecordBlock";

type Extras = ReturnType<typeof avalonSpaceRecordExtras>;
type Action = AvalonRegisterCommands["actions"][number];

function RegisterActions({ kit, commands }: { kit: Kit; commands: AvalonRegisterCommands }) {
  const state = useAvalonRegisterAction(avalonHookApp, kit, commands);
  const [asking, setAsking] = useState<Action | null>(null);
  if (!state) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {commands.actions.map((action, index) => (
          <Button
            size="multiline"
            variant={index === 0 ? "default" : "secondary"}
            key={action.id}
            disabled={state.busy || state.saved}
            onClick={() =>
              action.inputs?.length ? setAsking(action) : void state.propose(action.id)
            }
          >
            {action.label}
          </Button>
        ))}
      </div>
      {state.busy || state.saved ? (
        <p role="status">{kit.m(state.saved ? AVALON_UI_COPY.saved : AVALON_UI_COPY.loading)}</p>
      ) : null}
      {state.problem && (
        <p role="alert" className="text-destructive">
          {state.problem}
        </p>
      )}
      {asking ? (
        <ActionInputs
          kit={kit}
          commands={commands}
          action={asking}
          busy={state.busy}
          onCancel={() => setAsking(null)}
          onContinue={(inputs) => {
            setAsking(null);
            void state.propose(asking.id, inputs);
          }}
        />
      ) : null}
      {state.review && <AvalonChangeReview {...state.review} />}
    </div>
  );
}

/** What an action asks for before it is proposed; the review that follows shows it again. */
function ActionInputs(props: {
  readonly kit: Kit;
  readonly commands: AvalonRegisterCommands;
  readonly action: Action;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onContinue: (inputs: AvalonSpaceValues) => void;
}) {
  const { kit, commands, action } = props;
  const offered = kit.view.lists.find((one) => one.list === commands.input.list)?.fields ?? [];
  const fields = avalonSpaceActionInputFields(action, offered);
  const [draft, setDraft] = useState<AvalonSpaceValues>({});
  const [missing, setMissing] = useState<ReadonlyArray<string>>([]);
  const held = useRef<AvalonSpaceValues>({});
  const fieldKit = {
    ...kit,
    mayChange: true,
    edit: async (_list: unknown, _row: unknown, values: AvalonSpaceValues) => {
      held.current = { ...held.current, ...values };
      setDraft(held.current);
      setMissing([]);
      return true;
    },
  };
  const go = () => {
    const values = avalonSpaceDraftValues(held.current);
    const left = avalonSpaceMissingInputs(fields, values);
    if (left.length) return setMissing(left);
    props.onContinue(values);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onCancel();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{action.label}</DialogTitle>
          <DialogDescription>{kit.m(AVALON_SPACE_COPY.actionInputs)}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-3">
            <RecordProperties
              kit={fieldKit}
              list={commands.input.list}
              row={avalonSpaceDraftRow(draft)}
              fields={fields.map((field) =>
                field.required
                  ? { ...field, label: field.label + " · " + kit.m(AVALON_SPACE_COPY.required) }
                  : field,
              )}
            />
            {missing.length ? (
              <p role="alert" className="text-sm text-destructive-foreground">
                {kit.m(AVALON_SPACE_COPY.fillRequired) + " " + missing.join(", ")}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={props.onCancel}>
            {kit.m(AVALON_SPACE_COPY.cancel)}
          </Button>
          <Button disabled={props.busy} onClick={go}>
            {kit.m(AVALON_SPACE_COPY.continue)}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function RecordExtras({ kit, tables, commands, record }: Extras & { kit: Kit }) {
  return (
    <>
      {record && <RecordCollab key={record.scope} kit={kit} record={record} />}
      {commands && <RegisterActions key={commands.scope} kit={kit} commands={commands} />}
      {tables.map((table) => (
        <RecordChildTable
          key={JSON.stringify([
            kit.target.environmentId,
            kit.target.orgId,
            kit.view.me,
            kit.openKey,
            table.list,
            table.via,
          ])}
          kit={kit}
          table={table}
        />
      ))}
    </>
  );
}
