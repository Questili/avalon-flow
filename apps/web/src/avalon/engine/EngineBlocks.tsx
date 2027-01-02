import { AVALON_PINS_COPY } from "@t3tools/client-runtime/avalon/avalonPins";
import type {
  AvalonPageLook,
  AvalonRowLook,
} from "@t3tools/client-runtime/avalon/engine/lookTypes";
import {
  avalonActDoes,
  avalonActEnds,
  avalonActIdle,
  avalonActLabel,
} from "@t3tools/client-runtime/avalon/engine/act";
import { AVALON_ENGINE_NOTES_COPY } from "@t3tools/client-runtime/avalon/engine/notes";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { avalonRowName } from "@t3tools/client-runtime/avalon/engine/spaceLook";
import { avalonPrintLabel } from "@t3tools/client-runtime/avalon/engine/prints";
import type {
  AvalonEngineCard,
  AvalonEngineDoable,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import type { AvalonEnginePrintOption } from "@t3tools/contracts/avalonEnginePrints";
import { useGT, useMessages } from "gt-react";
import { EllipsisIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { Button } from "../../components/ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../../components/ui/menu";
import { ACTION_ICONS } from "../avalonActionIcons";
import { AVALON_TASK_LEAD_TONE, AvalonTaskTick } from "../AvalonTaskRowParts";
import { Amount, choiceTone, ToneDot } from "../space/values";
import { Badge } from "../../components/ui/badge";
import { Level } from "./engineDrawn";
import type { EngineActs } from "./useEngineActs";

/** Where a record stands: its step or how much is left, how late it is, and who has it. */
export function EngineStands(props: {
  readonly head: NonNullable<AvalonPageLook["head"]>;
  readonly stages: ReadonlyArray<{ readonly id: string; readonly label: string }>;
}) {
  const { holder, late, lead, number } = props.head;
  const tone =
    lead._tag === "stage"
      ? choiceTone(
          {
            name: "stage",
            label: "",
            kind: "choice",
            writes: false,
            options: props.stages.map((one) => ({ id: one.id, name: one.label })),
          },
          props.stages[lead.step - 1]?.id,
        )
      : null;
  if (lead._tag === "none" && late === null && holder === null && number === null) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      {lead._tag !== "stage" ? null : lead.tone === "late" ? (
        <Badge variant="error">{lead.text}</Badge>
      ) : tone === null || lead.tone === "done" ? (
        <Badge variant="secondary">{lead.text}</Badge>
      ) : (
        <Badge variant="label" style={{ "--label": tone.light } as React.CSSProperties}>
          <ToneDot tone={tone} />
          {lead.text}
        </Badge>
      )}
      <Level row={{ lead }} />
      {late === null ? null : (
        <span className={`text-sm font-medium ${AVALON_TASK_LEAD_TONE.late}`}>{late}</span>
      )}
      {number === null ? null : (
        <span
          dir="auto"
          className="min-w-0 text-sm text-muted-foreground tabular-nums wrap-anywhere"
        >
          {number}
        </span>
      )}
      {holder === null ? null : (
        <span dir="auto" className="min-w-0 text-sm text-muted-foreground wrap-anywhere">
          {holder}
        </span>
      )}
    </div>
  );
}

/** What someone opens a record to find out, large. */
export function EngineKey(props: { readonly head: NonNullable<AvalonPageLook["head"]> }) {
  const { key } = props.head;
  if (key.length === 0) return null;
  return (
    <dl className="flex min-w-0 flex-wrap gap-x-8 gap-y-3">
      {key.map((one) => (
        <div key={one.name} className="flex min-w-0 flex-col-reverse">
          <dt className="text-xs text-muted-foreground">{one.label}</dt>
          <dd
            className={cn(
              "min-w-0 text-xl font-semibold tracking-tight tabular-nums wrap-anywhere",
              one.tone === "late" ? AVALON_TASK_LEAD_TONE.late : "text-foreground",
            )}
          >
            {one.role === "amount" ? <Amount text={one.text ?? ""} /> : one.text}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Finishes or reopens a record from its row, where its list does that with a circle. */
export function engineRowTick(row: AvalonRowLook, acts: EngineActs) {
  const { lead } = row;
  if (lead._tag !== "tick") return null;
  const ahead = acts.ahead(row.row);
  // Just pressed: it keeps its button, and so the keyboard, until the page has caught up.
  const isFlipped = ahead?.done !== undefined;
  const was = isFlipped ? !lead.on : lead.on;
  const may = isFlipped || (lead.run !== null && acts.may);
  return (
    <span className="[&>*]:mt-0 [&>*]:pt-0">
      <AvalonTaskTick
        state={lead.on ? "done" : "open"}
        tick={!may ? null : was ? "reopen" : "done"}
        title={avalonRowName(row)}
        label={lead.run?.label}
        saving={ahead !== null || acts.busy === row.id}
        onTick={() => lead.run !== null && void acts.run(lead.run, row.row)}
      />
    </span>
  );
}

/** What else a person may do to one record, in a quiet menu after it. */
export function EngineMore(props: {
  readonly title: string;
  readonly can: ReadonlyArray<AvalonEngineDoable>;
  readonly row: AvalonEngineRow | null;
  /** Where the record stands, when its row doesn't say. */
  readonly stage?: string | undefined;
  readonly disabled: boolean;
  readonly size?: "icon-xs" | "icon-sm";
  readonly onRun: (can: AvalonEngineDoable) => void;
  readonly prints?: ReadonlyArray<AvalonEnginePrintOption>;
  /** Its kind prints one page, which "Print" alone names. */
  readonly solePrint?: boolean;
  readonly kindLabel?: string;
  /** The steps its kind has. */
  readonly stages: AvalonEngineCard["kinds"][number]["stages"];
  readonly onPrint?: (option: AvalonEnginePrintOption) => void;
  /** Pins the record to one of the reader's chats, or takes it off. */
  readonly onPin?: (() => void) | undefined;
  /** Takes it up with an agent in a chat. */
  readonly onTalk?: (() => void) | undefined;
  /** Whether its stream shows every change, and the way to and from it. */
  readonly changes?: { readonly all: boolean; readonly show: (all: boolean) => void } | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { changes, onPin, onTalk } = props;
  const prints = props.prints ?? [];
  const reads =
    prints.length > 0 || onPin !== undefined || onTalk !== undefined || changes !== undefined;
  if (props.can.length === 0 && !reads) return null;
  const ends = (one: AvalonEngineDoable) => avalonActEnds(one, props.stages.at(-1)?.id);
  const calm = props.can.filter((one) => !ends(one));
  const grave = props.can.filter(ends);
  const said = props.row?.cells.stage;
  const stage = props.stage ?? (typeof said === "string" ? said : props.row?.stage);
  const step = (one: AvalonEngineDoable) => {
    const Icon = ACTION_ICONS[avalonActDoes(one, props.stages, stage)];
    return (
      <>
        <Icon />
        {avalonActLabel(one, m)}
      </>
    );
  };
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size={props.size ?? "icon-xs"}
            variant="ghost-muted"
            disabled={props.disabled && !reads}
            aria-label={props.title.trim() === "" ? gt`More` : gt`More for ${props.title}`}
          >
            <EllipsisIcon />
          </Button>
        }
      />
      <MenuPopup align="end">
        {calm.map((one) => (
          <MenuItem
            key={`${one.kind}:${one.id}`}
            disabled={props.disabled || avalonActIdle(one, props.stage)}
            onClick={() => props.onRun(one)}
          >
            {step(one)}
          </MenuItem>
        ))}
        {calm.length > 0 && reads ? <MenuSeparator /> : null}
        {prints.map((option) => (
          <MenuItem key={`print:${option.id}`} onClick={() => props.onPrint?.(option)}>
            <ACTION_ICONS.print />
            {avalonPrintLabel(option, props.solePrint === true, props.kindLabel, m)}
          </MenuItem>
        ))}
        {onPin === undefined ? null : (
          <MenuItem onClick={onPin}>
            <ACTION_ICONS.pin />
            {m(AVALON_PINS_COPY.pinToChat)}
          </MenuItem>
        )}
        {onTalk === undefined ? null : (
          <MenuItem onClick={onTalk}>
            <ACTION_ICONS.askAgent />
            {m(AVALON_ENGINE_NOTES_COPY.talk)}
          </MenuItem>
        )}
        {changes === undefined ? null : (
          <MenuCheckboxItem
            closeOnClick
            indicatorPlacement="end"
            checked={changes.all}
            onCheckedChange={changes.show}
          >
            <span className="flex items-center gap-2">
              <ACTION_ICONS.history className="-mx-0.5 text-muted-foreground opacity-80" />
              {m(AVALON_ENGINE_PAGE_COPY.allChanges)}
            </span>
          </MenuCheckboxItem>
        )}
        {grave.length > 0 && (calm.length > 0 || reads) ? <MenuSeparator /> : null}
        {grave.map((one) => (
          <MenuItem
            key={`${one.kind}:${one.id}`}
            variant="destructive"
            disabled={props.disabled || avalonActIdle(one, props.stage)}
            onClick={() => props.onRun(one)}
          >
            {step(one)}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
