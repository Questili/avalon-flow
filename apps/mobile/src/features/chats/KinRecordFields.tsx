import { useAtomValue } from "@effect/atom-react";
import {
  KIN_SPACE_COPY,
  kinRecordFieldPages,
  kinRecordFields,
} from "@t3tools/client-runtime/kin/kinSpace";
import type { KinRecordKey, KinSpaceList } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { ListSection } from "../../components/ui/ListSection";
import { KinLoadFailedRow } from "./components/KinLoadFailed";
import { KinFoldSection, KinWorkLoading } from "./components/KinWorkPieces";
import { KinSpaceFieldValues } from "./KinSpaceFieldValues";
import { kinClient } from "./state/kinClient";
import { useKinSpace, useKinSpaces, useKinSpaceSend } from "./state/useKinSpaces";
import type { KinWorkTarget } from "./state/useKinWork";

type RecordTarget = {
  readonly target: KinWorkTarget;
  readonly record: KinRecordKey;
  readonly list: KinSpaceList;
};

export function KinRecordFields(props: RecordTarget) {
  const spaces = useKinSpaces(props.target);
  return kinRecordFieldPages(spaces, props.list).map(({ space, name, page }, index) => {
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
      <KinFoldSection key={space} title={name} summary={null}>
        {fields}
      </KinFoldSection>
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
  const state = useKinSpace(props.target, props.space, {
    page: props.page,
    key: props.record,
    fieldsOnly: true,
  });
  const send = useKinSpaceSend(props.target, props.space);
  const mayChange = useAtomValue(kinClient.spaceChange.permissionAtom(props.target.environmentId));
  if (state._tag === "loading") return <KinWorkLoading label={gt`Loading space`} />;
  if (state._tag === "failed" || (state._tag === "ready" && state.stale))
    return (
      <KinLoadFailedRow
        title={m(KIN_SPACE_COPY.loadFailed)}
        cause={state._tag === "failed" ? state.cause : null}
        onRetry={state.refresh}
      />
    );
  if (state._tag !== "ready") return null;
  const held = kinRecordFields(state.value, props.list, props.record, mayChange);
  if (!held) return null;
  const fields = (
    <KinSpaceFieldValues
      key={state.value.me}
      zone={state.value.zone}
      send={send}
      list={props.list}
      {...held}
    />
  );
  return props.inline ? <ListSection>{fields}</ListSection> : fields;
}
