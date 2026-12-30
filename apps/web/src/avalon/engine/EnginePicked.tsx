import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import {
  avalonMailCan,
  avalonMailTakesOut,
  avalonPickedRow,
  useAvalonFeedMail,
  type AvalonMailActs,
} from "@t3tools/client-runtime/avalon/engine/mailPlan";
import type {
  AvalonEngineFeed,
  AvalonEngineFeedDo,
  AvalonEngineFeedItem,
} from "@t3tools/contracts/avalonEngineFeeds";
import { useGT, useLocale, useMessages } from "gt-react";
import { EllipsisIcon, FileTextIcon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { cn } from "../../lib/utils";
import { AvalonConfirm } from "../AvalonConfirm";
import { SPACE_HAIRLINE, SPACE_ROW_STATES, SpaceHeading, SpaceSurface } from "../space/surfaces";
import { Amount } from "../space/values";

/** What takes a record away, asked about first. */
export interface EngineTaking {
  readonly item: AvalonEngineFeedItem;
  readonly what: AvalonEngineFeedDo;
}

interface PickedProps {
  readonly acts: AvalonMailActs;
  readonly blocked: boolean;
  /** How many lines they just added, which are then on show. */
  readonly added: number | null;
  readonly onRecord?: ((record: string) => void) | undefined;
}

/** What they picked from their own statements, and the way to pick more. */
export function EnginePicked(
  props: PickedProps & {
    readonly statement: AvalonEngineFeed | null;
    readonly refused?: string | undefined;
    readonly onPick: () => void;
  },
) {
  const { added, blocked, statement } = props;
  const m = useMessages();
  const pick = (
    <Button
      size="sm"
      variant="outline"
      className="self-start"
      disabled={blocked || props.refused !== undefined}
      onClick={props.onPick}
    >
      <FileTextIcon />
      {m(AVALON_ENGINE_MAIL_COPY.pickFromStatement)}
    </Button>
  );
  return (
    <section className="flex flex-col gap-3" data-engine-own-statements>
      <SpaceHeading title={m(AVALON_ENGINE_MAIL_COPY.fromStatements)} />
      {added === null ? null : (
        <Alert variant="success" role="status">
          <AlertDescription>{m(AVALON_ENGINE_MAIL_COPY.pickedAdded(added))}</AlertDescription>
        </Alert>
      )}
      {statement === null ? (
        pick
      ) : (
        <SpaceSurface className="flex flex-col overflow-hidden py-3">
          <div className="flex flex-col px-4">{pick}</div>
          <PickedList key={added} {...props} statement={statement} />
        </SpaceSurface>
      )}
    </section>
  );
}

function PickedList(props: PickedProps & { readonly statement: AvalonEngineFeed }) {
  const { acts, added, blocked, statement } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const mail = useAvalonFeedMail(statement, acts, added !== null);
  const [clearing, setClearing] = useState(false);
  const [taking, setTaking] = useState<EngineTaking | null>(null);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2 px-4 pt-2">
        {/* What was just added is said above, and two counts would read as one of them wrong. */}
        {added === null ? (
          <span className="text-sm text-foreground tabular-nums">
            {m(AVALON_ENGINE_MAIL_COPY.pickedAdded(statement.made))}
          </span>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          className="first:-ms-2.5"
          aria-expanded={mail.items !== null}
          disabled={mail.items === null && blocked}
          onClick={mail.items === null ? mail.show : mail.hide}
        >
          {m(
            mail.items === null
              ? AVALON_ENGINE_MAIL_COPY.showPicked
              : AVALON_ENGINE_MAIL_COPY.hidePicked,
          )}
        </Button>
      </div>
      {mail.items === null ? null : (
        <>
          <ul className={cn("mt-2 flex flex-col divide-y border-y", SPACE_HAIRLINE)}>
            {mail.items.map((item) => (
              <PickedRow
                key={item.itemId}
                item={item}
                locale={locale}
                blocked={blocked}
                onRecord={props.onRecord}
                onDo={(what) =>
                  avalonMailTakesOut(item, what)
                    ? setTaking({ item, what })
                    : void mail.decide(item, what)
                }
              />
            ))}
          </ul>
          <div className="flex flex-col items-start px-4 pt-2">
            {mail.older === null ? null : (
              <Button
                size="sm"
                variant="ghost"
                className="-ms-2.5"
                disabled={blocked}
                onClick={mail.older}
              >
                {gt`Show older`}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="-ms-2.5"
              disabled={blocked}
              onClick={() => setClearing(true)}
            >
              {m(AVALON_ENGINE_MAIL_COPY.forgetPicked)}
            </Button>
          </div>
        </>
      )}
      <EngineTakeOut
        taking={taking}
        picked
        onConfirm={({ item, what }) => void mail.decide(item, what)}
        onClose={() => setTaking(null)}
      />
      <AvalonConfirm
        ask={
          clearing
            ? {
                title: m(AVALON_ENGINE_MAIL_COPY.forgetPickedAsk),
                detail: m(AVALON_ENGINE_MAIL_COPY.forgetPickedDetail),
                action: m(AVALON_ENGINE_MAIL_COPY.forgetPicked),
                destructive: true,
              }
            : null
        }
        onConfirm={() =>
          void acts.turn({ feedId: statement.feedId, to: "removed", mark: statement.mark })
        }
        onClose={() => setClearing(false)}
      />
    </>
  );
}

/** One of them as Spending lists it: a tap opens its record, and its own menu takes it out. */
function PickedRow(props: {
  readonly item: AvalonEngineFeedItem;
  readonly locale: string;
  readonly blocked: boolean;
  readonly onRecord: ((record: string) => void) | undefined;
  readonly onDo: (what: AvalonEngineFeedDo) => void;
}) {
  const { item, onRecord } = props;
  const gt = useGT();
  const m = useMessages();
  const { name, amount, line } = avalonPickedRow(item, props.locale);
  const labels: Partial<Record<AvalonEngineFeedDo, string>> = {
    undo: m(AVALON_ENGINE_MAIL_COPY.takeOut),
    never: m(AVALON_ENGINE_MAIL_COPY.neverThisShop),
    always: m(AVALON_ENGINE_MAIL_COPY.yesAlways),
  };
  const can = avalonMailCan(item).filter((what) => labels[what] !== undefined);
  const { record } = item;
  const isThere = item.state === "made";
  const look = "flex min-h-12 w-full min-w-0 items-center gap-3 px-4 py-2 pe-12 text-start";
  const inner = (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={cn(
            "line-clamp-2 text-sm font-medium wrap-anywhere",
            isThere ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {name}
        </span>
        {line === "" ? null : <span className="text-xs text-muted-foreground">{line}</span>}
      </span>
      {amount === null ? null : (
        <Amount
          text={amount}
          className={cn(
            "shrink-0 text-end text-sm font-semibold",
            isThere ? "text-foreground" : "text-muted-foreground",
          )}
        />
      )}
    </>
  );
  return (
    <li className="relative flex items-center" data-mail-state={item.state}>
      {onRecord === undefined || record === null || !isThere ? (
        <div className={look}>{inner}</div>
      ) : (
        <button
          type="button"
          onClick={() => onRecord(record)}
          className={cn(look, "focus-visible:rounded-xl", SPACE_ROW_STATES)}
        >
          {inner}
        </button>
      )}
      {can.length === 0 ? null : (
        <span className="absolute end-3">
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  disabled={props.blocked}
                  aria-label={gt`More for ${name}`}
                >
                  <EllipsisIcon />
                </Button>
              }
            />
            <MenuPopup align="end">
              {can.map((what) => (
                <MenuItem
                  key={what}
                  variant={avalonMailTakesOut(item, what) ? "destructive" : "default"}
                  onClick={() => props.onDo(what)}
                >
                  {labels[what]}
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        </span>
      )}
    </li>
  );
}

/** Asked before a record is taken away, of a mail's or a statement's. */
export function EngineTakeOut(props: {
  readonly taking: EngineTaking | null;
  /** A line of a statement, not a mail. */
  readonly picked?: boolean;
  readonly onConfirm: (taking: EngineTaking) => void;
  readonly onClose: () => void;
}) {
  const { taking } = props;
  const m = useMessages();
  const COPY = AVALON_ENGINE_MAIL_COPY;
  return (
    <AvalonConfirm
      ask={
        taking === null
          ? null
          : taking.what === "never"
            ? {
                title: m(COPY.neverAsk),
                detail: m(COPY.takeOutNever),
                action: m(COPY.neverThisShop),
                destructive: true,
              }
            : {
                title: m(COPY.takeOutAsk),
                detail: m(props.picked === true ? COPY.takeOutPicked : COPY.takeOutDetail),
                action: m(COPY.takeOut),
                destructive: true,
              }
      }
      onConfirm={() => {
        if (taking !== null) props.onConfirm(taking);
      }}
      onClose={props.onClose}
    />
  );
}
