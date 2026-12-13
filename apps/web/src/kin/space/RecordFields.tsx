import { useAtomValue } from "@effect/atom-react";
import {
  KIN_SPACE_COPY,
  kinRecordFieldPages,
  kinRecordFields,
} from "@t3tools/client-runtime/kin/kinSpace";
import type { KinRecordKey, KinSpaceList, KinSpaceView } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { kinClient } from "../kinClient";
import { KinLoadingLine } from "../KinPageLine";
import { KinLoadFailed, KinWorkSection } from "../KinWorkParts";
import { useKinSpace, useKinSpaces, useKinSpaceSend } from "../useKinSpace";
import type { KinWorkTarget } from "../useKinWork";
import { useFieldKit, type Kit } from "./kit";
import { RecordProperties } from "./RecordBlock";

type RecordTarget = {
  readonly target: KinWorkTarget;
  readonly record: KinRecordKey;
  readonly list: KinSpaceList;
};

/** Show one space immediately. Additional spaces subscribe only when their section opens. */
export function KinRecordFields(props: RecordTarget & { readonly current?: Kit }) {
  const spaces = useKinSpaces(props.target);
  const mayChange = useAtomValue(kinClient.spaceChange.permissionAtom(props.target.environmentId));
  const current = props.current;
  const held = current && kinRecordFields(current.view, props.list, props.record, mayChange);
  const pages = kinRecordFieldPages(spaces, props.list).filter(
    (one) => one.space !== current?.view.space,
  );
  return (
    <>
      {current && held ? <RecordProperties kit={current} list={props.list} {...held} /> : null}
      {pages.map(({ space, name, page }, index) => {
        const fields = (
          <LiveFields
            key={space + ":" + props.record}
            {...props}
            space={space}
            page={page}
            mayChange={mayChange}
          />
        );
        return !held && index === 0 ? (
          fields
        ) : (
          <KinWorkSection key={space} title={name} fold={{ summary: null }}>
            {fields}
          </KinWorkSection>
        );
      })}
    </>
  );
}

type FieldPage = RecordTarget & {
  readonly space: string;
  readonly page: string;
  readonly mayChange: boolean;
};

function LiveFields(props: FieldPage) {
  const m = useMessages();
  const state = useKinSpace(props.target, props.space, {
    page: props.page,
    key: props.record,
    fieldsOnly: true,
  });
  if (state._tag === "loading") return <KinLoadingLine />;
  if (state._tag === "failed" || (state._tag === "ready" && state.stale))
    return (
      <KinLoadFailed
        what={m(KIN_SPACE_COPY.loadFailed)}
        cause={state._tag === "failed" ? state.cause : null}
        onRetry={state.refresh}
      />
    );
  if (state._tag !== "ready") return null;
  return <ReadyFields key={state.value.me} {...props} view={state.value} />;
}

function ReadyFields(props: FieldPage & { readonly view: KinSpaceView }) {
  const send = useKinSpaceSend(props.target, props.space);
  const kit = useFieldKit(props.view, send, props.target);
  const held = kinRecordFields(props.view, props.list, props.record, props.mayChange);
  return held ? <RecordProperties kit={kit} list={props.list} {...held} /> : null;
}
