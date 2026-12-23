import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_SPACE_COPY,
  avalonRecordFieldPages,
  avalonRecordFields,
} from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  type AvalonRecordKey,
  type AvalonSpaceList,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import { useMessages } from "gt-react";
import {
  avalonSpaceRecordProperties,
  type avalonSpacePageRecord,
} from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import { createContext, useContext } from "react";
import { avalonClient } from "../avalonClient";
import { AvalonLoadingLine } from "../AvalonPageLine";
import { AvalonLoadFailed, AvalonWorkSection } from "../AvalonWorkParts";
import { useAvalonSpace, useAvalonSpaces, useAvalonSpaceSend } from "../useAvalonSpace";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { useFieldKit, type Kit } from "./kit";
import { RecordProperties } from "./RecordBlock";

type RecordTarget = {
  readonly target: AvalonWorkTarget;
  readonly record: AvalonRecordKey;
  readonly list: AvalonSpaceList;
};

/** Bring the active page's fields under the native heading without reading this Space again. */
export function recordPanelFields(kit: Kit, record: ReturnType<typeof avalonSpacePageRecord>) {
  if (!record?.panel) return null;
  const { list, row } = record;
  const offered = kit.view.lists.find((one) => one.list === list)?.fields ?? [];
  const fields = avalonSpaceRecordProperties(offered, record.fields, true);
  return { kit, list, row, fields };
}

export const RecordPanelFields = createContext<ReturnType<typeof recordPanelFields>>(null);

export function useRecordPanelFields(props: RecordTarget) {
  const panel = useContext(RecordPanelFields);
  return panel?.list === props.list &&
    panel.row.key === props.record &&
    panel.kit.target.environmentId === props.target.environmentId &&
    panel.kit.target.orgId === props.target.orgId
    ? panel
    : null;
}

/** Show one space immediately. Additional spaces subscribe only when their section opens. */
export function AvalonRecordFields(props: RecordTarget & { readonly current?: Kit }) {
  const spaces = useAvalonSpaces(props.target);
  const mayChange = useAtomValue(
    avalonClient.spaceChange.permissionAtom(props.target.environmentId),
  );
  const panel = useRecordPanelFields(props);
  const current = props.current ?? panel?.kit;
  const held =
    panel && panel.fields.length && !panel.kit.view.team?.archived
      ? {
          row: mayChange ? panel.row : { ...panel.row, can: { ...panel.row.can, edit: false } },
          fields: panel.fields,
        }
      : current && avalonRecordFields(current.view, props.list, props.record, mayChange);
  const pages = avalonRecordFieldPages(spaces, props.list).filter(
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
          <AvalonWorkSection key={space} title={name} fold={{ summary: null }}>
            {fields}
          </AvalonWorkSection>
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
  const state = useAvalonSpace(props.target, props.space, {
    page: props.page,
    key: props.record,
    fieldsOnly: true,
  });
  if (state._tag === "loading") return <AvalonLoadingLine />;
  if (state._tag === "failed" || (state._tag === "ready" && state.stale))
    return (
      <AvalonLoadFailed
        what={m(AVALON_SPACE_COPY.loadFailed)}
        cause={state._tag === "failed" ? state.cause : null}
        onRetry={state.refresh}
      />
    );
  if (state._tag !== "ready") return null;
  return <ReadyFields key={state.value.me} {...props} view={state.value} />;
}

function ReadyFields(props: FieldPage & { readonly view: AvalonSpaceView }) {
  const send = useAvalonSpaceSend(props.target, props.space);
  const kit = useFieldKit(props.view, send, props.target);
  const held = avalonRecordFields(props.view, props.list, props.record, props.mayChange);
  return held ? <RecordProperties kit={kit} list={props.list} {...held} /> : null;
}
