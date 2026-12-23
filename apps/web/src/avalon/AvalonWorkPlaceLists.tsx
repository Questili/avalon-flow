import {
  AVALON_CLIENT_PAGE,
  avalonClientInvoicesLine,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import { avalonSectionListed, avalonSectionOn } from "@t3tools/client-runtime/avalon/avalonShell";
import {
  AVALON_LIST_DEFAULT_FILTER,
  avalonListHeader,
  avalonListRow,
  type AvalonListFilter,
} from "@t3tools/client-runtime/avalon/avalonLists";
import {
  AVALON_MONEY,
  avalonMoneyView,
  type AvalonListOpen,
} from "@t3tools/client-runtime/avalon/avalonMoney";
import type { AvalonWorkRef } from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonListDefinition, AvalonRecordKey } from "@t3tools/contracts";

import { Button } from "../components/ui/button";
import { AvalonListRow } from "./AvalonWorkLists";
import { AvalonWorkSection } from "./AvalonWorkParts";
import {
  avalonListsOf,
  useAvalonListContext,
  useAvalonListEntries,
  useAvalonLists,
  useAvalonMoneySummary,
} from "./useAvalonMoney";
import type { AvalonWorkDirectory, AvalonWorkTarget } from "./useAvalonWork";
import { useAvalonShell } from "./useAvalonShell";

const SHOWN = 5;

type Place = { readonly party: AvalonWorkRef } | { readonly project: AvalonWorkRef };

type Shared = AvalonWorkTarget & {
  readonly place: Place;
  /** The page's change number; null while what it shows may be behind. */
  readonly seq: number | null;
  readonly directory: AvalonWorkDirectory;
  readonly onOpenList: (open: AvalonListOpen) => void;
  readonly onOpenKey: (key: AvalonRecordKey) => void;
};

/**
 * A client's or project's entries in every list an agent set up: its invoices, its expenses, or
 * whatever else points at it. A list with nothing for it isn't shown.
 */
export function AvalonWorkPlaceLists(
  props: Shared & {
    /** False where the page says what's owed itself, as a client's page does in its rows. */
    readonly owed?: boolean;
  },
) {
  const lists = useAvalonLists(props, { enabled: true });
  const shell = useAvalonShell(props.environmentId);
  const defs = avalonListsOf(lists).filter(
    (def) => !def.builtIn && avalonSectionListed(shell, def),
  );
  // What a client owes is invoices: it goes with Invoices and quotes.
  const invoicesOn = avalonSectionOn(shell, "invoices");
  return (
    <>
      {"party" in props.place && invoicesOn && props.owed !== false ? (
        <PlaceOwed {...props} party={props.place.party} />
      ) : null}
      {defs.map((def) => (
        <PlaceList key={def.list} {...props} def={def} />
      ))}
    </>
  );
}

/** What this client owes us and how late, from the same figures as Money. */
function PlaceOwed(props: Shared & { readonly party: AvalonWorkRef }) {
  const lists = useAvalonLists(props, { enabled: true });
  const { state } = useAvalonMoneySummary(props, { enabled: true, party: props.party.key });
  if (state._tag !== "ready") return null;
  const client = avalonMoneyView(state.value, avalonListsOf(lists)).clients.find(
    (held) => held.key === props.party.key,
  );
  if (client === undefined) return null;
  const { open } = client;
  return (
    <AvalonWorkSection
      title={AVALON_MONEY.owed}
      action={
        open === null ? undefined : (
          <Button size="xs" variant="ghost" onClick={() => props.onOpenList(open)}>
            Show {client.invoices}
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-0.5">
        {client.owed.map((line) => (
          <span
            key={line}
            className="text-lg font-semibold tracking-tight text-foreground tabular-nums"
          >
            {line}
          </span>
        ))}
        {client.overdue === null ? null : (
          <span className="text-xs text-destructive-foreground">{client.overdue}</span>
        )}
      </div>
    </AvalonWorkSection>
  );
}

/**
 * A client's Invoices and quotes as one counted row that opens them, from the same figures as
 * Money; nothing while they load or where Money doesn't answer this reader.
 */
export function AvalonPlaceOwedRow(props: Shared & { readonly party: AvalonWorkRef }) {
  const lists = useAvalonLists(props, { enabled: true });
  const { state } = useAvalonMoneySummary(props, { enabled: true, party: props.party.key });
  if (state._tag !== "ready") return null;
  const client = avalonMoneyView(state.value, avalonListsOf(lists)).clients.find(
    (held) => held.key === props.party.key,
  );
  const invoices = avalonListsOf(lists).find((def) => def.list === "invoices");
  // Owing nothing, the row still opens every invoice and quote they have had.
  const open =
    client?.open ??
    (invoices === undefined
      ? null
      : { list: invoices.list, filter: { ...AVALON_LIST_DEFAULT_FILTER, party: props.party } });
  if (open === null) return null;
  return (
    <AvalonWorkSection
      title={AVALON_CLIENT_PAGE.invoices}
      fold={{
        summary: avalonClientInvoicesLine(client),
        onOpen: () => props.onOpenList(open),
      }}
    >
      {null}
    </AvalonWorkSection>
  );
}

function PlaceList(props: Shared & { readonly def: AvalonListDefinition }) {
  const { def, place } = props;
  const filter: AvalonListFilter = {
    ...AVALON_LIST_DEFAULT_FILTER,
    ...("party" in place ? { party: place.party } : { project: place.project }),
  };
  const context = useAvalonListContext(props, props.directory);
  const { state, totals } = useAvalonListEntries(props, def.list, filter, props.seq);
  if (state.total === null || state.total === 0) return null;
  const header = avalonListHeader(def, filter, totals, state.total, context.yearStartMonth);
  const shown = state.records.slice(0, SHOWN);
  return (
    <AvalonWorkSection
      title={def.name}
      action={
        state.total > shown.length ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => props.onOpenList({ list: def.list, filter })}
          >
            {`See all ${state.total}`}
          </Button>
        ) : undefined
      }
    >
      {header.summary === null ? null : (
        <p className="text-xs text-muted-foreground tabular-nums">{header.summary}</p>
      )}
      <ul className="-mx-2 flex flex-col">
        {shown.map((record) => {
          const row = avalonListRow(record, def, context, {
            party: "party" in place ? place.party.key : null,
          });
          return (
            <li key={row.key}>
              <AvalonListRow row={row} onOpen={() => props.onOpenKey(row.key)} />
            </li>
          );
        })}
      </ul>
    </AvalonWorkSection>
  );
}
