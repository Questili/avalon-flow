import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_JOIN_SETUP } from "@t3tools/client-runtime/kin/kinJoin";
import { KIN_PROFILE_COPY, KIN_PROFILE_NAME_MAX } from "@t3tools/client-runtime/kin/kinProfiles";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";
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
import { kinClient } from "./kinClient";
import type { KinProfileTarget } from "./kinProfileState";

/** The phone's "Set up your profile", for an owner nobody has named yet. */
export function KinOwnerNameDialog(props: KinProfileTarget & { readonly onDone: () => void }) {
  const { environmentId, orgId, personId, onDone } = props;
  const m = useMessages();
  const nameId = useId();
  const update = useAtomCommand(kinClient.profileUpdate, { reportFailure: false });
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const displayName = name.trim();

  const save = async () => {
    if (busy || displayName === "") return;
    setBusy(true);
    setProblem(null);
    const outcome = await update({ environmentId, input: { orgId, personId, displayName } });
    setBusy(false);
    if (AsyncResult.isSuccess(outcome)) return onDone();
    setProblem(
      kinFailureText(squashAtomCommandFailure(outcome), KIN_PROFILE_COPY.failed, undefined, m),
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onDone();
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
            <DialogTitle>{m(KIN_JOIN_SETUP.title)}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={nameId}>{m(KIN_JOIN_SETUP.nameLabel)}</Label>
                <Input
                  id={nameId}
                  value={name}
                  maxLength={KIN_PROFILE_NAME_MAX}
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
            <Button type="button" variant="outline" disabled={busy} onClick={onDone}>
              {m(KIN_JOIN_SETUP.skip)}
            </Button>
            <Button type="submit" disabled={busy || displayName === ""} aria-busy={busy}>
              {m(KIN_JOIN_SETUP.continue)}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
