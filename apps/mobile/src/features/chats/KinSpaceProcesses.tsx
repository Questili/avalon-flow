import {
  KIN_SPACE_PROCESS_COPY as copy,
  kinSpaceProcessButtons,
  kinSpaceRecordButtons,
  kinSpaceRecordStarted,
  kinSpaceProcessKey,
  kinSpaceProcessMessage,
  kinSpaceProcessRequests,
  kinSpaceProcessStatus,
  runKinSpaceProcessAction,
  type KinProcessRecord,
  type KinWorkProcessRow,
  type KinSpaceProcess,
  type KinSpaceProcessButton,
  type KinSpaceProcessRequests,
} from "@t3tools/client-runtime/kin/kinSpaceProcesses";
import type { KinSpaceView } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListSection } from "../../components/ui/ListSection";
import { cn } from "../../lib/cn";
import { uuidv4 } from "../../lib/uuid";
import { useKinWorkProcesses } from "./state/useKinSpaces";
import type { KinWorkTarget } from "./state/useKinWork";
import type { KinSpaceKit } from "./state/kinSpaceKit";

/** One set of request ids for a space's workflows, kept while the space is open. */
export const useKinSpaceProcessRequests = () => useState(() => kinSpaceProcessRequests(uuidv4))[0];

const TONE = {
  draft: "text-foreground-muted",
  active: "text-success-foreground",
  paused: "text-warning-foreground",
} as const;

/** A space's workflows on its home, when the host sends any to this reader. */
export function KinSpaceProcesses(props: {
  readonly processes: KinSpaceView["processes"];
  readonly record?: KinProcessRecord;
  readonly send: KinSpaceKit["send"];
  /** This device may press their buttons; without it they're shown, not offered. */
  readonly canAct: boolean;
  readonly requests: KinSpaceProcessRequests;
}) {
  const m = useMessages();
  if (!props.processes?.length) return null;
  if (props.record) {
    const record = props.record;
    return props.canAct
      ? kinSpaceRecordButtons(props.processes, record).map((process) => (
          <ProcessRow
            key={process.id + ":" + record.row.key}
            process={process}
            send={props.send}
            canAct
            requests={props.requests}
            record={record}
            first
          />
        ))
      : null;
  }
  return (
    <ListSection title={m(copy.section)} footer={m(copy.askChief)}>
      {props.processes.map((process, index) => (
        <ProcessRow
          key={kinSpaceProcessKey(process)}
          first={index === 0}
          process={process}
          send={props.send}
          canAct={props.canAct}
          requests={props.requests}
        />
      ))}
    </ListSection>
  );
}

function ProcessRow(props: {
  readonly first: boolean;
  readonly process: KinSpaceProcess;
  readonly record?: KinProcessRecord;
  readonly send: KinSpaceKit["send"];
  readonly canAct: boolean;
  readonly requests: KinSpaceProcessRequests;
}) {
  const { process, requests } = props;
  const m = useMessages();
  const [expanded, setExpanded] = useState(process.status === "draft");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<typeof copy.started | typeof copy.retrying | null>(null);
  const buttons = props.canAct && !props.record ? kinSpaceProcessButtons(process) : [];

  const press = async (action: KinSpaceProcessButton["action"]) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    setNotice(null);
    const result = await runKinSpaceProcessAction(
      process,
      action,
      requests,
      props.send,
      m,
      props.record?.row,
    );
    setBusy(false);
    if (!result.done) return setProblem(result.problem);
    if (action === "run") setNotice(copy.started);
    if (action === "retry") setNotice(copy.retrying);
  };
  if (props.record)
    return (
      <View className="gap-2">
        <Button
          tone="secondary"
          label={process.name}
          accessibilityLabel={process.name}
          disabled={busy}
          onPress={() => void press("run")}
        />
        {problem ? (
          <Text accessibilityRole="alert" className="text-danger-foreground">
            {problem}
          </Text>
        ) : notice ? (
          <Text accessibilityLiveRegion="polite" className="text-foreground-muted">
            {kinSpaceRecordStarted(process, m)}
          </Text>
        ) : null}
      </View>
    );
  const ask = (button: KinSpaceProcessButton) => {
    if (busy) return;
    if (!button.confirm) return void press(button.action);
    const detail =
      button.confirm.detail === "question" ? (process.review?.question ?? "") : process.summary;
    Dialog.confirm({
      title: m(button.confirm.title),
      message: [process.name, detail, button.confirm.note ? m(button.confirm.note) : null]
        .filter(Boolean)
        .join("\n\n"),
      cancelText: m(copy.cancel),
      confirmText: m(button.label),
      onConfirm: () => void press(button.action),
    });
  };

  return (
    <View
      className={cn("gap-2 px-4 py-3", !props.first && "border-t border-border-subtle")}
      accessibilityState={{ busy }}
    >
      <View className="flex-row items-start gap-3">
        <Text textRole="body" className="min-w-0 flex-1 font-t3-medium text-foreground">
          {process.name}
        </Text>
        <Text textRole="footnote" className={cn("font-t3-medium", TONE[process.status])}>
          {m(kinSpaceProcessStatus(process))}
        </Text>
      </View>
      {process.listArchived && (
        <Text textRole="footnote" className="text-foreground-muted">
          {m(copy.listArchived)}
        </Text>
      )}
      {process.otherMaker !== undefined ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {m(copy.maker)}: {process.otherMaker}
        </Text>
      ) : (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${m(expanded ? copy.hideSteps : copy.details)}: ${process.name}`}
            accessibilityState={{ expanded }}
            className="min-h-[44px] justify-center active:opacity-60"
            onPress={() => setExpanded(!expanded)}
          >
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              {m(expanded ? copy.hideSteps : copy.details)}
            </Text>
          </Pressable>
          {expanded ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {process.summary}
            </Text>
          ) : null}
        </>
      )}
      {process.latest ? (
        <Text textRole="footnote" className="text-foreground">
          <Text textRole="footnote" className="text-foreground-muted">
            {m(copy.latest)}:{" "}
          </Text>
          {kinSpaceProcessMessage(process.latest, m)}
        </Text>
      ) : null}
      {process.figures?.length ? (
        <View className="flex-row flex-wrap gap-x-5 gap-y-1">
          {process.figures.map((figure) => (
            <View key={figure.label} className="min-w-0 max-w-full">
              <Text textRole="caption" numberOfLines={1} className="text-foreground-muted">
                {figure.label}
              </Text>
              <Text textRole="footnote" numberOfLines={1} className="font-t3-medium tabular-nums">
                {figure.value}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {process.review ? (
        <View className="gap-1 rounded-xl bg-subtle px-3 py-2">
          <Text textRole="caption" className="font-t3-medium text-foreground-muted">
            {m(copy.review)}
          </Text>
          <Text textRole="footnote" className="text-foreground">
            {process.review.question}
          </Text>
        </View>
      ) : null}
      {problem ? (
        <Text textRole="footnote" accessibilityRole="alert" className="text-danger-foreground">
          {kinSpaceProcessMessage(problem, m)}
        </Text>
      ) : notice ? (
        <Text
          textRole="footnote"
          accessibilityLiveRegion="polite"
          className="text-foreground-muted"
        >
          {m(notice)}
        </Text>
      ) : null}
      {buttons.length ? (
        <View className="flex-row flex-wrap gap-2 pt-1">
          {buttons.map((button) => (
            <Button
              key={button.action}
              tone={button.primary ? "primary" : "secondary"}
              accessibilityLabel={`${m(button.label)}: ${process.name}`}
              label={m(button.label)}
              disabled={busy}
              onPress={() => ask(button)}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function KinWorkProcesses({
  target,
  row,
}: {
  readonly target: KinWorkTarget;
  readonly row: KinWorkProcessRow;
}) {
  const controls = useKinWorkProcesses(target, row);
  const requests = useKinSpaceProcessRequests();
  return <KinSpaceProcesses {...controls} requests={requests} />;
}
