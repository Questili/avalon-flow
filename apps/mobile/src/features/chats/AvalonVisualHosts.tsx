import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_VISUAL_HOSTS as COPY,
  AVALON_VISUAL_SEAL as SEAL,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonLoadFailedRow } from "./components/AvalonLoadFailed";
import { AvalonFoldSection } from "./components/AvalonWorkPieces";
import { avalonClient } from "./state/avalonClient";
import { cn } from "../../lib/cn";
import { avalonLines, useAvalonTextGrows, useAvalonTextStacks } from "./components/avalonTextGrows";

type Target = { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId };

/**
 * The owner's switch that seals visuals, and once sealed, the outside hosts they may still load
 * from: see it, add to it, take from it. The list opens under the switch, which stays in reach.
 */
export function AvalonVisualHosts(props: Target) {
  const m = useMessages();
  const may = useAtomValue(avalonClient.visualSeal.permissionStateAtom(props.environmentId));
  // The host tells only owners how it is set, so anyone else reads who can change it.
  return may === "refused" ? (
    <ListSection>
      <View accessible>
        <ListRowLayout label={m(SEAL.title)} description={m(SEAL.ownerOnly)} />
      </View>
    </ListSection>
  ) : (
    <VisualHosts {...props} />
  );
}

function VisualHosts(props: Target) {
  const { environmentId, orgId } = props;
  const grows = useAvalonTextGrows();
  const stacks = useAvalonTextStacks();
  const m = useMessages();
  const gt = useGT();
  const hostsAtom = avalonClient.visualHosts({ environmentId, input: { orgId } });
  const result = useAtomValue(hostsAtom);
  const read = Option.getOrNull(AsyncResult.value(result));
  const hosts = read?.sealed === true ? read.hosts : null;
  // Not known yet is not "off": the switch shows only once the host has said which it is.
  const unread = read === null && AsyncResult.isFailure(result) && !result.waiting;
  const reload = useAtomRefresh(hostsAtom);
  const allow = useAtomCommand(avalonClient.visualHostAllow, { reportFailure: false });
  const remove = useAtomCommand(avalonClient.visualHostRemove, { reportFailure: false });
  const seal = useAtomCommand(avalonClient.visualSeal, { reportFailure: false });
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [unfolded, setUnfolded] = useState(false);
  const [open, setOpen] = useState(false);

  const setSealed = async (sealed: boolean) => {
    if (busy) return;
    if (!sealed) setOpen(false);
    setBusy(true);
    setProblem(null);
    const result = await seal({ environmentId, input: { orgId, sealed } });
    setBusy(false);
    reload();
    if (!AsyncResult.isSuccess(result))
      setProblem(avalonFailureText(squashAtomCommandFailure(result), m(SEAL.failed), undefined, m));
  };

  const change = async (host: string, on: boolean) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const result = await (on ? allow : remove)({ environmentId, input: { orgId, host } });
    setBusy(false);
    reload();
    if (AsyncResult.isSuccess(result)) {
      if (on) setDraft("");
      return;
    }
    setProblem(
      avalonFailureText(
        squashAtomCommandFailure(result),
        on ? m(COPY.addFailed) : m(COPY.removeFailed),
        undefined,
        m,
      ),
    );
  };
  const add = () => {
    if (draft.trim() !== "") void change(draft, true);
  };

  return (
    <View className="gap-2">
      {problem === null ? null : <ErrorBanner message={problem} />}
      <AvalonFoldSection
        title={m(COPY.advanced)}
        summary={
          unread
            ? gt`Couldn't load the chart settings`
            : hosts === null
              ? null
              : COPY.count(hosts.length, m)
        }
        open={unfolded}
        onOpenChange={(next) => {
          setUnfolded(next);
          // The list is drawn below the fold, so it closes with it.
          if (!next) setOpen(false);
        }}
      >
        {unread ? (
          <AvalonLoadFailedRow
            title={gt`Couldn't load the chart settings`}
            cause={result}
            onRetry={reload}
          />
        ) : read === null ? (
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={gt`Loading`}
            className="min-h-14 items-center justify-center"
          >
            <AppActivityIndicator />
          </View>
        ) : (
          <ListToggleRow
            label={m(SEAL.title)}
            labelWholeWords
            description={m(read.sealed ? SEAL.sealed : SEAL.open)}
            disabled={busy}
            value={read.sealed}
            onValueChange={(next) => void setSealed(next)}
          />
        )}
        {hosts === null || open ? null : (
          <ListRow
            label={m(COPY.title)}
            detail={COPY.count(hosts.length, m)}
            onPress={() => setOpen(true)}
          />
        )}
      </AvalonFoldSection>
      {hosts === null || !open ? null : (
        <ListSection
          title={m(COPY.title)}
          footer={m(COPY.detail)}
          trailing={
            <Pressable
              accessibilityRole="button"
              hitSlop={12}
              className="px-2 active:opacity-60"
              onPress={() => setOpen(false)}
            >
              <Text textRole="body" className="font-t3-medium text-primary-text">
                {gt`Done`}
              </Text>
            </Pressable>
          }
        >
          {hosts.length === 0 ? (
            <View className="border-b border-border-subtle px-4 py-3">
              <Text textRole="body" className="text-foreground-muted">
                {m(COPY.none)}
              </Text>
            </View>
          ) : null}
          {hosts.map((host) => (
            <View
              key={host}
              className={cn(
                "border-b border-border-subtle px-4 py-3",
                stacks ? "gap-2" : "flex-row items-center gap-3",
              )}
            >
              <Text
                textRole="body"
                numberOfLines={avalonLines(1, grows)}
                className={cn("font-mono text-foreground", !stacks && "min-w-0 flex-1")}
              >
                {host}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${m(COPY.remove)} ${host}`}
                hitSlop={12}
                className={stacks ? "self-start" : ""}
                disabled={busy}
                onPress={() => void change(host, false)}
              >
                <Text textRole="body" className="font-t3-medium text-danger-foreground">
                  {m(COPY.remove)}
                </Text>
              </Pressable>
            </View>
          ))}
          <View className={cn("px-4 py-3", stacks ? "gap-2" : "flex-row items-center gap-3")}>
            <TextInput
              accessibilityLabel={m(COPY.inputLabel)}
              value={draft}
              editable={!busy}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="done"
              onChangeText={setDraft}
              onSubmitEditing={add}
              placeholder={COPY.placeholder}
              placeholderTextColorClassName="accent-placeholder"
              className={cn(
                "min-h-8 font-sans text-base text-foreground",
                !stacks && "min-w-0 flex-1",
              )}
            />
            <Pressable
              accessibilityRole="button"
              hitSlop={12}
              className={stacks ? "self-start" : ""}
              disabled={busy || draft.trim() === ""}
              onPress={add}
            >
              <Text
                textRole="body"
                className={
                  busy || draft.trim() === ""
                    ? "font-t3-medium text-foreground-muted"
                    : "font-t3-medium text-primary-text"
                }
              >
                {m(COPY.add)}
              </Text>
            </Pressable>
          </View>
        </ListSection>
      )}
    </View>
  );
}
