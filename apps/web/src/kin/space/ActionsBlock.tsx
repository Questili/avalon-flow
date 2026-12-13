import { useAtomValue } from "@effect/atom-react";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import type { KinListId, KinSpaceActions } from "@t3tools/contracts";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../components/ui/popover";
import { randomUUID } from "../../lib/utils";
import { kinClient } from "../kinClient";
import { toastKinDone } from "../kinUndoToast";
import { fieldsOf, type Kit } from "./kit";
import { CompactTip, dealPageOf, SpaceNewDeal } from "./SpaceDeal";
import { spaceEntryList, spaceEntryOpens } from "./spaceEntry";
import { SpaceEntryNewDialog } from "./SpaceEntryNew";

type Item = KinSpaceActions["items"][number];

/** The items this reader may start; none means the block draws nothing. */
export const actionItems = (block: KinSpaceActions, kit: Kit) =>
  block.items.filter((item) => kit.view.can.add.includes(item.list));

/**
 * The team list an item adds to through Lists' own entry form. That form asks for every field
 * itself, so only an item that presets nothing opens it; one that does runs as defined below.
 */
const entryListOf = (item: Item) =>
  Object.keys(item.set ?? {}).length === 0 ? spaceEntryList(item.list) : null;

/**
 * What a person may start from a space. The first item is the page's one filled button; each asks
 * for its fields in a small form beside it, then runs through the host's runner. Leading a page,
 * the block sits in the page's header, where every other screen keeps its main action.
 */
export function ActionsBlock(props: {
  readonly block: KinSpaceActions;
  readonly kit: Kit;
  readonly inHeader?: boolean;
}) {
  const { block, kit } = props;
  const canEntry = useAtomValue(kinClient.workCreate.permissionAtom(kit.target.environmentId));
  const items = actionItems(block, kit).filter((item) => canEntry || entryListOf(item) === null);
  if (items.length === 0) return null;
  return (
    <section
      className={
        props.inHeader === true
          ? "flex shrink-0 items-center gap-2"
          : "flex flex-wrap items-center gap-2"
      }
      data-kin-block={block.id}
    >
      {items.map((item, index) => {
        const entry = entryListOf(item);
        return entry !== null ? (
          <EntryItem
            key={item.id}
            kit={kit}
            item={item}
            list={entry}
            primary={index === 0}
            compact={props.inHeader === true && index > 0}
          />
        ) : item.list === "deals" ? (
          <SpaceNewDeal
            key={item.id}
            kit={kit}
            label={item.label}
            primary={index === 0}
            compact={props.inHeader === true && index > 0}
            opens={dealPageOf(kit.view.body)}
          />
        ) : (
          <ActionItem
            key={item.id}
            kit={kit}
            item={item}
            primary={index === 0}
            compact={props.inHeader === true && index > 0}
          />
        );
      })}
    </section>
  );
}

function EntryItem(props: {
  readonly kit: Kit;
  readonly item: Item;
  readonly list: KinListId;
  readonly primary: boolean;
  readonly compact: boolean;
}) {
  const { kit, item } = props;
  const [open, setOpen] = useState(false);
  return (
    <>
      <CompactTip label={item.label} compact={props.compact}>
        <Button
          size="sm"
          variant={props.primary ? "default" : "outline"}
          aria-label={props.compact ? item.label : undefined}
          onClick={() => setOpen(true)}
        >
          <PlusIcon />
          <span className={props.compact ? "max-sm:hidden" : undefined}>{item.label}</span>
        </Button>
      </CompactTip>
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

function ActionItem(props: {
  readonly kit: Kit;
  readonly item: Item;
  readonly primary: boolean;
  /** At phone width only its plus, so the header keeps the page's name. */
  readonly compact: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <CompactTip label={props.item.label} compact={props.compact}>
        <PopoverTrigger
          render={
            <Button
              size="sm"
              variant={props.primary ? "default" : "outline"}
              aria-label={props.compact ? props.item.label : undefined}
            />
          }
        >
          <PlusIcon />
          <span className={props.compact ? "max-sm:hidden" : undefined}>{props.item.label}</span>
        </PopoverTrigger>
      </CompactTip>
      <PopoverPopup align="end" width="md">
        <AskForm kit={props.kit} item={props.item} onDone={() => setOpen(false)} />
      </PopoverPopup>
    </Popover>
  );
}

function AskForm(props: { readonly kit: Kit; readonly item: Item; readonly onDone: () => void }) {
  const { kit, item } = props;
  const [busy, setBusy] = useState(false);
  const fields = fieldsOf(kit, item.list);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const values = Object.fromEntries(
          item.ask.map((name) => [name, String(data.get(name) ?? "").trim() || null]),
        );
        if (values[item.ask[0]!] === null || busy) return;
        setBusy(true);
        void kit.send
          .change({
            _tag: "add",
            list: item.list,
            values: { ...item.set, ...values },
            clientRequestId: randomUUID(),
          })
          .then((out) => {
            setBusy(false);
            if (!out.ok) {
              toastKinDone("", out.problem);
              return;
            }
            props.onDone();
          });
      }}
    >
      <PopoverTitle>{item.label}</PopoverTitle>
      <div className="flex flex-col gap-3">
        {item.ask.map((name, index) => (
          <label
            key={name}
            className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground"
          >
            {fields.find((field) => field.name === name)?.label ?? name}
            <Input name={name} autoFocus={index === 0} required={index === 0} />
          </label>
        ))}
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost-muted" onClick={props.onDone}>
          {kit.m(KIN_SPACE_COPY.cancel)}
        </Button>
        <Button type="submit" size="sm" disabled={busy}>
          {item.label}
        </Button>
      </div>
    </form>
  );
}
