import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_VISUAL_HOSTS as COPY,
  AVALON_VISUAL_SEAL as SEAL,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonFoldSection } from "./components/AvalonWorkPieces";
import { avalonClient } from "./state/avalonClient";

/**
 * The owner's switch that seals visuals, and once sealed, the outside hosts they may still load
 * from: see it, add to it, take from it.
 */
export function AvalonVisualHosts(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}) {
  const { environmentId, orgId } = props;
  const m = useMessages();
  const hostsAtom = avalonClient.visualHosts({ environmentId, input: { orgId } });
  const read = Option.getOrNull(AsyncResult.value(useAtomValue(hostsAtom)));
  const hosts = read?.hosts ?? null;
  const reload = useAtomRefresh(hostsAtom);
  const allow = useAtomCommand(avalonClient.visualHostAllow, { reportFailure: false });
  const remove = useAtomCommand(avalonClient.visualHostRemove, { reportFailure: false });
  const seal = useAtomCommand(avalonClient.visualSeal, { reportFailure: false });
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const setSealed = async (sealed: boolean) => {
    if (busy) return;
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

  if (!open || read?.sealed !== true)
    return (
      <View className="gap-2">
        {problem === null ? null : <ErrorBanner message={problem} />}
        <AvalonFoldSection
          title={m(COPY.advanced)}
          summary={read?.sealed === true ? COPY.count(read.hosts.length, m) : null}
        >
          <ListToggleRow
            label={m(SEAL.title)}
            labelWholeWords
            {...(read === null ? {} : { description: m(read.sealed ? SEAL.sealed : SEAL.open) })}
            disabled={read === null || busy}
            value={read?.sealed ?? false}
            onValueChange={(next) => void setSealed(next)}
          />
          {read?.sealed === true ? (
            <ListRow
              label={m(COPY.title)}
              detail={COPY.count(read.hosts.length, m)}
              onPress={() => setOpen(true)}
            />
          ) : null}
        </AvalonFoldSection>
      </View>
    );
  return (
    <View className="gap-2">
      {problem === null ? null : <ErrorBanner message={problem} />}
      <ListSection title={m(COPY.title)} footer={m(COPY.detail)}>
        {hosts?.length === 0 ? (
          <View className="border-b border-border-subtle px-4 py-3">
            <Text textRole="body" className="text-foreground-muted">
              {m(COPY.none)}
            </Text>
          </View>
        ) : null}
        {hosts === null
          ? null
          : hosts.map((host) => (
              <View
                key={host}
                className="flex-row items-center gap-3 border-b border-border-subtle px-4 py-3"
              >
                <Text
                  textRole="body"
                  numberOfLines={1}
                  className="min-w-0 flex-1 font-mono text-foreground"
                >
                  {host}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${m(COPY.remove)} ${host}`}
                  hitSlop={12}
                  disabled={busy}
                  onPress={() => void change(host, false)}
                >
                  <Text textRole="body" className="font-t3-medium text-danger-foreground">
                    {m(COPY.remove)}
                  </Text>
                </Pressable>
              </View>
            ))}
        <View className="flex-row items-center gap-3 px-4 py-3">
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
            className="min-h-8 min-w-0 flex-1 font-sans text-base text-foreground"
          />
          <Pressable
            accessibilityRole="button"
            hitSlop={12}
            disabled={busy || draft.trim() === ""}
            onPress={add}
          >
            <Text
              textRole="body"
              className={
                busy || draft.trim() === ""
                  ? "font-t3-medium text-foreground-muted"
                  : "font-t3-medium text-primary"
              }
            >
              {m(COPY.add)}
            </Text>
          </Pressable>
        </View>
      </ListSection>
    </View>
  );
}
