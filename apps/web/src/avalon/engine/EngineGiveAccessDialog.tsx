import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { avalonNeedSays } from "@t3tools/client-runtime/avalon/engine/rolePeople";
import type { useAvalonTaskAccess } from "@t3tools/client-runtime/avalon/engine/taskAccess";
import { useMessages } from "gt-react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import { Button } from "../../components/ui/button";
import { useAvalonDialogFinalFocus } from "../avalonFocus";
import { toastAvalonDone } from "../avalonUndoToast";
import { EngineRoleSays } from "./EngineRoleSays";

/** Asks an owner to let in whoever they just gave a task to. Nothing is given until the tap. */
export function EngineGiveAccessDialog(props: {
  readonly access: ReturnType<typeof useAvalonTaskAccess>;
}) {
  const { offer, busy, problem, close, ...access } = props.access;
  const m = useMessages();
  const back = useAvalonDialogFinalFocus(offer !== null);
  if (offer === null) return null;
  const { person, space, role, needs } = offer;
  const give = async () => {
    if (!(await access.give())) return;
    toastAvalonDone(m(AVALON_ENGINE_MANAGE_COPY.canNowOpen(person.name, space)), null);
    close();
  };
  return (
    <AlertDialog
      key={person.id}
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <AlertDialogPopup finalFocus={back}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {m(AVALON_ENGINE_MANAGE_COPY.letThemOpen(person.name, space))}
          </AlertDialogTitle>
          <AlertDialogDescription className="shrink-0">
            {m(AVALON_ENGINE_MANAGE_COPY.cantOpenTheirTask(person.name, space, role.name))}
          </AlertDialogDescription>
          <div className="-mx-1 flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain px-1 pb-1 pt-2">
            <EngineRoleSays role={role} />
            {needs.map((need) => (
              <p
                key={`${need.space}:${need.follow}`}
                className="text-pretty text-start text-sm text-warning-foreground"
              >
                {avalonNeedSays(need, person.name, m)}
              </p>
            ))}
            {problem === null ? null : (
              <Alert variant="error">
                <AlertDescription>{problem}</AlertDescription>
              </Alert>
            )}
          </div>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose disabled={busy} render={<Button variant="outline" />}>
            {m(AVALON_ENGINE_MANAGE_COPY.notNow)}
          </AlertDialogClose>
          <Button disabled={busy} aria-busy={busy} onClick={() => void give()}>
            {m(AVALON_ENGINE_MANAGE_COPY.giveAccess)}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
