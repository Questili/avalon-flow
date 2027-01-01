import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_JOIN_SETUP } from "@t3tools/client-runtime/avalon/avalonJoin";
import {
  AVALON_PROFILE_COPY,
  AVALON_PROFILE_NAME_MAX,
} from "@t3tools/client-runtime/avalon/avalonProfiles";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react";
import { useId, useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { useAtomCommand } from "../state/use-atom-command";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";
import { avalonClient } from "./avalonClient";
import type { AvalonProfileTarget } from "./avalonProfileState";

/** The phone's "Set up your profile", for an owner nobody has named yet. */
export function AvalonOwnerNameDialog(
  props: AvalonProfileTarget & { readonly onDone: () => void },
) {
  const { environmentId, orgId, personId, onDone } = props;
  const m = useMessages();
  const nameId = useId();
  const update = useAtomCommand(avalonClient.profileUpdate, { reportFailure: false });
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const displayName = name.trim();

  const discard = useAvalonFormDiscard(displayName !== "", onDone, { saving: busy });

  const save = async () => {
    if (busy || displayName === "") return;
    setBusy(true);
    setProblem(null);
    const outcome = await update({ environmentId, input: { orgId, personId, displayName } });
    setBusy(false);
    if (AsyncResult.isSuccess(outcome)) return onDone();
    setProblem(
      avalonFailureText(
        squashAtomCommandFailure(outcome),
        AVALON_PROFILE_COPY.failed,
        undefined,
        m,
      ),
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) discard.close();
      }}
    >
      <DialogPopup className="max-w-sm">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{m(AVALON_JOIN_SETUP.title)}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={nameId}>{m(AVALON_JOIN_SETUP.nameLabel)}</Label>
                <Input
                  id={nameId}
                  value={name}
                  maxLength={AVALON_PROFILE_NAME_MAX}
                  autoComplete="name"
                  autoFocus
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              {problem === null ? null : (
                <Alert variant="error">
                  <AlertDescription>{problem}</AlertDescription>
                </Alert>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="submit" disabled={busy || displayName === ""} aria-busy={busy}>
              {m(AVALON_JOIN_SETUP.continue)}
            </Button>
          </DialogFooter>
        </form>
        {discard.ask}
      </DialogPopup>
    </Dialog>
  );
}
