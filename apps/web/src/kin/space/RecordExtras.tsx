import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import type {
  KinRegisterCommands,
  kinSpaceRecordExtras,
} from "@t3tools/client-runtime/kin/kinSpaceRecordActions";
import { kinSpaceLinkBlock } from "@t3tools/client-runtime/kin/kinSpaceRowOpen";
import { KIN_UI_COPY } from "@t3tools/client-runtime/kin/kinUiRuntime";
import { useKinRegisterAction } from "@t3tools/client-runtime/kin/react/kinRegisterAction";
import { Button } from "../../components/ui/button";
import { KinChangeReview } from "../KinChangeReview";
import { kinHookApp } from "../kinHookApp";
import type { Kit } from "./kit";
import { ListTable } from "./ListTable";
import { SpaceHeading, SpaceNote } from "./surfaces";
import { useSpaceRowOpener } from "./useSpaceRowOpener";

type Extras = ReturnType<typeof kinSpaceRecordExtras>;

function RegisterActions({ kit, commands }: { kit: Kit; commands: KinRegisterCommands }) {
  const state = useKinRegisterAction(kinHookApp, kit, commands);
  if (!state) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {commands.actions.map(({ id, label }) => (
          <Button
            size="multiline"
            variant="outline"
            key={id}
            disabled={state.busy || state.saved}
            onClick={() => void state.propose(id)}
          >
            {label}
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
      {state.review && <KinChangeReview {...state.review} />}
    </div>
  );
}

function ChildTable({ kit, table }: { kit: Kit; table: Extras["tables"][number] }) {
  const { list, fields, rows, label, total } = table;
  const link = kinSpaceLinkBlock(kit.view.body, list);
  const opener = useSpaceRowOpener(kit, link);
  return (
    <section aria-label={label} className="min-w-0 space-y-2">
      <SpaceHeading
        title={label}
        count={total}
        aside={total > rows.length ? rows.length + " / " + total : null}
      />
      {rows.length ? (
        <ListTable
          inline
          kit={kit}
          block={{
            ...link,
            id: table.via,
            type: "list",
            layout: "table",
            columns: fields.map((field) => field.name),
          }}
          list={list}
          fields={fields}
          groups={[{ value: null, rows }]}
          sum={() => null}
          opener={opener}
        />
      ) : (
        <SpaceNote>{kit.m(KIN_SPACE_COPY.nothing)}</SpaceNote>
      )}
    </section>
  );
}

export function RecordExtras({ kit, tables, commands }: Extras & { kit: Kit }) {
  return (
    <>
      {commands && <RegisterActions key={commands.scope} kit={kit} commands={commands} />}
      {tables.map((table) => (
        <ChildTable key={table.list + ":" + table.via} kit={kit} table={table} />
      ))}
    </>
  );
}
