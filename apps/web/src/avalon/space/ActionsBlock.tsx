import { useAtomValue } from "@effect/atom-react";

import {
  avalonSpaceActionAllowed,
  spaceAddPlan,
} from "@t3tools/client-runtime/avalon/avalonSpaceAdd";
import { spaceEntryForm, spaceEntryOpens } from "@t3tools/client-runtime/avalon/avalonSpaceEntry";
import type { AvalonListId, AvalonSpaceActions } from "@t3tools/contracts";
import { PlusIcon } from "lucide-react";

import { useState } from "react";

import { Button } from "../../components/ui/button";

import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";

import { avalonClient } from "../avalonClient";

import type { Kit } from "./kit";
import { SpaceAddPlace, useSpaceAdd, useSpaceAddsLifted } from "./SpaceAdds";
import { dealPageOf, SpaceNewDeal } from "./SpaceDeal";
import { AskForm } from "./SpaceAskForm";
import { SpaceEntryNewDialog } from "./SpaceEntryNew";

type Item = AvalonSpaceActions["items"][number];

/**
 * What a person may start from a space. On a Space's home the header's add button carries every
 * item, in page order; on a record's page the first item is the one filled button. Each asks for
 * its fields in a small form, then runs through the host's runner.
 */
export function ActionsBlock(props: { readonly block: AvalonSpaceActions; readonly kit: Kit }) {
  const { block, kit } = props;
  const { lifted, recordOpen } = useSpaceAddsLifted();
  const canEntry = useAtomValue(avalonClient.workCreate.permissionAtom(kit.target.environmentId));
  const canChange = useAtomValue(avalonClient.spaceChange.permissionAtom(kit.target.environmentId));
  const canDeal = useAtomValue(
    avalonClient.workDealCreate.permissionAtom(kit.target.environmentId),
  );
  const items = block.items.filter((item) =>
    avalonSpaceActionAllowed(item, kit.view, {
      deal: canDeal,
      entry: canEntry && !recordOpen,
      change: canChange,
    }),
  );
  if (items.length === 0) return null;
  const drawn = items.map((item, index) => {
    const plan = spaceAddPlan(kit.view, item);
    const entry = spaceEntryForm(item);
    return (
      <SpaceAddPlace key={item.id} block={block.id} index={index}>
        {entry !== null ? (
          <EntryItem kit={kit} item={item} list={entry} primary={index === 0} />
        ) : plan._tag === "deal" ? (
          <SpaceNewDeal
            kit={kit}
            label={item.label}
            primary={index === 0}
            opens={dealPageOf(kit.view.body)}
          />
        ) : (
          <ActionItem kit={kit} item={item} primary={index === 0} />
        )}
      </SpaceAddPlace>
    );
  });
  // Lifted, each item keeps only what it opens; the header draws the buttons.
  if (lifted) return <>{drawn}</>;
  return (
    <section className="flex flex-wrap items-center gap-2" data-avalon-block={block.id}>
      {drawn}
    </section>
  );
}

function EntryItem(props: {
  readonly kit: Kit;
  readonly item: Item;
  readonly list: AvalonListId;
  readonly primary: boolean;
}) {
  const { kit, item } = props;
  const [open, setOpen] = useState(false);
  const lifted = useSpaceAdd({
    label: item.label,
    run: () => setOpen(true),
    same: `entry:${props.list}`,
  });
  return (
    <>
      {lifted ? null : (
        <Button
          size="sm"
          variant={props.primary ? "default" : "outline"}
          onClick={() => setOpen(true)}
        >
          <PlusIcon />
          {item.label}
        </Button>
      )}
      {open ? (
        <SpaceEntryNewDialog
          kit={kit}
          list={props.list}
          onClose={() => setOpen(false)}
          onAdded={(key) => {
            setOpen(false);
            const opens = spaceEntryOpens(kit.view.body, item.list);
            if (opens !== null) kit.open(opens, key);
          }}
        />
      ) : null}
    </>
  );
}

function ActionItem(props: { readonly kit: Kit; readonly item: Item; readonly primary: boolean }) {
  const [open, setOpen] = useState(false);
  const { anchor } = useSpaceAddsLifted();
  // Lifted, its small form opens under the header's add button instead of its own.
  const lifted = useSpaceAdd({ label: props.item.label, run: () => setOpen(true) });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {lifted ? null : (
        <PopoverTrigger
          render={<Button size="sm" variant={props.primary ? "default" : "outline"} />}
        >
          <PlusIcon />
          {props.item.label}
        </PopoverTrigger>
      )}
      <PopoverPopup align="end" width="md" touchBackdrop {...(lifted && anchor ? { anchor } : {})}>
        <AskForm kit={props.kit} item={props.item} onDone={() => setOpen(false)} />
      </PopoverPopup>
    </Popover>
  );
}
