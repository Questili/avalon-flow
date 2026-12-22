import {
  AVALON_CLIENT_PAGE,
  avalonClientInvoicesLine,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import { avalonSectionListed, avalonSectionOn } from "@t3tools/client-runtime/avalon/avalonShell";
import { useNavigation } from "@react-navigation/native";
import {
  AVALON_LIST_DEFAULT_FILTER,
  avalonListHeader,
  avalonListRow,
  type AvalonListFilter,
} from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_MONEY, avalonMoneyView } from "@t3tools/client-runtime/avalon/avalonMoney";
import type { AvalonWorkRef } from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonListDefinition } from "@t3tools/contracts";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { AvalonListRowLine } from "./AvalonListScreen";
import { AvalonFoldSection } from "./components/AvalonWorkPieces";
import { useAvalonOpenPlaceList } from "./state/avalonHomeTab";
import {
  avalonListsOf,
  useAvalonListContext,
  useAvalonListEntries,
  useAvalonLists,
  useAvalonMoneySummary,
} from "./state/useAvalonMoney";
import type { AvalonWorkDirectory, AvalonWorkTarget } from "./state/useAvalonWork";
import { useAvalonShell } from "./state/useAvalonShell";

const SHOWN = 5;

type Place = { readonly party: AvalonWorkRef } | { readonly project: AvalonWorkRef };

type Shared = AvalonWorkTarget & {
  readonly place: Place;
  /** The page's change number; null while what it shows may be behind. */
  readonly seq: number | null;
  readonly directory: AvalonWorkDirectory;
};

/**
 * A client's or project's entries in every list an agent set up: its invoices, its expenses, or
 * whatever else points at it. A list with nothing for it isn't shown.
 */
export function AvalonPlaceLists(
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

/** What this client owes us and how late, from the same figures as Money; its invoices follow. */
function PlaceOwed(props: Shared & { readonly party: AvalonWorkRef }) {
  const lists = useAvalonLists(props, { enabled: true });
  const { state } = useAvalonMoneySummary(props, { enabled: true, party: props.party.key });
  if (state._tag !== "ready") return null;
  const client = avalonMoneyView(state.value, avalonListsOf(lists)).clients.find(
    (held) => held.key === props.party.key,
  );
  if (client === undefined) return null;
  return (
    <ListSection title={AVALON_MONEY.owed}>
      <View className="gap-0.5 px-4 py-3">
        {client.owed.map((line) => (
          <Text
            key={line}
            textRole="title"
            selectable
            className="font-t3-bold tabular-nums text-foreground"
          >
            {line}
          </Text>
        ))}
        {client.overdue === null ? null : (
          <Text textRole="footnote" className="text-danger-foreground">
            {client.overdue}
          </Text>
        )}
      </View>
    </ListSection>
  );
}

/**
 * A client's Invoices and quotes as one counted row that opens them, from the same figures as
 * Money; nothing while they load or where Money doesn't answer this reader.
 */
export function AvalonPlaceOwedRow(props: Shared & { readonly party: AvalonWorkRef }) {
  const lists = useAvalonLists(props, { enabled: true });
  const { state } = useAvalonMoneySummary(props, { enabled: true, party: props.party.key });
  const openList = useAvalonOpenPlaceList(props);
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
    <AvalonFoldSection
      title={AVALON_CLIENT_PAGE.invoices}
      summary={avalonClientInvoicesLine(client)}
      onOpen={() => openList(open)}
    />
  );
}

function PlaceList(props: Shared & { readonly def: AvalonListDefinition }) {
  const navigation = useNavigation();
  const { def, place, environmentId, orgId } = props;
  const filter: AvalonListFilter = {
    ...AVALON_LIST_DEFAULT_FILTER,
    ...("party" in place ? { party: place.party } : { project: place.project }),
  };
  const context = useAvalonListContext(props, props.directory);
  const { state, totals } = useAvalonListEntries(props, def.list, filter, props.seq);
  const openList = useAvalonOpenPlaceList(props);
  if (state.total === null || state.total === 0) return null;
  const header = avalonListHeader(def, filter, totals, state.total, context.yearStartMonth);
  const shown = state.records.slice(0, SHOWN);
  return (
    <ListSection title={def.name} {...(header.summary === null ? {} : { footer: header.summary })}>
      {shown.map((record) => {
        const row = avalonListRow(record, def, context, {
          party: "party" in place ? place.party.key : null,
        });
        return (
          <AvalonListRowLine
            key={row.key}
            row={row}
            inset
            onPress={() =>
              navigation.navigate("AvalonWorkItem", { environmentId, orgId, task: row.key })
            }
          />
        );
      })}
      {state.total > shown.length ? (
        <ListActionRow
          label={`See all ${state.total}`}
          onPress={() => openList({ list: def.list, filter })}
        />
      ) : null}
    </ListSection>
  );
}
