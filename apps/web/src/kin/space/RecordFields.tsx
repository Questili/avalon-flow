import { useAtomValue } from "@effect/atom-react";
import type { KinWorkProcessRow } from "@t3tools/client-runtime/kin/kinSpaceProcesses";
import {
  KIN_SPACE_COPY,
  kinRecordFieldPages,
  kinRecordFields,
} from "@t3tools/client-runtime/kin/kinSpace";
import { type KinRecordKey, type KinSpaceList, type KinSpaceView } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import type { kinSpacePageRecord } from "@t3tools/client-runtime/kin/kinSpaceRecordActions";
import { createContext, useContext } from "react";
import { kinClient } from "../kinClient";
import { KinSpaceProcesses, useKinSpaceProcessRequests } from "../KinSpaceProcesses";
import { KinLoadingLine } from "../KinPageLine";
import { KinLoadFailed, KinWorkSection } from "../KinWorkParts";
import { useKinSpace, useKinSpaces, useKinSpaceSend, useKinWorkProcesses } from "../useKinSpace";
import type { KinWorkTarget } from "../useKinWork";
import { useFieldKit, type Kit } from "./kit";
import { RecordProperties } from "./RecordBlock";

type RecordTarget = {
  readonly work?: KinWorkProcessRow;
  readonly target: KinWorkTarget;
  readonly record: KinRecordKey;
  readonly list: KinSpaceList;
};

/** Bring the active page's fields under the native heading without reading this Space again. */
export function recordPanelFields(kit: Kit, record: ReturnType<typeof kinSpacePageRecord>) {
  if (!record?.panel) return null;
  const { list, row } = record;
  const names = new Set(record.fields);
  names.delete("title");
  const offered = kit.view.lists.find((one) => one.list === list)?.fields ?? [];
  for (const field of offered) if (field.name.startsWith("xSpace")) names.add(field.name);
  const fields = [...names].flatMap((name) => offered.filter((field) => field.name === name));
  return { kit, list, row, fields };
}

export const WorkHomeView = createContext<KinSpaceView | undefined>(undefined);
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
export function KinRecordFields(props: RecordTarget & { readonly current?: Kit }) {
  const spaces = useKinSpaces(props.target);
  const mayChange = useAtomValue(kinClient.spaceChange.permissionAtom(props.target.environmentId));
  const panel = useRecordPanelFields(props);
  const current = props.current ?? panel?.kit;
  const held =
    panel && panel.fields.length && !panel.kit.view.team?.archived
      ? {
          row: mayChange ? panel.row : { ...panel.row, can: { ...panel.row.can, edit: false } },
          fields: panel.fields,
        }
      : current && kinRecordFields(current.view, props.list, props.record, mayChange);
  const pages = kinRecordFieldPages(spaces, props.list).filter(
    (one) => one.space !== current?.view.space,
  );
  return (
    <>
      {props.work && !panel && <WorkProcesses target={props.target} row={props.work} />}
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

function WorkProcesses({
  target,
  row,
}: {
  readonly target: KinWorkTarget;
  readonly row: KinWorkProcessRow;
}) {
  const controls = useKinWorkProcesses(target, row, useContext(WorkHomeView));
  const requests = useKinSpaceProcessRequests();
  return <KinSpaceProcesses {...controls} requests={requests} />;
}
