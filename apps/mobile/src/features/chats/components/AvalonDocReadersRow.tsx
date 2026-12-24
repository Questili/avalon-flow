import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_DOC_READERS,
  avalonDocReaders,
  type AvalonDocReaders,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import type { AvalonWorkNames } from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonDocDetail } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Sheet } from "../../../components/ui/Sheet";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonClient } from "../state/avalonClient";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { useUnadjustedBottomInset } from "../../../components/ui/useBarInset";

/** Who can read a teammate's doc, with a sheet list for the choices the host allows this viewer. */
export function AvalonDocReadersRow(
  props: AvalonWorkTarget & {
    readonly doc: Pick<
      AvalonDocDetail,
      | "key"
      | "rev"
      | "readers"
      | "readersCan"
      | "draftOf"
      | "project"
      | "party"
      | "owner"
      | "kindLabel"
    >;
    readonly names: AvalonWorkNames;
    readonly disabled: boolean;
    readonly onSettled: () => void;
  },
) {
  const bottomInset = useUnadjustedBottomInset();
  const m = useMessages();
  const { environmentId, orgId, doc } = props;
  const canChange = useAtomValue(avalonClient.docReaders.permissionAtom(environmentId));
  const setReaders = useAtomCommand(avalonClient.docReaders, { reportFailure: false });
  // What was asked, held only until the host's read moves past the revision it was asked from.
  const [asked, setAsked] = useState<{
    readonly to: AvalonDocReaders;
    readonly from: AvalonDocReaders;
    readonly rev: number;
  } | null>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const current =
    asked !== null && asked.from === doc.readers && asked.rev === doc.rev ? asked.to : doc.readers;
  const readers = avalonDocReaders(
    { ...doc, readers: current, readersCan: canChange ? doc.readersCan : [] },
    props.names,
    m,
  );
  if (readers === null) return null;
  const pick = (to: AvalonDocReaders) => {
    if (props.disabled || pending || doc.readers === undefined || to === readers.current) return;
    setAsked({ to, from: doc.readers, rev: doc.rev });
    setPending(true);
    setFailed(false);
    void setReaders({
      environmentId,
      input: { orgId, key: doc.key, to, rev: doc.rev },
    }).then((outcome) => {
      const refused = AsyncResult.isFailure(outcome);
      setFailed(refused);
      setPending(false);
      if (refused) setAsked(null);
      props.onSettled();
    });
  };
  const icon = readers.current === "draft" ? "lock" : "eye";
  const description = failed ? AVALON_DOC_READERS.failed : readers.answer;
  if (readers.choices.length === 0) {
    return (
      <View accessible accessibilityLabel={`${AVALON_DOC_READERS.title}: ${description}`}>
        <ListRowLayout
          icon={icon}
          label={AVALON_DOC_READERS.title}
          description={description}
          disabled={props.disabled || pending}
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
        disabled={props.disabled || pending}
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
