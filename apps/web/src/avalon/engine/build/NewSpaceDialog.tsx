import { useAtomValue } from "@effect/atom-react";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_READY_MADE_COPY as COPY } from "@t3tools/client-runtime/avalon/engine/readyMade";
import type { AvalonEngineStarter } from "@t3tools/contracts/avalonEngineBuild";
import { useGT, useMessages } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../../components/ui/dialog";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { avalonNewSpaceAtom } from "../../avalonNavSpaces";
import { useAvalonHostAt } from "../../useAvalonHost";
import type { AvalonWorkTarget } from "../../useAvalonWork";
import { AddReadyMadeButton, ReadyMadeSpaces, useAddReadyMade } from "./ReadyMadeSpaces";
import { StarterPreview } from "./StarterPreview";
import { useAvalonEngineStarters } from "./avalonEngineBuildHooks";

const close = () => appAtomRegistry.set(avalonNewSpaceAtom, null);

/** New Space, from wherever it is asked for: where one starts, and a look at a ready-made one. */
export function NewSpaceDialog() {
  const at = useAtomValue(avalonNewSpaceAtom);
  if (at === null) return null;
  // Keyed by the company: one being described never moves to another.
  return <NewSpace key={`${at.environmentId}:${at.orgId}`} target={at} look={at.look ?? null} />;
}

function NewSpace(props: { readonly target: AvalonWorkTarget; readonly look: string | null }) {
  const m = useMessages();
  const { environmentId, orgId } = props.target;
  const target = { environmentId, orgId };
  const [look, setLook] = useState(props.look);
  const starters = useAvalonEngineStarters(target, look !== null);
  const picked =
    look !== null && starters._tag === "ready"
      ? starters.value.starters.find((one) => one.space === look)
      : undefined;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : close())}>
      <DialogPopup
        className={look === null ? "max-w-2xl" : "max-w-4xl"}
        data-avalon-new-space-dialog=""
      >
        {look === null ? (
          <>
            <DialogHeader>
              <DialogTitle>{m(COPY.newSpace)}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <ReadyMadeSpaces
                target={target}
                onLook={(one) => setLook(one.space)}
                onDone={close}
              />
            </DialogPanel>
          </>
        ) : picked === undefined ? null : (
          <Look
            target={target}
            starter={picked}
            onBack={props.look === null ? () => setLook(null) : null}
          />
        )}
      </DialogPopup>
    </Dialog>
  );
}

function Look(props: {
  readonly target: AvalonWorkTarget;
  readonly starter: AvalonEngineStarter;
  readonly onBack: (() => void) | null;
}) {
  const { target, starter } = props;
  const gt = useGT();
  const m = useMessages();
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const adds = useAddReadyMade(target, close);
  return (
    <>
      <DialogHeader>
        <div className="flex items-center gap-2">
          {props.onBack === null ? null : (
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Back`}
              onClick={props.onBack}
            >
              <ArrowLeftIcon />
            </Button>
          )}
          <DialogTitle>{starter.name}</DialogTitle>
        </div>
        <DialogDescription>
          {starter.summary}
          {starter.needs.length === 0
            ? null
            : ` ${m(COPY.comesWith(starter.needs.map((one) => one.name).join(", ")))}`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-3">
          {adds.problem}
          <StarterPreview target={target} starter={starter} online={online} />
        </div>
      </DialogPanel>
      <DialogFooter>
        <AddReadyMadeButton
          main
          name={starter.name}
          adding={adds.adding !== null}
          disabled={adds.disabled}
          onAdd={() => void adds.add(starter)}
        />
      </DialogFooter>
    </>
  );
}
