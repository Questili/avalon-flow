import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinSpaceDraftRow,
  kinSpaceDraftValues,
} from "@t3tools/client-runtime/kin/kinSpaceChildren";
import {
  kinSpaceActionInputFields,
  kinSpaceMissingInputs,
  type KinRegisterCommands,
  type kinSpaceRecordExtras,
} from "@t3tools/client-runtime/kin/kinSpaceRecordActions";
import { KIN_UI_COPY } from "@t3tools/client-runtime/kin/kinUiRuntime";
import { useKinRegisterAction } from "@t3tools/client-runtime/kin/react/kinRegisterAction";
import type { KinSpaceValues } from "@t3tools/contracts";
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
import { KinChangeReview } from "../KinChangeReview";
import { kinHookApp } from "../kinHookApp";
import type { Kit } from "./kit";
import { RecordChildTable } from "./RecordChildTable";
import { RecordCollab } from "./RecordCollab";
import { RecordProperties } from "./RecordBlock";

type Extras = ReturnType<typeof kinSpaceRecordExtras>;
type Action = KinRegisterCommands["actions"][number];

function RegisterActions({ kit, commands }: { kit: Kit; commands: KinRegisterCommands }) {
  const state = useKinRegisterAction(kinHookApp, kit, commands);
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
        <p role="status">{kit.m(state.saved ? KIN_UI_COPY.saved : KIN_UI_COPY.loading)}</p>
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
      {state.review && <KinChangeReview {...state.review} />}
    </div>
  );
}

/** What an action asks for before it is proposed; the review that follows shows it again. */
function ActionInputs(props: {
  readonly kit: Kit;
  readonly commands: KinRegisterCommands;
  readonly action: Action;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onContinue: (inputs: KinSpaceValues) => void;
}) {
  const { kit, commands, action } = props;
  const offered = kit.view.lists.find((one) => one.list === commands.input.list)?.fields ?? [];
  const fields = kinSpaceActionInputFields(action, offered);
  const [draft, setDraft] = useState<KinSpaceValues>({});
  const [missing, setMissing] = useState<ReadonlyArray<string>>([]);
  const held = useRef<KinSpaceValues>({});
  const fieldKit = {
    ...kit,
    mayChange: true,
    edit: async (_list: unknown, _row: unknown, values: KinSpaceValues) => {
      held.current = { ...held.current, ...values };
      setDraft(held.current);
      setMissing([]);
      return true;
    },
  };
  const go = () => {
    const values = kinSpaceDraftValues(held.current);
    const left = kinSpaceMissingInputs(fields, values);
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
          <DialogDescription>{kit.m(KIN_SPACE_COPY.actionInputs)}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-3">
            <RecordProperties
              kit={fieldKit}
              list={commands.input.list}
              row={kinSpaceDraftRow(draft)}
              fields={fields.map((field) =>
                field.required
                  ? { ...field, label: field.label + " · " + kit.m(KIN_SPACE_COPY.required) }
                  : field,
              )}
            />
            {missing.length ? (
              <p role="alert" className="text-sm text-destructive-foreground">
                {kit.m(KIN_SPACE_COPY.fillRequired) + " " + missing.join(", ")}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={props.onCancel}>
            {kit.m(KIN_SPACE_COPY.cancel)}
          </Button>
          <Button disabled={props.busy} onClick={go}>
            {kit.m(KIN_SPACE_COPY.continue)}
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
