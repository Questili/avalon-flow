import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_DOC_READERS,
  avalonDocReaders,
  type AvalonDocReaders,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import type { AvalonDocSightChange } from "@t3tools/client-runtime/avalon/react/avalonDocsHooks";
import type { AvalonWorkNames } from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonDocDetail } from "@t3tools/contracts/avalonDocs";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Sheet } from "../../../components/ui/Sheet";
import { avalonClient } from "../state/avalonClient";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { useUnadjustedBottomInset } from "../../../components/ui/useBarInset";

/** Who can read a teammate's doc, with a sheet list for the choices the host allows this viewer. */
export function AvalonDocReadersRow(
  props: Pick<AvalonWorkTarget, "environmentId"> & {
    readonly doc: Pick<
      AvalonDocDetail,
      | "key"
      | "rev"
      | "priced"
      | "readers"
      | "readersCan"
      | "draftOf"
      | "project"
      | "party"
      | "owner"
      | "kindLabel"
    >;
    readonly names: AvalonWorkNames;
    readonly pending: boolean;
    readonly onPick: (change: AvalonDocSightChange) => void;
  },
) {
  const bottomInset = useUnadjustedBottomInset();
  const m = useMessages();
  const { environmentId, doc, pending } = props;
  const canChange = useAtomValue(avalonClient.docReaders.permissionAtom(environmentId));
  const [open, setOpen] = useState(false);
  const readers = avalonDocReaders(
    { ...doc, readersCan: canChange ? doc.readersCan : [] },
    props.names,
    m,
  );
  if (readers === null) return null;
  const pick = (to: AvalonDocReaders) => {
    if (!pending && to !== readers.current) props.onPick({ to, rev: doc.rev });
  };
  const icon = readers.current === "draft" ? "lock" : "eye";
  const description = readers.answer;
  if (readers.choices.length === 0) {
    return (
      <View accessible accessibilityLabel={`${AVALON_DOC_READERS.title}: ${description}`}>
        <ListRowLayout
          icon={icon}
          label={AVALON_DOC_READERS.title}
          description={description}
          disabled={pending}
        />
      </View>
    );
  }
  return (
    <>
      <ListRow
        icon={icon}
        label={AVALON_DOC_READERS.title}
        description={description}
        detail={AVALON_DOC_READERS.change}
        disabled={pending}
        onPress={() => setOpen(true)}
      />
      {open ? (
        <Sheet
          title={AVALON_DOC_READERS.title}
          onClose={() => setOpen(false)}
          dismissDisabled={pending}
        >
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerClassName="gap-4 px-4 pt-2"
            contentContainerStyle={{ paddingBottom: 40 + bottomInset }}
          >
            <ListSection>
              {readers.choices.map((choice, index) => (
                <ListChoiceRow
                  key={choice.id}
                  label={choice.label}
                  selected={choice.id === readers.current}
                  separated={index > 0}
                  disabled={pending}
                  onPress={() => {
                    setOpen(false);
                    pick(choice.id);
                  }}
                />
              ))}
            </ListSection>
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
}
