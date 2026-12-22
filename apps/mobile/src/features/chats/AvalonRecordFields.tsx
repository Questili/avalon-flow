import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_SPACE_COPY,
  avalonRecordFieldPages,
  avalonRecordFields,
} from "@t3tools/client-runtime/avalon/avalonSpace";
import type { AvalonRecordKey, AvalonSpaceList } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { ListSection } from "../../components/ui/ListSection";
import { AvalonLoadFailedRow } from "./components/AvalonLoadFailed";
import { AvalonFoldSection, AvalonWorkLoading } from "./components/AvalonWorkPieces";
import { AvalonSpaceFieldValues } from "./AvalonSpaceFieldValues";
import { avalonClient } from "./state/avalonClient";
import { useAvalonSpace, useAvalonSpaces, useAvalonSpaceSend } from "./state/useAvalonSpaces";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

type RecordTarget = {
  readonly target: AvalonWorkTarget;
  readonly record: AvalonRecordKey;
  readonly list: AvalonSpaceList;
};

export function AvalonRecordFields(props: RecordTarget) {
  const spaces = useAvalonSpaces(props.target);
  return avalonRecordFieldPages(spaces, props.list).map(({ space, name, page }, index) => {
    const fields = (
      <LiveFields
        key={space + ":" + props.record}
        {...props}
        space={space}
        page={page}
        inline={index === 0}
      />
    );
    return index === 0 ? (
      fields
    ) : (
      <AvalonFoldSection key={space} title={name} summary={null}>
        {fields}
      </AvalonFoldSection>
    );
  });
}

function LiveFields(
  props: RecordTarget & {
    readonly space: string;
    readonly page: string;
    readonly inline: boolean;
  },
) {
  const m = useMessages();
  const gt = useGT();
  const state = useAvalonSpace(props.target, props.space, {
    page: props.page,
    key: props.record,
    fieldsOnly: true,
  });
  const send = useAvalonSpaceSend(props.target, props.space);
  const mayChange = useAtomValue(
    avalonClient.spaceChange.permissionAtom(props.target.environmentId),
  );
  if (state._tag === "loading") return <AvalonWorkLoading label={gt`Loading space`} />;
  if (state._tag === "failed" || (state._tag === "ready" && state.stale))
    return (
      <AvalonLoadFailedRow
        title={m(AVALON_SPACE_COPY.loadFailed)}
        cause={state._tag === "failed" ? state.cause : null}
        onRetry={state.refresh}
      />
    );
  if (state._tag !== "ready") return null;
  const held = avalonRecordFields(state.value, props.list, props.record, mayChange);
  if (!held) return null;
  const fields = (
    <AvalonSpaceFieldValues
      key={state.value.me}
      zone={state.value.zone}
      send={send}
      list={props.list}
      {...held}
    />
  );
  return props.inline ? <ListSection>{fields}</ListSection> : fields;
}
