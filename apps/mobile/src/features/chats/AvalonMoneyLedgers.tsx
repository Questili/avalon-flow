import type { AvalonListOpen } from "@t3tools/client-runtime/avalon/avalonMoney";
import {
  AVALON_MONEY_HOME_COPY,
  AVALON_MONEY_TAB_LABELS,
  avalonMoneyTabs,
} from "@t3tools/client-runtime/avalon/avalonMoneyHome";
import type { AvalonListDefinition } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";

/**
 * Money's ledger chips: Overview (here), each list this viewer has, Reports. One line that scrolls
 * sideways, as Money's list tabs do, so four chips in a long language never wrap on a narrow phone.
 */
export function AvalonMoneyLedgerChips(props: {
  readonly title?: string | undefined;
  readonly lists: ReadonlyArray<AvalonListDefinition>;
  readonly invoicesOn: boolean;
  readonly onOpenList: (open: AvalonListOpen) => void;
  readonly onReports: () => void;
}) {
  const m = useMessages();
  const tabs = avalonMoneyTabs(props.lists, props.invoicesOn);
  return (
    <View accessibilityLabel={props.title ?? m(AVALON_MONEY_HOME_COPY.ledgers)} className="gap-2">
      {props.title ? (
        <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
          {props.title}
        </Text>
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className="-mx-4"
        contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
      >
        {tabs.map((tab) => {
          const { open } = tab;
          return (
            <Chip
              key={tab.id}
              label={m(AVALON_MONEY_TAB_LABELS[tab.id])}
              selected={tab.id === "overview"}
              {...(tab.id === "overview"
                ? {}
                : {
                    onPress:
                      tab.id === "reports"
                        ? props.onReports
                        : () => {
                            if (open !== null) props.onOpenList(open);
                          },
                  })}
            />
          );
        })}
      </ScrollView>
    </View>
  );
}
