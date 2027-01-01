import { useNavigation } from "@react-navigation/native";
import {
  AVALON_ENGINE_SYNC_COPY as COPY,
  AVALON_SYNC_TIMES,
  avalonSyncEvery,
  avalonSyncWhy,
} from "@t3tools/client-runtime/avalon/engine/syncCopy";
import type { AvalonSyncActs } from "@t3tools/client-runtime/avalon/engine/syncHooks";
import { useAvalonSyncPlan } from "@t3tools/client-runtime/avalon/engine/syncPlan";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import type { AvalonEngineSync, AvalonEngineSyncs } from "@t3tools/contracts/avalonEngineSync";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { AvalonListPickRow } from "../../components/AvalonListPickRow";
import {
  AvalonWorkFrame,
  AvalonWorkTextField,
  useAvalonAskBeforeDiscard,
} from "../../components/AvalonWorkPieces";
import { avalonHaptics } from "../../avalonHaptics";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { useAvalonSyncs } from "../engineSyncHooks";
import { GovernGap, GovernNotice, GovernPage } from "./EngineGovernParts";
import { governBlocked } from "./governState";

interface PlanProps {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly spaceName: string;
  /** The one it changes, or `new`. */
  readonly sync: string;
  readonly online: boolean;
}

/** Which list of which app fills these records: the owner sees that list, then matches its fields. */
export function EngineGovernAppPlan(props: PlanProps) {
  const m = useMessages();
  const { syncs, refresh, ...acts } = useAvalonSyncs(props.target, props.space);
  const ready = syncs._tag === "ready" ? syncs.value : null;
  // What is being set up stays put while the list behind it is read again.
  const [held, setHeld] = useState<{
    readonly read: AvalonEngineSyncs;
    readonly sync: AvalonEngineSync | null;
  } | null>(null);
  const found = ready?.syncs.find((one) => one.syncId === props.sync) ?? null;
  if (held === null && ready !== null && (found !== null || props.sync === "new"))
    setHeld({ read: ready, sync: found });
  if (held !== null)
    return <Plan {...props} read={ready ?? held.read} plan={held.sync} acts={acts} />;
  return (
    <GovernPage title={m(COPY.tab)} spaceName={props.spaceName} refresh={refresh}>
      {() =>
        syncs._tag === "ready" ? (
          <EmptyState
            variant="plain"
            title={m(AVALON_ENGINE_PAGE_COPY.gone)}
            detail={m(COPY.goneDetail)}
          />
        ) : (
          <GovernGap
            target={props.target}
            state={syncs}
            online={props.online}
            onRetry={() => void refresh()}
          />
        )
      }
    </GovernPage>
  );
}

function Plan(
  props: PlanProps & {
    readonly read: AvalonEngineSyncs;
    readonly plan: AvalonEngineSync | null;
    readonly acts: AvalonSyncActs;
  },
) {
  const { read, online, acts, plan: sync } = props;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const plan = useAvalonSyncPlan({
    space: props.space,
    sync,
    read,
    acts,
    onDone: () => {
      avalonHaptics.success();
      leave();
      navigation.goBack();
    },
  });
  const leave = useAvalonAskBeforeDiscard(plan.typed);
  const blocked = governBlocked({ ...acts, online });
  const { service, tool, shown, columns } = plan;
  const label = service?.label ?? sync?.label ?? "";
  const pick = m(COPY.pickOne);
  const keys = columns.map((one) => ({
    value: one.key,
    label: one.samples[0] === undefined ? one.key : `${one.key} · ${one.samples[0]}`,
  }));
  return (
    <AvalonWorkFrame
      title={sync === null ? m(COPY.setUp) : sync.label}
      form
      onBack={() => navigation.goBack()}
      guardBack={plan.typed}
      showTop={acts.problem}
    >
      <GovernNotice online={online} may={acts.may} problem={acts.problem} onDismiss={acts.clear} />
      <ListSection {...(tool?.says === undefined ? {} : { footer: tool.says })}>
        {plan.kinds.length > 1 && sync === null ? (
          <AvalonListPickRow
            labelFirst
            needs={pick}
            label={m(COPY.fills)}
            shown={plan.kinds.find((one) => one.kind === plan.kind)?.label ?? null}
            current={plan.kind || null}
            choices={plan.kinds.map((one) => ({ value: one.kind, label: one.label }))}
            disabled={acts.busy}
            onPick={(next) => {
              if (next !== null) plan.setKind(next);
            }}
          />
        ) : null}
        <AvalonListPickRow
          labelFirst
          needs={pick}
          label={m(COPY.app)}
          shown={service?.label ?? null}
          current={service?.connectionId ?? null}
          choices={read.services.map((one) => ({ value: one.connectionId, label: one.label }))}
          disabled={acts.busy}
          onPick={(next) => {
            if (next !== null) plan.setConnection(next);
          }}
        />
        {service === undefined || service.tools.length === 0 ? null : service.tools.length === 1 &&
          tool !== undefined ? null : (
          <AvalonListPickRow
            labelFirst
            needs={pick}
            label={m(COPY.list)}
            shown={tool?.title ?? tool?.tool ?? null}
            current={tool?.tool ?? null}
            choices={service.tools.map((one) => ({
              value: one.tool,
              label: one.title ?? one.tool,
            }))}
            disabled={acts.busy}
            onPick={(next) => {
              if (next !== null) plan.setTool(next);
            }}
          />
        )}
        {tool?.asks.map((one) => {
          const name = one.need ? m(COPY.needed(one.name)) : one.name;
          const value = plan.asked[one.name] ?? "";
          const choices =
            one.kind === "yesno"
              ? [
                  { value: "yes", label: gt`Yes` },
                  { value: "no", label: gt`No` },
                ]
              : one.choices?.map((choice) => ({ value: choice, label: choice }));
          return choices === undefined ? (
            <AvalonWorkTextField
              key={one.name}
              label={name}
              {...(one.says === undefined ? {} : { hint: one.says })}
              value={value}
              keyboard="plain"
              maxLength={400}
              disabled={acts.busy}
              onChangeText={(next) => plan.ask(one.name, next)}
            />
          ) : (
            <AvalonListPickRow
              key={one.name}
              labelFirst
              needs={pick}
              label={name}
              shown={choices.find((choice) => choice.value === value)?.label ?? null}
              current={value || null}
              choices={choices}
              disabled={acts.busy}
              onPick={(next) => plan.ask(one.name, next ?? "")}
            />
          );
        })}
        {service === undefined || service.tools.length > 0 ? null : (
          <Warned say={m(COPY.noLists(service.label))} />
        )}
        {service?.why === undefined ? null : (
          <Warned say={m(avalonSyncWhy(service.why, service.label))} />
        )}
        {plan.problem === null ? null : <Warned say={m(avalonSyncWhy(plan.problem.why, label))} />}
      </ListSection>
      <Button
        fullWidth
        tone={plan.isCurrent ? "secondary" : "primary"}
        label={m(COPY.showRows)}
        loading={acts.busy && !plan.isCurrent}
        disabled={blocked || !plan.canLook}
        onPress={() => void plan.look()}
      />
      {shown === null ? null : shown.count === 0 ? (
        <ListSection>
          <ListRowLayout label={m(COPY.noRows)} disabled />
        </ListSection>
      ) : (
        <>
          <ListSection title={m(COPY.eachField)} footer={m(COPY.found(shown.count, shown.more))}>
            {plan.targets.map((field) => {
              const from = plan.fields[field.name] ?? null;
              return (
                <AvalonListPickRow
                  key={field.name}
                  labelFirst
                  needs={m(COPY.leftOut)}
                  label={field.need && !field.hasStart ? m(COPY.needed(field.label)) : field.label}
                  shown={from}
                  current={from ?? NONE}
                  choices={[{ value: NONE, label: m(COPY.leftOut) }, ...keys]}
                  disabled={acts.busy}
                  onPick={(next) => plan.fill(field.name, next === NONE ? "" : (next ?? ""))}
                />
              );
            })}
          </ListSection>
          <ListSection footer={m(COPY.ownIdHint)}>
            <AvalonListPickRow
              labelFirst
              needs={pick}
              label={m(COPY.ownId)}
              shown={plan.id || null}
              current={plan.id || null}
              choices={keys}
              disabled={acts.busy}
              onPick={(next) => {
                if (next !== null) plan.setId(next);
              }}
            />
          </ListSection>
          <ListSection>
            <AvalonListPickRow
              labelFirst
              needs={m(COPY.none)}
              label={m(COPY.address)}
              shown={plan.url || null}
              current={plan.url || NONE}
              choices={[{ value: NONE, label: m(COPY.none) }, ...keys]}
              disabled={acts.busy}
              onPick={(next) => plan.setUrl(next === NONE ? "" : (next ?? ""))}
            />
            <AvalonListPickRow
              labelFirst
              needs={pick}
              label={m(COPY.howOften)}
              shown={m(avalonSyncEvery(plan.every))}
              current={String(plan.every)}
              choices={[...new Set([...AVALON_SYNC_TIMES, plan.every])].map((one) => ({
                value: String(one),
                label: m(avalonSyncEvery(one)),
              }))}
              disabled={acts.busy}
              onPick={(next) => {
                if (next !== null) plan.setEvery(Number(next));
              }}
            />
          </ListSection>
          {plan.away === 0 ? null : (
            <Text textRole="footnote" className="px-2 text-foreground">
              {m(COPY.putAway(plan.away))}
            </Text>
          )}
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {m(COPY.everyoneSees(props.spaceName, label))}
          </Text>
          {plan.isCurrent ? null : (
            <Text textRole="footnote" className="px-2 text-foreground-muted">
              {m(COPY.tryAgain)}
            </Text>
          )}
          <Button
            fullWidth
            tone="primary"
            label={m(sync === null || sync.state === "ended" ? COPY.start : COPY.save)}
            loading={acts.busy && plan.isCurrent}
            disabled={blocked || !plan.ready}
            onPress={() => void plan.save()}
          />
        </>
      )}
    </AvalonWorkFrame>
  );
}

const NONE = "none:";
function Warned(props: { readonly say: string }) {
  return <ListRowLayout icon="exclamationmark.triangle" label={props.say} />;
}
